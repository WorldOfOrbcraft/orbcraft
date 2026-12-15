// River and range names in one step (0.26.0, arda, hyborian, lovecraft, toril): from line features and their names to
// requests in a `createMapLabels` set, with the glyph advances measured and the line put on the canvas
// (`curvedLineLabelCandidates`), and the placed names drawn on a canvas or written for SVG.
import {labelProjector, type LabelProjection, type LabelProjector} from './candidates'
import type {MapLabelData, MapLabels} from './compose'
import {curvedLineLabelCandidates, drawGlyphs, glyphAdvances, type CurvedLabelLine, type CurvedLineLabelOptions} from './curved'
import type {PlacedLabel} from './layout'

/** A named line: a river, a range's ridge, a coast. `line` is in the frame's positions (a `LineString`, a `MultiLineString` or positions). */
export interface CurvedNameItem<S = unknown> {
  id: string
  /** The name, when `CurvedNameOptions.text` is not given. */
  text?: string | null
  line: CurvedLabelLine | null | undefined
  source?: S
  /** Multiplies the line's priority (default 1). */
  priority?: number
}

/** The lines of a feature collection or a list of items. */
export type CurvedNameSource<S> = Iterable<CurvedNameItem<S>> | {readonly features: Iterable<CurvedNameItem<S>>}

export interface CurvedNameOptions<S = unknown> extends CurvedLineLabelOptions {
  /** The name of a line (default `item.text`); null or empty leaves the line unnamed. */
  text?: (item: CurvedNameItem<S>) => string | null | undefined
  /** Width of one glyph in pixels: `glyph => ctx.measureText(glyph).width`, or `glyph => estimateTextWidth(glyph, font)` for SVG. */
  measure: (glyph: string) => number
  /** Height of the text in pixels (the font size, or the line height). */
  height: number
  font?: string
  /** Category of the requests (default `line`). */
  kind?: string
  /** Put before each id in the label's id. */
  idPrefix?: string
  /** Priority of every request in its category (default 1); an item's own `priority` multiplies it. */
  priority?: number
}

/**
 * Names along lines for a label set (0.26.0): each named line becomes a request of kind `line` whose candidates run
 * along it (the middle first, none where it is shorter than the text or bends more than `maxTurn`), with
 * `MapLabelData.curve` carrying the glyphs and each candidate's placement for `drawCurvedLabel` and `svgCurvedLabel`.
 * Priority is `priority` (default 1) times the item's own. A curved name has no fallbacks: it is placed whole or not
 * at all. A name with no room along the line on the canvas has no request.
 *
 * ```ts
 * addCurvedLineLabels(labels, rivers, projection, {text: r => r.name, measure: g => ctx.measureText(g).width, height: 12, font})
 * for (const label of labels.layout({width, height})) label.request.data?.curve ? drawCurvedLabel(ctx, label) : drawMapLabel(ctx, label)
 * ```
 */
export function addCurvedLineLabels<S = unknown>(labels: MapLabels<S>, lines: CurvedNameSource<S>, project: LabelProjection | LabelProjector, options: CurvedNameOptions<S>): void {
  const to: LabelProjector = 'stream' in project && typeof project.stream === 'function' ? labelProjector(project as LabelProjection, {offCanvas: options.offCanvas}) : project as LabelProjector
  const {text: textOf, measure, height, font, kind = 'line', idPrefix = '', priority = 1, ...lineOptions} = options
  const list = Symbol.iterator in lines ? lines as Iterable<CurvedNameItem<S>> : (lines as {features: Iterable<CurvedNameItem<S>>}).features
  for (const item of list) {
    const text = textOf ? textOf(item) : item.text
    if (!text || !item.line) continue
    const {glyphs, advances} = glyphAdvances(text, measure)
    const found = curvedLineLabelCandidates(item.line, to, advances, height, lineOptions)
    if (!found.candidates.length) continue
    let width = 0
    for (const a of advances) width += a
    labels.add({kind, priority: priority * (item.priority ?? 1), width, height, candidates: found.candidates, parts: found.parts,
      data: {kind, text, font, id: idPrefix + item.id, source: (item.source ?? item) as S, curve: {glyphs, placed: found.glyphs}}})
  }
}

/** How `drawCurvedLabel` draws a curved name. */
export interface CurvedLabelStyle {
  /** Default the label's own font, else the context's. */
  font?: string
  fill?: string
  /** A halo under the glyphs (0.26.0; continent): its colour and width in pixels (default 3). */
  halo?: string
  haloWidth?: number
}

/** Draws a placed curved name (`MapLabelData.curve`) where the layout put it. A label without a curve is left to `drawMapLabel`. */
export function drawCurvedLabel(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, label: PlacedLabel<MapLabelData | {curve?: unknown}>, style: CurvedLabelStyle = {}): void {
  const data = label.request.data as MapLabelData | undefined
  if (!data?.curve) return
  ctx.save()
  const font = style.font ?? data.font
  if (font) ctx.font = font
  if (style.fill) ctx.fillStyle = style.fill
  drawGlyphs(ctx, data.curve.glyphs, data.curve.placed(label.candidate), {halo: style.halo, haloWidth: style.haloWidth})
  ctx.restore()
}
