// Text widths without a canvas (0.25.0, serina): SVG maps measured in Bun tests and during server rendering, and the
// first layout before fonts load. An estimate by character class, not a font's metrics: a page that has a canvas
// measures with `ctx.measureText` instead.

/** Ems per character class for `estimateTextWidth`. */
export interface TextWidthEstimate {
  /** CJK ideographs, kana, Hangul and full-width forms (default 1). */
  wide?: number
  /** Spaces (default 0.28). */
  space?: number
  /** Every other character (default 0.58). */
  other?: number
}

/** True for a code point drawn one em wide in CJK fonts. */
function wideCodePoint(c: number): boolean {
  return (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) ||
    (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x20000 && c <= 0x3fffd)
}

/**
 * The width in pixels of `text` at `font` (a CSS font such as `600 12px system-ui`, or the size in pixels), estimated
 * by character class: one em for CJK and full-width characters, 0.58 em for others, 0.28 em for spaces (serina's
 * rule). Deterministic, so a server-rendered map and a test lay labels out alike.
 */
export function estimateTextWidth(text: string, font: string | number, ems: TextWidthEstimate = {}): number {
  const size = typeof font === 'number' ? font : Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 10)
  const wide = ems.wide ?? 1, space = ems.space ?? 0.28, other = ems.other ?? 0.58
  let width = 0
  for (const ch of text) {
    const c = ch.codePointAt(0)!
    width += wideCodePoint(c) ? wide : c === 32 || c === 0x3000 ? (c === 0x3000 ? wide : space) : other
  }
  return width * size
}
