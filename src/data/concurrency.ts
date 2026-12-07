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
  /** Reason given to the tasks' signal when a failure aborts them (default: the failure itself). */
  readonly abortReason?: (error: unknown) => unknown
}

/** Map with at most `limit` tasks in flight, keeping input order. The first
 * failure in time stops scheduling, is the rejection reason and, by default,
 * aborts the remaining tasks through the signal they receive.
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
    if (options.abortOnFailure ?? true) controller.abort(options.abortReason ? options.abortReason(error) : error)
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
    if (options.waitForRunning) {
      await Promise.allSettled(lanes)
      // Peers aborted by the failure reject too; report the failure that came first.
      if (failure) throw failure.error
    }
    await Promise.all(lanes)
    if (failure) throw failure.error
    return results
  } finally {
    signal?.removeEventListener('abort', forward)
  }
}

export interface Deadline {
  /** Aborts when the caller's signal aborts or the deadline passes. */
  readonly signal: AbortSignal
  /** Abort if the deadline has passed (timers can fire late), then throw if aborted. */
  check(): void
  /** Milliseconds left, never negative; Infinity once cleared. */
  remaining(): number
  /** Stop the timer and unlink the caller's signal; the deadline no longer fires. */
  clear(): void
  /** Start a fresh deadline of `timeoutMs` (default: the original) from now, e.g. after
   * a pause excluded from the budget; the caller's signal is linked again.
   */
  restart(timeoutMs?: number): void
}

/** A signal linked to `signal` that also aborts after `timeoutMs`, with a clock
 * recheck for late timers. The default reason is a `TimeoutError` DOMException.
 */
export function deadlineSignal(timeoutMs: number, options: {signal?: AbortSignal; reason?: () => unknown; controller?: AbortController} = {}): Deadline {
  const valid = (ms: number) => {
    if (!(ms >= 0) || (Number.isFinite(ms) && ms > 2_147_483_647)) throw new RangeError('Invalid deadline')
    return ms
  }
  valid(timeoutMs)
  const {signal} = options
  // An existing controller (e.g. one shared by later operations) is aborted in place.
  const controller = options.controller ?? new AbortController()
  const reason = options.reason ?? (() => new DOMException('Deadline exceeded', 'TimeoutError'))
  let deadline = Number.POSITIVE_INFINITY
  let timer: ReturnType<typeof setTimeout> | undefined
  const expire = () => { if (!controller.signal.aborted) controller.abort(reason()) }
  const follow = () => controller.abort(signal!.reason)
  const clear = () => {
    clearTimeout(timer)
    timer = undefined
    deadline = Number.POSITIVE_INFINITY
    signal?.removeEventListener('abort', follow)
  }
  const start = (ms: number) => {
    clear()
    deadline = performance.now() + ms
    if (signal?.aborted) follow()
    else signal?.addEventListener('abort', follow, {once: true})
    if (Number.isFinite(ms) && !controller.signal.aborted) timer = setTimeout(expire, ms)
  }
  start(timeoutMs)
  return {
    signal: controller.signal,
    check() {
      if (performance.now() >= deadline) expire()
      controller.signal.throwIfAborted()
    },
    remaining: () => Math.max(0, deadline - performance.now()),
    clear,
    restart: (ms = timeoutMs) => start(valid(ms)),
  }
}

/** Wrap `task` so overlapping calls join the run in progress instead of starting
 * another, e.g. a poll fired by both a timer and a focus event.
 */
export function singleFlight<T>(task: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | undefined
  return () => running ??= Promise.resolve().then(task).finally(() => { running = undefined })
}

export interface RetryOptions {
  /** Total attempts including the first (default 2). */
  readonly attempts?: number
  readonly signal?: AbortSignal
  /** Whether a thrown error may be retried (default: any error while `signal` is not aborted). */
  readonly retryIf?: (error: unknown, attempt: number) => boolean
  /** Wait before the next attempt, in ms (default 0). */
  readonly delayMs?: number | ((error: unknown, attempt: number) => number)
  /** Give every attempt its own deadline; its signal (linked to `signal`) is passed to `task`. */
  readonly attemptTimeoutMs?: number
  /** Reason for an expired attempt (default a TimeoutError DOMException). An expired attempt may be retried. */
  readonly timeoutError?: () => unknown
}

/** Run `task` until it resolves, retrying thrown errors; the last error is rethrown.
 * An aborted `signal` stops at once with its reason.
 */
export async function retry<T>(task: (attempt: number, signal?: AbortSignal) => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const {signal, attempts = 2} = options
  if (!Number.isSafeInteger(attempts) || attempts < 1) throw new RangeError('Invalid attempt count')
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted()
    const deadline = options.attemptTimeoutMs === undefined ? undefined
      : deadlineSignal(options.attemptTimeoutMs, {signal, reason: options.timeoutError})
    try {
      return await (deadline ? raceAbort(task(attempt, deadline.signal), deadline.signal) : task(attempt, signal))
    } catch (error) {
      signal?.throwIfAborted()
      if (attempt + 1 >= attempts || !(options.retryIf?.(error, attempt) ?? true)) throw error
      const wait = typeof options.delayMs === 'function' ? options.delayMs(error, attempt) : options.delayMs ?? 0
      if (wait > 0) await abortableDelay(wait, signal)
    } finally {
      deadline?.clear()
    }
  }
}

export interface WeightedAdmissionOptions<C extends string> {
  /** Grant order under contention, e.g. ['interactive', 'interactive', 'bulk'];
   * every class must appear at least once. A class with no waiter is skipped.
   */
  readonly schedule: readonly C[]
  /** Reject at once when this many callers already wait across all classes. */
  readonly maxWaiting?: number
  readonly queueFullError?: () => unknown
}

/** Slots shared by several request classes, each FIFO, granted in a weighted round robin. */
export class WeightedAdmission<C extends string> {
  private active = 0
  private cursor = 0
  private peak = 0
  private admittedCount = 0
  private rejectedCount = 0
  private readonly queues = new Map<C, Array<{signal?: AbortSignal; abort: () => void; grant: () => void; reject: (reason: unknown) => void}>>()
  readonly maxWaiting: number

  constructor(readonly limit: number, private readonly options: WeightedAdmissionOptions<C>) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Admission limit must be a positive integer')
    if (!options.schedule.length) throw new RangeError('Empty admission schedule')
    for (const name of options.schedule) if (!this.queues.has(name)) this.queues.set(name, [])
    this.maxWaiting = options.maxWaiting ?? Number.POSITIVE_INFINITY
    if (this.maxWaiting !== Number.POSITIVE_INFINITY && (!Number.isSafeInteger(this.maxWaiting) || this.maxWaiting < 0)) throw new RangeError('Invalid waiting limit')
  }

  get diagnostics(): {active: number; waiting: number; peakActive: number; admitted: number; rejected: number; waitingByClass: Record<C, number>} {
    const waitingByClass = {} as Record<C, number>
    for (const [name, queue] of this.queues) waitingByClass[name] = queue.length
    return {active: this.active, waiting: this.waiting(), peakActive: this.peak, admitted: this.admittedCount, rejected: this.rejectedCount, waitingByClass}
  }

  has(name: string): name is C {
    return this.queues.has(name as C)
  }

  acquire(name: C, signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    const queue = this.queues.get(name)
    if (!queue) return Promise.reject(new Error(`Unknown admission class ${String(name)}`))
    if (this.active >= this.limit && this.waiting() >= this.maxWaiting) {
      this.rejectedCount++
      return Promise.reject(this.options.queueFullError?.() ?? new Error('Admission queue is full'))
    }
    return new Promise((resolve, reject) => {
      const waiter = {signal, abort: () => {
        const index = queue.indexOf(waiter)
        if (index < 0) return
        queue.splice(index, 1)
        reject(signal!.reason)
      }, grant: () => resolve(this.lease()), reject}
      signal?.addEventListener('abort', waiter.abort, {once: true})
      queue.push(waiter)
      this.drain()
    })
  }

  private waiting(): number {
    let total = 0
    for (const queue of this.queues.values()) total += queue.length
    return total
  }

  private drain(): void {
    const schedule = this.options.schedule
    while (this.active < this.limit) {
      let next: {signal?: AbortSignal; abort: () => void; grant: () => void; reject: (reason: unknown) => void} | undefined
      for (let checked = 0; checked < schedule.length && !next; checked++) {
        next = this.queues.get(schedule[this.cursor])!.shift()
        this.cursor = (this.cursor + 1) % schedule.length
      }
      if (!next) return
      next.signal?.removeEventListener('abort', next.abort)
      if (next.signal?.aborted) { next.reject(next.signal.reason); continue }
      this.active++
      this.admittedCount++
      this.peak = Math.max(this.peak, this.active)
      next.grant()
    }
  }

  private lease(): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      this.active--
      this.drain()
    }
  }
}

/** One signal that aborts when any of `signals` (or `controller`, when given) aborts,
 * with that signal's reason. `unlink` detaches it from the inputs, e.g. when a child
 * request finished before its parent. */
export function linkSignals(signals: ReadonlyArray<AbortSignal | undefined>, controller = new AbortController()): {signal: AbortSignal; abort(reason?: unknown): void; unlink(): void} {
  const inputs = signals.filter((signal): signal is AbortSignal => signal !== undefined)
  const listeners: Array<[AbortSignal, () => void]> = []
  const unlink = () => { for (const [signal, listener] of listeners.splice(0)) signal.removeEventListener('abort', listener) }
  for (const input of inputs) {
    if (input.aborted) { controller.abort(input.reason); break }
    const listener = () => { unlink(); controller.abort(input.reason) }
    input.addEventListener('abort', listener, {once: true})
    listeners.push([input, listener])
  }
  if (controller.signal.aborted) unlink()
  return {signal: controller.signal, abort: reason => { unlink(); controller.abort(reason) }, unlink}
}

export interface Throttled<A extends readonly unknown[]> {
  (...args: A): void
  /** Run a pending call now. */
  flush(): void
  /** Drop a pending call. */
  cancel(): void
  readonly pending: boolean
}

/** Run `fn` at most once per `intervalMs`: the first call runs at once (unless
 * `leading` is false), later calls within the interval collapse into one trailing
 * call with the latest arguments. */
export function throttle<A extends readonly unknown[]>(fn: (...args: A) => void, intervalMs: number, options: {leading?: boolean} = {}): Throttled<A> {
  if (!(intervalMs >= 0)) throw new RangeError('Invalid throttle interval')
  const leading = options.leading ?? true
  let timer: ReturnType<typeof setTimeout> | undefined
  let queued: A | undefined
  let last = Number.NEGATIVE_INFINITY
  const run = (args: A) => { last = Date.now(); fn(...args) }
  const fire = () => {
    timer = undefined
    if (!queued) return
    const args = queued
    queued = undefined
    run(args)
  }
  const throttled = ((...args: A) => {
    const wait = last + intervalMs - Date.now()
    if (leading && wait <= 0 && timer === undefined) { run(args); return }
    queued = args
    if (timer === undefined) timer = setTimeout(fire, leading ? Math.max(0, wait) : intervalMs)
  }) as Throttled<A>
  throttled.flush = () => { if (timer !== undefined) clearTimeout(timer); fire() }
  throttled.cancel = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; queued = undefined }
  Object.defineProperty(throttled, 'pending', {get: () => queued !== undefined})
  return throttled
}

export interface Debounced<A extends readonly unknown[]> extends Throttled<A> {}

/** Run `fn` once calls have paused for `waitMs`, with the latest arguments; `maxWaitMs`
 * forces a run during a long burst. */
export function debounce<A extends readonly unknown[]>(fn: (...args: A) => void, waitMs: number, options: {maxWaitMs?: number} = {}): Debounced<A> {
  if (!(waitMs >= 0)) throw new RangeError('Invalid debounce wait')
  const maxWait = options.maxWaitMs
  if (maxWait !== undefined && !(maxWait >= waitMs)) throw new RangeError('maxWaitMs must be at least waitMs')
  let timer: ReturnType<typeof setTimeout> | undefined
  let queued: A | undefined
  let first = 0
  const fire = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    if (!queued) return
    const args = queued
    queued = undefined
    fn(...args)
  }
  const debounced = ((...args: A) => {
    const now = Date.now()
    if (!queued) first = now
    queued = args
    if (timer !== undefined) clearTimeout(timer)
    const wait = maxWait === undefined ? waitMs : Math.max(0, Math.min(waitMs, first + maxWait - now))
    timer = setTimeout(fire, wait)
  }) as Debounced<A>
  debounced.flush = fire
  debounced.cancel = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; queued = undefined }
  Object.defineProperty(debounced, 'pending', {get: () => queued !== undefined})
  return debounced
}

export interface FrameScheduleOptions {
  /** Frame source (default `requestAnimationFrame`, or a 16 ms timer where absent). */
  readonly request?: (callback: (time: number) => void) => unknown
  readonly cancel?: (handle: unknown) => void
}

/** Coalesce calls into one run per animation frame with the latest arguments,
 * e.g. pointer moves, camera publishes or a canvas redraw. */
export function frameCoalesce<A extends readonly unknown[]>(fn: (...args: A) => void, options: FrameScheduleOptions = {}): Throttled<A> {
  const raf = (globalThis as {requestAnimationFrame?: (cb: (time: number) => void) => number}).requestAnimationFrame
  const request = options.request ?? (raf ? (cb: (time: number) => void) => raf(cb)
    : (cb: (time: number) => void) => setTimeout(() => cb(Date.now()), 16))
  const cancel = options.cancel ?? (raf ? (handle: unknown) => (globalThis as unknown as {cancelAnimationFrame(h: number): void}).cancelAnimationFrame(handle as number)
    : (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  let handle: unknown
  let scheduled = false
  let queued: A | undefined
  const fire = () => {
    scheduled = false
    if (!queued) return
    const args = queued
    queued = undefined
    fn(...args)
  }
  const coalesced = ((...args: A) => {
    queued = args
    if (!scheduled) { scheduled = true; handle = request(fire) }
  }) as Throttled<A>
  coalesced.flush = () => { if (scheduled) cancel(handle); fire() }
  coalesced.cancel = () => { if (scheduled) cancel(handle); scheduled = false; queued = undefined }
  Object.defineProperty(coalesced, 'pending', {get: () => queued !== undefined})
  return coalesced
}

export interface FrameLoop {
  stop(): void
  readonly running: boolean
}

/** Call `tick(elapsedMs, now)` every animation frame until it returns false or `stop()`;
 * `elapsedMs` is the time since the previous frame (0 on the first). */
export function frameLoop(tick: (elapsedMs: number, now: number) => boolean | void, options: FrameScheduleOptions & {readonly signal?: AbortSignal} = {}): FrameLoop {
  const raf = (globalThis as {requestAnimationFrame?: (cb: (time: number) => void) => number}).requestAnimationFrame
  const request = options.request ?? (raf ? (cb: (time: number) => void) => raf(cb)
    : (cb: (time: number) => void) => setTimeout(() => cb(Date.now()), 16))
  const cancel = options.cancel ?? (raf ? (handle: unknown) => (globalThis as unknown as {cancelAnimationFrame(h: number): void}).cancelAnimationFrame(handle as number)
    : (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  let running = true
  let previous: number | undefined
  let handle: unknown
  const stop = () => {
    if (!running) return
    running = false
    cancel(handle)
    options.signal?.removeEventListener('abort', stop)
  }
  const frame = (now: number) => {
    if (!running) return
    const elapsed = previous === undefined ? 0 : now - previous
    previous = now
    let next: boolean | void
    try { next = tick(elapsed, now) } catch (error) { stop(); throw error }
    if (next === false) stop()
    else if (running) handle = request(frame)
  }
  if (options.signal?.aborted) running = false
  else {
    options.signal?.addEventListener('abort', stop, {once: true})
    handle = request(frame)
  }
  return {stop, get running() { return running }}
}

export interface PollOptions {
  /** Run once at start (default true). */
  readonly immediate?: boolean
  /** Skip timer runs while `document.hidden`, and refresh when the page becomes visible (default false). */
  readonly whenVisible?: boolean
  /** Extra events that refresh at once, e.g. `[[window, 'focus']]`. */
  readonly refreshOn?: ReadonlyArray<readonly [EventTarget, string]>
  /** Stops polling when aborted; also passed (linked) to every run. */
  readonly signal?: AbortSignal
  /** Called with a run's error; polling continues (default: ignored). */
  readonly onError?: (error: unknown) => void
}

export interface Poller {
  /** Run now (joining a run in progress) and restart the interval. */
  refresh(): Promise<void>
  stop(): void
  readonly stopped: boolean
}

/** Run `task` every `intervalMs`; overlapping triggers join the run in progress.
 * `stop` aborts a running task. */
export function poll(task: (signal: AbortSignal) => Promise<void> | void, intervalMs: number, options: PollOptions = {}): Poller {
  if (!(intervalMs > 0)) throw new RangeError('Invalid poll interval')
  const controller = new AbortController()
  const link = linkSignals([options.signal], controller)
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | undefined
  const doc = (globalThis as {document?: {hidden?: boolean} & EventTarget}).document
  const hidden = () => options.whenVisible === true && doc?.hidden === true
  const listeners: Array<readonly [EventTarget, string, () => void]> = []
  const schedule = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = link.signal.aborted ? undefined : setTimeout(() => { timer = undefined; if (hidden()) schedule(); else void refresh() }, intervalMs)
  }
  const refresh = (): Promise<void> => {
    if (link.signal.aborted) return Promise.resolve()
    schedule()
    return running ??= Promise.resolve()
      .then(() => task(link.signal))
      .catch(error => { if (!link.signal.aborted) options.onError?.(error) })
      .finally(() => { running = undefined })
  }
  const stop = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    for (const [target, type, listener] of listeners.splice(0)) target.removeEventListener(type, listener)
    link.abort(new DOMException('Polling stopped', 'AbortError'))
  }
  link.signal.addEventListener('abort', stop, {once: true})
  const on = (target: EventTarget, type: string, listener: () => void) => { target.addEventListener(type, listener); listeners.push([target, type, listener]) }
  for (const [target, type] of options.refreshOn ?? []) on(target, type, () => { void refresh() })
  if (options.whenVisible && doc) on(doc, 'visibilitychange', () => { if (!hidden()) void refresh() })
  if (link.signal.aborted) stop()
  else if (options.immediate ?? true) void refresh()
  else schedule()
  return {refresh, stop, get stopped() { return link.signal.aborted }}
}

/** Admission against several limits at once (e.g. bytes, rows and requests):
 * a caller waits FIFO until its whole demand fits every limit. A demand larger
 * than a limit is admitted alone once nothing else is active. */
export class VectorAdmission<D extends string> {
  private readonly used = {} as Record<D, number>
  private activeCount = 0
  private readonly queue: Array<{demand: Partial<Record<D, number>>; signal?: AbortSignal; abort: () => void; grant: () => void}> = []

  constructor(readonly limits: Readonly<Record<D, number>>) {
    for (const name of Object.keys(limits) as D[]) {
      if (!(limits[name] > 0)) throw new RangeError(`Invalid limit for ${name}`)
      this.used[name] = 0
    }
  }

  get diagnostics(): {active: number; waiting: number; used: Readonly<Record<D, number>>} {
    return {active: this.activeCount, waiting: this.queue.length, used: {...this.used}}
  }

  private fits(demand: Partial<Record<D, number>>): boolean {
    if (this.activeCount === 0) return true
    return (Object.keys(demand) as D[]).every(name => this.used[name] + (demand[name] ?? 0) <= this.limits[name])
  }

  acquire(demand: Partial<Record<D, number>>, signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    for (const name of Object.keys(demand) as D[]) {
      if (!(name in this.limits)) return Promise.reject(new Error(`Unknown admission dimension ${name}`))
      const value = demand[name]!
      if (!Number.isFinite(value) || value < 0) return Promise.reject(new RangeError(`Invalid demand for ${name}`))
    }
    return new Promise((resolve, reject) => {
      const waiter = {demand, signal, abort: () => {
        const index = this.queue.indexOf(waiter)
        if (index < 0) return
        this.queue.splice(index, 1)
        reject(signal!.reason)
        this.drain()
      }, grant: () => resolve(this.lease(demand))}
      signal?.addEventListener('abort', waiter.abort, {once: true})
      this.queue.push(waiter)
      this.drain()
    })
  }

  private drain(): void {
    while (this.queue.length && this.fits(this.queue[0].demand)) {
      const next = this.queue.shift()!
      next.signal?.removeEventListener('abort', next.abort)
      for (const name of Object.keys(next.demand) as D[]) this.used[name] += next.demand[name] ?? 0
      this.activeCount++
      next.grant()
    }
  }

  private lease(demand: Partial<Record<D, number>>): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      for (const name of Object.keys(demand) as D[]) this.used[name] -= demand[name] ?? 0
      this.activeCount--
      this.drain()
    }
  }
}
