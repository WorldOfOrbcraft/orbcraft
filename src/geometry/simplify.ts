import {segmentDistance2, type PlanarRing} from './planar'
import {RAD} from '../core/angles'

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
 * How `search` measures: `far` returns the farthest point strictly between `a` and `b` (first of equals; `end` is the
 * index of b's point, 0 for the closing index of a ring) and leaves its squared distance in `found`; `apart` is the
 * squared distance of two points, for the second anchor of a ring.
 */
interface Metric {far(a: number, b: number, end: number): number; apart(i: number, j: number): number}
let found = -1
function planarMetric(points: PlanarRing): Metric {
  return {
    far(a, b, end) {
      const pa = points[a], pb = points[end]
      let d = -1, best = -1
      for (let k = a + 1; k < b; k++) {
        const e = segmentDistance2(points[k][0], points[k][1], pa[0], pa[1], pb[0], pb[1])
        if (e > d) {d = e; best = k}
      }
      found = d
      return best
    },
    apart: (i, j) => (points[i][0] - points[j][0]) ** 2 + (points[i][1] - points[j][1]) ** 2,
  }
}

/**
 * The anchors of a search over `count` points (count > 0): the ends (a ring: first, farthest from it by `apart`,
 * closing index `count`) and the kept points, in order. `search` spells the same out in place: called from there, it
 * slowed the planar weights of 250k points from about 14 to 25 ms in Bun.
 */
function anchorsOf(count: number, options: DouglasPeuckerOptions, apart: (i: number, j: number) => number): number[] {
  const ring = options.ring === true, keep = options.keep
  let far = -1
  if (ring) for (let k = 1, best = 0; k < count; k++) {
    const d = apart(k, 0)
    if (far < 0) far = k
    if (d > best) {best = d; far = k}
  }
  const last = ring ? count : count - 1, anchors = [0]
  for (let k = 1; k < last; k++) if (k === far || keep?.(k)) anchors.push(k)
  if (last > 0) anchors.push(last)
  return anchors
}

/**
 * Douglas–Peucker over `points` (see above): calls `split(a, b, k, d)` for the farthest point k of each range a..b
 * (first of equals) and its squared distance d, and searches the two halves when it returns true. Returns the anchors.
 */
function search(points: PlanarRing, options: DouglasPeuckerOptions, split: (a: number, b: number, k: number, d: number) => boolean, metric: Metric = planarMetric(points)): number[] {
  const ring = options.ring === true, count = options.count ?? countOf(points, ring), keep = options.keep
  if (!count) return []
  // Anchors: the ends (a ring: first, farthest from it, closing index) and the kept points.
  let far = -1
  if (ring) for (let k = 1, best = 0; k < count; k++) {
    const d = metric.apart(k, 0)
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
    const best = metric.far(a, b, b === count ? 0 : b)
    if (best < 0) continue
    if (split(a, b, best, found)) stack.push(best, b, a, best)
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
/**
 * The secant of latitude is capped here (about 89.4°): within half a degree of a pole the east-west measure stops
 * growing, so a ring round a pole is not kept whole for the sake of its last few vertices.
 */
const SECANT_CAP = 100, SECANT_CAP2 = SECANT_CAP * SECANT_CAP, DEGREES2 = 1 / (RAD * RAD)

/**
 * The measure of `sphericalDouglasPeuckerWeights`: the distance of a point from the great-circle arc between the ends
 * of a range, as d3 draws that edge on a sphere, in degrees of latitude north-south and degrees of longitude east-west
 * at the point (the local measure of an equirectangular map: an angle east-west counts the secant of latitude times,
 * capped by `SECANT_CAP`). A point whose foot falls outside the shorter arc is measured from the nearer end; the arc
 * of coincident or opposite ends is no arc, and every point is measured from the nearer end.
 *
 * Per point, once, side by side in `table` (4 numbers a point): the unit vector x, y, z and g, the square of the
 * secant of latitude (1 / (x² + y²); -1 at a pole, where the measure is the same in every direction). An offset v at
 * the point has the east and north parts (vy x − vx y) / h and vz h − z (vx x + vy y) / h, h² = x² + y², so its
 * squared measure is g ((vy x − vx y)² w + (vz h² − z (vx x + vy y))²), w = min(g, SECANT_CAP²): no division and
 * no root in the scan.
 */
function sphericalTable(points: PlanarRing, count: number): Float64Array {
  const table = new Float64Array(count * 4)
  for (let k = 0, P = 0; k < count; k++, P += 4) {
    const point = points[k], lon = point[0] * RAD, lat = point[1] * RAD, c = Math.cos(lat), hh = c * c
    table[P] = c * Math.cos(lon); table[P + 1] = c * Math.sin(lon); table[P + 2] = Math.sin(lat)
    table[P + 3] = hh < 1e-24 ? -1 : 1 / hh
  }
  return table
}
/** Squared measure, in radians, of the offset (vx, vy, vz) at the point at P of `table` (see `sphericalTable`). */
function localMeasure(table: Float64Array, P: number, vx: number, vy: number, vz: number): number {
  const g = table[P + 3]
  if (g < 0) return vx * vx + vy * vy + vz * vz
  const x = table[P], y = table[P + 1], z = table[P + 2]
  const east = vy * x - vx * y, north = vz * (x * x + y * y) - z * (vx * x + vy * y)
  return g * (east * east * (g < SECANT_CAP2 ? g : SECANT_CAP2) + north * north)
}
/** The measure of the point at P from the nearer, by chord, of the unit vectors A and B. */
function nearerMeasure(table: Float64Array, P: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  const x = table[P], y = table[P + 1], z = table[P + 2]
  const px = x - ax, py = y - ay, pz = z - az, qx = x - bx, qy = y - by, qz = z - bz
  return px * px + py * py + pz * pz <= qx * qx + qy * qy + qz * qz ? localMeasure(table, P, px, py, pz) : localMeasure(table, P, qx, qy, qz)
}

/**
 * Douglas–Peucker weights (as `douglasPeuckerWeights`, squared, in degrees) of a line of longitude, latitude points
 * as d3 draws it on a sphere: each edge the shorter great-circle arc between its ends (0.28, `docs/geometry-028.md`).
 * A point is measured from the arc that replaces it, in degrees of latitude north-south and of longitude east-west
 * (`sphericalTable`), so at short range it weighs as `douglasPeuckerWeights` weighs it, while a run that d3 would
 * draw otherwise once its inner points go (a parallel bowing to the pole as a great circle, a line of more than 180°
 * of longitude turned the short way round, across the antimeridian) keeps the points that hold its course.
 * Thresholding with `maskOfWeights` at a tolerance in degrees gives the points kept at that tolerance. The same
 * options as `douglasPeuckerWeights`; inputs are not modified.
 */
export function sphericalDouglasPeuckerWeights(points: PlanarRing, options: DouglasPeuckerOptions = {}): Float64Array {
  const count = options.count ?? countOf(points, options.ring === true)
  const weights = new Float64Array(count + (options.ring ? 1 : 0)).fill(Infinity)
  if (!count) return weights
  const table = sphericalTable(points, count)
  const anchors = anchorsOf(count, options, (i, j) => {
    const J = 4 * j
    return nearerMeasure(table, 4 * i, table[J], table[J + 1], table[J + 2], table[J], table[J + 1], table[J + 2])
  })
  // The search of `search`, with the measure inlined: every range a..b is split at its farthest point k (first of
  // equals), whose weight is its distance capped by the smaller weight of the ends. Pending ranges never outnumber
  // the points, so the stack has room for all of them.
  const stack = new Int32Array(2 * (count + anchors.length))
  let top = 0
  for (let k = anchors.length - 1; k > 0; k--) {stack[top++] = anchors[k - 1]; stack[top++] = anchors[k]}
  while (top) {
    const b = stack[--top], a = stack[--top]
    if (b - a < 2) continue
    const A = 4 * a, B = b === count ? 0 : 4 * b
    const Ax = table[A], Ay = table[A + 1], Az = table[A + 2], Bx = table[B], By = table[B + 1], Bz = table[B + 2]
    // The pole n of the arc, and the normals of the two half-planes whose lune holds the points whose foot lies on it.
    // n is left at its length L: the measure of an offset s n is a square of a square in n, so the scan compares
    // measures L⁴ times too large, and the measure from an end is scaled to match.
    const nx = Ay * Bz - Az * By, ny = Az * Bx - Ax * Bz, nz = Ax * By - Ay * Bx, L2 = nx * nx + ny * ny + nz * nz
    let d = -1, best = -1, scale = 1
    if (L2 > 1e-24) {
      scale = L2 * L2
      const bound = L2 * (1 + 1e-6)
      const tax = ny * Az - nz * Ay, tay = nz * Ax - nx * Az, taz = nx * Ay - ny * Ax
      const tbx = By * nz - Bz * ny, tby = Bz * nx - Bx * nz, tbz = Bx * ny - By * nx
      for (let k = a + 1, P = A + 4; k < b; k++, P += 4) {
        const x = table[P], y = table[P + 1], z = table[P + 2]
        let e: number
        if (x * tax + y * tay + z * taz >= 0 && x * tbx + y * tby + z * tbz >= 0) {
          // Offset s n from the arc's circle (s = sine of the distance), measured as `localMeasure` measures it.
          const s = x * nx + y * ny + z * nz, ss = s * s, g = table[P + 3]
          if (g < 0) e = ss
          else {
            // The parts of n east and north at the point square to (L² − s²) / g, and w ≤ g, so the measure is at
            // most s² g L² (`bound` holds L² with room for rounding): a point that cannot pass the farthest so far
            // is not measured.
            if (ss * g * bound <= d) continue
            const east = ny * x - nx * y, north = nz * (x * x + y * y) - z * (nx * x + ny * y)
            e = ss * g * (east * east * (g < SECANT_CAP2 ? g : SECANT_CAP2) + north * north)
          }
        } else e = nearerMeasure(table, P, Ax, Ay, Az, Bx, By, Bz) * scale
        if (e !== e) e = Infinity
        if (e > d) {d = e; best = k}
      }
    } else for (let k = a + 1, P = A + 4; k < b; k++, P += 4) {
      let e = nearerMeasure(table, P, Ax, Ay, Az, Bx, By, Bz)
      if (e !== e) e = Infinity
      if (e > d) {d = e; best = k}
    }
    const weight = d / scale * DEGREES2, wa = weights[a], wb = weights[b]
    weights[best] = weight < wa ? (weight < wb ? weight : wb) : (wa < wb ? wa : wb)
    stack[top++] = best; stack[top++] = b; stack[top++] = a; stack[top++] = best
  }
  return weights
}
/** The points `sphericalDouglasPeuckerWeights` keeps at `tolerance` degrees, as a mask (as `douglasPeucker`). */
export function sphericalDouglasPeucker(points: PlanarRing, tolerance: number, options: DouglasPeuckerOptions = {}): Uint8Array {
  return maskOfWeights(sphericalDouglasPeuckerWeights(points, options), tolerance)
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
