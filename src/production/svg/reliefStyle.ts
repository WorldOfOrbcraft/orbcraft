/**
 * Colours, levels, text and ticks behind `reliefSvg`. Pure functions on numbers and strings: no DOM, no Node.
 * Colours are tied to metres, not to class numbers, so one depth or height has the same colour in every map made with
 * the writer, whatever levels each map uses.
 */

/** [metres, 0xRRGGBB] stops, ascending; between stops colours are mixed linearly in sRGB, outside they are held. */
type Stops = readonly (readonly [number, number])[]

/** Sea: pale shelf water to deep navy. */
export const SEA_STOPS: Stops = [[-11000, 0x0a1f44], [-8000, 0x123766], [-6000, 0x1d5086], [-4000, 0x2f6fa6], [-2000, 0x4a8dbc],
  [-1000, 0x66a6cb], [-500, 0x84bad6], [-200, 0xa3cde1], [-50, 0xc0def0], [0, 0xd9edf7]]
/** Dry ground: lowland green through yellow and ochre to brown, grey rock and snow. */
export const LAND_STOPS: Stops = [[-500, 0x9ec59a], [0, 0xb9d9a2], [200, 0xd4e4a4], [500, 0xece5a0], [1000, 0xe6cf8f], [2000, 0xd2a96e],
  [3000, 0xb88a5d], [4500, 0x9b7466], [6000, 0xb7a79f], [8000, 0xe9e6e3]]
/** Exposed seabed: desaturated sand and grey-ochre, so it never reads as vegetated land. */
export const SEABED_STOPS: Stops = [[-11000, 0x9c9078], [-4000, 0xaea28a], [-200, 0xc8bd9f], [0, 0xded4b8], [1000, 0xcfc4a6]]
export const LAKE_COLOR = 0x86c9e8
export const PAPER_COLOR = 0xf4f6f8
export const NO_DATA_COLOR = 0xd5d9de
/** Ice thickness classes: lower bound in metres, colour, opacity. */
export const ICE_CLASSES: readonly (readonly [number, number, number])[] = [[1, 0xe6f1f8, 0.82], [500, 0xf2f8fc, 0.9], [2000, 0xffffff, 0.96]]

export const hex = (rgb: number) => '#' + (rgb & 0xffffff).toString(16).padStart(6, '0')

export function ramp(stops: Stops, metres: number): number {
  if (!(metres > stops[0][0])) return stops[0][1]
  for (let i = 1; i < stops.length; i++) {
    if (metres <= stops[i][0]) {
      const [a, ca] = stops[i - 1], [b, cb] = stops[i], t = (metres - a) / (b - a)
      const mix = (s: number) => Math.round(((ca >> s) & 255) * (1 - t) + ((cb >> s) & 255) * t)
      return mix(16) << 16 | mix(8) << 8 | mix(0)
    }
  }
  return stops[stops.length - 1][1]
}

/** A round interval, 1, 2 or 5 times a power of ten, that gives about `count` steps over `range`. */
export function niceInterval(range: number, count: number): number {
  if (!(range > 0)) return 0
  const raw = range / count, p = 10 ** Math.floor(Math.log10(raw)), m = raw / p
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p
}

const ELEVATION = [5, 10, 20, 50, 100, 150, 200, 300, 400, 500, 750, 1000, 1250, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 6000, 7000, 8000]
const DEPTH = [5, 10, 20, 30, 50, 75, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000]
const round8 = (v: number) => +v.toPrecision(8)

function side(reach: number, ladder: readonly number[]): number[] {
  if (!(reach > 0)) return []
  // Ladders are laid out for about 8 km of relief; a region with less relief gets the same ladder in finer units.
  const scale = 10 ** Math.round(Math.log10(reach / 8000))
  const out = ladder.map(v => round8(v * scale)).filter(v => v < reach)
  if (out.length >= 3) return out
  const step = niceInterval(reach, 6)
  for (let v = step; v < reach && out.length < 64; v += step) out.push(round8(v))
  return [...new Set(out)].sort((a, b) => a - b)
}

/**
 * Fine default levels for data between `min` and `max` metres: a depth ladder below sea level and a height ladder
 * above it, both finer near the coast, scaled to the relief of the region, only where data reach. Ascending, no zero.
 */
export function autoLevels(min: number, max: number): number[] {
  return [...side(-min, DEPTH).map(v => -v).reverse(), ...side(max, ELEVATION)]
}

/** A level as a short label: "-4000", "0.5". */
export const levelText = (v: number) => String(round8(v)).replace('-', '\u2212')

/** Whether a contour is an index line: a multiple of 1000 m, or every 5th level when no level is. */
export function indexFlags(levels: readonly number[]): boolean[] {
  const thousands = levels.some(v => Math.abs(v) >= 1000 && v % 1000 === 0)
  if (thousands) return levels.map(v => v % 1000 === 0)
  const zero = levels.filter(v => v < 0).length
  return levels.map((_, i) => (i - zero) % 5 === 0)
}

// ---- text ----

/** Text with the characters XML 1.0 forbids removed and lone surrogates replaced by U+FFFD. */
export function clean(s: string): string {
  let out = ''
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = s.charCodeAt(i + 1)
      if (d >= 0xdc00 && d <= 0xdfff) {out += s[i] + s[i + 1]; i++} else out += '\ufffd'
    } else if (c >= 0xdc00 && c <= 0xdfff) out += '\ufffd'
    else if ((c < 32 && c !== 9 && c !== 10 && c !== 13) || c === 0xfffe || c === 0xffff) continue
    else out += s[i]
  }
  return out
}

const ESCAPES: Record<string, string> = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}
/** Text safe for XML 1.0 content and attribute values: cleaned, markup escaped. */
export const xml = (s: string): string => clean(s).replace(/[&<>"']/g, c => ESCAPES[c])

/** Whitespace folded to single spaces: one-line text for titles and labels. */
export const oneLine = (s: string) => clean(s).replace(/\s+/g, ' ').trim()

/** Bytes of a string as UTF-8, without a text encoder. */
export function utf8Length(s: string): number {
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80) n++
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {n += 4; i++}
    else n += 3
  }
  return n
}

const glyph = (ch: string) => {
  const c = ch.codePointAt(0) ?? 0
  return c >= 0x2e80 && c < 0xd800 || c >= 0xf900 && c < 0xfb00 || c >= 0xff00 && c < 0xfff0 || c >= 0x20000 ? 1 : ch === ' ' ? 0.3 : 0.56
}
/** Estimated width of a line in em, wide for CJK and full-width characters. */
export const textWidth = (s: string) => { let w = 0; for (const ch of s) w += glyph(ch); return w }

/** Breaks text into lines of at most `maxEm` ems, at spaces when there are any; the rest is cut with an ellipsis after `maxLines`. */
export function wrap(text: string, maxEm: number, maxLines: number): {lines: string[]; truncated: boolean} {
  const lines: string[] = []
  for (const para of text.split(/\r?\n/)) {
    const chars = Array.from(para.trim())
    let start = 0
    if (!chars.length) continue
    while (start < chars.length) {
      let w = 0, end = start, space = -1
      while (end < chars.length && w + glyph(chars[end]) <= maxEm) {
        if (chars[end] === ' ') space = end
        w += glyph(chars[end]); end++
      }
      if (end >= chars.length) {lines.push(chars.slice(start).join('')); break}
      if (end === start) end++
      else if (space > start && chars[end] !== ' ') end = space
      lines.push(chars.slice(start, end).join('').trimEnd())
      start = end
      while (chars[start] === ' ') start++
    }
  }
  if (lines.length <= maxLines) return {lines, truncated: false}
  const kept = lines.slice(0, maxLines)
  kept[maxLines - 1] = kept[maxLines - 1].replace(/[\s.,;:\u3001\u3002]*$/, '') + '\u2026'
  return {lines: kept, truncated: true}
}

// ---- degree ticks ----

/** Graticule steps in degrees, each with the number of minor ticks it splits into. */
const TICKS: readonly (readonly [number, number])[] = [[0.01, 5], [0.02, 4], [0.05, 5], [0.1, 5], [0.2, 4], [0.25, 5], [0.5, 5], [1, 5], [2, 4], [5, 5],
  [10, 5], [15, 5], [20, 4], [30, 6], [45, 3], [60, 4], [90, 3], [180, 6]]

/** The smallest tick step whose labels stay `minPx` apart on both axes. */
export function tickStep(pxPerDegX: number, pxPerDegY: number, minPx: number): {step: number; minor: number} {
  for (const [step, minor] of TICKS) if (step * Math.min(pxPerDegX, pxPerDegY) >= minPx) return {step, minor}
  return {step: 180, minor: 6}
}

/** Multiples of `step` within [from, to], without the accumulation of float error. */
export function multiples(from: number, to: number, step: number): number[] {
  const out: number[] = []
  for (let k = Math.ceil(from / step - 1e-9); k * step <= to + step * 1e-9 && out.length < 4096; k++) out.push(round8(k * step))
  return out
}

const decimals = (step: number) => { let d = 0; while (d < 6 && Math.abs(step * 10 ** d - Math.round(step * 10 ** d)) > 1e-9) d++; return d }

/** "30°E", "170°W", "0°", "180°", "12.5°S": longitudes are wrapped to (-180, 180], so 190 reads 170°W. */
export function degreeLabel(value: number, axis: 'lon' | 'lat', step: number, wrap = true): string {
  let v = value
  if (axis === 'lon' && wrap) {v = ((v % 360) + 360) % 360; if (v > 180) v -= 360}
  const text = Math.abs(v).toFixed(decimals(step))
  if (Math.abs(v) < 1e-9) return '0\u00b0'
  if (axis === 'lon') return text + '\u00b0' + (wrap && v === 180 ? '' : v > 0 ? 'E' : 'W')
  return text + '\u00b0' + (v > 0 ? 'N' : 'S')
}

/** A round scale-bar length in kilometres between `lowKm` and `lowKm`·2.5 (1, 2 or 5 times a power of ten). */
export function niceLength(lowKm: number): number {
  const p = 10 ** Math.floor(Math.log10(lowKm))
  for (const m of [1, 2, 5, 10]) if (m * p >= lowKm) return m * p
  return 10 * p
}
