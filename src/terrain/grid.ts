import type {Bounds} from '../core/types'
export interface ElevationGridView {
  width: number
  height: number
  /** Row-major nodes, north to south; bounding endpoints are included. Metres. */
  values: ArrayLike<number>
  bounds: Bounds
  noData?: number
}
export interface GridRegion {x: number; y: number; width: number; height: number}
/** Owned editable storage; sampling also accepts existing scientific integer grids. */
export interface ElevationGrid extends ElevationGridView {values: Float32Array; dirtyRegion?: GridRegion}
export interface GridRun {start: number; count: number}
const edits = new WeakMap<ElevationGrid, {base: WeakRef<ElevationGrid>; runs: readonly GridRun[]}>()

export function recordGridEdit(grid: ElevationGrid, base: ElevationGrid, runs: readonly GridRun[]): ElevationGrid {
  edits.set(grid, {base: new WeakRef(base), runs})
  return grid
}

/** A patch is valid only against the snapshot from which it was computed. */
export function gridEditRuns(base: ElevationGrid | undefined, grid: ElevationGrid): readonly GridRun[] | undefined {
  const edit = edits.get(grid)
  return base && edit?.base.deref() === base ? edit.runs : undefined
}
export function defineElevationGrid(grid: ElevationGrid): ElevationGrid {
  const [west, south, east, north] = grid.bounds
  if (!Number.isInteger(grid.width) || !Number.isInteger(grid.height) || grid.width < 2 || grid.height < 2 || grid.values.length !== grid.width * grid.height || !grid.bounds.every(Number.isFinite) || west >= east || south >= north || south < -90 || north > 90 || east - west > 360) throw new Error('Invalid elevation grid dimensions or bounds')
  return grid
}
/** Bilinear sampling; missing coverage remains transparent, never zero-filled. */
export function sampleElevation(grid: ElevationGridView, longitude: number, latitude: number, method: 'bilinear' | 'nearest' = 'bilinear'): number | null {
  const [west, south, east, north] = grid.bounds
  const lon = longitude >= west && longitude <= east ? longitude : longitude + 360 * Math.round(((west + east) / 2 - longitude) / 360)
  if (lon < west || lon > east || latitude < south || latitude > north) return null
  const x = (lon - west) / (east - west) * (grid.width - 1), y = (north - latitude) / (north - south) * (grid.height - 1)
  if (method === 'nearest') {const value = grid.values[Math.round(y) * grid.width + Math.round(x)]; return Number.isFinite(value) && value !== grid.noData ? value : null}
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.ceil(x), y1 = Math.ceil(y)
  const a = grid.values[y0 * grid.width + x0], b = grid.values[y0 * grid.width + x1], c = grid.values[y1 * grid.width + x0], d = grid.values[y1 * grid.width + x1]
  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c) || !Number.isFinite(d) || a === grid.noData || b === grid.noData || c === grid.noData || d === grid.noData) return null
  const tx = x - x0, ty = y - y0
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty
}
