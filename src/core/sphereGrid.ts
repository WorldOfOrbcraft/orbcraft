import type {ElevationGridView} from './types'
import {RAD as rad} from './angles'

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
  // 0.44: a row's cells share its area (the edge columns of a non-wrapping grid half of it), filled per row; the total
  // still adds every cell in turn, as before, so it keeps its bits.
  for (let y = 0; y < height; y++) {
    const area = rowArea[y], half = area * .5, row = y * width
    if (wrap) {
      areaM2.fill(area, row, row + columns)
      for (let x = 0; x < columns; x++) totalAreaM2 += area
    } else {
      areaM2.fill(area, row + 1, row + width - 1)
      areaM2[row] = areaM2[row + width - 1] = half
      totalAreaM2 += half
      for (let x = 1; x < width - 1; x++) totalAreaM2 += area
      totalAreaM2 += half
    }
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
export function stepM(g: SphereGridGeometry, y: number, d: number) {
  if (DY[d] === 0) return g.eastM[y]
  if (DX[d] === 0) return g.northM
  return Math.hypot((g.eastM[y] + g.eastM[y + DY[d]]) / 2, g.northM)
}
