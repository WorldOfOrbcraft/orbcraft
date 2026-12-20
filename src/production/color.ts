/**
 * Print colour handling shared by the poster PNG, SVG and PDF writers.
 *
 * - `srgbIcc()` builds a compact ICC v2 display profile for sRGB (IEC 61966-2-1:1999): D50-adapted primaries
 *   (Bradford), the sRGB tone curve as a 1024-entry table, per ICC.1:2001-04. It is embedded so a RIP knows the pixels
 *   are sRGB; it is not a press profile.
 * - `printSafe` is an authored soft-proof setting, not a colour-managed conversion: it compresses CIELAB chroma above
 *   a knee and lifts the black point to the darkest ink the stock holds, so a later sRGB→CMYK conversion clips less.
 *   Paper white stays exact white (no ink). Defaults are tunable
 *   numbers chosen for coated stock, not measured characterisation data.
 */
export type ColourMode = 'srgb' | 'print-safe'
export interface PrintSafeOptions {
  /** L* of the darkest ink the stock holds. Default 10. */
  blackL?: number
  /** Chroma below this is untouched. Default 55. */
  chromaKnee?: number
  /** Chroma never exceeds this. Default 85. */
  chromaMax?: number
}
export const printSafeDefaults: Readonly<Required<PrintSafeOptions>> = Object.freeze({blackL: 10, chromaKnee: 55, chromaMax: 85})

const decode = new Float64Array(256)
for (let i = 0; i < 256; i++) { const c = i/255; decode[i] = c <= .04045 ? c/12.92 : ((c+.055)/1.055)**2.4 }
const encode = (c: number) => {
  const v = c <= .0031308 ? 12.92*c : 1.055*c**(1/2.4) - .055
  return v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v*255)
}
// sRGB to XYZ (D65) and back, IEC 61966-2-1 matrix; Lab uses the D65 white so neutral stays neutral.
const Xn = .95047, Yn = 1, Zn = 1.08883
const f = (t: number) => t > 216/24389 ? Math.cbrt(t) : (24389/27*t + 16)/116
const fi = (t: number) => t*t*t > 216/24389 ? t*t*t : (116*t - 16)*27/24389

/** Map one sRGB colour into the print-safe gamut. Returns encoded sRGB bytes. */
export function printSafeRgb(r: number, g: number, b: number, o: Required<PrintSafeOptions> = printSafeDefaults,
  out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const R = decode[r], G = decode[g], B = decode[b]
  const X = .4124564*R + .3575761*G + .1804375*B, Y = .2126729*R + .7151522*G + .0721750*B, Z = .0193339*R + .1191920*G + .9503041*B
  const fx = f(X/Xn), fy = f(Y/Yn), fz = f(Z/Zn)
  let L = 116*fy - 16, a = 500*(fx - fy), bb = 200*(fy - fz)
  // Black-point compression: a linear map of [0, 100] onto [blackL, 100]; white stays white.
  L = o.blackL + L*(100 - o.blackL)/100
  const C = Math.hypot(a, bb)
  if (C > o.chromaKnee) {
    // Smooth knee: tangent-continuous at the knee, asymptotic to chromaMax.
    const span = o.chromaMax - o.chromaKnee
    const next = o.chromaKnee + span*(1 - Math.exp(-(C - o.chromaKnee)/span))
    a *= next/C; bb *= next/C
  }
  const fy2 = (L + 16)/116, fx2 = fy2 + a/500, fz2 = fy2 - bb/200
  const X2 = Xn*fi(fx2), Y2 = Yn*fi(fy2), Z2 = Zn*fi(fz2)
  out[0] = encode(3.2404542*X2 - 1.5371385*Y2 - .4985314*Z2)
  out[1] = encode(-.9692660*X2 + 1.8760108*Y2 + .0415560*Z2)
  out[2] = encode(.0556434*X2 - .2040259*Y2 + 1.0572252*Z2)
  return out
}

/** A lookup-free in-place pass over RGBA or RGB pixels. Alpha is untouched. */
export function applyPrintSafe(pixels: Uint8Array | Uint8ClampedArray, channels: 3 | 4, options: PrintSafeOptions = {}) {
  const o = {...printSafeDefaults, ...options}
  if (!(o.blackL >= 0 && o.blackL < 50 && o.chromaKnee >= 0 && o.chromaMax > o.chromaKnee))
    throw RangeError('Invalid print-safe settings')
  const cache = new Map<number, number>(), rgb: [number, number, number] = [0, 0, 0]
  for (let i = 0; i < pixels.length; i += channels) {
    const key = pixels[i] << 16 | pixels[i+1] << 8 | pixels[i+2]
    let v = cache.get(key)
    if (v === undefined) {
      printSafeRgb(pixels[i], pixels[i+1], pixels[i+2], o, rgb)
      v = rgb[0] << 16 | rgb[1] << 8 | rgb[2]
      if (cache.size < 1 << 16) cache.set(key, v)
    }
    pixels[i] = v >> 16; pixels[i+1] = v >> 8 & 255; pixels[i+2] = v & 255
  }
  return pixels
}

/** Parse `#rrggbb` (or `#rgb`) into bytes. */
export function parseHex(colour: string): [number, number, number] {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(colour)
  if (!m) throw RangeError('Expected a #rrggbb colour: ' + colour)
  const h = m[1].length === 3 ? m[1].replace(/./g, c => c + c) : m[1]
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
}
export function toHex(rgb: readonly number[]) {
  return '#' + rgb.slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('')
}

let profile: Uint8Array | undefined
/** sRGB IEC 61966-2-1 as an ICC v2 display profile, built once (about 2.6 kB). */
export function srgbIcc(): Uint8Array {
  if (profile) return profile
  const ascii = (s: string) => Array.from(s, c => c.charCodeAt(0))
  const s15 = (v: number) => { const n = Math.round(v*65536); return [n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255] }
  const u32 = (n: number) => [n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255]
  const u16 = (n: number) => [n >>> 8 & 255, n & 255]
  const name = 'sRGB IEC61966-2.1'
  const desc = [...ascii('desc'), 0, 0, 0, 0, ...u32(name.length + 1), ...ascii(name), 0, ...u32(0), ...u32(0), 0, 0, 0, ...new Array(67).fill(0)]
  const cprt = [...ascii('text'), 0, 0, 0, 0, ...ascii('No copyright, use freely'), 0]
  const xyz = (x: number, y: number, z: number) => [...ascii('XYZ '), 0, 0, 0, 0, ...s15(x), ...s15(y), ...s15(z)]
  const curve = [...ascii('curv'), 0, 0, 0, 0, ...u32(1024)]
  for (let i = 0; i < 1024; i++) curve.push(...u16(Math.round(decode256(i/1023)*65535)))
  const tags: [string, number[]][] = [['desc', desc], ['cprt', cprt], ['wtpt', xyz(.9642, 1, .8249)],
    ['rXYZ', xyz(.4360747, .2225045, .0139322)], ['gXYZ', xyz(.3850649, .7168786, .0971045)], ['bXYZ', xyz(.1430804, .0606169, .7141733)],
    ['rTRC', curve]]
  const count = tags.length + 2 // gTRC and bTRC share rTRC's data
  let offset = 128 + 4 + 12*count
  const table: number[] = [...u32(count)], data: number[] = []
  const placed = new Map<string, [number, number]>()
  for (const [sig, body] of tags) {
    while ((offset + data.length) % 4) data.push(0)
    const at = offset + data.length
    placed.set(sig, [at, body.length])
    data.push(...body)
  }
  for (const [sig] of tags) table.push(...ascii(sig), ...u32(placed.get(sig)![0]), ...u32(placed.get(sig)![1]))
  for (const sig of ['gTRC', 'bTRC']) table.push(...ascii(sig), ...u32(placed.get('rTRC')![0]), ...u32(placed.get('rTRC')![1]))
  while (data.length % 4) data.push(0)
  const size = 128 + table.length + data.length
  const header = [...u32(size), 0, 0, 0, 0, 2, 0x10, 0, 0, ...ascii('mntrRGB XYZ '), ...u16(2026), ...u16(1), ...u16(1), 0, 0, 0, 0, 0, 0,
    ...ascii('acsp'), 0, 0, 0, 0, ...u32(0), ...u32(0), ...u32(0), ...u32(0), ...u32(0), ...u32(0),
    ...s15(.9642), ...s15(1), ...s15(.8249), 0, 0, 0, 0]
  while (header.length < 128) header.push(0)
  profile = Uint8Array.from([...header, ...table, ...data])
  return profile
}
function decode256(c: number) { return c <= .04045 ? c/12.92 : ((c+.055)/1.055)**2.4 }
