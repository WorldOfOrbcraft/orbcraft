/** A reply from the worker: `error` set means the request failed. */
export interface WorkerRpcReply<Response> {
  readonly id: number
  readonly data?: Response
  readonly error?: string
}

export interface WorkerRpcOptions<Request, Response> {
  /** Create the worker, or return null when workers are unavailable (see `worker`). */
  create(): Worker | null
  /** Message for a request (default `{id, ...request}`). */
  encode?(id: number, request: Request): unknown
  /** Message telling the worker to drop a request (default `{id, cancel: true}`). */
  cancel?(id: number): unknown
  /** Read a reply; return undefined to ignore a message (default: the message itself). */
  decode?(message: unknown): WorkerRpcReply<Response> | undefined
  /** Error for a failed reply (default `new Error(error)`). */
  replyError?(error: string): Error
  /** Error for a worker crash, given to every pending call (default from the event message). */
  workerError?(event: ErrorEvent): Error
}

export interface WorkerCallOptions {
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
  /** Error for an expired call (default a `TimeoutError` DOMException). */
  readonly timeoutError?: () => unknown
  /** Error for an aborted call (default the signal's reason). */
  readonly abortError?: () => unknown
  readonly transfer?: Transferable[]
}

/** Request/response calls over one lazily created worker: ids, cancel messages on
 * abort or deadline, and a crash that fails every pending call and lets the next
 * call start a fresh worker.
 */
export class WorkerRpc<Request, Response> {
  private current: Worker | null = null
  private sequence = 0
  private readonly pending = new Map<number, {resolve: (value: Response) => void; reject: (reason: unknown) => void}>()

  constructor(private readonly options: WorkerRpcOptions<Request, Response>) {}

  /** The worker, created on first use; null when `create` returns null. */
  get worker(): Worker | null {
    if (this.current) return this.current
    const worker = this.options.create()
    if (!worker) return null
    this.current = worker
    worker.onmessage = event => {
      const reply = this.options.decode ? this.options.decode(event.data) : event.data as WorkerRpcReply<Response>
      if (!reply) return
      const call = this.pending.get(reply.id)
      if (!call) return
      this.pending.delete(reply.id)
      if (reply.error) call.reject(this.options.replyError?.(reply.error) ?? new Error(reply.error))
      else call.resolve(reply.data as Response)
    }
    worker.onerror = event => this.fail(this.options.workerError?.(event) ?? new Error(event.message || 'Worker failed'))
    return worker
  }

  /** Calls waiting for a reply. */
  get size(): number {
    return this.pending.size
  }

  call(request: Request, options: WorkerCallOptions = {}): Promise<Response> {
    const {signal, timeoutMs} = options
    if (signal?.aborted) return Promise.reject(options.abortError?.() ?? signal.reason)
    const worker = this.worker
    if (!worker) return Promise.reject(new Error('Worker unavailable'))
    const id = ++this.sequence
    return new Promise<Response>((resolve, reject) => {
      const drop = (reason: unknown) => {
        cleanup()
        if (!this.pending.delete(id)) return
        if (this.current === worker) worker.postMessage(this.options.cancel ? this.options.cancel(id) : {id, cancel: true})
        reject(reason)
      }
      const abort = () => drop(options.abortError?.() ?? signal!.reason)
      const timer = timeoutMs === undefined ? undefined
        : setTimeout(() => drop(options.timeoutError?.() ?? new DOMException('Worker call exceeded its deadline', 'TimeoutError')), timeoutMs)
      const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort) }
      signal?.addEventListener('abort', abort, {once: true})
      this.pending.set(id, {resolve: value => { cleanup(); resolve(value) }, reject: reason => { cleanup(); reject(reason) }})
      try {
        const message = this.options.encode ? this.options.encode(id, request) : {id, ...(request as object)}
        worker.postMessage(message, options.transfer ?? [])
      } catch (error) {
        this.pending.delete(id)
        cleanup()
        reject(error)
      }
    })
  }

  /** Fail every pending call and terminate the worker; the next call starts a new one. */
  fail(reason: unknown): void {
    const calls = [...this.pending.values()]
    this.pending.clear()
    this.current?.terminate()
    this.current = null
    for (const call of calls) call.reject(reason)
  }
}

/** Latest-only requests that own their cancellation: `begin` aborts the previous
 * request's controller, and only the newest unaborted request is current.
 */
export class LatestRequestGate {
  private sequence = 0
  private active: {id: number; controller: AbortController} | undefined

  begin(): {readonly id: number; readonly controller: AbortController} {
    this.active?.controller.abort()
    const request = {id: ++this.sequence, controller: new AbortController()}
    this.active = request
    return request
  }

  isCurrent(request: {readonly id: number; readonly controller: AbortController}): boolean {
    return this.active === request && !request.controller.signal.aborted
  }

  /** Abort `request` (default: the active one) and forget it if it is active. */
  cancel(request = this.active): void {
    request?.controller.abort()
    if (this.active === request) this.active = undefined
  }
}
