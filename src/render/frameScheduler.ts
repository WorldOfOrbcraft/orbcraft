export type FrameDiagnostic = {
  type: 'requested' | 'sent' | 'replaced' | 'presented' | 'discarded' | 'cancelled'
  id: number
}

export {WorkerSceneDecoder, WorkerSceneEncoder, retainedWorkerSceneLimit} from './sceneCache'
export type {WorkerSceneCacheOptions, WorkerSceneUpdate} from './sceneCache'

export interface LatestFrameOptions<Request, Response> {
  send(id: number, request: Request): void
  present(response: Response, request: Request, id: number): void
  discard?(response: Response): void
  /** Allow a completed, compatible preview while a newer request waits. */
  canPresent?(request: Request, latest: Request): boolean
  /** Skip a request equal to the newest accepted one (waiting, running or presented). */
  same?(request: Request, latest: Request): boolean
  /** Send a newer request at once instead of waiting for the running one; its late result is discarded. */
  preempt?: boolean
  /** Called with the id of running work that a preempting request superseded. */
  abort?(id: number): void
  diagnose?(event: FrameDiagnostic): void
}

/** Serializes work and retains only the newest waiting request. */
export class LatestFrameScheduler<Request, Response> {
  private sequence = 0
  private pending: {id: number; request: Request} | undefined
  private running: {id: number; request: Request} | undefined
  private latest: {request: Request} | undefined
  private cancelled = false
  private disposed = false

  constructor(private readonly options: LatestFrameOptions<Request, Response>) {}

  request(request: Request): void {
    if (this.disposed) return
    if (this.latest && this.options.same?.(request, this.latest.request)) return
    this.latest = {request}
    const id = ++this.sequence
    if (this.pending) this.options.diagnose?.({type: 'replaced', id: this.pending.id})
    this.pending = {id, request}
    this.options.diagnose?.({type: 'requested', id})
    if (this.options.preempt && this.running) {
      const superseded = this.running.id
      this.running = undefined
      this.options.diagnose?.({type: 'replaced', id: superseded})
      this.options.abort?.(superseded)
    }
    this.send()
  }

  /** The running request failed: forget it so an identical request may be sent again.
   * Returns whether `id` was the running request, i.e. whether the failure is current.
   */
  fail(id: number): boolean {
    if (!this.running || this.running.id !== id) return false
    const current = !this.pending && !this.cancelled
    this.running = undefined
    if (!this.pending) this.latest = undefined
    this.options.diagnose?.({type: 'discarded', id})
    this.send()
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
    try {
      if (!this.cancelled && (!this.pending || this.options.canPresent?.(current.request, this.pending.request))) {
        this.options.present(response, current.request, id)
        this.options.diagnose?.({type: 'presented', id})
      } else {
        this.options.discard?.(response)
        this.options.diagnose?.({type: 'discarded', id})
      }
    } finally {
      this.running = undefined
      this.send()
    }
  }

  /** Invalidate the outstanding result without overlapping its work. */
  cancel(): void {
    if (this.pending) this.options.diagnose?.({type: 'cancelled', id: this.pending.id})
    this.pending = undefined
    this.latest = undefined
    if (this.running && !this.cancelled) this.options.diagnose?.({type: 'cancelled', id: this.running.id})
    this.cancelled = true
  }

  dispose(): void {
    this.disposed = true
    this.cancel()
    this.running = undefined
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
      this.running = undefined
      throw error
    }
  }
}
