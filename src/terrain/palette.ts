import type {GeoProjection} from 'd3-geo'
import {visitProjectedPixels, visitProjectedRows, type RasterProjectionCache, type PixelInverse} from './projectedPixels'
import {timeSlicer, type SliceOptions} from '../data/slices'
import type {ProjectionId, Viewport} from '../core/types'
import {sampleElevation, type ElevationGridView} from '../core/elevationGrid'
import {elevationPalette, packElevationPalette, type ElevationPalette} from './paletteColors'
export * from './paletteColors'

/** What `renderElevationPalette` paints: the projection and its raster, and optionally a shade (0.25.0). */
export interface ElevationPaletteRequest {
  projection: GeoProjection
  projectionId: ProjectionId
  viewport: Viewport
  width: number
  height: number
  /**
   * Multiplies each pixel's colour (0.25.0, evo, ochre): a grid of factors sampled as the elevations are (a
   * `hillshadeGrid` of the same grid; outside it 1), or a function of longitude and latitude (the page's own mix,
   * such as `0.35 + 0.9 × shade`). Colours are clamped to 0–255 after.
   */
  shade?: ElevationGridView | ((longitude: number, latitude: number) => number)
  /** 0.41: as `TerrainFrame.inverse` — pass `fastInverse` (`./terrain/fast-inverse`) for the approximate pan-frame inverse. */
  inverse?: PixelInverse
}

/** `writeShadedElevationColor` into a Uint8ClampedArray (0.30): the same operations on the same doubles, written as
 * one monomorphic function per render with the stops in a local, without the per-pixel type test and clamp flag of
 * the shared writer. The array's store rounds half to even and clamps, as before. */
function clampedPaletteWriter(stops: Float64Array, rgba: Uint8ClampedArray) {
  const last = stops.length - 4, first = stops[0]
  return (elevation: number, shade: number, offset: number) => {
    let red: number, green: number, blue: number
    if (elevation > first) {
      let end = 4
      while (end < stops.length && elevation > stops[end]) end += 4
      if (end < stops.length) {
        const start = end - 4, weight = (elevation - stops[start]) / (stops[end] - stops[start])
        red = stops[start + 1] + (stops[end + 1] - stops[start + 1]) * weight
        green = stops[start + 2] + (stops[end + 2] - stops[start + 2]) * weight
        blue = stops[start + 3] + (stops[end + 3] - stops[start + 3]) * weight
      } else {red = stops[last + 1]; green = stops[last + 2]; blue = stops[last + 3]}
    } else {red = stops[1]; green = stops[2]; blue = stops[3]}
    rgba[offset] = red * shade
    rgba[offset + 1] = green * shade
    rgba[offset + 2] = blue * shade
    rgba[offset + 3] = 255
  }
}

/** The visitor of both palette renders: one pixel's colour (× shade) from the grid. */
function palettePixel(grid: ElevationGridView, stops: Float64Array, rgba: Uint8ClampedArray, shade: ElevationPaletteRequest['shade']) {
  const write = clampedPaletteWriter(stops, rgba)
  if (!shade) return (offset: number, point: readonly [number, number]) => {
    const elevation = sampleElevation(grid, point[0], point[1])
    if (elevation !== null) write(elevation, 1, offset)
  }
  const factor = typeof shade === 'function' ? shade : (lon: number, lat: number) => sampleElevation(shade, lon, lat) ?? 1
  return (offset: number, point: readonly [number, number]) => {
    const elevation = sampleElevation(grid, point[0], point[1])
    if (elevation !== null) write(elevation, factor(point[0], point[1]), offset)
  }
}

/** RGBA of the grid under a projection, coloured by the palette (and `shade`), transparent where there is no data. */
export function renderElevationPalette(grid: ElevationGridView, request: ElevationPaletteRequest, palette: ElevationPalette | string, cache?: RasterProjectionCache, projectionKey?: string): Uint8ClampedArray {
  const { width, height, projection, projectionId } = request
  const rgba = new Uint8ClampedArray(width * height * 4)
  visitProjectedPixels(projection, projectionId, request, palettePixel(grid, packElevationPalette(elevationPalette(palette)), rgba, request.shade), cache, projectionKey)
  return rgba
}

/**
 * `renderElevationPalette` in time slices (0.25.0, ochre `paintReliefSliced`): rows in bands of `rows` (default 4),
 * giving way to the event loop whenever a slice of `budgetMs` (default 8) is used up, so that no task runs long on the
 * page's thread. The same pixels as `renderElevationPalette` without a cache. Rejects with the signal's reason when
 * `signal` aborts.
 */
export async function renderElevationPaletteSliced(grid: ElevationGridView, request: ElevationPaletteRequest, palette: ElevationPalette | string,
  options: SliceOptions & {rows?: number} = {}): Promise<Uint8ClampedArray> {
  const { width, height, projection, projectionId } = request
  const rgba = new Uint8ClampedArray(width * height * 4), rows = Math.max(1, Math.floor(options.rows ?? 4))
  const visit = palettePixel(grid, packElevationPalette(elevationPalette(palette)), rgba, request.shade)
  const pause = timeSlicer(options)
  for (let y = 0; y < height; y += rows) {
    const turn = pause()
    if (turn) await turn
    visitProjectedRows(projection, projectionId, request, y, y + rows, visit)
  }
  if (options.signal?.aborted) throw options.signal.reason
  return rgba
}
