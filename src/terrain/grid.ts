import type {Bounds} from '../core/types'
export interface ElevationGrid {
  width: number
  height: number
  /** Row-major nodes, north to south; bounding endpoints are included. Metres. */
  values: Float32Array
  bounds: Bounds
  noData?: number
}
export function defineElevationGrid(grid: ElevationGrid): ElevationGrid {
  const [west, south, east, north] = grid.bounds
  if (!Number.isInteger(grid.width) || !Number.isInteger(grid.height) || grid.width < 2 || grid.height < 2 || grid.values.length !== grid.width * grid.height || !grid.bounds.every(Number.isFinite) || west >= east || south >= north || south < -90 || north > 90 || east - west > 360) throw new Error('Invalid elevation grid dimensions or bounds')
  return grid
}
/** Bilinear sampling; missing coverage remains transparent, never zero-filled. */
export function sampleElevation(grid: ElevationGrid, longitude: number, latitude: number): number | null {
  const [west, south, east, north] = grid.bounds
  const lon = longitude + 360 * Math.round(((west + east) / 2 - longitude) / 360)
  if (lon < west || lon > east || latitude < south || latitude > north) return null
  const x = (lon - west) / (east - west) * (grid.width - 1), y = (north - latitude) / (north - south) * (grid.height - 1)
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, grid.width - 1), y1 = Math.min(y0 + 1, grid.height - 1)
  const values = [grid.values[y0 * grid.width + x0], grid.values[y0 * grid.width + x1], grid.values[y1 * grid.width + x0], grid.values[y1 * grid.width + x1]]
  if (values.some(value => !Number.isFinite(value) || value === grid.noData)) return null
  const tx = x - x0, ty = y - y0
  return (values[0] * (1 - tx) + values[1] * tx) * (1 - ty) + (values[2] * (1 - tx) + values[3] * tx) * ty
}
