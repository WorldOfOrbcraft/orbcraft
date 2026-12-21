import {platformDigest} from './platformDigest'
import {expect, test} from 'bun:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {radialLayout, RelationGraph, type RelationGraphProps} from '../../src/react/graph'
import {fitGraphLabels, graphLabelPx, layoutGraphLabels} from '../../src/react/graphLabels'
import {denseGraphNames} from '../fixtures/graph-0280-labels'
import {wordGraphNames} from '../fixtures/graph-0310-labels'

// docs/view-0310.md: `labelWrap`, `labelMinWidth` and `fitNodes` of `RelationGraph`.
const nodesOf = (names: readonly string[]) => names.map((label, i) => ({id: `${i}`, label, href: `/entry/${i}`, relation: 'Related'}))
const render = (props: Partial<RelationGraphProps>) => renderToStaticMarkup(createElement(RelationGraph, {center: {id: 'c', label: 'C'}, nodes: nodesOf(denseGraphNames), title: 't', ...props}))
const hash = (text: string) => new Bun.CryptoHasher('sha1').update(text).digest('hex').slice(0, 16)
const at = (count: number) => (size: number, radius: number) => radialLayout(count, size, radius)
const wordsOf = (name: string) => name.split(' ').flatMap(word => word.split(/(?<=[-‐–—/])/u)).filter(Boolean)
const ideographs = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

test('without the new options the markup is the 0.30 markup', () => {
  // The 0.29.0 hashes graph-0300.spec.ts holds, and the default props spelled out.
  expect(hash(render({maxNodes: 24, labelLength: 0, edgeLabels: true}))).toBe(platformDigest('3b956baeb87f42f3', '2a7f082289cfe87b'))
  expect(hash(render({}))).toBe('a59ff152fea406d6')
  const fitted = {maxNodes: 24, labelLength: 0, minLabelPx: 13, displayWidth: 350}
  for (const props of [{labelWrap: 'char' as const}, {fitNodes: undefined}, {labelMinWidth: undefined}]) {
    expect(render({...fitted, ...props})).toBe(render(fitted))
    expect(render({...fitted, labelFit: 'truncate', ...props})).toBe(render({...fitted, labelFit: 'truncate'}))
  }
})

test('the 0.30 rows split words; word wrapping never does (0.31)', () => {
  const names = wordGraphNames, count = names.length
  for (const maxWidth of [48, 60, 72, 86, 120]) {
    const char = layoutGraphLabels(360, at(count)(360, 125), names, [], {maxWidth})
    const word = layoutGraphLabels(360, at(count)(360, 125), names, [], {maxWidth, wrap: 'word'})
    for (const [i, name] of names.entries()) {
      const lines = word.labels[i].lines
      // Every row is a run of whole words; joined back they are the name.
      if (ideographs.test(name)) expect(lines.join('')).toBe(name.replaceAll(' ', ''))
      else {
        expect(lines.join(' ').split(' ').flatMap(w => w.split(/(?<=[-‐–—/])/u)).filter(Boolean)).toEqual(wordsOf(name))
        for (const line of lines) expect(wordsOf(name).join('|')).toContain(wordsOf(line).join('|'))
      }
    }
    if (maxWidth === 72) {
      // The counterexamples of 0.30.
      expect(char.labels[0].lines).toEqual(['Middenhe', 'im'])
      expect(char.labels[1].lines).toEqual(['Archaeos', 'tudies'])
      expect(word.labels[0].lines).toEqual(['Middenheim'])
      expect(word.labels[1].lines).toEqual(['Archaeostudies'])
      expect(word.labels[2].lines).toEqual(['Graf', 'Boris', 'Todbringer', 'of', 'Middenheim'])
      expect(word.labels[10].lines).toEqual(['Marienburg-', 'on-the-', 'Reik'])
    }
  }
})

test('truncating word-wrapped names drops whole words before the ellipsis (0.31)', () => {
  const names = ['Graf Boris Todbringer of Middenheim', 'Xenoarchaeology Department of Psionic Theory', 'Archaeostudies Institute']
  const layout = layoutGraphLabels(360, at(3)(360, 125), names, [], {maxWidth: 80, maxLines: 2, wrap: 'word'})
  // A single word left on the last row is kept whole, with the ellipsis after it.
  expect(layout.labels[0].lines).toEqual(['Graf Boris', 'Todbringer…'])
  expect(layout.labels[1].lines).toEqual(['Xenoarchaeology', 'Department…'])
  expect(layout.labels[2].truncated).toBeUndefined()
  for (const label of layout.labels.slice(0, 2)) expect(label.truncated).toBe(true)
})

test('with minLabelPx, word wrapping still fits and draws no overlap (0.31)', () => {
  for (const count of [8, 12, 20]) for (const displayWidth of [350, 480]) for (const mode of ['radius', 'truncate'] as const) {
    const names = wordGraphNames.slice(0, count)
    const fit = fitGraphLabels(360, 125, count, at(count), names, [], {minPx: 13, displayWidth, mode, lines: 2, wrap: 'word'})
    const {labels} = fit.layout
    for (const [i, a] of labels.entries()) for (const b of labels.slice(i + 1))
      expect(a.box.left < b.box.right && a.box.right > b.box.left && a.box.top < b.box.bottom && a.box.bottom > b.box.top).toBe(false)
    if (mode === 'radius') for (const [i, label] of labels.entries()) if (!ideographs.test(names[i])) expect(wordsOf(label.lines.join(' '))).toEqual(wordsOf(names[i]))
    for (const label of labels) for (const line of label.lines) expect(line.replace(/…$/, '').length).toBeGreaterThan(0)
  }
  // A word longer than the row widens it, so the drawing is wider than with words split: best effort, as 0.30 below its
  // floors. Few names still reach the size.
  const few = fitGraphLabels(360, 125, 8, at(8), wordGraphNames.slice(0, 8), [], {minPx: 13, displayWidth: 350, mode: 'radius', lines: 2, wrap: 'word'})
  expect(graphLabelPx(few.layout, 350)).toBeGreaterThanOrEqual(13)
})

test('fitNodes leaves out the last nodes until the names reach minLabelPx (0.31)', () => {
  const nodes = nodesOf(wordGraphNames), props = {nodes, maxNodes: 20, labelLength: 0, minLabelPx: 13, displayWidth: 350, labelWrap: 'word' as const}
  const all = render(props), fewer = render({...props, fitNodes: 6, caption: (hidden: number) => `+${hidden}`})
  const count = (markup: string) => markup.match(/class="oc-relation-node"/g)!.length
  const px = (markup: string) => 11 * 350 / Number(markup.match(/viewBox="([^"]+)"/)![1].split(' ')[2])
  expect(count(all)).toBe(20)
  expect(px(all)).toBeLessThan(13)
  expect(count(fewer)).toBeLessThan(20)
  expect(count(fewer)).toBeGreaterThanOrEqual(6)
  expect(px(fewer)).toBeGreaterThanOrEqual(13)
  expect(fewer).toContain(`+${20 - count(fewer)}`)
  // The nodes kept are the first ones, in order; with one node more the names would be too small.
  const kept = count(fewer)
  expect(px(render({...props, maxNodes: kept + 1}))).toBeLessThan(13)
  expect(render({...props, maxNodes: kept})).toBe(render({...props, fitNodes: 6}))
  // Never below fitNodes, even when nothing fits.
  expect(count(render({...props, minLabelPx: 40, fitNodes: 6}))).toBe(6)
  // Without minLabelPx it does nothing.
  expect(render({nodes, maxNodes: 20, fitNodes: 3})).toBe(render({nodes, maxNodes: 20}))
})

test('labelMinWidth sets the narrowest fitted row (0.31)', () => {
  const names = wordGraphNames.slice(0, 12), fit = (minWidth?: number) => fitGraphLabels(360, 125, 12, at(12), names, [], {minPx: 15, displayWidth: 320, mode: 'radius', lines: 2, wrap: 'word', ...minWidth !== undefined && {minWidth}})
  const rows = (minWidth?: number) => fit(minWidth).layout.labels.reduce((sum, label) => sum + label.lines.length, 0)
  expect(rows(110)).toBeLessThan(rows())
  expect(rows(48)).toBeGreaterThanOrEqual(rows())
  // Inputs are not changed.
  const copy = [...names]
  fit(90)
  expect(names).toEqual(copy)
})
