// Exact area overlap of a latitude-longitude sample grid with a coarser (or finer) grid of cells (0.29).
//
// Each source sample stands for a footprint: the cell itself for area samples ('cell', pixel-is-area), or the node
// plus and minus half a spacing for node grids ('node', the ElevationGridView convention). A footprint is split
// among the target cells it overlaps in proportion to its area on the sphere, so that every statistic built from
// these weights conserves area exactly whatever the two resolutions. Generic: units, datums and meanings of the
// values belong to the caller.
import type {Bounds} from '../core/types'
import {RAD} from '../core/angles'

/** The geometry of a sample grid. Rows run north to south. */
export interface SampleLayout {
  readonly width: number
  readonly height: number
  /** `[west, south, east, north]`, degrees: the outer edges for 'cell', the first and last nodes for 'node'. */
  readonly bounds: Bounds | readonly [number, number, number, number]
  /** Default 'node' (`ElevationGridView`); 'cell' for pixel-is-area rasters such as the published atlas levels. */
  readonly registration?: 'node' | 'cell'
}

/** A grid of cells: column x spans west + x·Δλ to west + (x + 1)·Δλ, row y north − y·Δφ to north − (y + 1)·Δφ. */
export interface CellLayout {
  readonly width: number
  readonly height: number
  /** Outer edges, default the globe `[-180, -90, 180, 90]` (the cell-centre grid of the planet-force solvers). */
  readonly bounds?: Bounds | readonly [number, number, number, number]
}

/** Overlap lists: entries `start[i]` to `start[i + 1]` of `index` and `weight` belong to source column (or row) i. */
export interface OverlapSpans {
  readonly start: Int32Array
  readonly index: Int32Array
  /** Columns: overlap in radians of longitude. Rows: overlap in sine of latitude. Their product is in steradians. */
  readonly weight: Float64Array
}

export interface CellOverlap {
  readonly columns: OverlapSpans
  readonly rows: OverlapSpans
  /** Area of one target cell of each row on the unit sphere, steradians. */
  readonly cellArea: Float64Array
  readonly target: Required<CellLayout>
}

const GLOBAL: [number, number, number, number] = [-180, -90, 180, 90]

function check(width: number, height: number, bounds: readonly number[], what: string) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) throw RangeError(`${what} needs whole positive dimensions`)
  const [west, south, east, north] = bounds
  if (![west, south, east, north].every(Number.isFinite) || !(east > west) || !(north > south) || south < -90 || north > 90 || east - west > 360 + 1e-9)
    throw RangeError(`${what} has invalid bounds`)
}

function spans(lists: number[][]): OverlapSpans {
  let total = 0
  for (const list of lists) total += list.length / 2
  const start = new Int32Array(lists.length + 1), index = new Int32Array(total), weight = new Float64Array(total)
  let k = 0
  lists.forEach((list, i) => {
    start[i] = k
    for (let j = 0; j < list.length; j += 2) {index[k] = list[j]; weight[k++] = list[j + 1]}
  })
  start[lists.length] = k
  return {start, index, weight}
}

/** Overlap weights of every sample of `source` with every cell of `target`. */
export function cellOverlap(source: SampleLayout, target: CellLayout): CellOverlap {
  const node = (source.registration ?? 'node') === 'node'
  const [west, south, east, north] = source.bounds
  check(source.width, source.height, source.bounds, 'Sample grid')
  if (node && (source.width < 2 || source.height < 2)) throw RangeError('A node grid needs at least two nodes each way')
  const tb = target.bounds ?? GLOBAL, [tw, ts, te, tn] = tb
  check(target.width, target.height, tb, 'Cell grid')
  const W = target.width, H = target.height, tdl = (te - tw) / W, tdp = (tn - ts) / H, wraps = te - tw >= 360 - 1e-9

  // Columns. A closed global node grid repeats its first column as its last: the last gets no footprint.
  const dl = node ? (east - west) / (source.width - 1) : (east - west) / source.width
  const closed = node && east - west >= 360 - 1e-9
  const columnLists: number[][] = []
  for (let i = 0; i < source.width; i++) {
    const list: number[] = []
    columnLists.push(list)
    if (closed && i === source.width - 1) continue
    let a = node ? west + (i - .5) * dl : west + i * dl, b = node ? west + (i + .5) * dl : west + (i + 1) * dl
    if (wraps) {
      const shift = Math.floor((a - tw) / 360) * 360
      a -= shift; b -= shift
    }
    const first = Math.floor((a - tw) / tdl), last = Math.ceil((b - tw) / tdl) - 1
    for (let c = first; c <= last; c++) {
      const lo = Math.max(a, tw + c * tdl), hi = Math.min(b, tw + (c + 1) * tdl)
      if (!(hi > lo)) continue
      let x = c
      if (wraps) x = ((c % W) + W) % W
      else if (c < 0 || c >= W) continue
      list.push(x, (hi - lo) * RAD)
    }
  }
  // Rows, north to south, in sine of latitude.
  const dp = node ? (north - south) / (source.height - 1) : (north - south) / source.height
  const rowLists: number[][] = []
  for (let j = 0; j < source.height; j++) {
    const list: number[] = []
    rowLists.push(list)
    const top = Math.min(90, node ? north - (j - .5) * dp : north - j * dp), bottom = Math.max(-90, node ? north - (j + .5) * dp : north - (j + 1) * dp)
    const first = Math.max(0, Math.floor((tn - top) / tdp)), last = Math.min(H - 1, Math.ceil((tn - bottom) / tdp) - 1)
    for (let r = first; r <= last; r++) {
      const hi = Math.min(top, tn - r * tdp), lo = Math.max(bottom, tn - (r + 1) * tdp)
      if (hi > lo) list.push(r, Math.sin(hi * RAD) - Math.sin(lo * RAD))
    }
  }
  const cellArea = new Float64Array(H)
  for (let r = 0; r < H; r++) cellArea[r] = tdl * RAD * (Math.sin((tn - r * tdp) * RAD) - Math.sin((tn - (r + 1) * tdp) * RAD))
  return {columns: spans(columnLists), rows: spans(rowLists), cellArea, target: {width: W, height: H, bounds: [tw, ts, te, tn]}}
}

/** A sample grid with values; `noData` and non-finite values are missing. */
export interface SampleGrid extends SampleLayout {
  readonly values: ArrayLike<number>
  readonly noData?: number
}

/** Area-weighted mean of the known samples in every cell, and the share of each cell's area they cover. Cells without
 * a known sample are NaN. This is the conservative way to put a fine grid on a coarse one: the area integral of the
 * values is the same on both, unlike point sampling at cell centres. */
export function areaMean(source: SampleGrid, target: CellLayout, overlap = cellOverlap(source, target)): {values: Float32Array; known: Float32Array} {
  if (source.values.length !== source.width * source.height) throw RangeError('values do not match the sample grid')
  const W = overlap.target.width, H = overlap.target.height
  const sum = new Float64Array(W * H), area = new Float64Array(W * H)
  const {columns: cs, rows: rs} = overlap, noData = source.noData
  for (let j = 0; j < source.height; j++) for (let q = rs.start[j]; q < rs.start[j + 1]; q++) {
    const row = rs.index[q] * W, wy = rs.weight[q], base = j * source.width
    for (let i = 0; i < source.width; i++) {
      const v = source.values[base + i]
      if (v === noData || !Number.isFinite(v)) continue
      for (let p = cs.start[i]; p < cs.start[i + 1]; p++) {
        const w = cs.weight[p] * wy, t = row + cs.index[p]
        sum[t] += w * v; area[t] += w
      }
    }
  }
  const values = new Float32Array(W * H), known = new Float32Array(W * H)
  for (let t = 0; t < W * H; t++) {
    values[t] = area[t] > 0 ? sum[t] / area[t] : NaN
    known[t] = Math.min(1, area[t] / overlap.cellArea[(t / W) | 0])
  }
  return {values, known}
}
