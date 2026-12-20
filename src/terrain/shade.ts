import type {ElevationGridView} from '../core/types'
import {hillshadeGridInto, type HillshadeGridOptions} from './hillshade'
import {colorElevationGrid, resolveGridShade, type ShadeElevationGridOptions} from './shadeGridCore'

export type {ElevationGridView} from '../core/types'
export {hillshadeLight, type HillshadeGridOptions, type HillshadeStyle} from './hillshade'
export {defineElevationPalette, registerElevationPalette, unregisterElevationPalette, type ElevationPalette} from './palette'
export type {ShadeElevationGridOptions} from './shadeGridCore'

/** Compute one Float32 shade per elevation using the TypeScript grid kernel. Missing values are NaN. */
export function hillshadeGrid(grid: ElevationGridView, options: HillshadeGridOptions): Float32Array {
  const resolved = resolveGridShade(grid, options)
  const {width, height, bounds, values, noData} = grid
  const out = new Float32Array(width * height)
  hillshadeGridInto(values, width, height, bounds, noData, options.radiusM, resolved, out)
  return out
}

/** Paint the grid as row-major RGBA using the TypeScript grid kernel and elevation palette. */
export function shadeElevationGrid(grid: ElevationGridView, options: ShadeElevationGridOptions): Uint8ClampedArray {
  return colorElevationGrid(grid, options, hillshadeGrid)
}
