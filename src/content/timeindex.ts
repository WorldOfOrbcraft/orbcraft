import type {ContentEntity, ContentEvent, ContentPack, ContentRelation, Dispersal, DispersalLeg, RegionAssignment, RegionLayer} from './types'

/**
 * Read-only index over time intervals on the pack's axis (larger is older; Earth packs use
 * years BP). Bounds are closed, as in `containsAge`, `overlaps`, `layerAt` and
 * `regionHoldersAt`: an item lives at `bp` when `younger <= bp <= older`.
 */
export interface TimeIndex<T> {
  /** Indexed items (those with a valid span). */
  readonly size: number
  /** Items alive at an age, in input order. */
  at(bp: number): T[]
  /** Items intersecting [younger, older] (closed), in input order; empty when `older < younger`. */
  overlapping(older: number, younger: number): T[]
  /** Input positions of the items intersecting [younger, older], ascending. */
  overlappingIndices(older: number, younger: number): number[]
}

/**
 * Builds a static interval index. Items whose span is missing, NaN or has `older < younger` are left out. Infinite
 * bounds are allowed. The input is not modified.
 *
 * 0.39: a query inside one bucket of the axis (a point, or a range shorter than a typical span) scans that bucket, whose
 * entries are the short spans touching it in input order, so the hits come out ascending with no sort. Buckets are as
 * wide as the median span (at least the axis range over the count); a span covering more than 8 of them, or with an
 * infinite bound, is long and goes to a max-of-older segment tree whose hits are merged in. A query across buckets uses
 * a segment tree over every span (spans sorted by younger bound, O(log n + hits · log n) nodes), built on first use.
 * Every path filters with the same closed test, so the results are those of 0.38.
 */
export function createTimeIndex<T>(items: readonly T[], span: (item: T) => {older: number; younger: number} | null | undefined): TimeIndex<T> {
  const olderOf: number[] = [], youngerOf: number[] = [], position: number[] = []
  for (let i = 0; i < items.length; i++) {
    const s = span(items[i])
    if (!s || !(s.older >= s.younger)) continue
    olderOf.push(s.older); youngerOf.push(s.younger); position.push(i)
  }
  const n = position.length
  // Bucket width: the median finite length, at least the finite range over the count, so there are at most n buckets.
  let lo = Infinity, hi = -Infinity, finite = 0
  const lengths = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const y = youngerOf[i], o = olderOf[i]
    if (y > -Infinity && y < lo) lo = y
    if (o < Infinity && o > hi) hi = o
    if (y > -Infinity && o < Infinity) lengths[finite++] = o - y
  }
  const range = hi - lo
  let buckets = 1, width = 1
  if (finite && range > 0 && range < Infinity) {
    const sorted = lengths.subarray(0, finite).sort()
    width = Math.max(sorted[finite >> 1], range / n)
    buckets = Math.max(1, Math.min(n, Math.ceil(range / width)))
  }
  // Monotone in v (a rounded difference and quotient, then clamped), so a span that meets [youngest, older] covers
  // the bucket of the query whenever both ends of the query fall in one bucket.
  const bucketOf = (v: number) => {
    const f = (v - lo) / width
    return f >= buckets - 1 ? buckets - 1 : f > 0 ? Math.floor(f) : 0
  }
  const first = new Int32Array(n), last = new Int32Array(n), starts = new Int32Array(buckets + 1)
  const longOlder: number[] = [], longYounger: number[] = [], longPosition: number[] = []
  for (let i = 0; i < n; i++) {
    const a = bucketOf(youngerOf[i]), b = bucketOf(olderOf[i])
    if (b - a >= 8 || !(olderOf[i] < Infinity && youngerOf[i] > -Infinity)) {
      first[i] = -1
      longOlder.push(olderOf[i]); longYounger.push(youngerOf[i]); longPosition.push(position[i])
      continue
    }
    first[i] = a; last[i] = b
    for (let k = a; k <= b; k++) starts[k + 1]++
  }
  for (let k = 0; k < buckets; k++) starts[k + 1] += starts[k]
  const entries = starts[buckets], entryOlder = new Float64Array(entries), entryYounger = new Float64Array(entries), entryPosition = new Int32Array(entries)
  const fill = starts.slice(0, buckets)
  for (let i = 0; i < n; i++) {
    if (first[i] < 0) continue
    for (let k = first[i]; k <= last[i]; k++) {const e = fill[k]++; entryOlder[e] = olderOf[i]; entryYounger[e] = youngerOf[i]; entryPosition[e] = position[i]}
  }
  const long = longPosition.length ? intervalTree(longOlder, longYounger, longPosition, longPosition.length) : null
  let all: ((older: number, youngest: number) => Int32Array) | null = null
  const hits = new Int32Array(n), merged = new Int32Array(n)

  const query = (older: number, youngest: number): Int32Array => {
    if (!(older >= youngest) || n === 0) return hits.subarray(0, 0)
    const b = bucketOf(youngest)
    if (bucketOf(older) !== b) return (all ??= intervalTree(olderOf, youngerOf, position, n))(older, youngest)
    let count = 0
    for (let e = starts[b], end = starts[b + 1]; e < end; e++) if (entryYounger[e] <= older && entryOlder[e] >= youngest) hits[count++] = entryPosition[e]
    if (!long) return hits.subarray(0, count)
    const other = long(older, youngest), m = other.length
    if (!m) return hits.subarray(0, count)
    let i = 0, j = 0, k = 0
    while (i < count && j < m) merged[k++] = hits[i] < other[j] ? hits[i++] : other[j++]
    while (i < count) merged[k++] = hits[i++]
    while (j < m) merged[k++] = other[j++]
    return merged.subarray(0, k)
  }
  const copy = (found: Int32Array): number[] => {
    const out = new Array<number>(found.length)
    for (let i = 0; i < found.length; i++) out[i] = found[i]
    return out
  }
  return {
    size: n,
    at: bp => Array.from(query(bp, bp), i => items[i]),
    overlapping: (older, youngest) => Array.from(query(older, youngest), i => items[i]),
    overlappingIndices: (older, youngest) => copy(query(older, youngest)),
  }
}

/** Static max-of-older segment tree over spans sorted by younger bound (the index of 0.38): a query returns the input
 * positions of the spans meeting [youngest, older], ascending, in a buffer its calls share. O(log n + hits · log n). */
function intervalTree(olderOf: ArrayLike<number>, youngerOf: ArrayLike<number>, position: ArrayLike<number>, n: number) {
  const order = Array.from({length: n}, (_, i) => i).sort((a, b) => youngerOf[a] < youngerOf[b] ? -1 : youngerOf[a] > youngerOf[b] ? 1 : a - b)
  const younger = new Float64Array(n), source = new Int32Array(n)
  let size = 1
  while (size < n) size *= 2
  const max = new Float64Array(2 * size).fill(-Infinity)
  for (let i = 0; i < n; i++) {
    const j = order[i]
    younger[i] = youngerOf[j]; source[i] = position[j]; max[size + i] = olderOf[j]
  }
  for (let node = size - 1; node >= 1; node--) max[node] = max[2 * node] > max[2 * node + 1] ? max[2 * node] : max[2 * node + 1]
  const stack = new Int32Array(64)
  const found = new Int32Array(n)
  return (older: number, youngest: number): Int32Array => {
    // Leaves [0, k) start no later than `older`.
    let lo = 0, hi = n
    while (lo < hi) {const mid = (lo + hi) >>> 1; if (younger[mid] <= older) lo = mid + 1; else hi = mid}
    const k = lo
    let count = 0, top = 0
    if (k > 0) stack[top++] = 1
    while (top > 0) {
      const node = stack[--top]
      if (!(max[node] >= youngest)) continue
      if (node >= size) {found[count++] = source[node - size]; continue}
      const depth = 31 - Math.clz32(node)
      const right = 2 * node + 1, rightStart = (right - (1 << (depth + 1))) * (size >> (depth + 1))
      if (rightStart < k) stack[top++] = right
      stack[top++] = 2 * node
    }
    const out = found.subarray(0, count)
    out.sort()
    return out
  }
}

/** Events by `time`. */
export function eventTimeIndex(pack: ContentPack): TimeIndex<ContentEvent> {
  return createTimeIndex(pack.events ?? [], e => e.time)
}
/** Entities that have a `time`. */
export function entityTimeIndex(pack: ContentPack): TimeIndex<ContentEntity> {
  return createTimeIndex(pack.entities ?? [], e => e.time)
}
/** Relations that have a `time`; untimed relations hold at every age and are not indexed. */
export function relationTimeIndex(pack: ContentPack): TimeIndex<ContentRelation> {
  return createTimeIndex(pack.relations ?? [], r => r.time)
}
/** Region assignments, optionally of one layer; `holdersAt` groups them like `regionHoldersAt`. */
export function assignmentTimeIndex(pack: ContentPack, layer?: string): TimeIndex<RegionAssignment> {
  const assignments = pack.regionAssignments ?? []
  return createTimeIndex(layer === undefined ? assignments : assignments.filter(a => a.layer === layer), a => a.time)
}
/** Timed region layers. `layerAt` also falls back to an untimed layer, which this index leaves out. */
export function layerTimeIndex(pack: ContentPack): TimeIndex<RegionLayer> {
  return createTimeIndex(pack.regionLayers ?? [], l => l.time)
}
/**
 * Dispersal legs by `time`. `at(bp)` returns legs whose interval contains `bp`; note that
 * `dispersalFrames` also draws finished legs and hides a leg exactly at its older bound.
 */
export function legTimeIndex(pack: ContentPack): TimeIndex<{dispersal: Dispersal; leg: DispersalLeg}> {
  const legs: {dispersal: Dispersal; leg: DispersalLeg}[] = []
  for (const dispersal of pack.dispersals ?? []) for (const leg of dispersal.legs) legs.push({dispersal, leg})
  return createTimeIndex(legs, l => l.leg.time)
}
/** Same result as `regionHoldersAt(assignments, bp)` for the indexed assignments. */
export function holdersAt(index: TimeIndex<RegionAssignment>, bp: number): Map<string, RegionAssignment[]> {
  const out = new Map<string, RegionAssignment[]>()
  for (const a of index.at(bp)) {
    const list = out.get(a.region)
    if (list) list.push(a); else out.set(a.region, [a])
  }
  return out
}
