// 0.50: moved down from src/render so that data and terrain can run Workers without reaching render (the area graph
// stays acyclic); src/render/workerRpc.ts re-exports it. The coordinate codec itself (`coordinateTransfer` of
// ./render/worker) stays in render; core names only the shape it needs, which render's `CoordinateTransfer` satisfies.

/** The coordinate codec of `WorkerRpc` and `serveWorkerRpc`: `coordinateTransfer()` of `./render/worker`. */
interface CoordinateTransfer {
  pack(value: unknown): {packed: unknown; transfer: Transferable[]}
  unpack(value: unknown): unknown
}
/** A reply from the worker: `error` set means the request failed. */
export interface WorkerRpcReply<Response> {
  readonly id: number
  readonly data?: Response
  readonly error?: string
  /** A partial reply: passed to the call's `onProgress`, the call stays pending. */
  readonly progress?: unknown
}

// The one Worker protocol of the library (0.23.0, audit group 18): ./raster, the terrain engine and ./simulation all
// talk to their Workers through `WorkerRpc`/`serveWorkerRpc` (and `WorkerPool` for independent jobs). The message
// shapes stay each channel's own (encode/decode/encodeReply), so a page and a Worker of the same channel agree on the
// wire as they did before.

/** A worker or a MessagePort (e.g. one end of a MessageChannel shared with a worker). */
export type RpcEndpoint = {
  postMessage(message: unknown, transfer?: Transferable[]): void
  onmessage?: ((event: MessageEvent) => void) | null
  onmessageerror?: ((event: MessageEvent) => void) | null
  onerror?: ((event: ErrorEvent) => void) | null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches Worker, MessagePort and custom ports alike
  addEventListener?(type: string, listener: (event: any) => void): void
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  removeEventListener?(type: string, listener: (event: any) => void): void
  terminate?(): void
  close?(): void
}

/** How a side listens: `property` assigns `onmessage`/`onerror` (starts a MessagePort), `listener` uses
 * `addEventListener`, leaving the endpoint's own handlers alone (start a MessagePort yourself).
 */
export type RpcListen = 'property' | 'listener'
function attach(endpoint: RpcEndpoint, listen: RpcListen, handlers: {message(event: MessageEvent): void; error?(event: ErrorEvent): void; messageerror?(event: MessageEvent): void}): () => void {
  // One dispatcher by event type, so that a port double handing every listener every event is read right too.
  const on = (event: MessageEvent & ErrorEvent) => (handlers[event.type as 'message'] ?? (() => {}))(event)
  const types = Object.keys(handlers)
  if (listen === 'listener' && endpoint.addEventListener) {
    for (const type of types) endpoint.addEventListener(type, on)
    return () => { for (const type of types) endpoint.removeEventListener?.(type, on) }
  }
  // Assigning these on a MessagePort is harmless (onmessage starts it); a Worker reports crashes and bad messages.
  const assigned = endpoint as unknown as Record<string, unknown>
  for (const type of types) assigned['on' + type] = on
  // Detach clears only the handlers this call assigned (and only while they are still ours): a late error or
  // messageerror left on a port the caller keeps would fail the calls of whichever rpc uses that port next.
  return () => { for (const type of types) if (assigned['on' + type] === on) assigned['on' + type] = null }
}

export interface WorkerRpcOptions<Request, Response> {
  /** Create the worker, or return null when workers are unavailable (see `worker`). */
  create(): RpcEndpoint | null
  /** Default request envelope reserves `id` and `cancel`. Supply encode and a matching
   * server decode to carry payload fields with those names. */
  encode?(id: number, request: Request): unknown
  /** Message telling the worker to drop a request (default `{id, cancel: true}`). */
  cancel?(id: number): unknown
  /** Read a reply; return undefined to ignore a message (default: the message itself). */
  decode?(message: unknown): WorkerRpcReply<Response> | undefined
  /** Error for a failed reply (default `new Error(error)`). */
  replyError?(error: string): Error
  /** Error for a worker crash, given to every pending call (default from the event message). */
  workerError?(event: ErrorEvent): Error
  /** Called after the endpoint was terminated or closed by `fail`. */
  terminated?(reason: unknown): void
  /** `property` (the default) or `listener` (see RpcListen). */
  listen?: RpcListen
  /** False: `fail` detaches from the endpoint without terminating or closing it (an endpoint the caller owns). Default true. */
  terminate?: boolean
  /**
   * Coordinate pairs in one transferred buffer (0.25.0): `coordinateTransfer()` of `./render/worker`. Replies packed by
   * the Worker (`serveWorkerRpc` with the same option) are unpacked; calls with `packCoordinates` are sent packed.
   */
  coordinates?: CoordinateTransfer
}

export interface WorkerCallOptions {
  readonly signal?: AbortSignal
  /** Infinity disables the timer. Finite values are capped at the platform's 32-bit timer limit. */
  readonly timeoutMs?: number
  /** Error for an expired call (default a `TimeoutError` DOMException). */
  readonly timeoutError?: () => unknown
  /** Error for an aborted call (default the signal's reason). */
  readonly abortError?: () => unknown
  readonly transfer?: Transferable[]
  /** Partial replies (`{id, progress}`) for this call. Throwing cancels the work. */
  readonly onProgress?: (progress: unknown) => void
  /** Send the request with its coordinate pairs packed (needs the `coordinates` option of the `WorkerRpc`; 0.25.0). */
  readonly packCoordinates?: boolean
  /** On abort or deadline, terminate the worker (failing every pending call; the next call starts a new one) instead
   * of sending a cancel message: for synchronous work that cannot read the cancel. Default false.
   */
  readonly terminateOnAbort?: boolean
}

const maxTimerMs = 0x7fff_ffff
/** An error factory throwing must still settle the request. */
function reasonOf(factory: () => unknown): unknown {
  try { return factory() } catch (error) { return error }
}

/** Request/response calls over one lazily created worker: ids, cancel messages on
 * abort or deadline, and a crash that fails every pending call and lets the next
 * call start a fresh worker.
 */
export class WorkerRpc<Request, Response> {
  private current: RpcEndpoint | null = null
  private detach: (() => void) | null = null
  private sequence = 0
  private readonly pending = new Map<number, {resolve: (value: Response) => void; reject: (reason: unknown) => void; progress?: (progress: unknown) => void}>()

  constructor(private readonly options: WorkerRpcOptions<Request, Response>) {}

  /** The worker, created on first use; null when `create` returns null. */
  get worker(): RpcEndpoint | null {
    if (this.current) return this.current
    const worker = this.options.create()
    if (!worker) return null
    this.detach = attach(worker, this.options.listen ?? 'property', {
      message: event => {
        if (this.current !== worker) return
        let reply: WorkerRpcReply<Response> | undefined
        try { reply = this.options.decode ? this.options.decode(event.data) : event.data as WorkerRpcReply<Response> }
        catch (error) { return this.fail(error) }
        if (!reply) return
        const call = this.pending.get(reply.id)
        if (!call) return
        try {
          if ('progress' in reply && !('data' in reply) && reply.error === undefined) { call.progress?.(reply.progress); return }
          this.pending.delete(reply.id)
          if (reply.error !== undefined) call.reject(this.options.replyError?.(reply.error) ?? new Error(reply.error))
          else call.resolve((this.options.coordinates ? this.options.coordinates.unpack(reply.data) : reply.data) as Response)
        } catch (error) {
          this.pending.delete(reply.id)
          call.reject(error)
        }
      },
      error: event => {
        if (this.current === worker) this.fail(reasonOf(() => this.options.workerError?.(event) ?? new Error(event.message || 'Worker failed')))
      },
      messageerror: () => { if (this.current === worker) this.fail(new Error('Worker message could not be deserialized')) },
    })
    this.current = worker
    return worker
  }

  /** Calls waiting for a reply. */
  get size(): number {
    return this.pending.size
  }

  call(request: Request, options: WorkerCallOptions = {}): Promise<Response> {
    const {signal, timeoutMs} = options
    if (signal?.aborted) return Promise.reject(reasonOf(() => options.abortError?.() ?? signal.reason))
    // A `create` that throws (a worker blocked by policy, say) fails this call; it never throws out of `call`.
    let worker: RpcEndpoint | null
    try { worker = this.worker } catch (error) { return Promise.reject(error) }
    if (!worker) return Promise.reject(new Error('Worker unavailable'))
    const id = ++this.sequence
    return new Promise<Response>((resolve, reject) => {
      const drop = (reason: unknown) => {
        cleanup()
        if (!this.pending.delete(id)) return
        reject(reason)
        if (this.current !== worker) return
        if (options.terminateOnAbort) this.fail(reason)
        else {
          try { worker.postMessage(this.options.cancel ? this.options.cancel(id) : {id, cancel: true}) }
          catch (error) { this.fail(error) }
        }
      }
      const abort = () => drop(reasonOf(() => options.abortError?.() ?? signal!.reason))
      const timer = timeoutMs === undefined || timeoutMs === Infinity ? undefined
        : setTimeout(() => drop(reasonOf(() => options.timeoutError?.() ?? new DOMException('Worker call exceeded its deadline', 'TimeoutError'))), Math.min(timeoutMs, maxTimerMs))
      const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort) }
      signal?.addEventListener('abort', abort, {once: true})
      const progress = options.onProgress
      this.pending.set(id, {
        resolve: value => { cleanup(); resolve(value) },
        reject: reason => { cleanup(); reject(reason) },
        progress: progress && (value => { try { progress(value) } catch (error) { drop(error) } }),
      })
      try {
        let sent = request, transfer = options.transfer ?? []
        if (options.packCoordinates) {
          if (!this.options.coordinates) throw new Error('packCoordinates needs the coordinates option of WorkerRpc')
          const packed = this.options.coordinates.pack(request)
          sent = packed.packed as Request; transfer = [...transfer, ...packed.transfer]
        }
        if (!this.options.encode && sent && typeof sent === 'object' && (Object.hasOwn(sent, 'id') || Object.hasOwn(sent, 'cancel'))) {
          throw new TypeError('WorkerRpc reserves id and cancel. Use a nested payload or a custom encoder.')
        }
        const message = this.options.encode ? this.options.encode(id, sent) : {...(sent as object), id}
        worker.postMessage(message, transfer)
      } catch (error) {
        this.pending.delete(id)
        cleanup()
        reject(error)
      }
    })
  }

  /** Post a message that expects no reply (state the worker keeps, such as a grid), with the endpoint created if needed.
   * Returns false when there is no worker.
   */
  notify(message: unknown, transfer: Transferable[] = []): boolean {
    const worker = this.worker
    if (!worker) return false
    worker.postMessage(message, transfer)
    return true
  }

  /** Fail every pending call and terminate the worker (unless `terminate: false`); the next call starts a new one. */
  fail(reason: unknown): void {
    const calls = [...this.pending.values()]
    this.pending.clear()
    const endpoint = this.current
    this.current = null
    // Reject before running user teardown. Its exceptions must not strand pending calls.
    for (const call of calls) call.reject(reason)
    if (!endpoint) return
    const detach = this.detach
    this.detach = null
    try {
      detach?.()
      if (this.options.terminate !== false) {
        if (endpoint.terminate) endpoint.terminate()
        else endpoint.close?.()
      }
    } finally { this.options.terminated?.(reason) }
  }
}

export interface WorkerPoolOptions<Request, Response> extends WorkerRpcOptions<Request, Response> {
  /** Workers at most (default: hardwareConcurrency − 1, from 1 to 4). Calls past them wait in order. */
  size?: number
  /** An idle worker is terminated after this many milliseconds (default 30000; Infinity keeps it). */
  idleMs?: number
}

/** Independent calls over up to `size` reused workers, one call per worker at a time. A worker stays warm between
 * calls (modules loaded, WebAssembly compiled) and is let go after `idleMs`. Calls that find every worker busy queue.
 * With `terminateOnAbort`, an aborted call ends its own worker only, which starts anew for the next call.
 */
export class WorkerPool<Request, Response> {
  private readonly all: WorkerRpc<Request, Response>[] = []
  private readonly idle: WorkerRpc<Request, Response>[] = []
  private readonly timers = new Map<WorkerRpc<Request, Response>, ReturnType<typeof setTimeout>>()
  private readonly queue: ((rpc?: WorkerRpc<Request, Response>) => void)[] = []
  private disposed = false
  private disposeReason: unknown
  private readonly size: number

  constructor(private readonly options: WorkerPoolOptions<Request, Response>) {
    this.size = options.size ?? Math.min(4, Math.max(1, (globalThis.navigator?.hardwareConcurrency ?? 2) - 1))
    if (!Number.isSafeInteger(this.size) || this.size < 1) throw new RangeError('Worker pool size must be a positive integer')
  }

  call(request: Request, options: WorkerCallOptions = {}): Promise<Response> {
    if (this.disposed) return Promise.reject(this.disposeReason)
    const {signal} = options
    if (signal?.aborted) return Promise.reject(reasonOf(() => options.abortError?.() ?? signal.reason))
    return new Promise<Response>((resolve, reject) => {
      const start = (rpc?: WorkerRpc<Request, Response>) => {
        signal?.removeEventListener('abort', leave)
        if (!rpc) return reject(this.disposeReason)
        clearTimeout(this.timers.get(rpc))
        // Released before the caller hears, so that a call made on the answer finds this worker idle.
        rpc.call(request, options).then(value => { this.release(rpc); resolve(value) }, error => { this.release(rpc); reject(error) })
      }
      const leave = () => {
        const at = this.queue.indexOf(start)
        if (at >= 0) { this.queue.splice(at, 1); reject(reasonOf(() => options.abortError?.() ?? signal!.reason)) }
      }
      const rpc = this.idle.pop() ?? (this.all.length < this.size
        ? this.all[this.all.push(new WorkerRpc(this.options)) - 1] : undefined)
      if (rpc) return start(rpc)
      this.queue.push(start)
      signal?.addEventListener('abort', leave, {once: true})
    })
  }

  /** Terminates every worker and rejects the calls waiting and running. */
  dispose(reason: unknown = new Error('Worker pool disposed')): void {
    if (this.disposed) return
    this.disposed = true
    this.disposeReason = reason
    for (const start of this.queue.splice(0)) start()
    const errors: unknown[] = []
    for (const rpc of this.all) {
      clearTimeout(this.timers.get(rpc))
      try { rpc.fail(reason) } catch (error) { errors.push(error) }
    }
    this.timers.clear()
    this.all.length = this.idle.length = 0
    if (errors.length) throw new AggregateError(errors, 'Worker pool teardown failed')
  }

  private release(rpc: WorkerRpc<Request, Response>): void {
    if (this.disposed) return
    const next = this.queue.shift()
    if (next) return next(rpc)
    this.idle.push(rpc)
    const idleMs = this.options.idleMs ?? 30000
    if (idleMs < Infinity) {
      const timer = setTimeout(() => rpc.fail(new Error('Worker idle')), Math.min(idleMs, maxTimerMs)) as ReturnType<typeof setTimeout> & {unref?(): void}
      timer.unref?.()
      this.timers.set(rpc, timer)
    }
  }
}

/** Latest-only requests that own their cancellation: `begin` aborts the previous
 * request's controller, and only the newest unaborted request is current.
 */
export class LatestRequestGate {
  private sequence = 0
  private active: {id: number; controller: AbortController} | undefined
  private deferred?: AbortController

  /** Start the newest request. With `deferAbort` the previous request keeps running
   * until `abortPrevious()`, another begin or cancellation, e.g. while joining shared loads;
   * it is no longer current either way. */
  begin(options: {deferAbort?: boolean} = {}): {readonly id: number; readonly controller: AbortController; abortPrevious(): void} {
    const previous = this.active?.controller, stale = this.deferred
    const request = {id: ++this.sequence, controller: new AbortController(), abortPrevious: () => {
      if (this.deferred === previous) this.deferred = undefined
      previous?.abort()
    }}
    this.active = request
    this.deferred = options.deferAbort ? previous : undefined
    stale?.abort()
    if (!options.deferAbort) previous?.abort()
    return request
  }

  isCurrent(request: {readonly id: number; readonly controller: AbortController}): boolean {
    return this.active === request && !request.controller.signal.aborted
  }

  /** Abort `request` (default: the active one) and forget it if it is active. */
  cancel(request = this.active): void {
    if (this.active === request) {
      const stale = this.deferred
      this.active = this.deferred = undefined
      stale?.abort()
    }
    request?.controller.abort()
  }
}

export interface WorkerRpcContext {
  readonly id: number
  /** Aborted when the page cancels this request (or the scope is disposed). */
  readonly signal: AbortSignal
  /** Send a partial reply. */
  progress(value: unknown, transfer?: Transferable[]): void
}

export interface ServeWorkerRpcOptions<Request> {
  /** Where requests arrive (default the worker global scope). */
  readonly scope?: Pick<RpcEndpoint, 'postMessage' | 'onmessage' | 'addEventListener' | 'removeEventListener'>
  /** `property` (the default) assigns `scope.onmessage`; `listener` adds a message listener. */
  readonly listen?: RpcListen
  /** Read a request message; return undefined to ignore it (default `{id, cancel?, ...request}`). A message decoded
   * with `notify` set expects no reply: it goes to the `notify` handler, in order with the requests.
   */
  readonly decode?: (message: unknown) => {id: number; cancel?: boolean; request?: Request; notify?: boolean} | undefined
  /** Transferables of a result (given the request too). */
  readonly transfer?: (result: unknown, request: Request) => Transferable[]
  /** Text of a failure reply (default the error's message). */
  readonly errorMessage?: (error: unknown) => string
  /** The message of a reply (default the reply itself: `{id, data}`, `{id, error}` or `{id, progress}`). */
  readonly encodeReply?: (reply: WorkerRpcReply<unknown>, request: Request | undefined) => unknown
  /** Handle one request at a time, in arrival order (a load finishes before the draw after it). Default false. */
  readonly serial?: boolean
  /** Messages without a reply (`notify` from decode, or any message without a numeric `id` by default). */
  readonly notify?: (message: unknown) => void
  /**
   * Coordinate pairs in one transferred buffer (0.25.0): `coordinateTransfer()` of `./render/worker`. Every result is
   * sent packed (its buffers transferred) and packed requests are unpacked before `handle` sees them.
   */
  readonly coordinates?: CoordinateTransfer
}

/** The worker side of `WorkerRpc`: runs `handle` per request with a signal the page's
 * cancel message aborts, and replies `{id, data}` or `{id, error}`. A cancelled request
 * sends no reply. Returns a disposer that aborts every running request. */
export function serveWorkerRpc<Request, Response>(handle: (request: Request, context: WorkerRpcContext) => Promise<Response> | Response,
  options: ServeWorkerRpcOptions<Request> = {}): () => void {
  const scope = options.scope ?? (globalThis as unknown as RpcEndpoint)
  const running = new Map<number, AbortController>()
  const decode = options.decode ?? ((message: unknown) => {
    if (!message || typeof message !== 'object') return undefined
    if (typeof (message as {id?: unknown}).id !== 'number') return options.notify ? {id: 0, notify: true, request: message as Request} : undefined
    const {id, cancel, ...request} = message as {id: number; cancel?: boolean}
    return {id, cancel, request: request as Request}
  })
  const errorMessage = options.errorMessage ?? ((error: unknown) => error instanceof Error ? error.message : String(error))
  const send = (reply: WorkerRpcReply<unknown>, request: Request | undefined, transfer: Transferable[] = []) =>
    scope.postMessage(options.encodeReply ? options.encodeReply(reply, request) : reply, transfer)
  const run = async (id: number, request: Request, controller: AbortController) => {
    const context: WorkerRpcContext = {id, signal: controller.signal, progress: (value, transfer = []) => {
      if (!controller.signal.aborted) send({id, progress: value}, request, transfer)
    }}
    try {
      if (controller.signal.aborted) return
      const coordinates = options.coordinates
      const data = await handle((coordinates ? coordinates.unpack(request) : request) as Request, context)
      if (controller.signal.aborted) return
      if (coordinates) {
        const {packed, transfer} = coordinates.pack(data)
        send({id, data: packed}, request, [...(options.transfer?.(data, request) ?? []), ...transfer])
      } else send({id, data}, request, options.transfer?.(data, request) ?? [])
    } catch (error) {
      if (controller.signal.aborted) return
      // An error formatter may itself fail (e.g. the handler threw null). A broken
      // reply encoder or closed port must not poison the serial queue either.
      let text = 'Worker request failed'
      try { text = errorMessage(error) || text } catch { /* use the stable fallback */ }
      const reply = {id, error: text}
      try { send(reply, request) }
      catch {
        // A client using the default decoder can still settle the call.
        try { scope.postMessage(reply) } catch { /* the transport itself is unavailable */ }
      }
    } finally {
      if (running.get(id) === controller) running.delete(id)
    }
  }
  let chain: Promise<unknown> = Promise.resolve()
  const receive = (event: MessageEvent) => {
    const message = decode(event.data)
    if (!message) return
    const {id} = message
    if (message.notify) {
      const handleNotify = () => options.notify?.(message.request)
      if (options.serial) chain = chain.then(handleNotify).catch(() => undefined)
      else handleNotify()
      return
    }
    if (message.cancel) { running.get(id)?.abort(new DOMException('Cancelled', 'AbortError')); running.delete(id); return }
    const controller = new AbortController()
    running.set(id, controller)
    if (options.serial) chain = chain.then(() => run(id, message.request as Request, controller))
    else void run(id, message.request as Request, controller)
  }
  const detach = attach(scope as RpcEndpoint, options.listen ?? 'property', {message: receive})
  return () => {
    detach()
    for (const controller of running.values()) controller.abort(new DOMException('Disposed', 'AbortError'))
    running.clear()
  }
}
