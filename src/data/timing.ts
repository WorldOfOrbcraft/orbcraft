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
