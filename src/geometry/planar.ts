import type {Position} from '../core/geojson'

/**
 * Planar ring geometry (0.23.0, `./geometry/planar`): the one implementation of signed areas, even-odd point tests,
 * boxes, point-to-segment distances, the pole of inaccessibility and the scanline inner point that content, data,
 * labels, overlays, simulation and the editor share. Pure functions with no dependencies, in the coordinates given
 * (frame units, degrees read as plane numbers, pixels); nothing here knows about the sphere.
 *
 * Conventions:
 * - Areas are signed: positive counter-clockwise with y pointing up (clockwise on a y-down canvas). `ringArea2` is
 *   twice the area (the shoelace sum), `ringArea` the area.
 * - A ring may repeat its first vertex at the end or not: the closing edge of a closed ring has no length and adds
 *   nothing to an area, a crossing count or a distance.
 * - Point tests use the even-odd rule over every ring given (holes and overlaps are outside); a point on an edge is
 *   inside or outside as the half-open rule `(yi > y) !== (yj > y)` decides, the same in every module.
 * - Nested rings are `[x, y][]` (GeoJSON positions, readonly welcome). Flat rings are x, y pairs: one `ArrayLike`
 *   per ring, or `FlatRings` (one array with the first vertex of each ring, as `/content/spatial` builds them).
 * - Only IEEE basic operations and `Math.sqrt`, in a fixed order, so results are the same double in every engine.
 *   Inputs are never modified.
 *
 * Other inner-point algorithms keep their own modules because they answer other questions: `interiorPoint` of
 * `/content/regions` (centroid of the largest earcut triangle: inside, cheap, not central), `scanlinePoint` here
 * (linear time, strictly inside: grouping rings) and `poleOfInaccessibility` here (farthest from the outline: label
 * placement).
 */

/** A ring of positions: `[x, y]` pairs, closed (first vertex repeated) or not. */
export type PlanarRing = readonly (readonly number[])[]
/** Rings as flat x, y pairs in one array, `start[r]` the first vertex of ring r and `start[rings]` the vertex count. */
export interface FlatRings {
  readonly xy: ArrayLike<number>
  readonly start: ArrayLike<number>
}

/**
 * Twice the signed area of the first `n` vertices of a ring (default all), the closing edge from vertex `n - 1` back
 * to vertex 0 added last. On a closed ring that edge has no length, so the sum is the plain shoelace sum.
 */
export function ringArea2(ring: PlanarRing, n = ring.length): number {
  let a = 0
  for (let i = 0; i + 1 < n; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
  if (n > 0) a += ring[n - 1][0] * ring[0][1] - ring[0][0] * ring[n - 1][1]
  return a
}
/** The signed area of a ring (half `ringArea2`): positive counter-clockwise with y up. */
export function ringArea(ring: PlanarRing, n = ring.length): number {
  return ringArea2(ring, n) / 2
}
/**
 * Twice the signed area of a ring, each vertex taken relative to the first: the same value as `ringArea2` in exact
 * arithmetic, without the cancellation of large products far from the origin (projected metres, pixels of a large
 * canvas). Use it where accuracy matters more than matching `ringArea2` bit for bit.
 */
export function ringArea2Local(ring: PlanarRing, n = ring.length): number {
  if (n < 3) return 0
  const x0 = ring[0][0], y0 = ring[0][1]
  let a = 0
  for (let i = 1; i + 1 < n; i++) a += (ring[i][0] - x0) * (ring[i + 1][1] - y0) - (ring[i + 1][0] - x0) * (ring[i][1] - y0)
  return a
}
/** Twice the signed area of the flat ring of vertices `start` to `end - 1` (default the whole array). */
export function flatRingArea2(xy: ArrayLike<number>, start = 0, end = xy.length >> 1): number {
  let a = 0
  for (let i = start, j = end - 1; i < end; j = i++) a += xy[2 * j] * xy[2 * i + 1] - xy[2 * i] * xy[2 * j + 1]
  return a
}

/** Whether x, y lies inside a ring by the even-odd rule. */
export function pointInRing(ring: PlanarRing, x: number, y: number): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1]
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
/** Whether x, y lies inside a polygon's rings (or any rings) by the even-odd rule: holes and overlaps are outside. */
export function pointInRings(rings: readonly PlanarRing[], x: number, y: number): boolean {
  // The crossings of every ring with one toggle: `pointInRing` of each ring, xor-ed, without a call per ring.
  let inside = false
  for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1]
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
/** Whether x, y lies inside the flat ring of vertices `start` to `end - 1` (default the whole array), even-odd. */
export function pointInFlatRing(xy: ArrayLike<number>, x: number, y: number, start = 0, end = xy.length >> 1): boolean {
  let inside = false
  for (let i = start, j = end - 1; i < end; j = i++) {
    const xi = xy[2 * i], yi = xy[2 * i + 1], xj = xy[2 * j], yj = xy[2 * j + 1]
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
/**
 * Whether x, y lies inside flat rings (one x, y array each, closed from the last vertex to the first) by the even-odd
 * rule. Rings of fewer than three vertices are skipped, and a ring whose box (`flatBox`, kept per array) leaves the
 * point out is not walked: a hover over thousands of rings walks only those under it.
 */
export function pointInFlatRings(rings: readonly ArrayLike<number>[], x: number, y: number): boolean {
  let inside = false
  for (const ring of rings) {
    const n = ring.length
    if (n < 6) continue
    const box = flatBox(ring)
    // A ring whose box leaves the point out crosses its horizontal ray an even number of times.
    if (y < box[1] || y > box[3] || x < box[0]) continue
    if (pointInFlatRing(ring, x, y, 0, n >> 1)) inside = !inside
  }
  return inside
}

/** minX, minY, maxX, maxY of a ring's positions; Infinity and -Infinity for an empty ring. */
export function ringBox(ring: PlanarRing): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of ring) {
    const x = p[0], y = p[1]
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  return [x0, y0, x1, y1]
}
const flatBoxes = new WeakMap<ArrayLike<number>, Float64Array>()
/**
 * minX, minY, maxX, maxY of a flat run of x, y pairs, worked out once per array object and kept while it lives (one
 * cache for every module: `pickLine`, `pickArea` and `insideRings` of `./overlays` share it). Do not change a run
 * after its box was asked for.
 */
export function flatBox(run: ArrayLike<number>): Float64Array {
  let box = flatBoxes.get(run)
  if (!box) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let k = 0; k + 1 < run.length; k += 2) {
      const px = run[k], py = run[k + 1]
      if (px < x0) x0 = px
      if (px > x1) x1 = px
      if (py < y0) y0 = py
      if (py > y1) y1 = py
    }
    flatBoxes.set(run, box = Float64Array.of(x0, y0, x1, y1))
  }
  return box
}

/**
 * The squared distance from p to the segment a-b (to a when a and b coincide). Beside the segment it is the squared
 * cross product over the squared length, which keeps its accuracy for points near long segments; beyond an end, the
 * squared distance to that end.
 */
export function segmentDistance2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, rx = px - ax, ry = py - ay, along = rx * dx + ry * dy
  if (along <= 0) return rx * rx + ry * ry
  const len2 = dx * dx + dy * dy
  if (along >= len2) {const qx = px - bx, qy = py - by; return qx * qx + qy * qy}
  const c = rx * dy - ry * dx
  return c * c / len2
}

/** Flat rings of nested ones: each ring without its closing duplicate; rings of fewer than three vertices are kept. */
export function flatRingsOf(rings: readonly PlanarRing[]): {xy: Float64Array; start: Int32Array} {
  let total = 0
  const lengths = rings.map(ring => {const n = openCount(ring); total += n; return n})
  const xy = new Float64Array(2 * total), start = new Int32Array(rings.length + 1)
  let o = 0
  for (let r = 0; r < rings.length; r++) {
    start[r] = o
    const ring = rings[r]
    for (let i = 0; i < lengths[r]; i++, o++) {xy[2 * o] = ring[i][0]; xy[2 * o + 1] = ring[i][1]}
  }
  start[rings.length] = o
  return {xy, start}
}
/** Flat rings of separate x, y arrays (one per ring, closed implicitly). */
export function flatRingsOfRuns(runs: readonly ArrayLike<number>[]): {xy: Float64Array; start: Int32Array} {
  let total = 0
  for (const run of runs) total += run.length >> 1
  const xy = new Float64Array(2 * total), start = new Int32Array(runs.length + 1)
  let o = 0
  for (let r = 0; r < runs.length; r++) {
    start[r] = o
    const run = runs[r], n = run.length >> 1
    for (let k = 0; k < 2 * n; k++) xy[2 * o + k] = run[k]
    o += n
  }
  start[runs.length] = o
  return {xy, start}
}
const openCount = (ring: PlanarRing): number => {
  const n = ring.length
  return n > 1 && ring[0][0] === ring[n - 1][0] && ring[0][1] === ring[n - 1][1] ? n - 1 : n
}

/** The distance from x, y to the outline of flat rings, positive inside by the even-odd rule (holes outside). */
export function signedDistance(flat: FlatRings, px: number, py: number): number {
  const {xy, start} = flat
  let inside = false, min = Infinity
  for (let r = 0, rings = start.length - 1; r < rings; r++) {
    const s = start[r], e = start[r + 1]
    for (let i = s, j = e - 1; i < e; j = i++) {
      const xi = xy[2 * i], yi = xy[2 * i + 1], xj = xy[2 * j], yj = xy[2 * j + 1]
      if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside
      const d = segmentDistance2(px, py, xi, yi, xj, yj)
      if (d < min) min = d
    }
  }
  const d = Math.sqrt(min)
  return inside ? d : -d
}

/**
 * Whether x, y lies inside nested rings by the even-odd rule (holes outside) and at least `margin` from every edge
 * (0.24.0, from sagan4: a point well inside a region): `signedDistance(flatRingsOf(rings), x, y) >= margin` without
 * flattening, and without a square root per edge. A margin of 0 is `pointInRings` with points on an edge outside.
 */
export function pointInsideBy(rings: readonly PlanarRing[], px: number, py: number, margin: number): boolean {
  let inside = false
  const m2 = margin * margin
  for (const ring of rings) {
    for (let i = 0, n = ring.length, j = n - 1; i < n; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1]
      if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside
      const d = segmentDistance2(px, py, xi, yi, xj, yj)
      if (d < m2 || d === 0) return false
    }
  }
  return inside
}
/** `pointInsideBy` of flat rings (`FlatRings`, as `signedDistance` takes them). */
export function flatPointInsideBy(flat: FlatRings, px: number, py: number, margin: number): boolean {
  const {xy, start} = flat
  let inside = false
  const m2 = margin * margin
  for (let r = 0, rings = start.length - 1; r < rings; r++) {
    const s = start[r], e = start[r + 1]
    for (let i = s, j = e - 1; i < e; j = i++) {
      const xi = xy[2 * i], yi = xy[2 * i + 1], xj = xy[2 * j], yj = xy[2 * j + 1]
      if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside
      const d = segmentDistance2(px, py, xi, yi, xj, yj)
      if (d < m2 || d === 0) return false
    }
  }
  return inside
}

/** The centre of area of the flat ring of vertices `start` to `end - 1`, taken relative to its first vertex; null without area. */
export function flatRingCentroid(xy: ArrayLike<number>, start = 0, end = xy.length >> 1): [number, number] | null {
  if (end <= start) return null
  let a = 0, cx = 0, cy = 0
  const x0 = xy[2 * start], y0 = xy[2 * start + 1]
  for (let i = start, j = end - 1; i < end; j = i++) {
    const ax = xy[2 * j] - x0, ay = xy[2 * j + 1] - y0, bx = xy[2 * i] - x0, by = xy[2 * i + 1] - y0
    const f = ax * by - bx * ay
    cx += (ax + bx) * f; cy += (ay + by) * f; a += f * 3
  }
  return a === 0 ? null : [x0 + cx / a, y0 + cy / a]
}

export interface PoleOptions {
  /** The box the search covers: of the first ring (default, an exterior with its holes) or of every ring (pieces cut by a projection). */
  box?: 'first' | 'all'
  /** At most about this many starting cells (default 65536); slivers start from larger cells. */
  maxCells?: number
}
/**
 * The pole of inaccessibility of flat rings (polylabel): the point farthest inside from their outline, found within
 * `precision` by splitting cells while one may hold a point farther than the best by more than it. Starting guesses
 * are the centre of area of the first ring and the middle of the box. `distance` is the signed distance of the point
 * (`signedDistance`), never below zero.
 */
export function poleOfInaccessibility(flat: FlatRings, precision: number, options: PoleOptions = {}): {x: number; y: number; distance: number} {
  const {xy, start} = flat
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  const last = options.box === 'all' ? start[start.length - 1] : start[1]
  for (let i = start[0]; i < last; i++) {
    const x = xy[2 * i], y = xy[2 * i + 1]
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const w = maxX - minX, hgt = maxY - minY, cap = options.maxCells ?? 65536
  let size = w < hgt ? w : hgt
  if (!(size > 0)) return {x: minX + w / 2, y: minY + hgt / 2, distance: 0}
  if (w / size * (hgt / size) > cap) size = Math.sqrt(w * hgt / cap)
  // A max-heap of cells (centre, half size, distance, the most they may hold), ties by age: the same in every engine.
  const cx: number[] = [], cy: number[] = [], ch: number[] = [], cd: number[] = [], cm: number[] = [], heap: number[] = []
  const above = (a: number, b: number) => cm[a] > cm[b] || (cm[a] === cm[b] && a < b)
  const add = (x: number, y: number, h: number) => {
    const id = cx.length, d = signedDistance(flat, x, y)
    cx.push(x); cy.push(y); ch.push(h); cd.push(d); cm.push(d + h * Math.SQRT2)
    let k = heap.length
    for (; k > 0 && above(id, heap[(k - 1) >> 1]); k = (k - 1) >> 1) heap[k] = heap[(k - 1) >> 1]
    heap[k] = id
  }
  const half = size / 2
  for (let x = minX; x < maxX; x += size) for (let y = minY; y < maxY; y += size) add(x + half, y + half, half)
  const centre = flatRingCentroid(xy, start[0], start[1])
  let bestX = centre ? centre[0] : xy[2 * start[0]], bestY = centre ? centre[1] : xy[2 * start[0] + 1]
  let bestD = signedDistance(flat, bestX, bestY)
  const midX = minX + w / 2, midY = minY + hgt / 2, midD = signedDistance(flat, midX, midY)
  if (midD > bestD) {bestX = midX; bestY = midY; bestD = midD}
  while (heap.length) {
    const c = heap[0], last = heap.pop()!, n = heap.length
    if (n) {
      let k = 0
      for (let child = 1; child < n; child = 2 * k + 1) {
        if (child + 1 < n && above(heap[child + 1], heap[child])) child++
        if (!above(heap[child], last)) break
        heap[k] = heap[child]; k = child
      }
      heap[k] = last
    }
    if (cd[c] > bestD) {bestX = cx[c]; bestY = cy[c]; bestD = cd[c]}
    if (cm[c] - bestD <= precision) continue
    const h = ch[c] / 2, x = cx[c], y = cy[c]
    add(x - h, y - h, h); add(x + h, y - h, h); add(x - h, y + h, h); add(x + h, y + h, h)
  }
  return {x: bestX, y: bestY, distance: bestD > 0 ? bestD : 0}
}

/**
 * A point strictly inside a polygon in linear time: the middle of the widest span of a horizontal line between two
 * vertex heights near the middle of the first ring, holes (the later rings) cut out by the even-odd rule. Null when
 * the first ring has fewer than three vertices or no span has width.
 */
export function scanlinePoint(rings: readonly PlanarRing[]): Position | null {
  const outer = rings[0]
  if (!outer || openCount(outer) < 3) return null
  let lo = Infinity, hi = -Infinity
  for (const p of outer) {if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]}
  const mid = (lo + hi) / 2
  let below = -Infinity, above = Infinity
  for (const ring of rings) for (const p of ring) {
    if (p[1] <= mid) {if (p[1] > below) below = p[1]} else if (p[1] < above) above = p[1]
  }
  const y = (below + above) / 2
  if (!(y > below && y < above)) return null
  const xs: number[] = []
  for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i][1], yj = ring[j][1]
    if ((yi > y) !== (yj > y)) xs.push((ring[j][0] - ring[i][0]) * (y - yi) / (yj - yi) + ring[i][0])
  }
  xs.sort((a, b) => a - b)
  let best = -1, width = 0
  for (let k = 0; k + 1 < xs.length; k += 2) if (xs[k + 1] - xs[k] > width) {width = xs[k + 1] - xs[k]; best = k}
  return best < 0 ? null : [(xs[best] + xs[best + 1]) / 2, y]
}
/** A point strictly inside one ring (`scanlinePoint` of it), or its first vertex when it has no inside. */
export function innerPoint(ring: PlanarRing): Position {
  return scanlinePoint([ring]) ?? [ring[0][0], ring[0][1]]
}
