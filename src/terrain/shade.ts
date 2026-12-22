import type {ElevationGridView} from '../core/types'
import {hillshadeGridInto, type HillshadeGridOptions} from './hillshade'
import {colorElevationGrid, resolveGridShade, type ShadeElevationGridOptions} from './shadeGridCore'

export type {ElevationGridView} from '../core/types'
export {hillshadeLight, type HillshadeGridOptions, type HillshadeStyle} from './hillshade'
export {defineElevationPalette, registerElevationPalette, unregisterElevationPalette, type ElevationPalette} from './paletteColors'
export type {ShadeElevationGridOptions} from './shadeGridCore'

/** Compute one shade per elevation using the TypeScript grid kernel: Float32 by default, Float64 with `precision: 'f64'`
 * (the values are read as given, the arithmetic and the stored shade stay binary64). Missing values are NaN. */
export function hillshadeGrid(grid: ElevationGridView, options: HillshadeGridOptions & {precision: 'f64'}): Float64Array
export function hillshadeGrid(grid: ElevationGridView, options: HillshadeGridOptions & {precision?: 'f32'}): Float32Array
export function hillshadeGrid(grid: ElevationGridView, options: HillshadeGridOptions): Float32Array | Float64Array
export function hillshadeGrid(grid: ElevationGridView, options: HillshadeGridOptions): Float32Array | Float64Array {
  const resolved = resolveGridShade(grid, options)
  const {width, height, bounds, values, noData} = grid
  const out = options.precision === 'f64' ? new Float64Array(width * height) : new Float32Array(width * height)
  hillshadeGridInto(values, width, height, bounds, noData, options.radiusM, resolved, out)
  return out
}

/** Paint the grid as row-major RGBA using the TypeScript grid kernel and elevation palette. */
export function shadeElevationGrid(grid: ElevationGridView, options: ShadeElevationGridOptions): Uint8ClampedArray {
  // colorElevationGrid only indexes the shade, so a Float64Array (precision 'f64') passes through unrounded.
  return colorElevationGrid(grid, options, hillshadeGrid)
}
