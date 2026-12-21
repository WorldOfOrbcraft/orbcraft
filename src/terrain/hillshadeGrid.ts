import type {ElevationGridView} from '../core/types'
import {hasWasm} from '../native/compute'
import {hillshadeGridF32} from './hillshadeGridF32'
import {packHillshade, type HillshadeGridOptions} from './hillshade'
import {hillshadeGrid as hillshadeGridTs} from './shade'
import {colorElevationGrid, resolveGridShade, type ShadeElevationGridOptions} from './shadeGridCore'
import type {TerrainBackend} from './render'

export type {ShadeElevationGridOptions} from './shadeGridCore'

/**
 * The hillshade of a whole elevation grid on a planet of `radiusM` (0.24.0, from homo and ochre): one shade per value,
 * row-major north to south, NaN where a value is missing. The one hillshade contract (`hillshadeShade`): light and
 * bounds from `style`, slopes in metres by central differences (one-sided at an edge or beside a missing value), the
 * east-west spacing shrinking with cos(latitude). Where WebAssembly exists (or with `backend` 'wasm') the values are
 * those of the kernel `hillshade_grid` (native/compute/hillshade.rs); the TypeScript `hillshadeGridInto` otherwise
 * (or with 'ts'); they agree to float32 rounding (tests/unit/geo-0240.spec.ts). 0.45: the kernel's values come from
 * `hillshadeGridF32`, its arithmetic in TypeScript bit for bit, so importing this brings no WebAssembly (about 17 kB
 * of gzip) and every result is the one 0.44 gave. The grid is not changed. `precision: 'f64'` (0.52, offline) returns a
 * Float64Array from the binary64 TypeScript kernel; leaving it out changes nothing.
 */
export function hillshadeGrid(grid: ElevationGridView, options: HillshadeGridOptions & {precision: 'f64'}, backend?: TerrainBackend): Float64Array
export function hillshadeGrid(grid: ElevationGridView, options: HillshadeGridOptions & {precision?: 'f32'}, backend?: TerrainBackend): Float32Array
export function hillshadeGrid(grid: ElevationGridView, options: HillshadeGridOptions, backend?: TerrainBackend): Float32Array | Float64Array
export function hillshadeGrid(grid: ElevationGridView, options: HillshadeGridOptions, backend: TerrainBackend = 'auto'): Float32Array | Float64Array {
  // precision 'f64': one path, the binary64 TypeScript kernel. The float32 kernel (WASM or its port) would round the values.
  if (options.precision === 'f64') {
    if (backend === 'wasm') throw new RangeError("hillshadeGrid precision 'f64' has no WASM kernel; use backend 'ts' or 'auto'")
    return hillshadeGridTs(grid, options)
  }
  if (backend === 'ts' || backend === 'auto' && !hasWasm()) return hillshadeGridTs(grid, options)
  const resolved = resolveGridShade(grid, options), {width, height, bounds, values} = grid
  return hillshadeGridF32(values, width, height, bounds, grid.noData ?? NaN, options.radiusM, resolved.exaggeration, resolved.cell,
    resolved.wrap, resolved.minCos, packHillshade(resolved.style, new Float64Array(6)))
}

/**
 * A grid as RGBA pixels, one per value (0.24.0): the palette colour of each elevation times its `hillshadeGrid` shade,
 * rounded half to even and clamped (a Uint8ClampedArray), transparent where a value is missing. The pixel form of
 * `hillshadeGrid` for a map image or a texture; the same palette registry and hillshade contract as `renderTerrain`.
 */
export function shadeElevationGrid(grid: ElevationGridView, options: ShadeElevationGridOptions, backend: TerrainBackend = 'auto'): Uint8ClampedArray {
  return colorElevationGrid(grid, options, (grid, options) => hillshadeGrid(grid, options, backend))
}
