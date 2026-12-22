import type {Position} from '../core/geojson'
import type {Region} from './types'
import {mulberry32Next, mulberry32Value} from '../core/random'

/**
 * Shared internals of the region geometry modules: vertex and edge tables on quantized
 * coordinates, a uniform segment grid, the seeded generator and exact 12-digit rounding.
 * Everything here is deterministic and uses only IEEE basic operations, so results are the
 * same in every JavaScript engine.
 */

export type Ring = Position[]

export function polygonsOf(region: Region): Ring[][] {
  return region.geometry.type === 'Polygon' ? [region.geometry.coordinates] : region.geometry.coordinates
}
/** Number of vertices of a ring without the closing duplicate. */
export function openLength(ring: Ring): number {
  const n = ring.length
  return n > 1 && ring[0][0] === ring[n - 1][0] && ring[0][1] === ring[n - 1][1] ? n - 1 : n
}
/** Ring without the closing duplicate. */
export function openRing(ring: Ring): Ring {
  const n = openLength(ring)
  return n === ring.length ? ring : ring.slice(0, n)
}
/** Key of a vertex: its coordinates in units of `tolerance`. Vertices with the same key are the same vertex. */
export function vertexKey(p: Position, tolerance = 1e-9): string {
  return `${Math.round(p[0] / tolerance)},${Math.round(p[1] / tolerance)}`
}
/**
 * Direction-independent key of the edge between two vertices: the two vertex keys in string
 * order, joined by `|`. This is the key of `RefinedLayer.edges` and of refinement overrides.
 */
export function edgeKey(a: Position, b: Position, tolerance = 1e-9): string {
  const ka = vertexKey(a, tolerance), kb = vertexKey(b, tolerance)
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
}

/** FNV-1a (32 bits): the one implementation is core/hash (0.35.0), re-exported for existing imports of this module. */
export {fnv1a} from '../core/hash'
/** Alias of `core/random` mulberry32, kept for existing imports of `content/kernel`. */
export {mulberry32} from '../core/random'

const POW10 = [1, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22]
let shift = 9
const exactRound12 = (v: number) => Number(v.toPrecision(12))
/**
 * `Number(v.toPrecision(12))`, about ten times faster. The value is scaled by an exact power of
 * ten into [1e11, 1e12), rounded to an integer and divided back; both steps are correctly rounded,
 * so the result is the same double. Values within 0.001 of a rounding tie, and values outside
 * [1e-10, 1e12), take the exact path.
 */
export function round12(v: number): number {
  const a = v < 0 ? -v : v
  if (!(a >= 1e-10 && a < 1e12)) return a === 0 ? 0 : exactRound12(v)
  let k = shift, p = a * POW10[k]
  if (!(p >= 1e11 && p < 1e12)) {
    k = 0
    while (k < 22 && a * POW10[k] < 1e11) k++
    p = a * POW10[k]
    if (!(p >= 1e11 && p < 1e12)) return exactRound12(v)
    shift = k
  }
  const whole = Math.floor(p), rest = p - whole
  if (rest > 0.499 && rest < 0.501) return exactRound12(v)
  const m = (rest < 0.5 ? whole : whole + 1) / POW10[k]
  return v < 0 ? -m : m
}

// Seeded midpoint displacement into a flat scratch buffer. Module state is safe: generation never calls user code.
// 0.45: a loop over an explicit stack instead of a recursion over module-level variables (0.44 and before). A segment
// draws its midpoint before its halves (pre-order) and the points come out in order (left half, midpoint, right half),
// so the generator's states, the length limit and the points are those of the recursion, bit for bit; the loop keeps
// every value in a local, which a function that has not yet been compiled to its top tier runs about twice as fast
// (tools/perf/library.ts measures the replay of a recipe after a single warm-up).
let gBuffer = new Float64Array(4096)
// Five numbers a task: px, py, qx, qy and depth for a segment; mx, my and a depth of -1 for a point to write. Depth
// stops at 24, so at most 1 + 2 · 25 tasks wait at once.
const gStack = new Float64Array(5 * 64)
const EMPTY = new Float64Array(0)
/**
 * Interior points (x, y interleaved) of the segment a→b refined by seeded midpoint displacement
 * until no piece is longer than `maxSegment`. `hash` seeds the generator, `cap` limits the
 * displacement of one step in frame units and `limit` the number of points.
 */
export function displace(ax: number, ay: number, bx: number, by: number, maxSegment: number, roughness: number, hash: number, limit: number, cap: number): Float64Array {
  const stack = gStack
  let state = hash >>> 0, count = 0, buffer = gBuffer, top = 1
  stack[0] = ax; stack[1] = ay; stack[2] = bx; stack[3] = by; stack[4] = 0
  while (top > 0) {
    const at = --top * 5, px = stack[at], py = stack[at + 1], depth = stack[at + 4]
    if (depth < 0) {
      if (count * 2 + 2 > buffer.length) {const next = new Float64Array(buffer.length * 2); next.set(buffer); buffer = gBuffer = next}
      buffer[count * 2] = px; buffer[count * 2 + 1] = py; count++
      continue
    }
    const qx = stack[at + 2], qy = stack[at + 3]
    const dx = qx - px, dy = qy - py, length = Math.sqrt(dx * dx + dy * dy)
    if (length <= maxSegment || count >= limit || depth > 24) continue
    state = mulberry32Next(state)
    const offset = (mulberry32Value(state) * 2 - 1) * roughness * Math.min(1, cap / length)
    const mx = round12(px + dx / 2 - dy * offset), my = round12(py + dy / 2 + dx * offset)
    // Last in, first out: the right half, then the midpoint, then the left half on top.
    stack[at] = mx; stack[at + 1] = my; stack[at + 2] = qx; stack[at + 3] = qy; stack[at + 4] = depth + 1
    stack[at + 5] = mx; stack[at + 6] = my; stack[at + 9] = -1
    stack[at + 10] = px; stack[at + 11] = py; stack[at + 12] = mx; stack[at + 13] = my; stack[at + 14] = depth + 1
    top += 3
  }
  return count ? buffer.slice(0, count * 2) : EMPTY
}

/** Distinct vertices keyed by their quantized coordinates (open addressing, no strings). */
export class VertexTable {
  count = 0
  /** First-seen coordinates of each vertex. */
  x: Float64Array
  y: Float64Array
  private qx: Float64Array
  private qy: Float64Array
  private slots: Int32Array
  private mask: number
  private keys: (string | undefined)[] = []
  constructor(readonly tolerance: number, capacity = 256) {
    let size = 16
    while (size < capacity * 2) size *= 2
    this.slots = new Int32Array(size).fill(-1)
    this.mask = size - 1
    this.x = new Float64Array(size / 2); this.y = new Float64Array(size / 2)
    this.qx = new Float64Array(size / 2); this.qy = new Float64Array(size / 2)
  }
  /** Id of the vertex at (px, py), added when new. */
  add(px: number, py: number): number {
    const qx = Math.round(px / this.tolerance), qy = Math.round(py / this.tolerance)
    let h = Math.imul(qx | 0, 0x9e3779b1) ^ Math.imul(qy | 0, 0x85ebca6b) ^ Math.imul((qx / 4294967296) | 0, 0xc2b2ae35) ^ Math.imul((qy / 4294967296) | 0, 0x27d4eb2f)
    h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12
    let slot = h & this.mask
    const slots = this.slots
    for (;;) {
      const id = slots[slot]
      if (id < 0) break
      if (this.qx[id] === qx && this.qy[id] === qy) return id
      slot = (slot + 1) & this.mask
    }
    const id = this.count++
    if (id >= this.x.length) this.grow()
    // `grow` rehashes, so the free slot is looked up again.
    if (slots !== this.slots) {
      slot = h & this.mask
      while (this.slots[slot] >= 0) slot = (slot + 1) & this.mask
    }
    this.slots[slot] = id
    this.x[id] = px; this.y[id] = py; this.qx[id] = qx; this.qy[id] = qy
    return id
  }
  /** Id of the vertex at (px, py), or -1. */
  find(px: number, py: number): number {
    const qx = Math.round(px / this.tolerance), qy = Math.round(py / this.tolerance)
    let h = Math.imul(qx | 0, 0x9e3779b1) ^ Math.imul(qy | 0, 0x85ebca6b) ^ Math.imul((qx / 4294967296) | 0, 0xc2b2ae35) ^ Math.imul((qy / 4294967296) | 0, 0x27d4eb2f)
    h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12
    for (let slot = h & this.mask; ; slot = (slot + 1) & this.mask) {
      const id = this.slots[slot]
      if (id < 0) return -1
      if (this.qx[id] === qx && this.qy[id] === qy) return id
    }
  }
  /** The vertex key string, the same as `vertexKey` of its coordinates. */
  key(id: number): string {
    return this.keys[id] ??= `${this.qx[id]},${this.qy[id]}`
  }
  private grow() {
    const capacity = this.x.length * 2
    const copy = (from: Float64Array) => {const to = new Float64Array(capacity); to.set(from); return to}
    this.x = copy(this.x); this.y = copy(this.y); this.qx = copy(this.qx); this.qy = copy(this.qy)
    const size = capacity * 2
    this.slots = new Int32Array(size).fill(-1)
    this.mask = size - 1
    for (let id = 0; id < this.count - 1; id++) {
      const qx = this.qx[id], qy = this.qy[id]
      let h = Math.imul(qx | 0, 0x9e3779b1) ^ Math.imul(qy | 0, 0x85ebca6b) ^ Math.imul((qx / 4294967296) | 0, 0xc2b2ae35) ^ Math.imul((qy / 4294967296) | 0, 0x27d4eb2f)
      h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12
      let slot = h & this.mask
      while (this.slots[slot] >= 0) slot = (slot + 1) & this.mask
      this.slots[slot] = id
    }
  }
}

/** Distinct unordered pairs of vertex ids: the edges of a partition. */
export class EdgeTable {
  count = 0
  /** End points of each edge with `lo < hi`. */
  lo: Int32Array
  hi: Int32Array
  private slots: Int32Array
  private mask: number
  constructor(capacity = 256) {
    let size = 16
    while (size < capacity * 2) size *= 2
    this.slots = new Int32Array(size).fill(-1)
    this.mask = size - 1
    this.lo = new Int32Array(size / 2); this.hi = new Int32Array(size / 2)
  }
  private static hash(lo: number, hi: number): number {
    let h = Math.imul(lo, 0x9e3779b1) ^ Math.imul(hi, 0x85ebca6b)
    h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12
    return h
  }
  /** Id of the edge between two different vertices, or -1. */
  find(u: number, v: number): number {
    const lo = u < v ? u : v, hi = u < v ? v : u
    let slot = EdgeTable.hash(lo, hi) & this.mask
    for (;;) {
      const id = this.slots[slot]
      if (id < 0) return -1
      if (this.lo[id] === lo && this.hi[id] === hi) return id
      slot = (slot + 1) & this.mask
    }
  }
  /** Id of the edge between two different vertices, added when new. */
  add(u: number, v: number): number {
    const lo = u < v ? u : v, hi = u < v ? v : u
    const h = EdgeTable.hash(lo, hi)
    let slot = h & this.mask
    for (;;) {
      const id = this.slots[slot]
      if (id < 0) break
      if (this.lo[id] === lo && this.hi[id] === hi) return id
      slot = (slot + 1) & this.mask
    }
    const id = this.count++
    if (id >= this.lo.length) {
      this.grow()
      slot = h & this.mask
      while (this.slots[slot] >= 0) slot = (slot + 1) & this.mask
    }
    this.slots[slot] = id
    this.lo[id] = lo; this.hi[id] = hi
    return id
  }
  private grow() {
    const capacity = this.lo.length * 2
    const lo = new Int32Array(capacity), hi = new Int32Array(capacity)
    lo.set(this.lo); hi.set(this.hi)
    this.lo = lo; this.hi = hi
    const size = capacity * 2
    this.slots = new Int32Array(size).fill(-1)
    this.mask = size - 1
    for (let id = 0; id < this.count - 1; id++) {
      let slot = EdgeTable.hash(lo[id], hi[id]) & this.mask
      while (this.slots[slot] >= 0) slot = (slot + 1) & this.mask
      this.slots[slot] = id
    }
  }
}

/**
 * Uniform grid over segments in compressed rows: `items[start[c]..start[c + 1])` are the
 * segments that may touch cell `c`. Short segments are registered by bounding box, long diagonal
 * ones column by column. Every cell within `pad` of a segment contains it, so two segments that
 * intersect, or a point within `pad` of a segment, always meet in at least one cell.
 */
export class SegmentGrid {
  readonly nx: number
  readonly ny: number
  readonly minX: number
  readonly minY: number
  private readonly invW: number
  private readonly invH: number
  private readonly cellW: number
  private readonly cellH: number
  start: Int32Array
  items: Int32Array = new Int32Array(0)
  /**
   * Cell range of each segment as first column, first row, last column, last row; a first
   * column of -1 marks a long diagonal segment whose cells come from `cells`.
   */
  range: Int32Array = new Int32Array(0)
  /** Cells of the last `cells` call. */
  scratch = new Int32Array(64)
  /**
   * @param coords x0, y0, x1, y1 of each segment
   * @param perCell wanted mean number of segments per cell
   */
  constructor(readonly coords: Float64Array, readonly n: number, readonly pad = 0, perCell = 2) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (let i = 0, end = n * 4; i < end; i += 2) {
      const x = coords[i], y = coords[i + 1]
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
    if (!(minX <= maxX && minY <= maxY)) {minX = minY = 0; maxX = maxY = 0}
    const w = maxX - minX, h = maxY - minY
    let nx = 1, ny = 1
    const wanted = Math.max(1, n / perCell)
    if (w > 0 && h > 0) {
      const size = Math.sqrt(w * h / wanted)
      nx = Math.ceil(w / size); ny = Math.ceil(h / size)
    } else if (w > 0) nx = Math.ceil(wanted)
    else if (h > 0) ny = Math.ceil(wanted)
    nx = Math.min(4096, Math.max(1, nx | 0)); ny = Math.min(4096, Math.max(1, ny | 0))
    this.nx = nx; this.ny = ny; this.minX = minX; this.minY = minY
    this.cellW = w > 0 ? w / nx : 1; this.cellH = h > 0 ? h / ny : 1
    this.invW = 1 / this.cellW; this.invH = 1 / this.cellH
    this.start = new Int32Array(nx * ny + 1)
    this.build()
  }
  /** The column of an x (the first or last one outside the grid); cell `column * ny + row` holds a point. */
  column(x: number): number {
    const c = Math.floor((x - this.minX) * this.invW)
    return c < 0 ? 0 : c >= this.nx ? this.nx - 1 : c
  }
  row(y: number): number {
    const r = Math.floor((y - this.minY) * this.invH)
    return r < 0 ? 0 : r >= this.ny ? this.ny - 1 : r
  }
  /** The cell that contains a point. */
  cellOf(x: number, y: number): number {
    return this.column(x) * this.ny + this.row(y)
  }
  /** Writes the cells of a segment into `scratch` and returns how many. */
  cells(x0: number, y0: number, x1: number, y1: number): number {
    const pad = this.pad
    const loX = x0 < x1 ? x0 : x1, hiX = x0 < x1 ? x1 : x0, loY = y0 < y1 ? y0 : y1, hiY = y0 < y1 ? y1 : y0
    const c0 = this.column(loX - pad), c1 = this.column(hiX + pad), r0 = this.row(loY - pad), r1 = this.row(hiY + pad)
    const columns = c1 - c0 + 1, rows = r1 - r0 + 1
    let out = this.scratch, k = 0
    if (columns * rows <= 8 || columns < 3 || rows < 3) {
      if (columns * rows > out.length) out = this.scratch = new Int32Array(columns * rows * 2)
      for (let c = c0; c <= c1; c++) for (let r = r0, base = c * this.ny; r <= r1; r++) out[k++] = base + r
      return k
    }
    // A long diagonal segment: only the rows it passes in each column.
    const slope = (y1 - y0) / (x1 - x0)
    const slack = this.cellH * 1e-6 + (Math.abs(y0) + Math.abs(y1)) * 1e-12 + pad
    for (let c = c0; c <= c1; c++) {
      let xa = this.minX + c * this.cellW - pad, xb = this.minX + (c + 1) * this.cellW + pad
      if (xa < loX) xa = loX; else if (xa > hiX) xa = hiX
      if (xb < loX) xb = loX; else if (xb > hiX) xb = hiX
      const ya = y0 + (xa - x0) * slope, yb = y0 + (xb - x0) * slope
      const ra = this.row((ya < yb ? ya : yb) - slack), rb = this.row((ya < yb ? yb : ya) + slack)
      if (k + rb - ra + 1 > out.length) {const next = new Int32Array((k + rb - ra + 1) * 2); next.set(out); out = this.scratch = next}
      for (let r = ra, base = c * this.ny; r <= rb; r++) out[k++] = base + r
    }
    return k
  }
  private build() {
    const {coords, n, start, pad, ny} = this
    const range = this.range = new Int32Array(n * 4)
    for (let i = 0, at = 0; i < n; i++, at += 4) {
      const x0 = coords[at], y0 = coords[at + 1], x1 = coords[at + 2], y1 = coords[at + 3]
      const c0 = this.column((x0 < x1 ? x0 : x1) - pad), c1 = this.column((x0 < x1 ? x1 : x0) + pad)
      const r0 = this.row((y0 < y1 ? y0 : y1) - pad), r1 = this.row((y0 < y1 ? y1 : y0) + pad)
      const columns = c1 - c0 + 1, rows = r1 - r0 + 1
      if (columns * rows <= 8 || columns < 3 || rows < 3) {
        range[at] = c0; range[at + 1] = r0; range[at + 2] = c1; range[at + 3] = r1
        for (let c = c0; c <= c1; c++) for (let r = r0, base = c * ny + 1; r <= r1; r++) start[base + r]++
      } else {
        range[at] = -1
        const k = this.cells(x0, y0, x1, y1), cells = this.scratch
        for (let j = 0; j < k; j++) start[cells[j] + 1]++
      }
    }
    for (let c = 0, total = start.length - 1; c < total; c++) start[c + 1] += start[c]
    const items = this.items = new Int32Array(start[start.length - 1])
    const next = start.slice(0, start.length - 1)
    for (let i = 0, at = 0; i < n; i++, at += 4) {
      if (range[at] >= 0) {
        for (let c = range[at], c1 = range[at + 2]; c <= c1; c++) for (let r = range[at + 1], r1 = range[at + 3], base = c * ny; r <= r1; r++) items[next[base + r]++] = i
      } else {
        const k = this.cells(coords[at], coords[at + 1], coords[at + 2], coords[at + 3]), cells = this.scratch
        for (let j = 0; j < k; j++) items[next[cells[j]]++] = i
      }
    }
  }
}

/** Every ring of some layers as vertex and edge ids, in region, polygon and ring order. */
export interface RingIndex {
  vertices: VertexTable
  table: EdgeTable
  rings: number
  /** Offset of each ring's first vertex in `vertex` and `edge`; one extra entry marks the end. */
  start: Int32Array
  /** Vertex id of each ring vertex (closing duplicates left out). */
  vertex: Int32Array
  /** Edge from each ring vertex to the next one, or -1 when both are the same vertex. */
  edge: Int32Array
  ringLayer: Int32Array
  /** Index of the ring's region in its layer. */
  ringRegion: Int32Array
  ringPolygon: Int32Array
  /** Position of the ring in its polygon: 0 is the exterior, the rest are holes. */
  ringHole: Int32Array
}
export function indexRings(layers: readonly {regions: readonly Region[]}[], tolerance: number): RingIndex {
  let rings = 0, total = 0
  for (const layer of layers) for (const region of layer.regions) for (const polygon of polygonsOf(region)) for (const ring of polygon) {rings++; total += openLength(ring)}
  const vertices = new VertexTable(tolerance, Math.max(256, total >> 1)), table = new EdgeTable(Math.max(256, total >> 1))
  const start = new Int32Array(rings + 1), vertex = new Int32Array(total), edge = new Int32Array(total)
  const ringLayer = new Int32Array(rings), ringRegion = new Int32Array(rings), ringPolygon = new Int32Array(rings), ringHole = new Int32Array(rings)
  let r = 0, at = 0
  for (let l = 0; l < layers.length; l++) {
    const regions = layers[l].regions
    for (let g = 0; g < regions.length; g++) {
      const polygons = polygonsOf(regions[g])
      for (let p = 0; p < polygons.length; p++) for (let h = 0; h < polygons[p].length; h++, r++) {
        const ring = polygons[p][h], n = openLength(ring)
        start[r] = at; ringLayer[r] = l; ringRegion[r] = g; ringPolygon[r] = p; ringHole[r] = h
        for (let i = 0; i < n; i++) vertex[at + i] = vertices.add(ring[i][0], ring[i][1])
        for (let i = 0; i < n; i++) {
          const u = vertex[at + i], v = vertex[at + (i + 1 === n ? 0 : i + 1)]
          edge[at + i] = u === v ? -1 : table.add(u, v)
        }
        at += n
      }
    }
  }
  start[rings] = at
  return {vertices, table, rings, start, vertex, edge, ringLayer, ringRegion, ringPolygon, ringHole}
}

/** Lists grouped by key in compressed rows: `items[start[k]..start[k + 1])` are the members of key `k`, in input order. */
export function groupBy(keys: Int32Array, count: number, groups: number): {start: Int32Array; items: Int32Array} {
  const start = new Int32Array(groups + 1)
  for (let i = 0; i < count; i++) if (keys[i] >= 0) start[keys[i] + 1]++
  for (let k = 0; k < groups; k++) start[k + 1] += start[k]
  const items = new Int32Array(start[groups]), next = start.slice(0, groups)
  for (let i = 0; i < count; i++) if (keys[i] >= 0) items[next[keys[i]]++] = i
  return {start, items}
}

// Adjacency, topology checks and arc construction can share a read-only index.
// Retain one moderate layer. Check all coordinates and ring ownership before
// reuse because callers may edit a source array in place.
let previous: {layer:WeakRef<object>; tolerance:number; index:RingIndex} | undefined
export function sharedRingIndex(layers:readonly {regions:readonly Region[]}[], tolerance:number): RingIndex {
  if(layers.length!==1) return indexRings(layers,tolerance)
  const layer=layers[0]
  if(previous?.layer.deref()===layer && previous.tolerance===tolerance){
    const {index}=previous
    let r=0,at=0
    scan: for(let g=0;g<layer.regions.length;g++){
      const polygons=polygonsOf(layer.regions[g])
      for(let p=0;p<polygons.length;p++) for(let h=0;h<polygons[p].length;h++){
        const ring=polygons[p][h],n=openLength(ring)
        if(index.ringRegion[r]!==g || index.ringPolygon[r]!==p || index.ringHole[r]!==h ||
          index.start[r+1]-index.start[r]!==n){r=-1;break scan}
        for(let k=0;k<n;k++){
          // A vertex merged by tolerance may differ from its representative.
          // In that case rebuild instead of retaining a second source copy.
          const v=index.vertex[at++]
          if(!Object.is(index.vertices.x[v],ring[k][0]) || !Object.is(index.vertices.y[v],ring[k][1])){r=-1;break scan}
        }
        r++
      }
    }
    if(r===index.rings) return index
  }
  const index=indexRings(layers,tolerance)
  if(index.vertex.length>=1024 && index.vertex.length<=131072 && index.rings<=131072){
    previous={layer:new WeakRef(layer),tolerance,index}
  }
  return index
}
