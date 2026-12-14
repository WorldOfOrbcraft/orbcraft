// Order statistics and blocking time (0.23.0, audit group 17): the one implementation for ./perf/steps,
// orbcraft-phone-perf, tools/perf and the test fixtures. Before, tools/perf carried thirteen medians and the tests five,
// some taking the upper of the two middle values (`n >> 1`) and some the lower (`(n - 1) >> 1`). The library's rule is
// the nearest rank, the lower middle for an even count, as orbcraft-phone-perf has always reported.

const finite = (values: Iterable<number | null | undefined>): number[] => {
  const out: number[] = []
  for (const value of values) if (typeof value === 'number' && Number.isFinite(value)) out.push(value)
  return out
}

/** The value below which `q` of the values lie (nearest rank: index `ceil(q·n) − 1`); null without values.
 * Values that are not finite numbers (null, NaN) are left out. The input is not reordered.
 */
export function quantile(values: Iterable<number | null | undefined>, q: number): number | null {
  const sorted = finite(values)
  if (!sorted.length) return null
  sorted.sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]
}

/** The middle value, the lower of the two middle ones for an even count (`quantile(values, 0.5)`); null without values. */
export function median(values: Iterable<number | null | undefined>): number | null {
  return quantile(values, 0.5)
}

/** Order statistics of a list of milliseconds, rounded to 0.1 ms. */
export interface Spread {p50: number; p95: number; max: number}
/** p50, p95 and max of the values rounded to 0.1 ms; null without values. */
export function spread(values: Iterable<number | null | undefined>): Spread | null {
  const list = finite(values)
  if (!list.length) return null
  list.sort((a, b) => a - b)
  const at = (q: number) => list[Math.min(list.length - 1, Math.max(0, Math.ceil(q * list.length) - 1))]
  const round = (value: number) => Math.round(value * 10) / 10
  return {p50: round(at(0.5)), p95: round(at(0.95)), max: round(list[list.length - 1])}
}

export interface BlockingTimeOptions {
  /** Only the part of each task after this time counts (Lighthouse TBT counts from first contentful paint). */
  from?: number
  /** A task blocks for what it runs beyond this, milliseconds; default 50. */
  threshold?: number
}
/** Total blocking time: Σ max(0, duration − 50) over long tasks given as durations or `[start, duration]` pairs. */
export function blockingTime(tasks: Iterable<number | readonly [number, number]>, options: BlockingTimeOptions = {}): number {
  const threshold = options.threshold ?? 50, from = options.from ?? -Infinity
  let total = 0
  for (const task of tasks) {
    let duration: number
    if (typeof task === 'number') duration = task
    else {const start = Math.max(task[0], from); duration = task[0] + task[1] - start}
    if (duration > threshold) total += duration - threshold
  }
  return total
}
