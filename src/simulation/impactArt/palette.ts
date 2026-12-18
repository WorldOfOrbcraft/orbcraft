// Colour helpers for the impact overlay: hex parsing, mixing, an incandescence ramp and cached CSS strings.
// Pure functions over [r, g, b] triples in 0..255; nothing here touches the DOM.

export type RGB = readonly [number, number, number]

export const clamp = (v: number, lo: number, hi: number) => v < lo ? lo : v > hi ? hi : v

/** `#rgb`, `#rrggbb` or `rgb(r,g,b)`; anything else gives `fallback`. */
export function parseColor(text: string | undefined, fallback: RGB): RGB {
  if (typeof text !== 'string') return fallback
  const s = text.trim()
  let m = /^#([\da-f])([\da-f])([\da-f])$/i.exec(s)
  if (m) return [m[1], m[2], m[3]].map(h => Number.parseInt(h + h, 16)) as unknown as RGB
  m = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})(?:[\da-f]{2})?$/i.exec(s)
  if (m) return [m[1], m[2], m[3]].map(h => Number.parseInt(h, 16)) as unknown as RGB
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s)
  if (m) return [m[1], m[2], m[3]].map(v => clamp(Number(v), 0, 255)) as unknown as RGB
  return fallback
}

export function mix(a: RGB, b: RGB, t: number): RGB {
  const u = clamp(t, 0, 1)
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]
}

export const scale = (a: RGB, k: number): RGB => [clamp(a[0] * k, 0, 255), clamp(a[1] * k, 0, 255), clamp(a[2] * k, 0, 255)]
export const luminance = (a: RGB) => (0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2]) / 255

// Incandescence from cooling red through orange and yellow to a blue-tinged white past 1.
const RAMP: readonly RGB[] = [
  [52, 12, 8], [128, 26, 12], [208, 62, 20], [255, 128, 44], [255, 200, 120], [255, 242, 220], [222, 236, 255],
]

/** Colour of material at heat `h` (0 cold ember, 1 white hot, 1.2 bluish white). */
export function heatColor(h: number): RGB {
  const x = clamp(h, 0, 1.2) * 5
  const i = Math.min(RAMP.length - 2, Math.floor(x))
  return mix(RAMP[i], RAMP[i + 1], x - i)
}

export const css = (c: RGB, a: number) => 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + clamp(a, 0, 1).toFixed(3) + ')'
