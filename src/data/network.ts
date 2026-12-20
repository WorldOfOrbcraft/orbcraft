import {abortableDelay, deadlineSignal, raceAbort} from './concurrency'
import type {FetchRequest} from './stream'
import {fetchWithRetry, type FetchRetryEvent} from './verified'

/**
 * Network robustness for streamed data: exponential backoff with jitter, a status store a UI can show (and React can
 * read with `useSyncExternalStore`), waiting for the browser to come back online, and abort on page navigation.
 */

export interface BackoffOptions {
  /** Delay after the first failure (default 250 ms). */
  readonly baseMs?: number
  /** Growth per further failure (default 2). */
  readonly factor?: number
  /** Cap (default 15 s). */
  readonly maxMs?: number
  /**
   * `full` (default): uniform in [0, d]; `equal`: d/2 + uniform in [0, d/2]; `none`: d. Jitter spreads the retries of
   * many clients that failed together (AWS Architecture Blog, "Exponential Backoff and Jitter", 2015).
   */
  readonly jitter?: 'full' | 'equal' | 'none'
  /** Uniform random source in [0, 1) (default Math.random); pass a seeded one for reproducible tests. */
  readonly random?: () => number
}

/** Delay before retry number `attempt + 1`, where `attempt` counts failures from 0. */
export function backoffDelay(attempt: number, options: BackoffOptions = {}): number {
  const {baseMs = 250, factor = 2, maxMs = 15_000, jitter = 'full', random = Math.random} = options
  if (!(attempt >= 0) || !(baseMs >= 0) || !(factor >= 1) || !(maxMs >= 0)) throw new RangeError('Invalid backoff options')
  const delay = Math.min(maxMs, baseMs * factor ** attempt)
  return jitter === 'none' ? delay : jitter === 'equal' ? delay / 2 + random() * delay / 2 : random() * delay
}

/** What the loading indicator of a map says. */
export type NetworkState = 'idle' | 'loading' | 'retrying' | 'degraded' | 'offline'

export interface NetworkError {
  readonly label?: string
  readonly message: string
  readonly status?: number
  /** Milliseconds since the epoch (`now` of the store). */
  readonly at: number
}

export interface NetworkSnapshot {
  /**
   * `offline` while the platform reports no connection; `degraded` after `degradedAfter` failures in a row with no
   * success since; `retrying` while a request waits to try again; `loading` while requests run or wait in a queue.
   */
  readonly state: NetworkState
  readonly online: boolean
  readonly active: number
  /** Requests waiting in queues that report here (see `setQueued`). */
  readonly queued: number
  readonly retrying: number
  readonly completed: number
  readonly failed: number
  readonly aborted: number
  readonly retries: number
  /** Body bytes of completed requests. */
  readonly bytes: number
  readonly consecutiveFailures: number
  readonly lastError?: NetworkError
  readonly lastSuccessAt?: number
}

export interface NetworkStatusOptions {
  /** Failures in a row that make the state `degraded` (default 3). */
  readonly degradedAfter?: number
  readonly now?: () => number
  /** Initial online flag (default `navigator.onLine`, else true). */
  readonly online?: boolean
}

/** One request as the status store sees it. Each method after the first final one is ignored. */
export interface NetworkRequestHandle {
  retry(event: {delayMs: number; status?: number; error?: unknown}): void
  /** The retry wait is over and the request runs again. */
  resume(): void
  done(bytes?: number): void
  fail(error: unknown, status?: number): void
  abort(): void
}

/**
 * Counts of the requests that report to it, and a derived state. `subscribe` and `getSnapshot` follow the
 * external-store contract: the snapshot keeps its identity until something changes, and listeners are told once per
 * microtask however many requests changed.
 */
export class NetworkStatus {
  private readonly listeners = new Set<() => void>()
  private readonly degradedAfter: number
  private readonly now: () => number
  private counts = {active: 0, queued: 0, retrying: 0, completed: 0, failed: 0, aborted: 0, retries: 0, bytes: 0, consecutiveFailures: 0}
  private online: boolean
  private lastError: NetworkError | undefined
  private lastSuccessAt: number | undefined
  private current: NetworkSnapshot | undefined
  private notifying = false
  private readonly queues = new Map<object, number>()

  constructor(options: NetworkStatusOptions = {}) {
    this.degradedAfter = options.degradedAfter ?? 3
    this.now = options.now ?? Date.now
    this.online = options.online ?? (typeof navigator === 'object' && typeof navigator?.onLine === 'boolean' ? navigator.onLine : true)
    if (!Number.isSafeInteger(this.degradedAfter) || this.degradedAfter < 1) throw new RangeError('degradedAfter must be a positive integer')
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {this.listeners.delete(listener)}
  }

  readonly getSnapshot = (): NetworkSnapshot => {
    if (!this.current) {
      const c = this.counts
      const state: NetworkState = !this.online ? 'offline' : c.consecutiveFailures >= this.degradedAfter ? 'degraded'
        : c.retrying ? 'retrying' : c.active || c.queued ? 'loading' : 'idle'
      this.current = Object.freeze({state, online: this.online, ...c, lastError: this.lastError, lastSuccessAt: this.lastSuccessAt})
    }
    return this.current
  }

  get snapshot(): NetworkSnapshot {return this.getSnapshot()}

  private changed() {
    this.current = undefined
    if (this.notifying || !this.listeners.size) return
    this.notifying = true
    queueMicrotask(() => {
      this.notifying = false
      for (const listener of [...this.listeners]) listener()
    })
  }

  setOnline(online: boolean): void {
    if (this.online === online) return
    this.online = online
    this.changed()
  }

  /** Report how many requests a queue holds; each queue (any object) reports its own count. */
  setQueued(queue: object, count: number): void {
    if ((this.queues.get(queue) ?? 0) === count) return
    if (count) this.queues.set(queue, count)
    else this.queues.delete(queue)
    let total = 0
    for (const value of this.queues.values()) total += value
    this.counts.queued = total
    this.changed()
  }

  /** Start tracking one request. */
  begin(label?: string): NetworkRequestHandle {
    const c = this.counts
    c.active++
    this.changed()
    let waiting = false, settled = false
    const finish = () => {
      if (settled) return false
      settled = true
      c.active--
      if (waiting) {c.retrying--; waiting = false}
      return true
    }
    return {
      retry: ({delayMs, status, error}) => {
        if (settled) return
        c.retries++
        if (!waiting) {c.retrying++; waiting = true}
        this.lastError = {label, message: describe(error, status, delayMs), status, at: this.now()}
        this.changed()
      },
      resume: () => {
        if (settled || !waiting) return
        waiting = false
        c.retrying--
        this.changed()
      },
      done: bytes => {
        if (!finish()) return
        c.completed++
        c.bytes += bytes ?? 0
        c.consecutiveFailures = 0
        this.lastSuccessAt = this.now()
        this.changed()
      },
      fail: (error, status) => {
        if (!finish()) return
        c.failed++
        c.consecutiveFailures++
        this.lastError = {label, message: describe(error, status), status, at: this.now()}
        this.changed()
      },
      abort: () => {
        if (!finish()) return
        c.aborted++
        this.changed()
      },
    }
  }

  /** Clear the failure streak and the last error (e.g. after the user pressed "retry"). */
  resetErrors(): void {
    this.counts.consecutiveFailures = 0
    this.lastError = undefined
    this.changed()
  }
}

function describe(error: unknown, status?: number, delayMs?: number): string {
  const base = status !== undefined ? `HTTP ${status}` : error instanceof Error ? error.message || error.name : String(error ?? 'error')
  return delayMs === undefined ? base : `${base}; retrying in ${Math.round(delayMs)} ms`
}

/** Follow the platform's online and offline events into `status`; returns the function that stops. A no-op outside browsers. */
export function watchOnline(status: NetworkStatus, target: EventTarget | undefined = typeof window === 'object' ? window : undefined): () => void {
  if (!target?.addEventListener) return () => {}
  const online = () => status.setOnline(true), offline = () => status.setOnline(false)
  target.addEventListener('online', online)
  target.addEventListener('offline', offline)
  if (typeof navigator === 'object' && typeof navigator?.onLine === 'boolean') status.setOnline(navigator.onLine)
  return () => {target.removeEventListener('online', online); target.removeEventListener('offline', offline)}
}

/** Resolves once `status` reports online (at once when it already does); rejects when `signal` aborts. */
export function waitUntilOnline(status: NetworkStatus, signal?: AbortSignal): Promise<void> {
  if (status.snapshot.online) return Promise.resolve()
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const stop = status.subscribe(() => {if (status.snapshot.online) {cleanup(); resolve()}})
    const abort = () => {cleanup(); reject(signal!.reason)}
    const cleanup = () => {stop(); signal?.removeEventListener('abort', abort)}
    signal?.addEventListener('abort', abort, {once: true})
  })
}

export interface NavigationSignalOptions {
  /** Where `pagehide` fires (default `window`). */
  readonly target?: EventTarget
  /** Also abort on same-document navigations of the Navigation API (route changes of a single-page app). Default true. */
  readonly sameDocument?: boolean
}

export interface NavigationSignal {
  readonly signal: AbortSignal
  abort(reason?: unknown): void
  /** Stop listening, without aborting. */
  dispose(): void
}

/**
 * A signal aborted when the page navigates away (`pagehide`) or, where the Navigation API exists, when the app
 * navigates. Pass it to queues and fetches of the view being left so their requests stop at once.
 * Outside browsers it aborts only when `abort` is called.
 */
export function navigationSignal(options: NavigationSignalOptions = {}): NavigationSignal {
  const controller = new AbortController()
  const target = options.target ?? (typeof window === 'object' ? window : undefined)
  const navigation = (globalThis as {navigation?: EventTarget}).navigation
  const reason = () => new DOMException('Navigated away', 'AbortError')
  const onHide = () => controller.abort(reason())
  const onNavigate = (event: Event) => {
    const destination = (event as Event & {hashChange?: boolean; downloadRequest?: string | null})
    if (destination.hashChange || destination.downloadRequest) return
    controller.abort(reason())
  }
  target?.addEventListener?.('pagehide', onHide)
  if (options.sameDocument !== false) navigation?.addEventListener?.('navigate', onNavigate)
  const dispose = () => {
    target?.removeEventListener?.('pagehide', onHide)
    navigation?.removeEventListener?.('navigate', onNavigate)
  }
  controller.signal.addEventListener('abort', dispose, {once: true})
  return {signal: controller.signal, abort: (why = reason()) => controller.abort(why), dispose}
}

/** A non-success HTTP status, kept on the error so callers can tell 404 from 503. */
export class HttpStatusError extends Error {
  override readonly name = 'HttpStatusError'
  constructor(readonly status: number, readonly url: string) {super(`Request for ${url} failed (${status})`)}
}

export interface ResilientFetchOptions {
  readonly signal?: AbortSignal
  readonly fetch?: FetchRequest
  /** Total attempts including the first (default 4). */
  readonly attempts?: number
  readonly backoff?: BackoffOptions
  /** Report to this store, and wait for it to be online before each retry. */
  readonly status?: NetworkStatus
  /** Name shown in `lastError` (default the URL). */
  readonly label?: string
  /** Abort an attempt whose response headers have not arrived after this long (it may be retried). Default none. */
  readonly attemptTimeoutMs?: number
  /** Statuses worth another attempt (default 408, 429 and 5xx). */
  readonly retryStatus?: (status: number) => boolean
  /** Cap for a server's `Retry-After` (default 30 s). */
  readonly maxRetryAfterMs?: number
}

/**
 * `fetchWithRetry` with exponential backoff and jitter, honouring `Retry-After`, waiting for the browser to be online
 * again before a retry, and reporting to a `NetworkStatus`. Resolves with the final response, successful or not; the
 * status store counts it complete only once `fetchBytesResilient` (or the caller) has read the body.
 */
export async function resilientFetch(input: string | URL, init: Omit<RequestInit, 'signal'> = {}, options: ResilientFetchOptions = {},
  handle?: NetworkRequestHandle): Promise<Response> {
  const {status, signal} = options
  const base = options.fetch ?? fetch
  const timeout = options.attemptTimeoutMs
  const fetcher: FetchRequest = timeout === undefined ? base : (request, requestInit) => {
    const deadline = deadlineSignal(timeout, {signal: requestInit?.signal ?? undefined})
    return raceAbort(base(request, {...requestInit, signal: deadline.signal}), deadline.signal).finally(() => deadline.clear())
  }
  return fetchWithRetry(input, init, {
    signal, fetch: fetcher, attempts: options.attempts ?? 4,
    delayMs: attempt => backoffDelay(attempt, options.backoff),
    retryStatus: options.retryStatus, maxRetryAfterMs: options.maxRetryAfterMs,
    onRetry: (event: FetchRetryEvent) => handle?.retry(event),
    wait: async (milliseconds, waitSignal) => {
      if (milliseconds > 0) await abortableDelay(milliseconds, waitSignal)
      if (status) await waitUntilOnline(status, waitSignal)
      handle?.resume()
    },
  })
}

export interface FetchBytesResilientOptions extends ResilientFetchOptions {
  readonly init?: Omit<RequestInit, 'signal'>
  /** Statuses that mean "no such resource" and resolve to null instead of failing (default 404 and 410; 204 too). */
  readonly missing?: readonly number[]
}

/** The body of a successful response, null for a missing resource, or an `HttpStatusError`; reported to `status`. */
export async function fetchBytesResilient(url: string, options: FetchBytesResilientOptions = {}): Promise<Uint8Array | null> {
  const handle = options.status?.begin(options.label ?? url)
  try {
    const response = await resilientFetch(url, options.init, options, handle)
    if ((options.missing ?? [404, 410]).includes(response.status) || response.status === 204) {
      await response.body?.cancel().catch(() => undefined)
      handle?.done(0)
      return null
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      throw new HttpStatusError(response.status, url)
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    handle?.done(bytes.byteLength)
    return bytes
  } catch (error) {
    if (options.signal?.aborted) handle?.abort()
    else handle?.fail(error, error instanceof HttpStatusError ? error.status : undefined)
    throw error
  }
}
