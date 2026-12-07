/** A reply from the worker: `error` set means the request failed. */
export interface WorkerRpcReply<Response> {
  readonly id: number
  readonly data?: Response
  readonly error?: string
  /** A partial reply: passed to the call's `onProgress`, the call stays pending. */
  readonly progress?: unknown
}

/** A worker or a MessagePort (e.g. one end of a MessageChannel shared with a worker). */
export type RpcEndpoint = Pick<Worker, 'postMessage'> & {
  onmessage: ((event: MessageEvent) => void) | null
  onmessageerror?: ((event: MessageEvent) => void) | null
  onerror?: ((event: ErrorEvent) => void) | null
  terminate?(): void
  close?(): void
}

export interface WorkerRpcOptions<Request, Response> {
  /** Create the worker, or return null when workers are unavailable (see `worker`). */
  create(): RpcEndpoint | null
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
  /** Called after the endpoint was terminated or closed by `fail`. */
  terminated?(reason: unknown): void
}

export interface WorkerCallOptions {
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
  /** Error for an expired call (default a `TimeoutError` DOMException). */
  readonly timeoutError?: () => unknown
  /** Error for an aborted call (default the signal's reason). */
  readonly abortError?: () => unknown
  readonly transfer?: Transferable[]
  /** Partial replies (`{id, progress}`) for this call. */
  readonly onProgress?: (progress: unknown) => void
}

/** Request/response calls over one lazily created worker: ids, cancel messages on
 * abort or deadline, and a crash that fails every pending call and lets the next
 * call start a fresh worker.
 */
export class WorkerRpc<Request, Response> {
  private current: RpcEndpoint | null = null
  private sequence = 0
  private readonly pending = new Map<number, {resolve: (value: Response) => void; reject: (reason: unknown) => void; progress?: (progress: unknown) => void}>()

  constructor(private readonly options: WorkerRpcOptions<Request, Response>) {}

  /** The worker, created on first use; null when `create` returns null. */
  get worker(): RpcEndpoint | null {
    if (this.current) return this.current
    const worker = this.options.create()
    if (!worker) return null
    this.current = worker
    worker.onmessage = event => {
      const reply = this.options.decode ? this.options.decode(event.data) : event.data as WorkerRpcReply<Response>
      if (!reply) return
      const call = this.pending.get(reply.id)
      if (!call) return
      if ('progress' in reply && !('data' in reply) && !reply.error) { call.progress?.(reply.progress); return }
      this.pending.delete(reply.id)
      if (reply.error) call.reject(this.options.replyError?.(reply.error) ?? new Error(reply.error))
      else call.resolve(reply.data as Response)
    }
    // Assigning these on a MessagePort is harmless; a Worker reports crashes and bad messages.
    worker.onerror = event => this.fail(this.options.workerError?.(event) ?? new Error(event.message || 'Worker failed'))
    worker.onmessageerror = () => this.fail(new Error('Worker message could not be deserialized'))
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
      this.pending.set(id, {resolve: value => { cleanup(); resolve(value) }, reject: reason => { cleanup(); reject(reason) }, progress: options.onProgress})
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
    const endpoint = this.current
    this.current = null
    if (endpoint) {
      endpoint.onmessage = null
      if (endpoint.terminate) endpoint.terminate()
      else endpoint.close?.()
      this.options.terminated?.(reason)
    }
    for (const call of calls) call.reject(reason)
  }
}

/** Latest-only requests that own their cancellation: `begin` aborts the previous
 * request's controller, and only the newest unaborted request is current.
 */
export class LatestRequestGate {
  private sequence = 0
  private active: {id: number; controller: AbortController} | undefined

  /** Start the newest request. With `deferAbort` the previous request keeps running
   * until `abortPrevious()` is called, e.g. after the new request joined loads they share;
   * it is no longer current either way. */
  begin(options: {deferAbort?: boolean} = {}): {readonly id: number; readonly controller: AbortController; abortPrevious(): void} {
    const previous = this.active
    if (!options.deferAbort) previous?.controller.abort()
    const request = {id: ++this.sequence, controller: new AbortController(), abortPrevious: () => previous?.controller.abort()}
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

export interface WorkerRpcContext {
  readonly id: number
  /** Aborted when the page cancels this request (or the scope is disposed). */
  readonly signal: AbortSignal
  /** Send a partial reply. */
  progress(value: unknown, transfer?: Transferable[]): void
}

export interface ServeWorkerRpcOptions<Request> {
  /** Where requests arrive (default the worker global scope). */
  readonly scope?: Pick<RpcEndpoint, 'postMessage' | 'onmessage'>
  /** Read a request message; return undefined to ignore it (default `{id, cancel?, ...request}`). */
  readonly decode?: (message: unknown) => {id: number; cancel?: boolean; request?: Request} | undefined
  /** Transferables of a result. */
  readonly transfer?: (result: unknown) => Transferable[]
  /** Text of a failure reply (default the error's message). */
  readonly errorMessage?: (error: unknown) => string
}

/** The worker side of `WorkerRpc`: runs `handle` per request with a signal the page's
 * cancel message aborts, and replies `{id, data}` or `{id, error}`. A cancelled request
 * sends no reply. Returns a disposer that aborts every running request. */
export function serveWorkerRpc<Request, Response>(handle: (request: Request, context: WorkerRpcContext) => Promise<Response> | Response,
  options: ServeWorkerRpcOptions<Request> = {}): () => void {
  const scope = options.scope ?? (globalThis as unknown as Pick<RpcEndpoint, 'postMessage' | 'onmessage'>)
  const running = new Map<number, AbortController>()
  const decode = options.decode ?? ((message: unknown) => {
    if (!message || typeof message !== 'object' || typeof (message as {id?: unknown}).id !== 'number') return undefined
    const {id, cancel, ...request} = message as {id: number; cancel?: boolean}
    return {id, cancel, request: request as Request}
  })
  const errorMessage = options.errorMessage ?? ((error: unknown) => error instanceof Error ? error.message : String(error))
  scope.onmessage = async event => {
    const message = decode(event.data)
    if (!message) return
    const {id} = message
    if (message.cancel) { running.get(id)?.abort(new DOMException('Cancelled', 'AbortError')); running.delete(id); return }
    const controller = new AbortController()
    running.set(id, controller)
    const context: WorkerRpcContext = {id, signal: controller.signal, progress: (value, transfer = []) => {
      if (!controller.signal.aborted) scope.postMessage({id, progress: value}, transfer)
    }}
    try {
      const data = await handle(message.request as Request, context)
      if (!controller.signal.aborted) scope.postMessage({id, data}, options.transfer?.(data) ?? [])
    } catch (error) {
      if (!controller.signal.aborted) scope.postMessage({id, error: errorMessage(error) || 'Worker request failed'})
    } finally {
      if (running.get(id) === controller) running.delete(id)
    }
  }
  return () => {
    scope.onmessage = null
    for (const controller of running.values()) controller.abort(new DOMException('Disposed', 'AbortError'))
    running.clear()
  }
}
