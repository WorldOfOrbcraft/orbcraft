import {afterEach, expect, test} from 'bun:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {radialLayout, RelationGraph, type RelationGraphProps} from '../../src/react/graph'
import {fitGraphLabels, graphLabelPx, layoutGraphLabels, readGraphLabelFont} from '../../src/react/graphLabels'
import {denseGraphNames} from '../fixtures/graph-0280-labels'
import {wordGraphNames} from '../fixtures/graph-0310-labels'

// 0.32: RelationGraph lays its names out with the font size and row height the stylesheet gives `.oc-relation-label`.
const at = (count: number) => (size: number, radius: number) => radialLayout(count, size, radius)
const nodesOf = (names: readonly string[]) => names.map((label, i) => ({id: `${i}`, label, href: `/entry/${i}`, relation: 'Related'}))
const render = (props: Partial<RelationGraphProps>) => renderToStaticMarkup(createElement(RelationGraph, {center: {id: 'c', label: 'C'}, nodes: nodesOf(denseGraphNames), title: 't', labelLength: 0, ...props}))
const overlaps = (a: {left: number; right: number; top: number; bottom: number}, b: typeof a) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

const saved = globalThis.getComputedStyle
afterEach(() => { globalThis.getComputedStyle = saved })
const styled = (fontSize: string, lineHeight: string) => {
  globalThis.getComputedStyle = (() => ({fontSize, lineHeight})) as unknown as typeof getComputedStyle
  return {} as Element
}

test('the font of ui.css (11 and 15) is the layout of 0.31', () => {
  const names = wordGraphNames, places = at(names.length)(360, 125)
  for (const options of [{}, {wrap: 'word' as const}, {maxWidth: 60, maxLines: 2}]) {
    const plain = layoutGraphLabels(360, places, names, ['a', 'b'], options)
    expect(layoutGraphLabels(360, places, names, ['a', 'b'], {...options, font: {size: 11, line: 15}})).toEqual(plain)
    expect(layoutGraphLabels(360, places, names, ['a', 'b'], {...options, font: {size: 11}})).toEqual(plain)
    expect(plain.font).toEqual({size: 11, line: 15})
  }
  expect(render({labelFontSize: 11, labelLineHeight: 15})).toBe(render({}))
  expect(render({labelFontSize: 11, minLabelPx: 13, displayWidth: 350})).toBe(render({minLabelPx: 13, displayWidth: 350}))
})

test('readGraphLabelFont reads the computed size and a length line height', () => {
  expect(readGraphLabelFont(styled('14px', 'normal'))).toEqual({size: 14, line: 14 * 15 / 11})
  expect(readGraphLabelFont(styled('13px', '20px'))).toEqual({size: 13, line: 20})
  // A unitless or percentage value is computed to px by browsers; anything else keeps the ratio.
  expect(readGraphLabelFont(styled('12px', '1.5'))).toEqual({size: 12, line: 12 * 15 / 11})
  expect(readGraphLabelFont(styled('', 'normal'))).toBeUndefined()
  expect(readGraphLabelFont(null)).toBeUndefined()
})

test('a larger font wraps sooner, spaces rows by its line height and keeps labels apart', () => {
  const names = wordGraphNames, count = names.length, places = at(count)(360, 125)
  const small = layoutGraphLabels(360, places, names, [], {maxWidth: 90})
  const large = layoutGraphLabels(360, places, names, [], {maxWidth: 90, font: {size: 15, line: 21}})
  expect(large.font).toEqual({size: 15, line: 21})
  let more = 0
  for (const [i, label] of large.labels.entries()) {
    expect(label.box.bottom - label.box.top).toBeCloseTo(label.lines.length * 21, 9)
    // The first baseline sits half the leading plus the ascent below the box's top.
    expect(label.y - label.box.top).toBeCloseTo(3 + 15 * 19 / 22, 9)
    if (label.lines.length > small.labels[i].lines.length) more++
  }
  expect(more).toBeGreaterThan(0)
  const boxes = large.labels.map(label => label.box)
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlaps(boxes[i], boxes[j])).toBe(false)
  // Wider rows make a wider drawing at the same ring.
  expect(large.viewBox[2]).toBeGreaterThan(small.viewBox[2])
})

test('minLabelPx is reckoned with the font size, and the markup spaces rows by the line height', () => {
  const names = denseGraphNames.slice(0, 12)
  const fit = (size: number) => fitGraphLabels(360, 125, names.length, at(names.length), names, [], {minPx: 13, displayWidth: 430, mode: 'radius', lines: 2, font: {size}})
  // At 15 units the names reach 13 px on a drawing up to 15 · 430 / 13 units wide.
  const large = fit(15), plain = fit(11)
  expect(graphLabelPx(large.layout, 430, 15)).toBeGreaterThanOrEqual(13)
  expect(graphLabelPx(plain.layout, 430)).toBeGreaterThanOrEqual(13)
  expect(large.scale).toBeGreaterThanOrEqual(plain.scale)
  const markup = render({labelFontSize: 14, labelLineHeight: 19, labelWrap: 'word'})
  expect(markup).toContain('dy="19"')
  expect(markup).not.toContain('dy="15"')
})
