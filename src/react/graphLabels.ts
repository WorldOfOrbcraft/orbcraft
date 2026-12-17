import {estimateTextWidth} from '../labels/measure'

type Point = {x: number; y: number}
type LabelBox = {left: number; top: number; right: number; bottom: number}
type Anchor = 'start' | 'middle' | 'end'
type GraphLabel = {x: number; y: number; anchor: Anchor; lines: string[]; box: LabelBox; leader?: Point}

export const graphLabelLine = 15
const labelFont = 11, edgeFont = 9, gap = 3
const textWidth = (text: string, font: number) => estimateTextWidth(text, font, {wide: 1.17, space: .4, other: .76}) +
  (text.match(/[MW@%]|\p{Extended_Pictographic}/gu)?.length ?? 0) * font * .45

function wrapLabel(text: string, maxWidth: number): string[] {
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
export function layoutGraphLabels(size: number, places: readonly Point[], names: readonly string[], relations: readonly string[]) {
  const middle = size / 2, center = {x: middle, y: middle}
  const obstacles = [dotBox(center, 10), ...places.map(point => dotBox(point, 7))]
  const maxWidth = Math.max(48, Math.min(144, size / 3))
  const labels = places.map((point, index): GraphLabel => {
    const lines = wrapLabel(names[index], maxWidth)
    const width = Math.max(...lines.map(line => textWidth(line, labelFont)))
    const half = lines.length * graphLabelLine / 2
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
    return {x, y: box.top + 11.5, anchor, lines, box, leader}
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
  return {labels, edges, viewBox: [left, top, right - left, bottom - top] as const}
}
