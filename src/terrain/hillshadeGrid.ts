import type {ElevationGridView} from '../core/types'
import {runHillshadeGrid} from '../native/hillshade'
import {hasWasm} from '../native/compute'
import {packHillshade, type HillshadeGridOptions} from './hillshade'
import {hillshadeGrid as hillshadeGridTs} from './shade'
import {colorElevationGrid, resolveGridShade, type ShadeElevationGridOptions} from './shadeGridCore'
import type {TerrainBackend} from './render'

export type {ShadeElevationGridOptions} from './shadeGridCore'

/**
 * The hillshade of a whole elevation grid on a planet of `radiusM` (0.24.0, from homo and ochre): one shade per value,
 * row-major north to south, NaN where a value is missing. The one hillshade contract (`hillshadeShade`): light and
 * bounds from `style`, slopes in metres by central differences (one-sided at an edge or beside a missing value), the
 * east-west spacing shrinking with cos(latitude). The WASM kernel `hillshade_grid` (native/compute/hillshade.rs, a
 * module of its own, so `renderTerrain` does not carry it) where WebAssembly exists, the TypeScript
 * `hillshadeGridInto` otherwise; they agree to float32 rounding (tests/unit/geo-0240.spec.ts).
 * The grid is not changed.
 */
export function hillshadeGrid(grid: ElevationGridView, options: HillshadeGridOptions, backend: TerrainBackend = 'auto'): Float32Array {
  if (backend === 'ts' || backend === 'auto' && !hasWasm()) return hillshadeGridTs(grid, options)
  const resolved = resolveGridShade(grid, options), {width, height, bounds, values} = grid
  return runHillshadeGrid(values, args => {args.set(bounds); packHillshade(resolved.style, args.subarray(4, 10))}, width, height,
    grid.noData ?? NaN, options.radiusM, resolved.exaggeration, resolved.cell, resolved.wrap, resolved.minCos)
}

/**
 * A grid as RGBA pixels, one per value (0.24.0): the palette colour of each elevation times its `hillshadeGrid` shade,
 * rounded half to even and clamped (a Uint8ClampedArray), transparent where a value is missing. The pixel form of
 * `hillshadeGrid` for a map image or a texture; the same palette registry and hillshade contract as `renderTerrain`.
 */
export function shadeElevationGrid(grid: ElevationGridView, options: ShadeElevationGridOptions, backend: TerrainBackend = 'auto'): Uint8ClampedArray {
  return colorElevationGrid(grid, options, (grid, options) => hillshadeGrid(grid, options, backend))
}
