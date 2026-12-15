// Placed labels for SVG and the DOM (0.26.0, azeroth, solar): where `layoutLabels` put a label, as the attributes of a
// `<text>` (or of an absolutely positioned element), with the fallback's scale and, for text along a curve, one
// element per glyph and a path through them. Nothing is drawn and nothing is measured here; `estimateTextWidth`
// sizes the requests where there is no canvas.
import {labelVariant} from './fallback'
import type {MapLabelData} from './compose'
import type {PlacedLabel} from './layout'

/** One label as an SVG `<text>` element or a positioned DOM element wants it. */
export interface SvgLabel {
  text: string
  /** Text anchor point: the box's centre (`middle`) or its left edge plus the inset (`start`), in the layout's pixels. */
  x: number
  y: number
  anchor: 'start' | 'middle'
  /** `central`: the box's centre line, as the canvas's `middle` baseline. */
  baseline: 'central'
  /** The fallback's scale (`labelVariant`), 1 for a label at its own size. */
  scale: number
  /** `translate(x y) scale(s)` where `scale` is not 1 (the text then sits at 0, 0), else undefined. */
  transform: string | undefined
  /** The font the label was measured in, when its data carries one. */
  font: string | undefined
  /** The label's box on the canvas `[left, top, right, bottom]` (the layout's), for a DOM element placed with `left`/`top`. */
  box: readonly [number, number, number, number]
  /** Attributes by their SVG names (`x`, `y`, `text-anchor`, `dominant-baseline`, `transform`), without the undefined ones. */
  attributes: Record<string, string | number>
  /** The same by React's names (`textAnchor`, `dominantBaseline`). */
  props: Record<string, string | number>
}

export interface SvgLabelOptions {
  /** `center` (default) or `left`: from the box's left edge plus `inset` (default 1), as place names. */
  align?: 'center' | 'left'
  inset?: number
}

const trim = (n: number) => +n.toFixed(3)

/** The presentation of a label as SVG attributes, and the same by React's names. */
export interface SvgLabelPaint {
  attributes: Record<string, string | number>
  props: Record<string, string | number>
}
/**
 * The look of a label kind as attributes of its SVG text (0.27.0): `fill`, `font`, and the halo as a stroke painted under
 * the fill (`paint-order`), which is how `drawMapLabel` draws it on a canvas. Takes `MapLabelStyle`, `CurvedLabelStyle`
 * or a theme's `label.place`, `label.region`, `label.line`: `<text {...svgLabel(label).props} {...svgLabelPaint(labelStyle(theme, 'place')).props}>`.
 */
export function svgLabelPaint(style: {font?: string; fill?: string; halo?: string; haloWidth?: number}): SvgLabelPaint {
  const attributes: Record<string, string | number> = {}
  if (style.font) attributes.font = style.font
  if (style.fill) attributes.fill = style.fill
  if (style.halo && (style.haloWidth ?? 3) > 0) {
    attributes.stroke = style.halo; attributes['stroke-width'] = style.haloWidth ?? 3
    attributes['paint-order'] = 'stroke'; attributes['stroke-linejoin'] = 'round'
  }
  const props: Record<string, string | number> = {}
  for (const [name, value] of Object.entries(attributes)) props[name.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())] = value
  return {attributes, props}
}

/**
 * A placed label as the attributes of an SVG text (0.26.0): `<text {...svgLabel(label).props}>{text}</text>`, or
 * `el.setAttribute` over `attributes`. Upright text only: the fallback's offset is already in the label's position, and
 * its scale becomes a transform. For text along a curve see `svgCurvedLabel`.
 */
export function svgLabel(label: PlacedLabel<MapLabelData | {text: string; font?: string}>, options: SvgLabelOptions = {}): SvgLabel {
  const data = label.request.data as {text: string; font?: string}
  const {scale} = labelVariant(label as PlacedLabel), left = options.align === 'left'
  const x = left ? label.box[0] + (options.inset ?? 1) * scale : label.x, y = label.y, anchor = left ? 'start' : 'middle'
  const transform = scale !== 1 ? `translate(${trim(x)} ${trim(y)}) scale(${trim(scale)})` : undefined
  const attributes: Record<string, string | number> = transform
    ? {x: 0, y: 0, 'text-anchor': anchor, 'dominant-baseline': 'central', transform}
    : {x: trim(x), y: trim(y), 'text-anchor': anchor, 'dominant-baseline': 'central'}
  const props: Record<string, string | number> = {}
  for (const [name, value] of Object.entries(attributes)) props[name === 'text-anchor' ? 'textAnchor' : name === 'dominant-baseline' ? 'dominantBaseline' : name] = value
  return {text: data.text, x, y, anchor, baseline: 'central', scale, transform, font: data.font, box: label.box, attributes, props}
}

/** A glyph of a curved label for SVG: its character and the transform that puts it where the canvas's `drawGlyphs` does. */
export interface SvgGlyph {
  char: string
  x: number
  y: number
  /** Degrees, clockwise (SVG's `rotate`). */
  angle: number
  /** `translate(x y) rotate(angle)`, for an element with `text-anchor="middle"` and `dominant-baseline="central"`. */
  transform: string
}

/** A curved label for SVG. */
export interface SvgCurvedLabel {
  text: string
  glyphs: SvgGlyph[]
  /**
   * A path through the glyph centres (`M x y L ...`), reaching half a glyph past the first and the last along their
   * directions, for a `<textPath>` (`href` to a `<path d>`), or as a hairline. The text on it is laid by the renderer's
   * own metrics, so it follows the curve less exactly than `glyphs`, which sit where the layout reserved them.
   */
  path: string
  font: string | undefined
}

/**
 * A placed curved name (`addCurvedLineLabels`) as one `<text>` per glyph, `<text transform={glyph.transform}
 * textAnchor="middle" dominantBaseline="central">`, and a path through them (0.26.0). The glyph positions are the ones the
 * layout checked, so the SVG matches the canvas drawing of `drawCurvedLabel`. Undefined for a label with no curve.
 */
export function svgCurvedLabel(label: PlacedLabel<MapLabelData | {curve?: unknown}>): SvgCurvedLabel | undefined {
  const data = label.request.data as MapLabelData | undefined
  if (!data?.curve) return undefined
  const placed = data.curve.placed(label.candidate), glyphs: SvgGlyph[] = []
  for (let g = 0; g < data.curve.glyphs.length; g++) {
    const x = placed[3 * g], y = placed[3 * g + 1], angle = placed[3 * g + 2] * 180 / Math.PI
    glyphs.push({char: data.curve.glyphs[g], x, y, angle, transform: `translate(${trim(x)} ${trim(y)}) rotate(${trim(angle)})`})
  }
  const n = glyphs.length
  if (!n) return {text: data.text, glyphs, path: '', font: data.font}
  // Half a glyph past each end, along its own direction; a glyph's advance is not kept, so half the distance to its neighbour (or the font size) stands in.
  const reach = (g: number, next: number) => n > 1 ? Math.hypot(glyphs[next].x - glyphs[g].x, glyphs[next].y - glyphs[g].y) / 2 : 0
  const first = glyphs[0], last = glyphs[n - 1], a0 = placed[2], a1 = placed[3 * (n - 1) + 2]
  const r0 = reach(0, Math.min(1, n - 1)), r1 = reach(n - 1, Math.max(0, n - 2))
  const points = [[first.x - Math.cos(a0) * r0, first.y - Math.sin(a0) * r0], ...glyphs.map(g => [g.x, g.y]), [last.x + Math.cos(a1) * r1, last.y + Math.sin(a1) * r1]]
  return {text: data.text, glyphs, path: points.map(([x, y], k) => `${k ? 'L' : 'M'}${trim(x)} ${trim(y)}`).join(' '), font: data.font}
}
