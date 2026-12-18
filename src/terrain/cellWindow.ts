// Geographic windows on a global cell lattice (0.28.0, from Evo's PaleoDEM relief export). Pure numbers: no DOM, no
// data source, no application type, so a page, a worker and a test share one definition. Longitude is east-positive
// and the lattice wraps at the antimeridian; latitude is north-positive; nothing here writes to a raster it reads.
//
// A lattice is `columns` × `rows` cells covering [-180, 180] × [-90, 90], row-major with the north row first, and a
// cell value stands for the cell's centre. A window is snapped outward to whole cell edges, widened to a minimum and,
// beyond a cell budget, reduced by nearest selection: the output cells tile the snapped window exactly (its outer
// boundary is kept), and each takes the value of the one source cell holding its centre. No value is averaged, so a
// narrow sill or ridge is either kept at its height or not drawn at all, never lowered by a neighbour.

import {wrapLongitude} from '../core/angles'
import {centreIndices, positiveInteger} from '../core/centreIndices'
export {centreIndices} from '../core/centreIndices'

/** West, south, east, north in degrees. East may exceed 180 for a window across the antimeridian (east − west ≤ 360). */
export type WindowBounds = readonly [west: number, south: number, east: number, north: number]

/** Why `normalizeRange` refused a typed range. */
export type WindowRangeError = 'not-finite' | 'latitude-order' | 'latitude-range' | 'longitude-empty'
export type WindowRangeCheck = {ok: true; bounds: WindowBounds} | {ok: false; error: WindowRangeError}

const EPSILON = 1e-9
const GLOBAL: WindowBounds = [-180, -90, 180, 90]

/** The full-planet window. */
export function globalBounds(): WindowBounds {
  return GLOBAL
}

/**
 * A typed range as a window. West is wrapped to [-180, 180); an east that is not east of west means the window
 * crosses the antimeridian (170 to -170 is 20° wide); a span of 360° or more is the whole circle, drawn from -180.
 * Latitude must satisfy -90 ≤ south < north ≤ 90.
 */
export function normalizeRange(west: number, south: number, east: number, north: number): WindowRangeCheck {
  if (![west, south, east, north].every(Number.isFinite)) return {ok: false, error: 'not-finite'}
  if (south < -90 || north > 90) return {ok: false, error: 'latitude-range'}
  if (!(south < north)) return {ok: false, error: 'latitude-order'}
  const raw = east - west
  if (raw >= 360) return {ok: true, bounds: [-180, south, 180, north]}
  const span = raw > 0 ? raw : ((raw % 360) + 360) % 360
  if (!(span > 0)) return {ok: false, error: 'longitude-empty'}
  const wrapped = wrapLongitude(west)
  return {ok: true, bounds: [wrapped, south, wrapped + span, north]}
}

/** A projector answering the pixel of a longitude and latitude, or null where the point is hidden or off the map. */
export type VisibleProjector = (longitude: number, latitude: number) => readonly [number, number] | null

export interface GeographicWindow {
  bounds: WindowBounds
  /** The pole is inside the viewport, so the window spans all longitudes. */
  poles: {north: boolean; south: boolean}
}

/**
 * The longitude/latitude bounding box of what a viewport shows, for any projection the projector answers. The planet
 * is sampled on a lattice of `stepDeg` (visible points mark their longitude bin and latitude), the longitudes'
 * smallest covering arc is the complement of their widest empty gap, and the box grows by one lattice step on every
 * side so a thin sliver is never lost. A viewport that holds a pole spans all longitudes. Returns null when nothing is
 * visible. The box is a bounding box: an oblique projection shows a region that does not fill it.
 */
export function visibleGeographicWindow(
  project: VisibleProjector, viewport: {width: number; height: number}, stepDeg = 1,
): GeographicWindow | null {
  const bins = Math.max(8, Math.round(360 / stepDeg)), step = 360 / bins
  const seen = new Uint8Array(bins)
  const {width, height} = viewport
  const inside = (point: readonly [number, number] | null) => point !== null && point[0] >= 0 && point[0] <= width && point[1] >= 0 && point[1] <= height
  let south = Infinity, north = -Infinity
  const rows = Math.round(180 / step)
  for (let row = 0; row <= rows; row++) {
    const latitude = Math.min(90, -90 + row * step)
    let rowSeen = false
    for (let bin = 0; bin < bins; bin++) {
      if (!inside(project(-180 + (bin + 0.5) * step, latitude))) continue
      seen[bin] = 1
      rowSeen = true
    }
    if (rowSeen) { if (latitude < south) south = latitude; if (latitude > north) north = latitude }
  }
  if (!(south <= north)) return null
  const poles = {north: inside(project(0, 90)), south: inside(project(0, -90))}
  const lowest = Math.max(-90, south - step), highest = Math.min(90, north + step)
  // The widest circular run of empty longitude bins is the part of the world the view never shows.
  let gapStart = -1, gapLength = 0
  for (let bin = 0, run = 0, start = 0; bin < bins * 2; bin++) {
    if (seen[bin % bins]) { run = 0; continue }
    if (run === 0) start = bin
    if (++run > gapLength && run <= bins) { gapLength = run; gapStart = start % bins }
  }
  if (gapLength === 0 || gapLength >= bins || poles.north || poles.south) return {bounds: [-180, lowest, 180, highest], poles}
  const first = (gapStart + gapLength) % bins
  const span = (bins - gapLength) * step + 2 * step
  if (span >= 360) return {bounds: [-180, lowest, 180, highest], poles}
  const west = wrapLongitude(-180 + first * step - step)
  return {bounds: [west, lowest, west + span, highest], poles}
}

/** A cell raster on the global lattice: row-major, north row first, cells covering [-180, 180] × [-90, 90]. */
export interface CellRaster {
  width: number
  height: number
  values: ArrayLike<number>
}

export interface CellWindowOptions {
  /** Smallest source cells on a side before any reduction. Default 4: a thinner window cannot make a map. */
  minCells?: number
  /** Largest output width × height. Default 1.2 million. A window above it is reduced by nearest selection. */
  maxCells?: number
}

/** A run of source cells: columns `first` … `first + count − 1` (modulo the lattice width), rows `top` … `top + depth − 1`. */
export interface CellSpan {
  first: number
  count: number
  top: number
  depth: number
}

/** Where a window sits on a lattice and which source cells its output reads, before any value is read. */
export interface CellSnap extends CellSpan {
  /** Output cells. At most `maxCells` in all; equal to `count` × `depth` unless `sampled`. */
  width: number
  height: number
  /** Source cells per output cell, east–west and north–south (fractional when the window does not divide evenly). */
  stride: readonly [number, number]
  /** The larger stride: 1 when every source cell is kept. */
  step: number
  sampled: boolean
  /** The window was grown to `minCells`. */
  widened: boolean
  /** The snapped window, on whole source-cell edges. The output tiles exactly this box. */
  bounds: WindowBounds
  /** Source and output cell sizes in degrees, east–west and north–south. */
  sourceCellDeg: readonly [number, number]
  outputCellDeg: readonly [number, number]
  /** The window runs past 180°E onto the lattice's first columns. */
  wraps: boolean
  /** Source column (0 … columns − 1) read by each output column, west to east, and source row by each output row. */
  sourceColumns: Int32Array
  sourceRows: Int32Array
  /** Output reads the lattice's first (180°W) or last (180°E) column. */
  edges: {west: boolean; east: boolean}
}

/** A cut of a raster: the snap and the selected values, north row first, of the raster's own numeric type. */
export interface CellWindow extends CellSnap {
  heights: NumericArray
}

export type NumericArray = Float64Array | Float32Array | Int32Array | Uint32Array | Int16Array | Uint16Array | Int8Array | Uint8Array | Uint8ClampedArray

const clean = (value: number) => Math.round(value * 1e9) / 1e9
/**
 * The output shape for `count` × `depth` source cells under `maxCells`: unchanged when it fits; otherwise the largest
 * width × height ≤ `maxCells` with about the same source cells per output cell along both axes, at least one on each
 * side and never more than the source. A 1 × N strip stays 1 wide; an odd budget is never exceeded.
 */
export function fitCells(count: number, depth: number, maxCells: number): {width: number; height: number} {
  if (!positiveInteger(count) || !positiveInteger(depth)) throw new RangeError('fitCells: count and depth are cell counts, at least 1')
  const budget = Math.max(1, Math.floor(Number.isFinite(maxCells) ? maxCells : 1))
  if (count * depth <= budget) return {width: count, height: depth}
  const scale = Math.sqrt(budget / (count * depth))
  let width = Math.max(1, Math.min(count, budget, Math.round(count * scale)))
  const height = Math.max(1, Math.min(depth, Math.floor(budget / width)))
  width = Math.max(1, Math.min(count, Math.floor(budget / height)))
  return {width, height}
}

/**
 * The values of `values` (row-major, `columns` wide) at the given source rows and columns, into a new array of the
 * input's own typed-array kind (a plain array gives Float64Array), so integer metres stay integer metres. The input is
 * only read.
 */
export function pickCells(values: ArrayLike<number>, columns: number, sourceColumns: ArrayLike<number>, sourceRows: ArrayLike<number>): NumericArray {
  const width = sourceColumns.length, height = sourceRows.length
  const Kind = (ArrayBuffer.isView(values) && !(values instanceof DataView) ? values.constructor : Float64Array) as new (length: number) => NumericArray
  const out = new Kind(width * height)
  for (let row = 0; row < height; row++) {
    const base = sourceRows[row] * columns, line = row * width
    for (let column = 0; column < width; column++) out[line + column] = values[base + sourceColumns[column]]
  }
  return out
}

/**
 * Snap `range` outward to whole cell edges of a global lattice of `columns` × `rows` cells, widen it to `minCells`
 * (symmetrically where it can; latitude stops at the poles) and, beyond `maxCells`, choose the output cells and the
 * source cell each one reads. Pure arithmetic: a page can say what an export will cover, `cropCells` reads it.
 */
export function snapWindow(columns: number, rows: number, range: WindowBounds, options: CellWindowOptions = {}): CellSnap {
  if (!positiveInteger(columns) || !positiveInteger(rows)) throw new RangeError('snapWindow: columns and rows are cell counts, at least 1')
  if (!range || range.length !== 4 || !range.every(Number.isFinite)) throw new RangeError('snapWindow: range is [west, south, east, north] in degrees')
  const [west, south, east, north] = range
  if (!(south < north) || south < -90 || north > 90 || !(west < east) || east - west > 360 + EPSILON) {
    throw new RangeError('snapWindow: range needs west < east (at most 360° apart) and -90 ≤ south < north ≤ 90; see normalizeRange')
  }
  const minCells = Math.max(1, Math.floor(options.minCells ?? 4)), maxCells = options.maxCells ?? 1_200_000
  const dx = 360 / columns, dy = 180 / rows
  let first = Math.floor((west + 180) / dx + EPSILON)
  let count = east - west >= 360 - EPSILON ? columns : Math.max(1, Math.min(columns, Math.ceil((east + 180) / dx - EPSILON) - first))
  let top = Math.min(rows - 1, Math.max(0, Math.floor((90 - north) / dy + EPSILON)))
  let depth = Math.max(1, Math.min(rows, Math.ceil((90 - south) / dy - EPSILON)) - top)
  let widened = false
  if (count < minCells && count < columns) { const grown = Math.min(columns, minCells); first -= Math.floor((grown - count) / 2); count = grown; widened = true }
  if (depth < minCells && depth < rows) {
    const grown = Math.min(rows, minCells)
    top = Math.max(0, Math.min(rows - grown, top - Math.floor((grown - depth) / 2)))
    depth = grown
    widened = true
  }
  first = ((first % columns) + columns) % columns
  const {width, height} = fitCells(count, depth, maxCells)
  const sourceColumns = centreIndices(first, count, width, columns)
  const sourceRows = centreIndices(top, depth, height)
  let westEdge = false, eastEdge = false
  for (const column of sourceColumns) { if (column === 0) westEdge = true; if (column === columns - 1) eastEdge = true }
  const windowWest = clean(-180 + first * dx)
  const stride = [count / width, depth / height] as const
  return {
    first, count, top, depth, width, height, stride, step: Math.max(stride[0], stride[1]), sampled: width < count || height < depth, widened,
    bounds: [windowWest, clean(90 - (top + depth) * dy), clean(windowWest + count * dx), clean(90 - top * dy)],
    sourceCellDeg: [dx, dy], outputCellDeg: [count * dx / width, depth * dy / height],
    wraps: first + count > columns, sourceColumns, sourceRows, edges: {west: westEdge, east: eastEdge},
  }
}

/**
 * The cells of a global raster inside `range` (from `normalizeRange`, `visibleGeographicWindow` or `globalBounds`),
 * read with wrap-around across the antimeridian on the lattice `snapWindow` chose. Values are copied, never changed
 * or averaged; a window beyond `maxCells` keeps its full bounds and takes, for each output cell, the source cell at
 * its centre.
 */
export function cropCells(raster: CellRaster, range: WindowBounds, options: CellWindowOptions = {}): CellWindow {
  const {width: columns, height: rows, values} = raster
  if (!positiveInteger(columns) || !positiveInteger(rows) || values.length < columns * rows) throw new RangeError('cropCells: raster dimensions do not match its values')
  const snap = snapWindow(columns, rows, range, options)
  return {...snap, heights: pickCells(values, columns, snap.sourceColumns, snap.sourceRows)}
}

/** Smallest and largest finite value among every source cell of a span (not only the selected ones), and how many were not finite or equal `noData`. */
export function spanExtent(values: ArrayLike<number>, columns: number, span: CellSpan, noData?: number): {minimum: number; maximum: number; missing: number} {
  let minimum = Infinity, maximum = -Infinity, missing = 0
  const first = ((span.first % columns) + columns) % columns, count = Math.min(columns, span.count)
  // At most two runs per row: from the first column to the lattice's east edge, then from its west edge.
  const runs = first + count > columns ? [[first, columns], [0, first + count - columns]] : [[first, first + count]]
  for (let row = span.top; row < span.top + span.depth; row++) {
    const base = row * columns
    for (const [from, to] of runs) for (let index = base + from, end = base + to; index < end; index++) {
      const value = values[index]
      if (!Number.isFinite(value) || value === noData) { missing++; continue }
      if (value < minimum) minimum = value
      if (value > maximum) maximum = value
    }
  }
  return {minimum, maximum, missing}
}
