import type {ElevationGridView} from '../core/types'
import {runHillshadeGrid} from '../native/hillshade'
import {hasWasm} from '../native/compute'
import {hillshadeGridInto, packHillshade, resolveHillshadeGrid, type HillshadeGridOptions} from './hillshade'
import {elevationPalette, packElevationPalette, shadedChannel, type ElevationPalette} from './palette'
import type {TerrainBackend} from './render'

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
  const resolved = resolveHillshadeGrid(grid, options), {width, height, bounds, values} = grid, count = width * height
  if (values.length !== count) throw new RangeError('hillshadeGrid: values do not match width × height')
  if (backend === 'ts' || backend === 'auto' && !hasWasm()) {
    const out = new Float32Array(count)
    hillshadeGridInto(values, width, height, bounds, grid.noData, options.radiusM, resolved, out)
    return out
  }
  return runHillshadeGrid(values, args => {args.set(bounds); packHillshade(resolved.style, args.subarray(4, 10))}, width, height,
    grid.noData ?? NaN, options.radiusM, resolved.exaggeration, resolved.cell, resolved.wrap, resolved.minCos)
}

export interface ShadeElevationGridOptions extends HillshadeGridOptions {
  /** A registered palette name or stops (default 'relief'), coloured by elevation − `seaLevelM`. */
  palette?: string | ElevationPalette
  /** Default 0. */
  seaLevelM?: number
  /** Shade values below sea level too (default false, as `renderTerrain`). */
  shadeSea?: boolean
  /** Shade at all (default true). */
  hillshade?: boolean
}
/**
 * A grid as RGBA pixels, one per value (0.24.0): the palette colour of each elevation times its `hillshadeGrid` shade,
 * rounded half to even and clamped (a Uint8ClampedArray), transparent where a value is missing. The pixel form of
 * `hillshadeGrid` for a map image or a texture; the same palette registry and hillshade contract as `renderTerrain`.
 */
export function shadeElevationGrid(grid: ElevationGridView, options: ShadeElevationGridOptions, backend: TerrainBackend = 'auto'): Uint8ClampedArray {
  const {width, height, values, noData} = grid, count = width * height
  const stops = packElevationPalette(elevationPalette(options.palette)), sea = options.seaLevelM ?? 0
  const shade = options.hillshade === false ? null : hillshadeGrid(grid, options, backend), shadeSea = options.shadeSea ?? false
  const out = new Uint8ClampedArray(4 * count)
  for (let i = 0; i < count; i++) {
    const h = values[i]
    if (!Number.isFinite(h) || h === noData) continue
    const s = shade && (shadeSea || h >= sea) ? shade[i] : 1, o = 4 * i, e = h - sea
    out[o] = shadedChannel(stops, e, 1, s); out[o + 1] = shadedChannel(stops, e, 2, s); out[o + 2] = shadedChannel(stops, e, 3, s); out[o + 3] = 255
  }
  return out
}
