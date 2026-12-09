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
 * Builds a static interval index: spans sorted by younger bound with a max-of-older segment
 * tree, so a query visits O(log n + hits · log n) nodes. Items whose span is missing, NaN or
 * has `older < younger` are left out. Infinite bounds are allowed. The input is not modified.
 */
export function createTimeIndex<T>(items: readonly T[], span: (item: T) => {older: number; younger: number} | null | undefined): TimeIndex<T> {
  const olderOf: number[] = [], youngerOf: number[] = [], position: number[] = []
  for (let i = 0; i < items.length; i++) {
    const s = span(items[i])
    if (!s || !(s.older >= s.younger)) continue
    olderOf.push(s.older); youngerOf.push(s.younger); position.push(i)
  }
  const n = position.length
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

  const query = (older: number, youngest: number): Int32Array => {
    if (!(older >= youngest) || n === 0) return found.subarray(0, 0)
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
  return {
    size: n,
    at: bp => Array.from(query(bp, bp), i => items[i]),
    overlapping: (older, youngest) => Array.from(query(older, youngest), i => items[i]),
    overlappingIndices: (older, youngest) => Array.from(query(older, youngest)),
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
