import {segmentDistance2, type PlanarRing} from './planar'

/**
 * Douglas–Peucker simplification (0.23.0, `./geometry/simplify`): the one implementation behind `simplifyCoast`,
 * `mapDisplayDetail`, the detail levels of `/content/levels` and the label search of `/content/spatial`. Planar, in
 * the coordinates given (pass projected points to simplify on screen). Distances are exact point-to-segment
 * distances (`segmentDistance2` of `./planar`); of points equally far, the first is taken. Inputs are not modified.
 *
 * - `douglasPeucker` marks the points one tolerance keeps.
 * - `douglasPeuckerWeights` works out once, for every point, the largest tolerance that still keeps it: the split
 *   points of Douglas–Peucker do not depend on the tolerance, so a point stays while it and every split above it are
 *   farther than the tolerance. Thresholding the weights gives the same points as `douglasPeucker` at every
 *   tolerance; use it where one line is simplified at many scales (zoom levels, detail levels).
 * - `keep` names points that always stay (seam vertices, corners shared with a neighbour). They split the line
 *   before the search, so the pieces between them are simplified on their own.
 * - `ring: true` simplifies a ring of `count` distinct vertices: its first vertex and the vertex farthest from it are
 *   kept, and index `count` stands for the first vertex again (the closing duplicate of a closed ring).
 *
 * The topology-aware ranking of shared arcs (`rankRegionTopology` of `/content/simplify`, the Rust `significance`
 * kernel) is a different algorithm on purpose: it keeps arcs from crossing, and stays there.
 */
export interface DouglasPeuckerOptions {
  /** Points that always stay; they split the line before the search. */
  keep?: (index: number) => boolean
  /** Simplify a ring (see above). Default false: a line whose first and last points stay. */
  ring?: boolean
  /** Number of points (default `points.length`); for a ring the distinct vertices (default without a closing duplicate). */
  count?: number
}

const countOf = (points: PlanarRing, ring: boolean): number => {
  const n = points.length
  return ring && n > 1 && points[0][0] === points[n - 1][0] && points[0][1] === points[n - 1][1] ? n - 1 : n
}

/**
 * Douglas–Peucker over `points` (see above): calls `split(a, b, k, d)` for the farthest point k of each range a..b
 * (first of equals) and its squared distance d, and searches the two halves when it returns true. Returns the anchors.
 */
function search(points: PlanarRing, options: DouglasPeuckerOptions, split: (a: number, b: number, k: number, d: number) => boolean): number[] {
  const ring = options.ring === true, count = options.count ?? countOf(points, ring), keep = options.keep
  if (!count) return []
  // Anchors: the ends (a ring: first, farthest from it, closing index) and the kept points.
  let far = -1
  if (ring) for (let k = 1, best = 0; k < count; k++) {
    const d = (points[k][0] - points[0][0]) ** 2 + (points[k][1] - points[0][1]) ** 2
    if (far < 0) far = k
    if (d > best) {best = d; far = k}
  }
  const last = ring ? count : count - 1, anchors = [0]
  for (let k = 1; k < last; k++) if (k === far || keep?.(k)) anchors.push(k)
  if (last > 0) anchors.push(last)
  const stack: number[] = []
  for (let k = anchors.length - 1; k > 0; k--) stack.push(anchors[k - 1], anchors[k])
  while (stack.length) {
    const b = stack.pop()!, a = stack.pop()!
    if (b - a < 2) continue
    const pa = points[a], pb = points[b === count ? 0 : b]
    let d = -1, best = -1
    for (let k = a + 1; k < b; k++) {
      const e = segmentDistance2(points[k][0], points[k][1], pa[0], pa[1], pb[0], pb[1])
      if (e > d) {d = e; best = k}
    }
    if (split(a, b, best, d)) stack.push(best, b, a, best)
  }
  return anchors
}

/**
 * The points Douglas–Peucker keeps at `tolerance`, as a mask: 1 for a kept point. A line keeps its first and last
 * points; the mask of a ring has `count + 1` entries, the last for the closing index.
 */
export function douglasPeucker(points: PlanarRing, tolerance: number, options: DouglasPeuckerOptions = {}): Uint8Array {
  const mask = new Uint8Array((options.count ?? countOf(points, options.ring === true)) + (options.ring ? 1 : 0)), t2 = tolerance * tolerance
  for (const a of search(points, options, (_a, _b, k, d) => d > t2 && (mask[k] = 1) > 0)) mask[a] = 1
  return mask
}

/**
 * For every point, the largest squared tolerance that still keeps it (Infinity for the anchors and kept points, 0
 * for a point no positive tolerance keeps): `douglasPeucker(points, t)` keeps exactly the points whose weight is
 * above `t * t` (`maskOfWeights`). Same length as the mask. Work it out once for a line simplified at many scales.
 */
export function douglasPeuckerWeights(points: PlanarRing, options: DouglasPeuckerOptions = {}): Float64Array {
  // Every point is a split point or an anchor (Infinity). The weight of a split point is its distance, capped by the
  // weight of the split above it, which is the smaller weight of its range's ends.
  const weights = new Float64Array((options.count ?? countOf(points, options.ring === true)) + (options.ring ? 1 : 0)).fill(Infinity)
  search(points, options, (a, b, k, d) => {weights[k] = Math.min(d, weights[a], weights[b]); return true})
  return weights
}
/** The mask `douglasPeucker` gives at `tolerance`, from the weights of the same points and options. */
export function maskOfWeights(weights: Float64Array, tolerance: number): Uint8Array {
  const t2 = tolerance * tolerance, mask = new Uint8Array(weights.length)
  for (let k = 0; k < weights.length; k++) if (weights[k] > t2) mask[k] = 1
  return mask
}

/**
 * Keeps a third corner in the mask of a ring (`ring: true`) that kept fewer than three distinct vertices: the vertex
 * farthest from the line through vertex 0 and the other kept vertex, so a ring never collapses to a line.
 */
export function keepThirdCorner(points: PlanarRing, mask: Uint8Array): Uint8Array {
  const count = mask.length - 1
  let kept = 0, far = -1
  for (let k = 0; k < count; k++) if (mask[k]) {kept++; if (k) far = far < 0 ? k : far}
  if (kept >= 3 || far < 0) return mask
  const ax = points[0][0], ay = points[0][1], dx = points[far][0] - ax, dy = points[far][1] - ay
  let third = -1, distance = -1
  for (let k = 1; k < count; k++) {
    if (mask[k]) continue
    const c = Math.abs((points[k][0] - ax) * dy - (points[k][1] - ay) * dx)
    if (c > distance) {distance = c; third = k}
  }
  if (third >= 0) mask[third] = 1
  return mask
}

/** The points a mask keeps (a new array, or `points` itself when the mask keeps them all). */
export function keptPoints<T>(points: readonly T[], mask: Uint8Array): T[] {
  let kept = 0
  for (let k = 0; k < points.length; k++) kept += mask[k] ?? 0
  if (kept === points.length) return points as T[]
  const out: T[] = new Array(kept)
  for (let k = 0, o = 0; k < points.length; k++) if (mask[k]) out[o++] = points[k]
  return out
}
