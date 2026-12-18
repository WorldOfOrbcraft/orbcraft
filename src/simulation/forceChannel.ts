/** A single editable force history, hosted locally or behind a one-request
 * worker channel. Same solver, command order and integration steps in either case. */
import {serveWorkerRpc, WorkerRpc, type RpcEndpoint} from '../render/workerRpc'
import {createForcePublisher, createForceReader, forceTransfers, type ForceFrame, type ForcePacket} from './forceFrames'
import {createForceReplay, createForceTimeline, type ForceTimeline} from './forceTimeline'
import type {ForceHistory} from './forceHistory'
import type {PlanetForceEvent, PlanetForces} from './planetForces'

type History = ForceHistory<PlanetForceEvent, Float32Array, PlanetForces>
export type ForceHistoryFactory = (initialBed?: Float32Array) => History
type Edit = {bed: Float32Array} | {event: PlanetForceEvent; begin: boolean} | {undo: true}
type Batch = {edits: Edit[]; dt: number}
type Request = Batch & {initialBed?: Float32Array; buffers: ArrayBuffer[]}
type Refusal = 'add' | 'undo' | 'bed'
type Result = {count: number; active: boolean; busy: boolean; refused?: Refusal}
type Response = Result & {packet: ForcePacket}

function apply(history: History, {edits, dt}: Batch): Result {
  let refused: Refusal | undefined
  for (const edit of edits) {
    if ('event' in edit) {
      if (edit.begin) history.begin()
      if (!history.add(edit.event)) refused = 'add'
    } else if ('bed' in edit) {
      if (!history.rebase(edit.bed)) refused = 'bed'
    } else if (history.count && !history.undo()) refused = 'undo'
  }
  if (dt > 0) history.step(dt)
  else if (history.busy) history.work()
  return {count: history.count, active: history.active, busy: history.busy, refused}
}

/** Install in a dedicated worker with the same history factory as the client. */
export function serveForceChannel(create: ForceHistoryFactory, scope?: RpcEndpoint) {
  const publish = createForcePublisher()
  let history: History | undefined
  return serveWorkerRpc<Request, Response>(request => {
    history ??= create(request.initialBed)
    const result = apply(history, request)
    return {...result, packet: publish(history.field, request.buffers)}
  }, {scope, serial: true, transfer: result => forceTransfers((result as Response).packet)})
}

export interface ForceChannelOptions {
  create: ForceHistoryFactory
  /** Omit for a synchronous local solver. A worker is created only on the first gesture. */
  worker?: () => RpcEndpoint | null
  /** A new frame is available, or the recovery path needs a tick. */
  wake(): void
  onRefusal?: (operation: Refusal) => void
  /** A worker failed. When recovery is impossible the last frame is held until clear(). */
  onFailure?: (error: unknown, recoverable: boolean) => void
  /** Number of dispatched steps and edits retained for recovery, default 2^18. */
  capacity?: number
  /** Max backing storage borrowed by the recovery journal for terrain (default 32 MiB). */
  recoveryBedBytes?: number
  /** Silence from the worker for this long triggers recovery, default 30 s. */
  timeoutMs?: number
}

// A bounded journal of *offered* batches, distinct from the history's actual
// integration log. Reconstructs arbitrary undo/rebase sequences after a crash.
// One timestamp per request, no per-frame object retained for ordinary motion.
function recoveryLog(capacity: number, bedBytes: number, initialBed?: Float32Array) {
  const log: ForceTimeline = createForceTimeline({capacity})
  const tape: Edit[] = []
  const stores = new Set<ArrayBufferLike>()
  function borrow(terrain: Float32Array) {
    const store = terrain.buffer
    if (!stores.has(store)) {stores.add(store); bedBytes -= store.byteLength}
  }
  if (initialBed) borrow(initialBed)
  return {
    record(batch: Batch) {
      if (tape.length + batch.edits.length > capacity) return false
      for (const edit of batch.edits) {
        if ('bed' in edit) borrow(edit.bed)
        tape.push(edit)
      }
      if (batch.edits.length) log.mark(tape.length)
      return bedBytes >= 0 && log.record(batch.dt)
    },
    recover(create: ForceHistoryFactory) {
      const history = create(initialBed)
      let edits: Edit[] = [], result: Result | undefined
      const replay = createForceReplay({
        active: true,
        apply(edit: Edit) {edits.push(edit)},
        step(dt: number) {result = apply(history, {edits, dt}); edits = []},
      }, log, tape)
      return {history, advance: () => replay.advance(2) ? result : undefined}
    },
  }
}

/** One call to tick per animation frame at most. While a worker is computing,
 * input can still be queued. A paused or hidden host can simply stop ticking.
 * The field is borrowed until the next tick or worker notification. */
export function createForceChannel(options: ForceChannelOptions) {
  const capacity = options.capacity ?? 1 << 18, bedBytes = options.recoveryBedBytes ?? 32 * 1024 * 1024
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw RangeError('Invalid force channel capacity')
  if (!(bedBytes >= 0)) throw RangeError('Invalid force channel terrain budget')
  let worker = options.worker
  let rpc: WorkerRpc<Request, Response> | undefined
  let reader = createForceReader()
  let journal: ReturnType<typeof recoveryLog> | undefined
  let recovery: ReturnType<ReturnType<typeof recoveryLog>['recover']> | undefined
  let local: History | undefined, bed: Float32Array | undefined
  let initial: Float32Array | undefined
  let field: ForceFrame | undefined
  let queue: Edit[] = [], begin = true, pending = false, stopped = false, failed = false
  let state: Result = {count: 0, active: false, busy: false}
  let elapsed = 0, started = false
  let generation = 0

  function release() {
    generation++
    rpc?.fail(new Error('Force channel cleared'))
    rpc = undefined; journal = undefined; recovery = undefined; local = undefined
    pending = false; started = false; elapsed = 0; initial = undefined
    reader = createForceReader()
  }
  function clear() {
    release()
    field = undefined; queue = []; begin = true; failed = false
    state = {count: 0, active: false, busy: false}
  }
  function present(next: Result, value: ForceFrame) {
    state = {count: next.count, active: next.active, busy: next.busy}
    field = next.count ? value : undefined
    if (next.refused) options.onRefusal?.(next.refused)
    if (!next.count && !queue.length) release()
  }
  function crash(error: unknown) {
    rpc?.fail(error)
    rpc = undefined; pending = false; worker = undefined
    recovery = journal?.recover(options.create)
    journal = undefined
    failed = !recovery
    options.onFailure?.(error, !failed)
    options.wake()
  }
  function dispatch(batch: Batch, initialBed?: Float32Array) {
    if (!rpc) {
      rpc = new WorkerRpc<Request, Response>({create: worker!})
      journal = recoveryLog(capacity, bedBytes, initialBed)
    }
    const channel = rpc
    // Drop the entire prefix on overflow. Starting another log over a live
    // worker would let recovery silently discard earlier gestures.
    if (journal && !journal.record(batch)) journal = undefined
    const buffers = reader.recycle(), token = generation
    pending = true
    // The bed stays owned by the caller: it is also needed if the worker fails.
    void channel.call({...batch, initialBed, buffers}, {transfer: buffers, timeoutMs: options.timeoutMs ?? 30000}).then(reply => {
      if (token !== generation) return
      pending = false
      let frame: ForceFrame
      try {frame = reader.read(reply.packet)} catch (error) {crash(error); return}
      present(reply, frame)
      options.wake()
    }, error => {if (token === generation) crash(error)})
  }
  function active() {
    return !stopped && !failed && (pending || !!recovery || !!queue.length || state.active)
  }
  return {
    get field() {return field},
    get count() {return state.count || (active() || failed ? 1 : 0)},
    get active() {return active()},
    get waiting() {return pending},
    get recoverable() {return !failed && (!rpc || !!journal)},
    get busy() {return !!recovery || state.busy},
    get backend(): 'failed' | 'recovering' | 'worker' | 'local' | 'idle' {return failed ? 'failed' : recovery ? 'recovering' : rpc ? 'worker' : local ? 'local' : 'idle'},
    /** Borrow a read-only bed in metres. Supplying it before a gesture starts no work. */
    base(elevation: Float32Array) {
      if (stopped || failed) return
      bed = elevation
      if (started || queue.length) queue.push({bed})
    },
    begin() {begin = true},
    add(event: PlanetForceEvent) {
      if (stopped || failed) return false
      if (!started && !queue.length) initial = bed
      queue.push({event: {...event}, begin})
      begin = false
      return true
    },
    undo() {
      if (stopped || failed) return false
      begin = true
      if (state.count === 1 && !pending && !recovery && !queue.length) clear()
      else if (active() || state.count) queue.push({undo: true})
      else return false
      return true
    },
    /** True if a local frame changed immediately. A remote update calls wake instead.
     * Offers at most maxSeconds (default 0.1) between responses. No catch-up after a stall. */
    tick(dt: number, maxSeconds = .1) {
      if (!active()) return false
      if (recovery) {
        const done = recovery.advance()
        if (!done) return false
        local = recovery.history
        recovery = undefined; reader = createForceReader()
        present(done, local.field)
        return true
      }
      if (Number.isFinite(dt) && dt > 0 && maxSeconds >= 0) elapsed = Math.min(elapsed + dt, maxSeconds)
      if (pending) return false
      const initialBed = initial
      initial = undefined; started = true
      const batch = {edits: queue, dt: elapsed}
      elapsed = 0; queue = []
      if (worker) {dispatch(batch, initialBed); return false}
      local ??= options.create(initialBed)
      present(apply(local, batch), local.field)
      return true
    },
    clear,
    dispose() {clear(); stopped = true; bed = undefined},
  }
}
