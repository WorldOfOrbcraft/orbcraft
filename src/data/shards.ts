import {sha256Hex} from './verified'

/** Hex of the first `bytes` bytes of SHA-256(UTF-8 id): the shard route of a content-addressed index. */
export async function hashShardPrefix(id: string, bytes = 1): Promise<string> {
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > 32) throw new RangeError('Invalid shard prefix length')
  return (await sha256Hex(id)).slice(0, bytes * 2)
}

/** Route a search text to a fixed-length prefix shard. */
export function prefixShardKey(text: string, length = 2, pad = '_'): string {
  if (!Number.isSafeInteger(length) || length < 1) throw new RangeError('Invalid prefix length')
  return text.slice(0, length).padEnd(length, pad)
}

/** Plain UTF-16 code-unit order, the same order JavaScript's default sort uses. */
export const compareCodeUnits = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0

export interface RangeShard {
  readonly min: string
  readonly max: string
}

/** Find the shard whose inclusive [min, max] range holds `key`. Shards must be
 * sorted, valid and non-overlapping under `compare`; otherwise this throws, so a
 * malformed index fails loudly instead of returning a wrong record.
 */
export function findRangeShard<S>(shards: readonly S[], key: string, range: (shard: S) => RangeShard | null,
  compare: (left: string, right: string) => number = compareCodeUnits): S | null {
  let previous: string | null = null
  let found: S | null = null
  for (const shard of shards) {
    const bounds = range(shard)
    if (!bounds || compare(bounds.min, bounds.max) > 0 || (previous !== null && compare(previous, bounds.min) >= 0)) {
      throw new Error('Shard ranges are absent, invalid or overlapping')
    }
    previous = bounds.max
    if (found === null && compare(bounds.min, key) <= 0 && compare(bounds.max, key) >= 0) found = shard
  }
  return found
}

/** Index of the entry nearest to `value` in sorted `keys` (ascending unless
 * `descending`); a tie goes to the earlier index.
 */
export function nearestIndex(keys: ArrayLike<number>, value: number, options: {descending?: boolean} = {}): number {
  if (!keys.length) return -1
  const before = options.descending ? (key: number) => key > value : (key: number) => key < value
  let low = 0, high = keys.length - 1
  while (low < high) {
    const middle = (low + high) >>> 1
    if (before(keys[middle])) low = middle + 1
    else high = middle
  }
  if (options.descending) return low > 0 && Math.abs(keys[low - 1] - value) <= Math.abs(keys[low] - value) ? low - 1 : low
  return low > 0 && value - keys[low - 1] <= keys[low] - value ? low - 1 : low
}

/** Index of the last entry at or below `value` in ascending `keys`; -1 when every key is above it. */
export function floorIndex(keys: ArrayLike<number>, value: number): number {
  let low = 0, high = keys.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (keys[middle] <= value) low = middle + 1
    else high = middle
  }
  return low - 1
}

/** First index whose key is >= `value` in ascending items (items.length when none). */
export function lowerBound<T>(items: ArrayLike<T>, value: number, key: (item: T) => number = item => item as unknown as number): number {
  let low = 0, high = items.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (key(items[middle]) < value) low = middle + 1
    else high = middle
  }
  return low
}

/** First index whose key is > `value` in ascending items (items.length when none);
 * `upperBound(...) - 1` is the last item at or below `value`.
 */
export function upperBound<T>(items: ArrayLike<T>, value: number, key: (item: T) => number = item => item as unknown as number): number {
  let low = 0, high = items.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (key(items[middle]) <= value) low = middle + 1
    else high = middle
  }
  return low
}

/** Index of the value nearest to `value` in unsorted `values` by linear scan; a tie
 * goes to the earlier index, -1 for an empty list.
 */
export function nearestIndexLinear(values: ArrayLike<number>, value: number): number {
  let best = -1
  for (let index = 0; index < values.length; index++) {
    if (best < 0 || Math.abs(values[index] - value) < Math.abs(values[best] - value)) best = index
  }
  return best
}

/** The first index in [0, length) for which `predicate(index)` is false, given that it is
 * true for a prefix and false afterwards; `length` when it is true everywhere. */
export function partitionPoint(length: number, predicate: (index: number) => boolean): number {
  let low = 0, high = length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (predicate(middle)) low = middle + 1
    else high = middle
  }
  return low
}
