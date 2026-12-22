import {unregisterEntry} from '../core/registration'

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

const builtInPalettes = (): [string, ElevationPalette][] => [
  ['relief', reliefPalette], ['archipelago', archipelagoPalette], ['basalt', basaltPalette], ['ice', icePalette],
  ['detail-land', detailLandPalette], ['detail-ocean', detailOceanPalette], ['detail-ice', detailIcePalette],
]
const palettes = /* @__PURE__ */ new Map<string, ElevationPalette>(/* @__PURE__ */ builtInPalettes())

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

/**
 * Takes a registered palette out again (0.48): the built-in of that name, if the registration replaced one, comes back;
 * a built-in itself stays. True when a registration was taken out.
 */
export function unregisterElevationPalette(name: string): boolean {
  return unregisterEntry(palettes, name, builtInPalettes().find(([id]) => id === name)?.[1])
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

/** `elevationColor` on packed stops (`packElevationPalette`): flat and monomorphic. */
export function packedElevationColor<T extends {[index: number]: number}>(stops: Float64Array, elevation: number, out: T): T {
  writePaletteRgb(stops, elevation, 1, out, 0, false)
  return out
}

/** One channel (1 red, 2 green, 3 blue) of `elevation`'s colour × `shade`. */
export function shadedChannel(stops: Float64Array, elevation: number, channel: number, shade: number): number {
  if (!(elevation > stops[0])) return stops[channel] * shade
  for (let at = 4; at < stops.length; at += 4) {
    if (elevation > stops[at]) continue
    const a = stops[at - 4 + channel]
    return (a + (stops[at + channel] - a) * ((elevation - stops[at - 4]) / (stops[at] - stops[at - 4]))) * shade
  }
  return stops[stops.length - 4 + channel] * shade
}

/** Colour × `shade`, clamped to 0–255, stored at `out[offset…+2]` and alpha 255.
 * A Uint8ClampedArray rounds half to even (the WASM kernel); a Uint8Array truncates. */
export function writeShadedElevationColor(stops: Float64Array, elevation: number, shade: number, out: Uint8Array | Uint8ClampedArray, offset: number): void {
  writePaletteRgb(stops, elevation, shade, out, offset, !(out instanceof Uint8ClampedArray))
  out[offset + 3] = 255
}

/** Search for the interval and compute the interpolation weight once for RGB. */
function writePaletteRgb(stops: Float64Array, elevation: number, shade: number, out: {[index: number]: number}, offset: number, clamp: boolean): void {
  let end = 0
  if (elevation > stops[0]) {
    for (end = 4; end < stops.length && elevation > stops[end]; end += 4) {}
  }
  let red: number, green: number, blue: number
  if (end > 0 && end < stops.length) {
    const start = end - 4, weight = (elevation - stops[start]) / (stops[end] - stops[start])
    red = stops[start + 1] + (stops[end + 1] - stops[start + 1]) * weight
    green = stops[start + 2] + (stops[end + 2] - stops[start + 2]) * weight
    blue = stops[start + 3] + (stops[end + 3] - stops[start + 3]) * weight
  } else {
    const index = end === 0 ? 0 : stops.length - 4
    red = stops[index + 1]; green = stops[index + 2]; blue = stops[index + 3]
  }
  red *= shade; green *= shade; blue *= shade
  out[offset] = clamp ? Math.max(0, Math.min(255, red)) : red
  out[offset + 1] = clamp ? Math.max(0, Math.min(255, green)) : green
  out[offset + 2] = clamp ? Math.max(0, Math.min(255, blue)) : blue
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
