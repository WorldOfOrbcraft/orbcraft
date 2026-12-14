import type {GeoProjection} from 'd3-geo'
import {visitProjectedPixels, type RasterProjectionCache} from './projectedPixels'
import type {ProjectionId, Viewport} from '../core/types'
import {sampleElevation, type ElevationGridView} from './grid'

/** sRGB bytes. */
export type PaletteColor = readonly [number, number, number]
/** Ascending stops of (metres relative to sea level, sRGB colour). Below the
 * first stop and above the last the end colours hold; between stops the colour
 * is interpolated linearly in sRGB bytes. One contract for every backend: this
 * module (TypeScript), `color` in native/compute/kernels.rs (Canvas terrain) and
 * the palette uniforms of src/three/material.ts (GLSL). */
export type ElevationPalette = readonly (readonly [number, PaletteColor])[]

/** The default terrain colours of Canvas maps and Three globes. */
export const reliefPalette: ElevationPalette = [
  [-6000, [8, 26, 52]], [-2000, [20, 70, 103]], [-1, [55, 123, 151]], [0, [91, 135, 95]],
  [600, [129, 151, 100]], [1800, [151, 129, 95]], [3500, [177, 165, 145]], [6000, [237, 237, 227]],
]
const productionStops = [-5000, -1200, -1, 0, 320, 1450, 2450, 4000]
const hexStops = (colors: readonly number[]): ElevationPalette => colors.map((hex, i) => [productionStops[i], [hex >> 16 & 255, hex >> 8 & 255, hex & 255]])
/** The planetary production palettes (same stops and colours as `Recipe.palette`). */
export const archipelagoPalette = /* @__PURE__ */ hexStops([0x071c42, 0x075580, 0x38b0b3, 0xecd79b, 0x72a77e, 0x315f55, 0x997c63, 0xe8eff3])
export const basaltPalette = /* @__PURE__ */ hexStops([0x180e22, 0x7e2224, 0xff782c, 0xffc35c, 0x873a2b, 0x48282d, 0x74534b, 0xc7b2a0])
export const icePalette = /* @__PURE__ */ hexStops([0x0b1646, 0x20539f, 0x74cbef, 0xc0fafa, 0x7bb6da, 0x607dba, 0xbac9f1, 0xffffff])
/** Fine-detail terrain colours (from homo): land by elevation, ocean by elevation
 * below sea level, ice by thickness in metres. */
export const detailLandPalette: ElevationPalette = [[0, [91, 122, 80]], [3500, [186, 165, 142]], [7500, [231, 227, 222]]]
export const detailOceanPalette: ElevationPalette = [[-5000, [14, 39, 61]], [0, [40, 104, 125]]]
export const detailIcePalette: ElevationPalette = [[0, [202, 218, 227]], [3500, [227, 237, 244]]]

const palettes = /* @__PURE__ */ new Map<string, ElevationPalette>([
  ['relief', reliefPalette], ['archipelago', archipelagoPalette], ['basalt', basaltPalette], ['ice', icePalette],
  ['detail-land', detailLandPalette], ['detail-ocean', detailOceanPalette], ['detail-ice', detailIcePalette],
])

/** Validate stops: at least one, finite, strictly ascending elevations, bytes 0–255. */
export function defineElevationPalette(stops: ElevationPalette): ElevationPalette {
  if (!stops.length) throw Error('An elevation palette requires at least one stop')
  stops.forEach(([value, color], i) => {
    if (!Number.isFinite(value) || i && !(value > stops[i - 1][0])) throw Error('Elevation palette stops must be finite and strictly ascending')
    if (color.length !== 3 || !color.every(c => c >= 0 && c <= 255)) throw Error('Elevation palette colours are three sRGB bytes')
  })
  return stops
}

/** Add or replace a named palette (`TerrainStyle.palette`, `Recipe.palette`, Three terrain). */
export function registerElevationPalette(name: string, stops: ElevationPalette): ElevationPalette {
  const copy: ElevationPalette = Object.freeze(defineElevationPalette(stops).map(([value, [r, g, b]]): readonly [number, PaletteColor] => Object.freeze([value, Object.freeze([r, g, b] as const)] as const)))
  palettes.set(name, copy)
  return copy
}

export function elevationPaletteNames(): string[] {return [...palettes.keys()]}

/** A palette by name, or the palette itself (validated). Unknown names throw. */
export function elevationPalette(palette: string | ElevationPalette = 'relief'): ElevationPalette {
  if (typeof palette !== 'string') return defineElevationPalette(palette)
  const stops = palettes.get(palette)
  if (!stops) throw Error(`Unknown elevation palette: ${palette}`)
  return stops
}

/** Unrounded sRGB colour of `elevation` into `out` (no allocation). For hot
 * loops, pack the palette once and call `packedElevationColor`. */
export function elevationColor<T extends {[index: number]: number} = number[]>(palette: ElevationPalette, elevation: number, out: T = [0, 0, 0] as unknown as T): T {
  return packedElevationColor(packElevationPalette(palette), elevation, out)
}

let segmentRatio = 0
/** Offset of the lower stop of `elevation`'s segment in packed stops; the
 * interpolation ratio is left in `segmentRatio` (no allocation). */
function segment(stops: Float64Array, elevation: number): number {
  segmentRatio = 0
  if (!(elevation > stops[0])) return 0
  const last = stops.length - 4
  for (let at = 4; at <= last; at += 4) {
    if (elevation > stops[at]) continue
    segmentRatio = (elevation - stops[at - 4]) / (stops[at] - stops[at - 4])
    return at - 4
  }
  return last
}

/** `elevationColor` on packed stops (`packElevationPalette`): flat and monomorphic. */
export function packedElevationColor<T extends {[index: number]: number}>(stops: Float64Array, elevation: number, out: T): T {
  const lower = segment(stops, elevation), t = segmentRatio, upper = t ? lower + 4 : lower
  out[0] = stops[lower + 1] + (stops[upper + 1] - stops[lower + 1]) * t
  out[1] = stops[lower + 2] + (stops[upper + 2] - stops[lower + 2]) * t
  out[2] = stops[lower + 3] + (stops[upper + 3] - stops[lower + 3]) * t
  return out
}

/** Colour × `shade`, clamped to 0–255, stored at `out[offset…+2]` and alpha 255.
 * A Uint8ClampedArray rounds half to even (the WASM kernel); a Uint8Array truncates. */
export function writeShadedElevationColor(stops: Float64Array, elevation: number, shade: number, out: Uint8Array | Uint8ClampedArray, offset: number): void {
  const lower = segment(stops, elevation), t = segmentRatio, upper = t ? lower + 4 : lower
  out[offset] = Math.max(0, Math.min(255, (stops[lower + 1] + (stops[upper + 1] - stops[lower + 1]) * t) * shade))
  out[offset + 1] = Math.max(0, Math.min(255, (stops[lower + 2] + (stops[upper + 2] - stops[lower + 2]) * t) * shade))
  out[offset + 2] = Math.max(0, Math.min(255, (stops[lower + 3] + (stops[upper + 3] - stops[lower + 3]) * t) * shade))
  out[offset + 3] = 255
}

/** Flat `[elevation, r, g, b, …]` stops: the layout of the WASM and GLSL backends. */
export function packElevationPalette(palette: ElevationPalette, out = new Float64Array(palette.length * 4)): Float64Array {
  palette.forEach(([value, color], i) => {out[4 * i] = value; out[4 * i + 1] = color[0]; out[4 * i + 2] = color[1]; out[4 * i + 3] = color[2]})
  return out
}

/** `size` RGBA texels sampling sRGB stops evenly from the first to the last (the
 * GPU scalar-layer lookup table, same interpolation as `surfacePainter`). */
export function scalarPaletteTable(colors: readonly PaletteColor[], size = 256, out = new Uint8Array(size * 4)): Uint8Array {
  if (!colors.length) throw Error('A scalar palette requires at least one colour')
  const last = colors.length - 1
  for (let i = 0; i < size; i++) {
    const t = i / (size - 1) * last, index = Math.floor(t), f = t - index
    const a = colors[index], b = colors[Math.min(index + 1, last)]
    for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(a[c] + (b[c] - a[c]) * f)
    out[i * 4 + 3] = 255
  }
  return out
}

/** Rounds half to even, as the WASM kernel does (a Uint8ClampedArray store). */
export function writeElevationColor(elevation: number, rgba: Uint8ClampedArray, offset: number, palette: ElevationPalette | Float64Array): void {
  writeShadedElevationColor(palette instanceof Float64Array ? palette : packElevationPalette(palette), elevation, 1, rgba, offset)
}

export function renderElevationPalette(grid: ElevationGridView, request: {projection: GeoProjection; projectionId: ProjectionId; viewport: Viewport; width: number; height: number}, palette: ElevationPalette | string, cache?: RasterProjectionCache, projectionKey?: string): Uint8ClampedArray {
  const { width, height, projection, projectionId } = request
  const rgba = new Uint8ClampedArray(width * height * 4)
  const stops = packElevationPalette(elevationPalette(palette))
  visitProjectedPixels(projection, projectionId, request, (offset,point) => {
      const elevation = sampleElevation(grid, point[0], point[1])
      if (elevation !== null) writeElevationColor(elevation, rgba, offset, stops)
  }, cache, projectionKey)
  return rgba
}
