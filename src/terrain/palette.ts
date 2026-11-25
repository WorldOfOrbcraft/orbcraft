import type {GeoProjection} from 'd3-geo'
import {visitProjectedPixels, type RasterProjectionCache} from './projectedPixels'
import type {ProjectionId, Viewport} from '../core/types'
import {sampleElevation, type ElevationGridView} from './grid'
export type ElevationPalette = readonly (readonly [number, readonly [number, number, number]])[]
function writeColor(elevation: number, rgba: Uint8ClampedArray, offset: number, palette: ElevationPalette): void {
  let rgb: readonly number[] = palette[palette.length - 1][1]
  if (elevation <= palette[0][0]) rgb = palette[0][1]
  else {
    for (let index = 1; index < palette.length; index += 1) {
      const [upperValue, upperColor] = palette[index]
      const [lowerValue, lowerColor] = palette[index - 1]
      if (elevation > upperValue) continue
      const ratio = (elevation - lowerValue) / (upperValue - lowerValue)
      for (let channel = 0; channel < 3; channel += 1) {
        rgba[offset + channel] = Math.round(lowerColor[channel] + ratio * (upperColor[channel] - lowerColor[channel]))
      }
      rgba[offset + 3] = 255
      return
    }
  }
  rgba[offset] = rgb[0]; rgba[offset + 1] = rgb[1]; rgba[offset + 2] = rgb[2]; rgba[offset + 3] = 255
}

export function renderElevationPalette(grid: ElevationGridView, request: {projection: GeoProjection; projectionId: ProjectionId; viewport: Viewport; width: number; height: number}, palette: ElevationPalette, cache?: RasterProjectionCache, projectionKey?: string): Uint8ClampedArray {
  const { width, height, projection, projectionId } = request
  const rgba = new Uint8ClampedArray(width * height * 4)
  if (!palette.length) throw Error('An elevation palette requires at least one stop')
  visitProjectedPixels(projection, projectionId, request, (offset,point) => {
      const elevation = sampleElevation(grid, point[0], point[1])
      if (elevation !== null) writeColor(elevation, rgba, offset, palette)
  }, cache, projectionKey)
  return rgba
}
