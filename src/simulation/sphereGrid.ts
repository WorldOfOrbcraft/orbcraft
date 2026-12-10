import type {ElevationGridView} from '../core/types'

/** Spherical metrics of a longitude-latitude node grid (rows north to south, bounding
 * endpoints included). A grid spanning exactly 360 degrees of longitude wraps across the
 * antimeridian: its last column repeats the first and is treated as an alias of it. */
export interface SphereGridGeometry {
  width: number
  height: number
  /** Distinct columns: `width - 1` for a wrapping grid, `width` otherwise. */
  columns: number
  wrap: boolean
  radiusM: number
  /** Longitude of column 0 and the column spacing, degrees (column x lies at west + x * lonStepDeg). */
  west: number
  lonStepDeg: number
  /** Node latitude per row, degrees. */
  latitude: Float64Array
  /** Area of the cell around each node in square metres; 0 for the alias column. */
  areaM2: Float64Array
  /** East-west node spacing per row in metres (band-mean, never 0 at a pole). */
  eastM: Float64Array
  /** North-south node spacing in metres. */
  northM: number
  /** Total area of the distinct cells, R^2 * dLambda * (sin north - sin south). */
  totalAreaM2: number
}

const rad = Math.PI / 180

export function sphereGridGeometry(grid: Pick<ElevationGridView, 'width' | 'height' | 'bounds'>, radiusM: number): SphereGridGeometry {
  if (!Number.isFinite(radiusM) || radiusM <= 0) throw RangeError('An explicit positive planet radius in metres is required')
  const {width, height} = grid, [west, south, east, north] = grid.bounds
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || !(west < east) || !(south < north) || south < -90 || north > 90 || east - west > 360 + 1e-9) throw RangeError('Invalid grid dimensions or bounds')
  const wrap = Math.abs(east - west - 360) < 1e-9
  const columns = wrap ? width - 1 : width
  const dLon = (east - west) / (width - 1), dLat = (north - south) / (height - 1)
  const latitude = new Float64Array(height), eastM = new Float64Array(height), rowArea = new Float64Array(height)
  for (let y = 0; y < height; y++) {
    const lat = north - y * dLat
    latitude[y] = lat
    const top = Math.min(north, lat + dLat / 2) * rad, bottom = Math.max(south, lat - dLat / 2) * rad
    // Mean cos(latitude) across the cell band keeps pole rows finite and matches the area.
    const meanCos = (Math.sin(top) - Math.sin(bottom)) / (top - bottom)
    eastM[y] = radiusM * dLon * rad * meanCos
    rowArea[y] = radiusM * radiusM * dLon * rad * (Math.sin(top) - Math.sin(bottom))
  }
  const areaM2 = new Float64Array(width * height)
  let totalAreaM2 = 0
  for (let y = 0; y < height; y++) for (let x = 0; x < columns; x++) {
    const edge = !wrap && (x === 0 || x === width - 1) ? .5 : 1
    const area = rowArea[y] * edge
    areaM2[y * width + x] = area
    totalAreaM2 += area
  }
  return {width, height, columns, wrap, radiusM, west, lonStepDeg: dLon, latitude, areaM2, eastM, northM: radiusM * dLat * rad, totalAreaM2}
}

/** Copy column 0 into the alias column of a wrapping grid. */
export function fillAliasColumn(geometry: SphereGridGeometry, values: {[index: number]: number; length: number}) {
  if (!geometry.wrap) return
  const {width, height} = geometry
  for (let y = 0; y < height; y++) values[y * width + width - 1] = values[y * width]
}

/** Direction offsets counterclockwise from east (y grows southward). */
export const DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, -1, -1, -1, 0, 1, 1, 1]
/** Nominal compass bearing of each direction (E, NE, N, NW, W, SW, S, SE). */
export const BEARING = [90, 45, 0, 315, 270, 225, 180, 135]

export function neighbour(g: SphereGridGeometry, x: number, y: number, d: number) {
  const ny = y + DY[d]
  if (ny < 0 || ny >= g.height) return -1
  let nx = x + DX[d]
  if (g.wrap) nx = (nx + g.columns) % g.columns
  else if (nx < 0 || nx >= g.width) return -1
  return ny * g.width + nx
}

export function stepM(g: SphereGridGeometry, y: number, d: number) {
  if (DY[d] === 0) return g.eastM[y]
  if (DX[d] === 0) return g.northM
  return Math.hypot((g.eastM[y] + g.eastM[y + DY[d]]) / 2, g.northM)
}

/** Binary min-heap of node indices keyed by Float64 elevation; ties pop by insertion order. */
export class NodeHeap {
  private items: Int32Array; private keys: Float64Array; private order: Float64Array; size = 0; private count = 0
  constructor(capacity: number) {this.items = new Int32Array(capacity); this.keys = new Float64Array(capacity); this.order = new Float64Array(capacity)}
  private less(a: number, b: number) {return this.keys[a] < this.keys[b] || (this.keys[a] === this.keys[b] && this.order[a] < this.order[b])}
  private swap(a: number, b: number) {
    const i = this.items[a]; this.items[a] = this.items[b]; this.items[b] = i
    const k = this.keys[a]; this.keys[a] = this.keys[b]; this.keys[b] = k
    const o = this.order[a]; this.order[a] = this.order[b]; this.order[b] = o
  }
  push(item: number, key: number) {
    let i = this.size++
    this.items[i] = item; this.keys[i] = key; this.order[i] = this.count++
    while (i > 0) {const p = (i - 1) >> 1; if (!this.less(i, p)) break; this.swap(i, p); i = p}
  }
  pop() {
    const top = this.items[0]
    this.size--
    if (this.size > 0) {
      this.items[0] = this.items[this.size]; this.keys[0] = this.keys[this.size]; this.order[0] = this.order[this.size]
      let i = 0
      for (;;) {
        const l = 2 * i + 1, r = l + 1
        let m = i
        if (l < this.size && this.less(l, m)) m = l
        if (r < this.size && this.less(r, m)) m = r
        if (m === i) break
        this.swap(i, m); i = m
      }
    }
    return top
  }
}

