export type FrameDiagnostic = {
  type: 'requested' | 'sent' | 'replaced' | 'presented' | 'discarded' | 'cancelled'
  id: number
}

export {WorkerSceneDecoder, WorkerSceneEncoder, retainedWorkerSceneLimit} from './sceneCache'
export type {WorkerSceneCacheOptions, WorkerSceneUpdate, WorkerScenePatch} from './sceneCache'
export {WorkerRpc, WorkerPool, LatestRequestGate, serveWorkerRpc} from './workerRpc'
export {packCoordinates, unpackCoordinates, isPackedCoordinates, coordinateTransfer} from './workerTransfer'
export type {PackedCoordinates, PackCoordinatesOptions, CoordinateTransfer} from './workerTransfer'
export type {WorkerRpcOptions, WorkerRpcReply, WorkerCallOptions, RpcEndpoint, RpcListen, WorkerRpcContext, ServeWorkerRpcOptions, WorkerPoolOptions} from './workerRpc'

export interface LatestFrameOptions<Request, Response, Progress = never> {
  send(id: number, request: Request): void
  present(response: Response, request: Request, id: number): void
  discard?(response: Response): void
  /** Allow a completed, compatible preview while a newer request waits. */
  canPresent?(request: Request, latest: Request): boolean
  /** Skip a request equal to the newest accepted one (waiting, running or presented). */
  same?(request: Request, latest: Request): boolean
  /** Send a newer request at once instead of waiting for the running one; its late result is discarded. */
  preempt?: boolean
  /** Called with the id of running work that a preempting request superseded,
   * or that `cancel`/`dispose` invalidated when `abortOnCancel` is set.
   */
  abort?(id: number): void
  /** Also call `abort` for running work on `cancel` and `dispose`. */
  abortOnCancel?: boolean
  /** With `preempt`, call `abort` for the superseded work only after the newer request
   * was sent, e.g. so the worker can join loads both requests share before the old one stops. */
  abortAfterSend?: boolean
  /** A waiting request that will never be sent: replaced by a newer one, cancelled or disposed. */
  replaced?(request: Request, id: number): void
  /** Receives `report(id, value)` from the current running request only. */
  progress?(value: Progress, request: Request, id: number): void
  diagnose?(event: FrameDiagnostic): void
}

/** For work sent at once and finished out of order, e.g. a worker with its own
 * queue: a result is shown only when it is newer than everything shown so far
 * and was issued after the last `cancel`. Older results still appear while
 * newer work is queued.
 */
export class NewestResultGate {
  private sequence = 0
  private shown = 0
  private floor = 0

  /** Id for the next request. */
  next(): number {
    return ++this.sequence
  }

  /** The newest issued id (0 before the first `next`). */
  get newest(): number {
    return this.sequence
  }

  /** Whether `id` was issued and its result would still be accepted, without accepting it;
   * e.g. to show progress of work that has not been superseded by a shown result.
   */
  canAccept(id: number): boolean {
    return id > this.shown && id > this.floor && id <= this.sequence
  }

  /** Whether the result of `id` should be presented; accepting it hides all older ids. */
  accept(id: number): boolean {
    if (!this.canAccept(id)) return false
    this.shown = id
    return true
  }

  /** Whether `id` is the newest issued request (no newer one is waiting). */
  isLatest(id: number): boolean {
    return id === this.sequence && id > this.floor
  }

  /** Reject every result issued so far. */
  cancel(): void {
    this.floor = this.sequence
  }
}

/** Serializes work and retains only the newest waiting request. */
export class LatestFrameScheduler<Request, Response, Progress = never> {
  private sequence = 0
  private pending: {id: number; request: Request} | undefined
  private running: {id: number; request: Request; aborted?: boolean} | undefined
  private latest: {request: Request} | undefined
  private cancelled = false
  private disposed = false

  constructor(private readonly options: LatestFrameOptions<Request, Response, Progress>) {}

  request(request: Request): void {
    if (this.disposed) return
    if (this.latest && this.options.same?.(request, this.latest.request)) return
    this.latest = {request}
    const id = ++this.sequence
    const superseded = this.pending
    this.pending = {id, request}
    if (superseded) {
      this.options.diagnose?.({type: 'replaced', id: superseded.id})
      this.options.replaced?.(superseded.request, superseded.id)
    }
    this.options.diagnose?.({type: 'requested', id})
    if (this.options.preempt && this.running) {
      const running = this.running
      this.running = undefined
      this.options.diagnose?.({type: 'replaced', id: running.id})
      if (this.options.abortAfterSend) {
        try { this.send() } finally { this.abort(running) }
        return
      }
      this.abort(running)
    }
    this.send()
  }

  /** The running request failed: forget it so an identical request may be sent again.
   * Returns whether `id` was the running request, i.e. whether the failure is current.
   */
  fail(id: number, response?: Response): boolean {
    if (!this.running || this.running.id !== id) {
      if (response !== undefined) this.options.discard?.(response)
      return false
    }
    const current = !this.pending && !this.cancelled
    const request = this.running.request
    this.running = undefined
    // An error handler can immediately retry the same request.
    if (!this.pending) this.latest = undefined
    try {
      if (response !== undefined) {
        if (current) this.options.present(response, request, id)
        else this.options.discard?.(response)
      }
      this.options.diagnose?.({type: 'discarded', id})
    } finally {
      this.send()
    }
    return current
  }

  /** Present an intermediate reply of the running request without completing it,
   * e.g. a coarse grid before its detail patch. Returns whether it was presented.
   */
  partial(id: number, response: Response): boolean {
    const current = this.running
    if (current?.id === id && !this.cancelled && (!this.pending || this.options.canPresent?.(current.request, this.pending.request))) {
      this.options.present(response, current.request, id)
      this.options.diagnose?.({type: 'presented', id})
      return true
    }
    this.options.discard?.(response)
    return false
  }

  /** Forward progress of the running request; stale or cancelled progress is dropped. */
  report(id: number, value: Progress): boolean {
    const current = this.running
    if (current?.id !== id || this.cancelled || !this.options.progress) return false
    this.options.progress(value, current.request, id)
    return true
  }

  /** Id of the request whose work is running, if any. */
  get runningId(): number | undefined {
    return this.running?.id
  }

  complete(id: number, response: Response): void {
    const current = this.running
    if (!current || current.id !== id) {
      this.options.discard?.(response)
      this.options.diagnose?.({type: 'discarded', id})
      return
    }
    // Retire before calling the host, which may synchronously request the next frame.
    // Otherwise a preempting request can be aborted or cleared on return.
    this.running = undefined
    try {
      if (!this.cancelled && (!this.pending || this.options.canPresent?.(current.request, this.pending.request))) {
        this.options.present(response, current.request, id)
        this.options.diagnose?.({type: 'presented', id})
      } else {
        this.options.discard?.(response)
        this.options.diagnose?.({type: 'discarded', id})
      }
    } finally {
      this.send()
    }
  }

  /** Invalidate the outstanding result without overlapping its work; `abort` overrides
   * `abortOnCancel` for this call. */
  cancel(options: {abort?: boolean} = {}): void {
    const dropped = this.pending
    const running = this.running, alreadyCancelled = this.cancelled
    this.pending = undefined
    this.latest = undefined
    // Some endpoints synchronously complete the aborted request.
    this.cancelled = true
    if (dropped) {
      this.options.diagnose?.({type: 'cancelled', id: dropped.id})
      this.options.replaced?.(dropped.request, dropped.id)
    }
    if (running) {
      if (!alreadyCancelled) this.options.diagnose?.({type: 'cancelled', id: running.id})
      if (options.abort ?? this.options.abortOnCancel) this.abort(running)
    }
  }

  dispose(): void {
    this.disposed = true
    this.cancel()
    this.running = undefined
  }

  private abort(frame: {id: number; aborted?: boolean}): void {
    if (frame.aborted) return
    frame.aborted = true
    this.options.abort?.(frame.id)
  }

  private send(): void {
    if (this.running || !this.pending) return
    const frame = this.pending
    this.pending = undefined
    this.running = frame
    this.cancelled = false
    this.options.diagnose?.({type: 'sent', id: frame.id})
    try {
      this.options.send(frame.id, frame.request)
    } catch (error) {
      if (this.running === frame) this.fail(frame.id)
      throw error
    }
  }
}

/** Invalidate-everything counter: take `current` before async work and drop its result
 * unless `isCurrent(token)` still holds after a later `bump()` (e.g. clear or unmount).
 */
export class Generation {
  private value = 0

  get current(): number {
    return this.value
  }

  /** Invalidate every token taken so far; returns the new current token. */
  bump(): number {
    return ++this.value
  }

  isCurrent(token: number): boolean {
    return token === this.value
  }
}

/** One `Generation` per key, e.g. per parent node or per panel: bumping one key
 * invalidates only the tokens taken for that key. */
export class KeyedGenerations<K> {
  private readonly values = new Map<K, number>()

  current(key: K): number {
    return this.values.get(key) ?? 0
  }

  bump(key: K): number {
    const next = this.current(key) + 1
    this.values.set(key, next)
    return next
  }

  isCurrent(key: K, token: number): boolean {
    return token === this.current(key)
  }

  /** Forget a key (its next token starts again) or, without one, every key. */
  clear(key?: K): void {
    if (arguments.length) this.values.delete(key as K)
    else this.values.clear()
  }
}
