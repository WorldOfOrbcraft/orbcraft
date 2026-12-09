import type {Position} from 'geojson'
import type {Region, RegionLayer} from './types'
import type {TopologyOptions} from './regions'
import {indexRings, openLength, polygonsOf, type Ring} from './kernel'
import {regionDepths} from './topology'

/**
 * Spatial queries on region partitions: bounds, planar and spherical areas, a lazily refined
 * point and box index, label points and layer statistics. Coordinates are the frame's own
 * (east-positive longitude and north-positive latitude in degrees, or plane units). Results
 * depend only on IEEE basic operations unless noted, so they are the same in every engine.
 * Inputs are never modified.
 */

/** minX, minY, maxX, maxY in frame units. */
export type Box = [number, number, number, number]

/** Bounding box of a region's coordinates in frame units, or null when it has none. */
export function regionBounds(region: Region): Box | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const polygon of polygonsOf(region)) for (const ring of polygon) for (const p of ring) {
    const x = p[0], y = p[1]
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return minX <= maxX && minY <= maxY ? [minX, minY, maxX, maxY] : null
}

/** Bounding box of every region of a layer in frame units, or null when the layer has no coordinates. */
export function regionLayerBounds(layer: RegionLayer): Box | null {
  let out: Box | null = null
  for (const region of layer.regions) {
    const b = regionBounds(region)
    if (!b) continue
    if (!out) out = b
    else {
      if (b[0] < out[0]) out[0] = b[0]
      if (b[1] < out[1]) out[1] = b[1]
      if (b[2] > out[2]) out[2] = b[2]
      if (b[3] > out[3]) out[3] = b[3]
    }
  }
  return out
}

/** Unsigned shoelace area of a ring, closed or open, taken relative to its first vertex for accuracy. */
function ringArea(ring: Ring): number {
  const n = ring.length
  if (n < 3) return 0
  const x0 = ring[0][0], y0 = ring[0][1]
  let a = 0
  for (let i = 1; i + 1 < n; i++) a += (ring[i][0] - x0) * (ring[i + 1][1] - y0) - (ring[i + 1][0] - x0) * (ring[i][1] - y0)
  return (a < 0 ? -a : a) / 2
}
function polygonArea(polygon: Ring[]): number {
  if (!polygon.length) return 0
  let a = ringArea(polygon[0])
  for (let h = 1; h < polygon.length; h++) a -= ringArea(polygon[h])
  return a > 0 ? a : 0
}

/**
 * Planar area in square frame units: exterior minus holes for each polygon (never below
 * zero), summed over the parts. Ring orientation does not matter.
 */
export function regionArea(region: Region): number {
  let a = 0
  for (const polygon of polygonsOf(region)) a += polygonArea(polygon)
  return a
}

const RAD = Math.PI / 180
/** Chamberlain–Duquette sum Σ (λ[i+1] − λ[i−1]) · sin φ[i] of a ring in radians, unsigned. */
function sphericalRingSum(ring: Ring): number {
  const n = openLength(ring)
  if (n < 3) return 0
  let s = 0
  for (let i = 0; i < n; i++) {
    const next = ring[i + 1 === n ? 0 : i + 1], prev = ring[i === 0 ? n - 1 : i - 1]
    s += (next[0] - prev[0]) * RAD * Math.sin(ring[i][1] * RAD)
  }
  return s < 0 ? -s : s
}

/**
 * Area in square metres of a longitude/latitude region on a sphere of radius `radiusM`, by the
 * Chamberlain–Duquette formula R²/2 · Σ (λ[i+1] − λ[i−1]) · sin φ[i]: exterior minus holes for
 * each polygon (never below zero), summed over the parts. Regions must not cross the
 * antimeridian (split them there). Uses `Math.sin`, so the last bits may differ between engines.
 */
export function regionSphericalArea(region: Region, radiusM: number): number {
  let total = 0
  for (const polygon of polygonsOf(region)) {
    if (!polygon.length) continue
    let s = sphericalRingSum(polygon[0])
    for (let h = 1; h < polygon.length; h++) s -= sphericalRingSum(polygon[h])
    if (s > 0) total += s
  }
  return total * radiusM * radiusM / 2
}

// ---------------------------------------------------------------------------------------------
// Point in polygon. The crossing test is the even-odd rule of `pointInRings` in regions.ts: for
// the edge from vertex j to the next vertex i, the ray to +x crosses when (yi > y) !== (yj > y)
// and x < (xj − xi) · (y − yi) / (yj − yi) + xi. Points on a boundary get a fixed answer.

/** Polygons with at least this many vertices are bucketed by y on their first query. */
const BUCKET_MIN = 32

interface Buckets {minY: number; maxY: number; inv: number; nb: number; start: Int32Array; items: Int32Array}
/** A region's rings flattened on its first query. */
interface Shape {
  xy: Float64Array
  /** Index of the vertex after each vertex in its ring. */
  next: Int32Array
  /** First vertex of each polygon; one extra entry marks the end. */
  polyStart: Int32Array
  polyBox: Float64Array
  /** Per polygon: y buckets, null for small polygons, undefined until first needed. */
  buckets: (Buckets | null | undefined)[]
}

function shapeOf(region: Region): Shape {
  const polygons = polygonsOf(region)
  let total = 0
  for (const polygon of polygons) for (const ring of polygon) total += openLength(ring)
  const xy = new Float64Array(total * 2), next = new Int32Array(total)
  const polyStart = new Int32Array(polygons.length + 1), polyBox = new Float64Array(polygons.length * 4)
  let at = 0
  for (let p = 0; p < polygons.length; p++) {
    polyStart[p] = at
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const ring of polygons[p]) {
      const n = openLength(ring), first = at
      for (let i = 0; i < n; i++, at++) {
        const x = ring[i][0], y = ring[i][1]
        xy[2 * at] = x; xy[2 * at + 1] = y
        next[at] = i + 1 === n ? first : at + 1
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
    polyBox[4 * p] = minX; polyBox[4 * p + 1] = minY; polyBox[4 * p + 2] = maxX; polyBox[4 * p + 3] = maxY
  }
  polyStart[polygons.length] = at
  return {xy, next, polyStart, polyBox, buckets: new Array(polygons.length).fill(undefined)}
}

function bucketOf(b: Buckets, y: number): number {
  const k = Math.floor((y - b.minY) * b.inv)
  return k < 0 ? 0 : k >= b.nb ? b.nb - 1 : k
}
/**
 * Edges of a polygon in compressed rows by y band. An edge can cross the horizontal line at y
 * only when y lies in [min(yi, yj), max(yi, yj)); `bucketOf` is monotone, so the band of y lies
 * within the edge's registered range and one band holds every candidate.
 */
function buildBuckets(shape: Shape, p: number): Buckets | null {
  const s = shape.polyStart[p], e = shape.polyStart[p + 1], n = e - s
  if (n < BUCKET_MIN) return null
  const {xy, next} = shape
  const minY = shape.polyBox[4 * p + 1], maxY = shape.polyBox[4 * p + 3]
  if (!(maxY > minY)) return null
  let nb = Math.min(65536, Math.max(1, Math.ceil(n / 4)))
  for (;;) {
    const b: Buckets = {minY, maxY, inv: nb / (maxY - minY), nb, start: new Int32Array(nb + 1), items: new Int32Array(0)}
    const start = b.start
    for (let k = s; k < e; k++) {
      const y0 = xy[2 * k + 1], y1 = xy[2 * next[k] + 1]
      if (y0 === y1) continue
      const lo = bucketOf(b, y0 < y1 ? y0 : y1), hi = bucketOf(b, y0 < y1 ? y1 : y0)
      for (let c = lo; c <= hi; c++) start[c + 1]++
    }
    for (let c = 0; c < nb; c++) start[c + 1] += start[c]
    // Long edges would fill many bands; fewer bands keep memory linear.
    if (start[nb] > 8 * n && nb > 1) {nb = Math.ceil(nb / 2); continue}
    const items = b.items = new Int32Array(start[nb]), fill = start.slice(0, nb)
    for (let k = s; k < e; k++) {
      const y0 = xy[2 * k + 1], y1 = xy[2 * next[k] + 1]
      if (y0 === y1) continue
      const lo = bucketOf(b, y0 < y1 ? y0 : y1), hi = bucketOf(b, y0 < y1 ? y1 : y0)
      for (let c = lo; c <= hi; c++) items[fill[c]++] = k
    }
    return b
  }
}

function polygonContains(shape: Shape, p: number, px: number, py: number): boolean {
  const box = shape.polyBox
  if (px < box[4 * p] || px > box[4 * p + 2] || py < box[4 * p + 1] || py > box[4 * p + 3]) return false
  let buckets = shape.buckets[p]
  if (buckets === undefined) buckets = shape.buckets[p] = buildBuckets(shape, p)
  const {xy, next} = shape
  let inside = false
  if (buckets) {
    const c = bucketOf(buckets, py), items = buckets.items
    for (let t = buckets.start[c], end = buckets.start[c + 1]; t < end; t++) {
      const j = items[t], i = next[j]
      const xi = xy[2 * i], yi = xy[2 * i + 1], xj = xy[2 * j], yj = xy[2 * j + 1]
      if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside
    }
  } else {
    for (let j = shape.polyStart[p], end = shape.polyStart[p + 1]; j < end; j++) {
      const i = next[j]
      const xi = xy[2 * i], yi = xy[2 * i + 1], xj = xy[2 * j], yj = xy[2 * j + 1]
      if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside
    }
  }
  return inside
}
function shapeContains(shape: Shape, px: number, py: number): boolean {
  for (let p = 0, n = shape.polyStart.length - 1; p < n; p++) if (polygonContains(shape, p, px, py)) return true
  return false
}

// ---------------------------------------------------------------------------------------------
// Region index.

export interface RegionIndex {
  readonly layer: RegionLayer
  readonly bounds: Box | null
  /** Indices of every region that contains the point (even-odd rule, holes outside), ascending. */
  allAt(point: Position): number[]
  /**
   * The region at a point: by default the deepest one in the parent hierarchy, and of equal
   * depths the last in layer order (drawn on top). With `depth` only regions at that depth count.
   */
  at(point: Position, options?: {depth?: number}): Region | undefined
  /** Indices of the regions whose bounding box meets the box (edges included), ascending. For viewport culling. */
  inBox(box: Box): number[]
  /** Bounding box of a region, or null when it has no coordinates or the index is out of range. */
  boundsOf(index: number): Box | null
}

class GridIndex implements RegionIndex {
  readonly bounds: Box | null
  private readonly count: number
  /** minX, minY, maxX, maxY per region; `has` marks regions with coordinates. */
  private readonly boxes: Float64Array
  private readonly has: Uint8Array
  private readonly nx: number = 1
  private readonly ny: number = 1
  private readonly invW: number = 1
  private readonly invH: number = 1
  private readonly start: Int32Array
  private readonly items: Int32Array
  private readonly shapes: (Shape | undefined)[]
  private depths: Int32Array | null = null
  private stamp: Int32Array | null = null
  private stampId = 0

  constructor(readonly layer: RegionLayer) {
    const regions = layer.regions, n = this.count = regions.length
    const boxes = this.boxes = new Float64Array(n * 4), has = this.has = new Uint8Array(n)
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, present = 0
    for (let g = 0; g < n; g++) {
      const b = regionBounds(regions[g])
      if (!b) continue
      has[g] = 1; present++
      boxes[4 * g] = b[0]; boxes[4 * g + 1] = b[1]; boxes[4 * g + 2] = b[2]; boxes[4 * g + 3] = b[3]
      if (b[0] < minX) minX = b[0]
      if (b[1] < minY) minY = b[1]
      if (b[2] > maxX) maxX = b[2]
      if (b[3] > maxY) maxY = b[3]
    }
    this.shapes = new Array(n).fill(undefined)
    this.bounds = present ? [minX, minY, maxX, maxY] : null
    if (!present) {this.start = new Int32Array(2); this.items = new Int32Array(0); return}
    const w = maxX - minX, h = maxY - minY
    let nx = 1, ny = 1
    if (w > 0 && h > 0) {
      const size = Math.sqrt(w * h / present)
      nx = Math.ceil(w / size); ny = Math.ceil(h / size)
    } else if (w > 0) nx = present
    else if (h > 0) ny = present
    nx = Math.min(1024, Math.max(1, nx | 0)); ny = Math.min(1024, Math.max(1, ny | 0))
    this.nx = nx; this.ny = ny
    this.invW = w > 0 ? nx / w : 0; this.invH = h > 0 ? ny / h : 0
    const start = this.start = new Int32Array(nx * ny + 1)
    for (let g = 0; g < n; g++) {
      if (!has[g]) continue
      const c0 = this.column(boxes[4 * g]), c1 = this.column(boxes[4 * g + 2]), r0 = this.row(boxes[4 * g + 1]), r1 = this.row(boxes[4 * g + 3])
      for (let c = c0; c <= c1; c++) for (let r = r0, base = c * ny + 1; r <= r1; r++) start[base + r]++
    }
    for (let c = 0, cells = nx * ny; c < cells; c++) start[c + 1] += start[c]
    const items = this.items = new Int32Array(start[nx * ny]), fill = start.slice(0, nx * ny)
    for (let g = 0; g < n; g++) {
      if (!has[g]) continue
      const c0 = this.column(boxes[4 * g]), c1 = this.column(boxes[4 * g + 2]), r0 = this.row(boxes[4 * g + 1]), r1 = this.row(boxes[4 * g + 3])
      for (let c = c0; c <= c1; c++) for (let r = r0, base = c * ny; r <= r1; r++) items[fill[base + r]++] = g
    }
  }
  private column(x: number): number {
    const c = Math.floor((x - this.bounds![0]) * this.invW)
    return c < 0 ? 0 : c >= this.nx ? this.nx - 1 : c
  }
  private row(y: number): number {
    const r = Math.floor((y - this.bounds![1]) * this.invH)
    return r < 0 ? 0 : r >= this.ny ? this.ny - 1 : r
  }
  /** Cell of a point inside the layer bounds, or -1. */
  private cellAt(x: number, y: number): number {
    const b = this.bounds
    if (!b || !(x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3])) return -1
    return this.column(x) * this.ny + this.row(y)
  }
  private contains(g: number, x: number, y: number): boolean {
    const boxes = this.boxes
    if (x < boxes[4 * g] || x > boxes[4 * g + 2] || y < boxes[4 * g + 1] || y > boxes[4 * g + 3]) return false
    return shapeContains(this.shapes[g] ??= shapeOf(this.layer.regions[g]), x, y)
  }
  allAt(point: Position): number[] {
    const x = point[0], y = point[1], cell = this.cellAt(x, y), out: number[] = []
    if (cell < 0) return out
    for (let t = this.start[cell], end = this.start[cell + 1]; t < end; t++) if (this.contains(this.items[t], x, y)) out.push(this.items[t])
    return out
  }
  at(point: Position, options: {depth?: number} = {}): Region | undefined {
    const x = point[0], y = point[1], cell = this.cellAt(x, y)
    if (cell < 0) return undefined
    const depths = this.depths ??= regionDepths(this.layer.regions)
    const wanted = options.depth, items = this.items
    // Candidates from the last in layer order, so the first hit of a depth wins its ties.
    let best = -1, bestDepth = -1
    for (let t = this.start[cell + 1] - 1, end = this.start[cell]; t >= end; t--) {
      const g = items[t], d = depths[g]
      if (wanted === undefined ? d <= bestDepth : d !== wanted) continue
      if (!this.contains(g, x, y)) continue
      if (wanted !== undefined) return this.layer.regions[g]
      best = g; bestDepth = d
    }
    return best < 0 ? undefined : this.layer.regions[best]
  }
  inBox(box: Box): number[] {
    const out: number[] = []
    const b = this.bounds, qx0 = box[0], qy0 = box[1], qx1 = box[2], qy1 = box[3]
    if (!b || !(qx0 <= qx1 && qy0 <= qy1) || qx0 > b[2] || qx1 < b[0] || qy0 > b[3] || qy1 < b[1]) return out
    const boxes = this.boxes, has = this.has
    const hit = (g: number) => has[g] === 1 && boxes[4 * g] <= qx1 && boxes[4 * g + 2] >= qx0 && boxes[4 * g + 1] <= qy1 && boxes[4 * g + 3] >= qy0
    const c0 = this.column(qx0), c1 = this.column(qx1), r0 = this.row(qy0), r1 = this.row(qy1)
    if ((c1 - c0 + 1) * (r1 - r0 + 1) >= this.count) {
      for (let g = 0; g < this.count; g++) if (hit(g)) out.push(g)
      return out
    }
    const stamp = this.stamp ??= new Int32Array(this.count)
    if (++this.stampId > 0x7fffffff - 1) {stamp.fill(0); this.stampId = 1}
    const id = this.stampId, items = this.items
    for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) {
      const cell = c * this.ny + r
      for (let t = this.start[cell], end = this.start[cell + 1]; t < end; t++) {
        const g = items[t]
        if (stamp[g] === id) continue
        stamp[g] = id
        if (hit(g)) out.push(g)
      }
    }
    return out.sort((p, q) => p - q)
  }
  boundsOf(index: number): Box | null {
    if (!(index >= 0 && index < this.count) || !this.has[index]) return null
    const at = 4 * index
    return [this.boxes[at], this.boxes[at + 1], this.boxes[at + 2], this.boxes[at + 3]]
  }
}

/**
 * Builds a point and box index over a layer: region bounding boxes in a uniform grid. Each
 * region's rings are flattened on its first point query, and polygons with many vertices are
 * bucketed by y then, so a query reads one band of edges. The layer must not change afterwards.
 */
export function createRegionIndex(layer: RegionLayer): RegionIndex {
  return new GridIndex(layer)
}

const cache = new WeakMap<RegionLayer, RegionIndex>()
/** The index of a layer object, built once per object and kept while the object lives. */
export function regionIndexOf(layer: RegionLayer): RegionIndex {
  let index = cache.get(layer)
  if (!index) cache.set(layer, index = createRegionIndex(layer))
  return index
}
/** The region at a point (see `RegionIndex.at`), with the cached index of the layer. */
export function regionAt(layer: RegionLayer, point: Position, options?: {depth?: number}): Region | undefined {
  return regionIndexOf(layer).at(point, options)
}

// ---------------------------------------------------------------------------------------------
// Label points: pole of inaccessibility by grid subdivision with a priority queue.

/** Rings with more vertices than this are simplified before the search. */
const SIMPLIFY_MIN = 256

/** Flat rings: x, y of open ring vertices and the first vertex of each ring. */
interface Flat {xy: Float64Array; start: Int32Array}

/** Indices of the vertices kept by Douglas–Peucker on an open ring with tolerance `tol`. */
function simplifyRing(ring: Ring, n: number, tol: number): number[] {
  // Anchors: the first vertex and the vertex farthest from it (first of equals).
  const x0 = ring[0][0], y0 = ring[0][1]
  let far = 0, farD = -1
  for (let i = 1; i < n; i++) {
    const dx = ring[i][0] - x0, dy = ring[i][1] - y0, d = dx * dx + dy * dy
    if (d > farD) {farD = d; far = i}
  }
  const keep = new Uint8Array(n + 1)
  keep[0] = keep[far] = keep[n] = 1
  const tol2 = tol * tol, stack = [0, far, far, n]
  while (stack.length) {
    const b = stack.pop()!, a = stack.pop()!
    if (b - a < 2) continue
    const ax = ring[a][0], ay = ring[a][1], bx = ring[b === n ? 0 : b][0], by = ring[b === n ? 0 : b][1]
    let best = -1, bestD = tol2
    for (let i = a + 1; i < b; i++) {
      const d = segmentDistance2(ring[i][0], ring[i][1], ax, ay, bx, by)
      if (d > bestD) {bestD = d; best = i}
    }
    if (best < 0) continue
    keep[best] = 1
    stack.push(a, best, best, b)
  }
  const out: number[] = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i)
  return out
}
/** The polygon's rings as flat arrays, rings longer than SIMPLIFY_MIN simplified with `tol` (0 keeps them). */
function flatten(polygon: Ring[], tol: number): Flat | null {
  const xs: number[] = [], starts: number[] = []
  for (let h = 0; h < polygon.length; h++) {
    const ring = polygon[h], n = openLength(ring)
    if (n < 3) {if (h === 0) return null; continue}
    let kept: number[] | null = null
    if (tol > 0 && n > SIMPLIFY_MIN) {
      kept = simplifyRing(ring, n, tol)
      // A collapsed exterior keeps its detail; a collapsed hole is left out (the result is checked anyway).
      if (kept.length < 3) {if (h > 0) continue; kept = null}
    }
    starts.push(xs.length / 2)
    if (kept) for (const i of kept) xs.push(ring[i][0], ring[i][1])
    else for (let i = 0; i < n; i++) xs.push(ring[i][0], ring[i][1])
  }
  starts.push(xs.length / 2)
  return {xy: Float64Array.from(xs), start: Int32Array.from(starts)}
}

function segmentDistance2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  let x = ax, y = ay
  const dx = bx - ax, dy = by - ay
  if (dx !== 0 || dy !== 0) {
    const t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)
    if (t > 1) {x = bx; y = by} else if (t > 0) {x += dx * t; y += dy * t}
  }
  const ex = px - x, ey = py - y
  return ex * ex + ey * ey
}
/** Distance from a point to the outline, positive inside (even-odd rule, holes outside). */
function signedDistance(flat: Flat, px: number, py: number): number {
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

/** Max-heap of cells by potential, ties by insertion order. */
class CellQueue {
  x = new Float64Array(64); y = new Float64Array(64); h = new Float64Array(64); d = new Float64Array(64); max = new Float64Array(64)
  seq = new Float64Array(64)
  heap = new Int32Array(64)
  size = 0
  private cells = 0
  private before(a: number, b: number): boolean {
    return this.max[a] > this.max[b] || (this.max[a] === this.max[b] && this.seq[a] < this.seq[b])
  }
  push(x: number, y: number, h: number, d: number) {
    const id = this.cells++
    if (id >= this.x.length) {
      const grow = <T extends Float64Array | Int32Array>(a: T): T => {const b = new (a.constructor as {new (n: number): T})(a.length * 2); b.set(a); return b}
      this.x = grow(this.x); this.y = grow(this.y); this.h = grow(this.h); this.d = grow(this.d); this.max = grow(this.max); this.seq = grow(this.seq)
    }
    if (this.size >= this.heap.length) {const b = new Int32Array(this.heap.length * 2); b.set(this.heap); this.heap = b}
    this.x[id] = x; this.y[id] = y; this.h[id] = h; this.d[id] = d; this.max[id] = d + h * Math.SQRT2; this.seq[id] = id
    let k = this.size++
    const heap = this.heap
    while (k > 0) {
      const parent = (k - 1) >> 1
      if (!this.before(id, heap[parent])) break
      heap[k] = heap[parent]; k = parent
    }
    heap[k] = id
  }
  pop(): number {
    const heap = this.heap, top = heap[0], last = heap[--this.size]
    let k = 0
    for (;;) {
      let child = 2 * k + 1
      if (child >= this.size) break
      if (child + 1 < this.size && this.before(heap[child + 1], heap[child])) child++
      if (!this.before(heap[child], last)) break
      heap[k] = heap[child]; k = child
    }
    if (this.size > 0) heap[k] = last
    return top
  }
}

/** Pole of inaccessibility of flat rings within `precision`. */
function polylabel(flat: Flat, precision: number): [number, number] {
  const {xy, start} = flat
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (let i = start[0]; i < start[1]; i++) {
    const x = xy[2 * i], y = xy[2 * i + 1]
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const w = maxX - minX, hgt = maxY - minY
  let size = w < hgt ? w : hgt
  if (!(size > 0)) return [minX + w / 2, minY + hgt / 2]
  // Slivers: at most about 65536 starting cells.
  if (w / size * (hgt / size) > 65536) size = Math.sqrt(w * hgt / 65536)
  const queue = new CellQueue()
  const add = (x: number, y: number, h: number) => queue.push(x, y, h, signedDistance(flat, x, y))
  const half = size / 2
  for (let x = minX; x < maxX; x += size) for (let y = minY; y < maxY; y += size) add(x + half, y + half, half)
  // Starting guesses: the area centroid of the exterior, then the middle of the box.
  let a = 0, cx = 0, cy = 0
  const x0 = xy[2 * start[0]], y0 = xy[2 * start[0] + 1]
  for (let i = start[0], j = start[1] - 1; i < start[1]; j = i++) {
    const ax = xy[2 * j] - x0, ay = xy[2 * j + 1] - y0, bx = xy[2 * i] - x0, by = xy[2 * i + 1] - y0
    const f = ax * by - bx * ay
    cx += (ax + bx) * f; cy += (ay + by) * f; a += f * 3
  }
  let bestX = a === 0 ? x0 : x0 + cx / a, bestY = a === 0 ? y0 : y0 + cy / a
  let bestD = signedDistance(flat, bestX, bestY)
  const midX = minX + w / 2, midY = minY + hgt / 2, midD = signedDistance(flat, midX, midY)
  if (midD > bestD) {bestX = midX; bestY = midY; bestD = midD}
  while (queue.size) {
    const c = queue.pop()
    if (queue.d[c] > bestD) {bestX = queue.x[c]; bestY = queue.y[c]; bestD = queue.d[c]}
    if (queue.max[c] - bestD <= precision) continue
    const h = queue.h[c] / 2, x = queue.x[c], y = queue.y[c]
    add(x - h, y - h, h); add(x + h, y - h, h); add(x - h, y + h, h); add(x + h, y + h, h)
  }
  return [bestX, bestY]
}

/**
 * Label point of a region: the point of its largest polygon farthest from the outline (pole of
 * inaccessibility), with `distance` to the original outline in frame units. `precision`
 * (frame units) defaults to 1% of the shorter side of the polygon's bounding box. Rings with
 * many vertices are simplified on a copy first (Douglas–Peucker, half the precision); the point
 * is checked against the original polygon and the search repeats with less simplification, at
 * last on the original, when it falls outside. Null when the region has no coordinates.
 */
export function regionLabelPoint(region: Region, options: {precision?: number} = {}): {point: Position; distance: number} | null {
  const polygons = polygonsOf(region)
  let polygon: Ring[] | null = null, area = -1
  for (const candidate of polygons) {
    if (!candidate.length || !candidate[0].length) continue
    const a = polygonArea(candidate)
    if (a > area) {area = a; polygon = candidate}
  }
  if (!polygon) return null
  const exterior = polygon[0]
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const p of exterior) {
    if (p[0] < minX) minX = p[0]
    if (p[0] > maxX) maxX = p[0]
    if (p[1] < minY) minY = p[1]
    if (p[1] > maxY) maxY = p[1]
  }
  const original = flatten(polygon, 0)
  const w = maxX - minX, h = maxY - minY, side = w < h ? w : h
  if (!original || !(side > 0)) return {point: [minX + w / 2, minY + h / 2], distance: 0}
  const precision = options.precision !== undefined && options.precision > 0 ? options.precision : side / 100
  let simplify = false
  for (const ring of polygon) if (openLength(ring) > SIMPLIFY_MIN) simplify = true
  if (simplify) {
    for (const tol of [precision / 2, precision / 8, precision / 32]) {
      const flat = flatten(polygon, tol)
      if (!flat) continue
      const [x, y] = polylabel(flat, precision)
      const d = signedDistance(original, x, y)
      if (d > 0) return {point: [x, y], distance: d}
    }
  }
  const [x, y] = polylabel(original, precision)
  const d = signedDistance(original, x, y)
  return {point: [x, y], distance: d > 0 ? d : 0}
}

// ---------------------------------------------------------------------------------------------
// Statistics.

export interface RegionLayerStats {
  regions: number
  polygons: number
  rings: number
  /** Ring vertices without closing duplicates. */
  vertices: number
  distinctVertices: number
  distinctEdges: number
  /** Edges used by two or more rings. */
  sharedEdges: number
  bounds: Box | null
  /** depths[d] = number of regions at depth d of the parent hierarchy. */
  depths: number[]
}

/** Counts of a layer's regions, rings, vertices and edges, with vertices merged within `tolerance` (default 1e-9). */
export function regionLayerStats(layer: RegionLayer, options: TopologyOptions = {}): RegionLayerStats {
  const index = indexRings([layer], options.tolerance ?? 1e-9)
  let polygons = 0
  for (const region of layer.regions) polygons += polygonsOf(region).length
  const {start, edge, table} = index
  const lastRing = new Int32Array(table.count).fill(-1), uses = new Uint8Array(table.count)
  let shared = 0
  for (let r = 0; r < index.rings; r++) for (let o = start[r]; o < start[r + 1]; o++) {
    const e = edge[o]
    if (e < 0 || lastRing[e] === r) continue
    lastRing[e] = r
    if (uses[e] < 2 && ++uses[e] === 2) shared++
  }
  const depths: number[] = []
  const level = regionDepths(layer.regions)
  for (let g = 0; g < level.length; g++) {
    while (depths.length <= level[g]) depths.push(0)
    depths[level[g]]++
  }
  return {
    regions: layer.regions.length, polygons, rings: index.rings, vertices: index.vertex.length,
    distinctVertices: index.vertices.count, distinctEdges: table.count, sharedEdges: shared,
    bounds: regionLayerBounds(layer), depths,
  }
}
