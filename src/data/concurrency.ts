/** Reject when `signal` aborts without cancelling the shared operation itself. */
export function raceAbort<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return operation
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, {once: true})
    operation.then(value => { signal.removeEventListener('abort', abort); resolve(value) },
      error => { signal.removeEventListener('abort', abort); reject(error) })
  })
}

export function abortableDelay(milliseconds: number, signal?: AbortSignal): Promise<void> {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return Promise.reject(new RangeError('Invalid delay'))
  if (signal?.aborted) return Promise.reject(signal.reason)
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal!.reason) }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve() }, milliseconds)
    signal?.addEventListener('abort', abort, {once: true})
  })
}

export interface Lazy<T> {
  /** Start the load, or join the one in flight or settled successfully. */
  (): Promise<T>
  /** Forget the stored result so the next call loads again. */
  reset(): void
  /** The load in flight or settled successfully, without starting one. */
  peek(): Promise<T> | undefined
}

/** Load once and share the promise; a rejected load is forgotten so the next call retries. */
export function lazyOnce<T>(load: () => Promise<T>): Lazy<T> {
  let promise: Promise<T> | undefined
  const get = (() => {
    if (promise) return promise
    const current: Promise<T> = Promise.resolve().then(load)
    promise = current
    current.catch(() => { if (promise === current) promise = undefined })
    return current
  }) as Lazy<T>
  get.reset = () => { promise = undefined }
  get.peek = () => promise
  return get
}

export interface SharedFlight<T> {
  /** The shared load, also after it settled while other holders still use its result. */
  readonly promise: Promise<T>
  /** Leave the flight; idempotent. The last holder to leave aborts an unsettled load. */
  release(): void
}

/** One load per key, held by reference-counted callers. The load is aborted when
 * every holder leaves before it settles, and its cleanups (e.g. an admission lease
 * registered with `onDone`) run only once it has settled and every holder has left,
 * so a slot covers both the transfer and each holder's work on the result.
 * Holders that join while others still hold a settled flight share its outcome.
 */
export class SharedFlights<K, T> {
  private readonly flights = new Map<K, {promise: Promise<T>; controller: AbortController; holders: number; settled: boolean; cleanups: Array<() => void>}>()

  /** Keys with a flight in progress or still held. */
  get size(): number {
    return this.flights.size
  }

  has(key: K): boolean {
    return this.flights.has(key)
  }

  join(key: K, load: (signal: AbortSignal, onDone: (cleanup: () => void) => void) => Promise<T>, signal?: AbortSignal): SharedFlight<T> {
    signal?.throwIfAborted()
    let flight = this.flights.get(key)
    if (!flight) {
      const controller = new AbortController()
      const created = {controller, holders: 0, settled: false, cleanups: [] as Array<() => void>, promise: undefined as unknown as Promise<T>}
      const finish = () => {
        if (this.flights.get(key) === created) this.flights.delete(key)
        for (const cleanup of created.cleanups.splice(0)) cleanup()
      }
      created.promise = Promise.resolve().then(() => load(controller.signal, cleanup => {
        if (created.settled && !created.holders) cleanup()
        else created.cleanups.push(cleanup)
      })).finally(() => {
        created.settled = true
        if (!created.holders) finish()
      })
      // The holders observe the outcome; the stored promise must not report an unhandled rejection.
      created.promise.catch(() => undefined)
      flight = created
      this.flights.set(key, flight)
    }
    const entry = flight
    entry.holders++
    let released = false
    return {promise: entry.promise, release: () => {
      if (released) return
      released = true
      if (--entry.holders) return
      if (this.flights.get(key) === entry) this.flights.delete(key)
      if (!entry.settled) entry.controller.abort()
      else for (const cleanup of entry.cleanups.splice(0)) cleanup()
    }}
  }
}

export interface AdmissionDiagnostics {
  readonly active: number
  readonly waiting: number
}

export interface AdmissionOptions {
  /** Reject at once when this many callers already wait. */
  readonly maxWaiting?: number
  /** Errors for a full queue and an expired wait, to keep an application's own messages. */
  readonly queueFullError?: () => unknown
  readonly timeoutError?: () => unknown
}

/** First-in-first-out slots. A waiter that aborts leaves the queue; a release
 * is idempotent, so a lease can be handed to `readStreamArtifact({acquire})`.
 */
export class Admission {
  private active = 0
  private readonly waiters: Array<{grant: () => boolean}> = []
  readonly maxWaiting: number

  private readonly queueFullError: () => unknown
  private readonly timeoutError: () => unknown

  constructor(readonly limit: number, options: AdmissionOptions = {}) {
    this.queueFullError = options.queueFullError ?? (() => new Error('Admission queue is full'))
    this.timeoutError = options.timeoutError ?? (() => new DOMException('Admission wait exceeded its deadline', 'TimeoutError'))
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Admission limit must be a positive integer')
    this.maxWaiting = options.maxWaiting ?? Number.POSITIVE_INFINITY
    if (this.maxWaiting !== Number.POSITIVE_INFINITY && (!Number.isSafeInteger(this.maxWaiting) || this.maxWaiting < 0)) throw new RangeError('Invalid waiting limit')
  }

  get diagnostics(): AdmissionDiagnostics {
    return {active: this.active, waiting: this.waiters.length}
  }

  acquire(signal?: AbortSignal, timeoutMs?: number): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    if (this.active < this.limit && !this.waiters.length) {
      this.active++
      return Promise.resolve(this.lease())
    }
    if (this.waiters.length >= this.maxWaiting) return Promise.reject(this.queueFullError())
    const deadline = timeoutMs === undefined ? Number.POSITIVE_INFINITY : performance.now() + timeoutMs
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const expired = this.timeoutError
      const leave = (reason: unknown) => {
        const index = this.waiters.indexOf(waiter)
        if (index < 0) return
        this.waiters.splice(index, 1)
        cleanup()
        reject(reason)
      }
      const abort = () => leave(signal!.reason)
      const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort) }
      // A late timer must not let an expired waiter take a slot: recheck at grant time.
      const waiter = {grant: () => {
        cleanup()
        if (performance.now() >= deadline) { reject(expired()); return false }
        this.active++
        resolve(this.lease())
        return true
      }}
      this.waiters.push(waiter)
      signal?.addEventListener('abort', abort, {once: true})
      if (timeoutMs !== undefined) timer = setTimeout(() => leave(expired()), timeoutMs)
    })
  }

  /** Run `task` inside one slot and release it however the task settles. */
  async run<T>(task: (signal?: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const release = await this.acquire(signal)
    try { return await task(signal) } finally { release() }
  }

  private lease(): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      this.active--
      for (let waiter = this.waiters.shift(); waiter && !waiter.grant(); waiter = this.waiters.shift());
    }
  }
}

export interface MapBoundedOptions {
  /** Wait for tasks already running to settle before rejecting with the first failure. */
  readonly waitForRunning?: boolean
  /** Abort the signal running tasks receive when one fails (default true). */
  readonly abortOnFailure?: boolean
  /** Awaited before each task after the first in a lane, e.g. to yield to input events. */
  readonly between?: () => Promise<void>
}

/** Map with at most `limit` tasks in flight, keeping input order. The first
 * failure stops scheduling and, by default, aborts the remaining tasks through
 * the signal they receive.
 */
export async function mapBounded<T, R>(items: readonly T[], limit: number,
  task: (item: T, index: number, signal: AbortSignal) => Promise<R>, signal?: AbortSignal, options: MapBoundedOptions = {}): Promise<R[]> {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Concurrency limit must be a positive integer')
  signal?.throwIfAborted()
  const controller = new AbortController()
  const forward = () => controller.abort(signal!.reason)
  signal?.addEventListener('abort', forward, {once: true})
  const results = new Array<R>(items.length)
  let next = 0
  let failure: {error: unknown} | undefined
  const fail = (error: unknown) => {
    failure ??= {error}
    if (options.abortOnFailure ?? true) controller.abort(error)
  }
  try {
    const lanes = Array.from({length: Math.min(limit, items.length)}, async () => {
      let first = true
      while (next < items.length && !failure) {
        controller.signal.throwIfAborted()
        if (!first && options.between) await options.between()
        first = false
        if (failure) return
        const index = next++
        try { results[index] = await task(items[index], index, controller.signal) }
        catch (error) { fail(error); throw error }
      }
    })
    if (options.waitForRunning) await Promise.allSettled(lanes)
    await Promise.all(lanes)
    if (failure) throw failure.error
    return results
  } finally {
    signal?.removeEventListener('abort', forward)
  }
}
