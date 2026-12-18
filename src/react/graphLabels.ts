import {estimateTextWidth} from '../labels/measure'

type Point = {x: number; y: number}
type LabelBox = {left: number; top: number; right: number; bottom: number}
type Anchor = 'start' | 'middle' | 'end'
type GraphLabel = {x: number; y: number; anchor: Anchor; lines: string[]; box: LabelBox; leader?: Point; truncated?: true}

export const graphLabelLine = 15
/** The font size of the SVG text in drawing units (`ui.css`): on screen it is this times the drawing's scale. */
export const graphLabelFont = 11
/** 0.32: the size and row height of the names, in drawing units (CSS px on the SVG's text, which the viewBox scales). */
export interface GraphLabelFont {size: number; line: number}
const edgeFont = 9, gap = 3
const fontOf = (font: Partial<GraphLabelFont> | undefined): GraphLabelFont => {
  const size = font?.size !== undefined && font.size > 0 ? font.size : graphLabelFont
  const line = font?.line !== undefined && font.line > 0 ? font.line : size === graphLabelFont ? graphLabelLine : size * graphLabelLine / graphLabelFont
  return {size, line}
}
/**
 * 0.32: the label font as a stylesheet sets it on a rendered `.oc-relation-label`: its computed `font-size`, and its
 * `line-height` when that is a length ('normal' keeps the ratio 15 : 11 of `ui.css`). Undefined when the element has
 * no usable size (not rendered, or no `getComputedStyle`).
 */
export function readGraphLabelFont(element: Element | null | undefined): GraphLabelFont | undefined {
  if (!element || typeof getComputedStyle !== 'function') return undefined
  const style = getComputedStyle(element), size = parseFloat(style.fontSize)
  if (!(size > 0)) return undefined
  const line = parseFloat(style.lineHeight)
  return fontOf({size, ...(/px$/.test(style.lineHeight) && line > 0 ? {line} : {})})
}
const defaultWidth = (size: number) => Math.max(48, Math.min(144, size / 3))
const textWidth = (text: string, font: number) => estimateTextWidth(text, font, {wide: 1.17, space: .4, other: .76}) +
  (text.match(/[MW@%]|\p{Extended_Pictographic}/gu)?.length ?? 0) * font * .45

function wrapLabel(text: string, maxWidth: number, labelFont: number): string[] {
  const lines: string[] = []
  let line = '', width = 0
  for (const char of text) {
    const next = textWidth(char, labelFont)
    if (line && width + next > maxWidth) {
      const space = line.lastIndexOf(' ')
      if (space > 0 && char !== ' ') {
        lines.push(line.slice(0, space))
        line = line.slice(space + 1)
        width = textWidth(line, labelFont)
      } else {
        lines.push(line.trimEnd())
        line = ''; width = 0
      }
    }
    if (!line && char === ' ') continue
    line += char
    width += next
  }
  lines.push(line.trimEnd())
  return lines
}

// 0.31 `wrap: 'word'`: rows end only between words. A word is a run of letters between spaces; a row may also end after a
// hyphen, a dash or a slash, and between two Han or kana characters (which have no spaces). Closing CJK punctuation
// stays with the character before it. A word wider than the row is not split: its row is as wide as the word.
const breaksAfter = /[-‐–—/]/u
const ideograph = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u
const closing = /[、。，．）」』】〉》！？：；,.)!?:;]/u
type Word = {text: string; spaced: boolean}
function words(text: string): Word[] {
  const out: Word[] = []
  let word = '', spaced = false
  const end = () => { if (word) { out.push({text: word, spaced}); spaced = false } word = '' }
  for (const char of text) {
    if (/\s/u.test(char)) { end(); spaced = out.length > 0; continue }
    if (closing.test(char) && !word && out.length && !spaced) { out[out.length - 1].text += char; continue }
    if (ideograph.test(char)) { end(); word = char; end(); continue }
    word += char
    if (breaksAfter.test(char)) end()
  }
  end()
  return out
}
function wrapWords(text: string, maxWidth: number, labelFont: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const {text: word, spaced} of words(text)) {
    const joined = line ? line + (spaced ? ' ' : '') + word : word
    if (line && textWidth(joined, labelFont) > maxWidth) { lines.push(line); line = word } else line = joined
  }
  lines.push(line)
  return lines
}

/** At most `maxLines` rows; the last one ends with an ellipsis and fits `maxWidth` when text was left out. With `word`,
 * whole words are dropped from the end of the last row instead, down to one, which is kept whole: its row is as wide
 * as the word and the ellipsis. */
function clampLines(lines: string[], maxLines: number, maxWidth: number, labelFont: number, word = false): {lines: string[]; truncated: boolean} {
  if (lines.length <= maxLines) return {lines, truncated: false}
  const kept = lines.slice(0, Math.max(1, maxLines))
  let last = kept[kept.length - 1]
  if (word) for (let space = last.lastIndexOf(' '); space > 0 && textWidth(last + '…', labelFont) > maxWidth; space = last.lastIndexOf(' ')) last = last.slice(0, space).trimEnd()
  else while (last && textWidth(last + '…', labelFont) > maxWidth) last = [...last].slice(0, -1).join('').trimEnd()
  kept[kept.length - 1] = last + '…'
  return {lines: kept, truncated: true}
}

const dotBox = ({x, y}: Point, radius: number): LabelBox => ({left: x - radius, right: x + radius, top: y - radius, bottom: y + radius})
const overlapsX = (a: Pick<LabelBox, 'left' | 'right'>, b: LabelBox) => a.left < b.right + gap && a.right + gap > b.left

/** Pick the closest free baseline band. Obstacles sharing its horizontal span
 * contribute blocked intervals for the centre of the label. */
function freeY(y: number, half: number, x: Pick<LabelBox, 'left' | 'right'>, obstacles: readonly LabelBox[], outward: number) {
  const blocked = obstacles.filter(box => overlapsX(x, box))
    .map(({top, bottom}) => [top - half - gap, bottom + half + gap] as const)
    .sort((a, b) => a[0] - b[0])
  let from = -Infinity, to = -Infinity
  for (const [start, end] of blocked) {
    if (start >= to) {
      if (from < y && y < to) break
      if (start >= y) return y
      from = start
    }
    to = Math.max(to, end)
  }
  if (!(from < y && y < to)) return y
  if (outward < 0) return from
  if (outward > 0) return to
  return y - from <= to - y ? from : to
}

/** Deterministic label geometry for the SVG. Reserve the node circles first,
 * keep exact poles centred, then shift side labels by the smallest free amount. */
export interface GraphLabelOptions {
  /** The widest a row of a name may be, in drawing units. Default `clamp(size / 3, 48, 144)`. */
  maxWidth?: number
  /** Rows beyond this many are cut off with an ellipsis. Default: all of them. */
  maxLines?: number
  /** Where a row may end. 'char' (default, as 0.30): wherever the row is full, at the last space when there is one,
   * else inside a word ('Middenhe' / 'im'). 'word' (0.31): only between words; a longer word widens its row. */
  wrap?: 'char' | 'word'
  /** 0.32: the names' size and row height in drawing units (`readGraphLabelFont`). Default 11 and 15, as `ui.css`;
   * a row height left out keeps the ratio 15 : 11. Widths are the library's estimate for that size. */
  font?: Partial<GraphLabelFont>
}
export function layoutGraphLabels(size: number, places: readonly Point[], names: readonly string[], relations: readonly string[], options: GraphLabelOptions = {}) {
  const middle = size / 2, center = {x: middle, y: middle}
  const obstacles = [dotBox(center, 10), ...places.map(point => dotBox(point, 7))]
  const maxWidth = options.maxWidth ?? defaultWidth(size)
  const {size: labelFont, line: labelLine} = fontOf(options.font)
  // The first baseline below the top of a label's box: half the leading, then the ascent (9.5 of 11, as 0.31).
  const baseline = labelFont === graphLabelFont && labelLine === graphLabelLine ? 11.5 : (labelLine - labelFont) / 2 + labelFont * 19 / 22
  const labels = places.map((point, index): GraphLabel => {
    const word = options.wrap === 'word', wrapped = word ? wrapWords(names[index], maxWidth, labelFont) : wrapLabel(names[index], maxWidth, labelFont)
    const {lines, truncated} = options.maxLines === undefined ? {lines: wrapped, truncated: false} : clampLines(wrapped, options.maxLines, maxWidth, labelFont, word)
    const width = Math.max(...lines.map(line => textWidth(line, labelFont)))
    const half = lines.length * labelLine / 2
    const pole = Math.abs(point.x - middle) < .001
    const side = point.x >= middle ? 1 : -1
    const outward = pole ? Math.sign(point.y - middle) || -1 : 0
    const anchor = pole ? 'middle' : side < 0 ? 'end' : 'start'
    const x = pole ? point.x : point.x + side * 12
    const left = x - (pole ? width / 2 : side < 0 ? width : 0), right = left + width
    const desired = point.y + outward * (13 + half)
    const y = freeY(desired, half, {left, right}, obstacles, outward)
    const box = {left, right, top: y - half, bottom: y + half}
    obstacles.push(box)
    const leader = pole || Math.abs(y - point.y) > 5 ? {x, y: y - outward * half} : undefined
    return {x, y: box.top + baseline, anchor, lines, box, leader, ...truncated && {truncated}}
  })

  // An edge annotation is optional, and never competes with a node name or hit target.
  const edges = places.map((point, index) => {
    const text = relations[index]
    if (!text) return null
    const x = (point.x + middle) / 2, y = (point.y + middle) / 2, halfWidth = textWidth(text, edgeFont) / 2
    const box = {left: x - halfWidth, right: x + halfWidth, top: y - 7, bottom: y + 6}
    if (obstacles.some(other => overlapsX(box, other) && box.top < other.bottom + gap && box.bottom + gap > other.top)) return null
    obstacles.push(box)
    return {x, y: y + 3, text}
  })
  let left = 0, top = 0, right = size, bottom = size
  for (const box of obstacles) {
    left = Math.min(left, Math.floor(box.left - 5)); top = Math.min(top, Math.floor(box.top - 5))
    right = Math.max(right, Math.ceil(box.right + 5)); bottom = Math.max(bottom, Math.ceil(box.bottom + 5))
  }
  // 0.32: the font the layout reckoned with (what the SVG's rows are spaced by).
  return {labels, edges, viewBox: [left, top, right - left, bottom - top] as const, font: {size: labelFont, line: labelLine} as GraphLabelFont}
}

export interface GraphLabelFit {
  /** The smallest size of the labels on screen, in CSS px. */
  minPx: number
  /** The width the drawing is shown at, in CSS px. */
  displayWidth: number
  /** 'radius': the ring and the square shrink, the names wrap as before. 'truncate': names are cut to `lines` rows first. */
  mode: 'radius' | 'truncate'
  lines: number
  /** Where a row may end (`GraphLabelOptions.wrap`). Default 'char'. */
  wrap?: 'char' | 'word'
  /** The narrowest a row may be made, in drawing units. Default 72, or the default width of a small `size` (0.30). */
  minWidth?: number
  /** 0.32: the names' size and row height (`GraphLabelOptions.font`); `minPx` is measured with this size. */
  font?: Partial<GraphLabelFont>
}
const fitSteps = 14, fitStep = .05, fitFloor = .35, nodeSpacing = 14, fitMinWidth = 72

/**
 * The same layout as `layoutGraphLabels`, scaled down until the text on screen is at least `fit.minPx` (the drawing is
 * `displayWidth` wide, so text is `graphLabelFont * displayWidth / viewBox width` px). Scale 1 comes first, so a graph
 * that is already large enough is not changed. The ring is not drawn tighter than 14 units between nodes. When nothing
 * fits, the narrowest drawing tried is used.
 */
export function fitGraphLabels(size: number, radius: number, count: number, placesAt: (size: number, radius: number) => Point[],
  names: readonly string[], relations: readonly string[], fit: GraphLabelFit) {
  const font = fontOf(fit.font), target = font.size * fit.displayWidth / Math.max(1, fit.minPx)
  const lowest = Math.max(fitFloor, Math.min(1, count * nodeSpacing / (2 * Math.PI * Math.abs(radius) || 1)))
  let best: {scale: number; size: number; radius: number; places: Point[]; layout: ReturnType<typeof layoutGraphLabels>} | undefined
  let previous = Infinity
  for (let step = 0; step <= fitSteps; step++) {
    const scale = Math.max(lowest, 1 - step * fitStep)
    if (scale === previous) break
    previous = scale
    const scaledSize = size * scale, scaledRadius = radius * scale, places = placesAt(scaledSize, scaledRadius)
    // Rows do not get narrower than 72 units (or the default width of a small `size`): rows of two or three characters read worse than a small drawing.
    const floor = fit.minWidth ?? Math.min(fitMinWidth, defaultWidth(size)), options: GraphLabelOptions = fit.wrap === 'word' ? {wrap: 'word'} : {}
    if (fit.font) options.font = font
    if (fit.mode === 'truncate') {
      // About 2 × (ring + node offset + margin) + the widest row = the drawing's width.
      options.maxWidth = Math.max(floor, Math.min(defaultWidth(size), target / 2 - Math.abs(scaledRadius) - 17))
      options.maxLines = fit.lines
    } else options.maxWidth = Math.max(floor, defaultWidth(scaledSize))
    const layout = layoutGraphLabels(scaledSize, places, names, relations, options)
    const candidate = {scale, size: scaledSize, radius: scaledRadius, places, layout}
    if (!best || layout.viewBox[2] < best.layout.viewBox[2]) best = candidate
    if (layout.viewBox[2] <= target) return candidate
  }
  return best!
}

/** The size of the labels on screen, in CSS px, of a layout shown `displayWidth` px wide (0.32: names `fontSize` units tall, default 11). */
export const graphLabelPx = (layout: Pick<ReturnType<typeof layoutGraphLabels>, 'viewBox'>, displayWidth: number, fontSize = graphLabelFont) => fontSize * displayWidth / layout.viewBox[2]
