import {platformDigest} from './platformDigest'
import {expect, test} from 'bun:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {radialLayout, RelationGraph, type RelationGraphProps} from '../../src/react/graph'
import {fitGraphLabels, graphLabelFont, layoutGraphLabels} from '../../src/react/graphLabels'
import {denseGraphNames} from '../fixtures/graph-0280-labels'

// docs/ui-0300.md: `minLabelPx`, `labelFit`, `labelLines` and `displayWidth` of `RelationGraph`.
const nodes = denseGraphNames.map((label, i) => ({id: `${i}`, label, href: `/entry/${i}`, relation: 'Related'}))
const render = (props: Partial<RelationGraphProps>) => renderToStaticMarkup(createElement(RelationGraph, {center: {id: 'c', label: 'C'}, nodes, title: 't', ...props}))
const hash = (text: string) => new Bun.CryptoHasher('sha1').update(text).digest('hex').slice(0, 16)
const viewBox = (markup: string) => markup.match(/viewBox="([^"]+)"/)![1].split(' ').map(Number)
const overlaps = (a: {left: number; right: number; top: number; bottom: number}, b: typeof a) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

test('without minLabelPx the markup is the 0.29.0 markup', () => {
  // Hashes of the 0.29.0 output for these three inputs.
  expect(hash(render({maxNodes: 24, labelLength: 0, edgeLabels: true}))).toBe(platformDigest('3b956baeb87f42f3', '2a7f082289cfe87b'))
  expect(hash(render({}))).toBe('a59ff152fea406d6')
  expect(hash(render({size: 300, radius: 87, maxNodes: 12}))).toBe(platformDigest('ed108879f8ddbe7e', '8664e2b1b85bc906'))
  for (const props of [{minLabelPx: 0}, {labelFit: 'truncate' as const}, {labelLines: 1, displayWidth: 200}]) {
    expect(render({...props, maxNodes: 24, labelLength: 0, edgeLabels: true})).toBe(render({maxNodes: 24, labelLength: 0, edgeLabels: true}))
  }
})

test('a graph whose labels are already large enough is not changed', () => {
  const plain = render({maxNodes: 6, labelLength: 6})
  const [, , width] = viewBox(plain)
  expect(11 * 480 / width).toBeGreaterThan(12)
  for (const labelFit of ['radius', 'truncate'] as const) expect(render({maxNodes: 6, labelLength: 6, minLabelPx: 12, labelFit})).toBe(plain)
})

for (const count of [8, 12, 24]) for (const mode of ['radius', 'truncate'] as const) for (const displayWidth of [320, 350, 480]) {
  // 24 names on 320 px would need a ring tighter than 14 units between nodes: that case asks for a little less.
  const minPx = count === 24 && displayWidth === 320 ? 12 : 13
  test(`${count} nodes, ${mode}, ${displayWidth}px: labels reach ${minPx}px without overlap`, () => {
    const names = denseGraphNames.slice(0, count), at = (size: number, radius: number) => radialLayout(count, size, radius)
    const base = layoutGraphLabels(360, at(360, 125), names, [])
    expect(graphLabelFont * displayWidth / base.viewBox[2]).toBeLessThan(minPx)
    const fit = fitGraphLabels(360, 125, count, at, names, ['Related'], {minPx, displayWidth, mode, lines: 2})
    expect(graphLabelFont * displayWidth / fit.layout.viewBox[2]).toBeGreaterThanOrEqual(minPx - .001)
    expect(fit.scale).toBeLessThanOrEqual(1)
    expect(fit.radius).toBeCloseTo(125 * fit.scale, 6)
    // Same input, same layout.
    expect(fitGraphLabels(360, 125, count, at, names, ['Related'], {minPx, displayWidth, mode, lines: 2}).layout).toEqual(fit.layout)
    const {labels, viewBox: [left, top, width, height]} = fit.layout
    for (const [i, label] of labels.entries()) {
      expect(label.box.left).toBeGreaterThanOrEqual(left)
      expect(label.box.right).toBeLessThanOrEqual(left + width)
      expect(label.box.top).toBeGreaterThanOrEqual(top)
      expect(label.box.bottom).toBeLessThanOrEqual(top + height)
      for (const other of labels.slice(i + 1)) expect(overlaps(label.box, other.box)).toBe(false)
      for (const {x, y} of [...fit.places, {x: fit.size / 2, y: fit.size / 2}]) expect(overlaps(label.box, {left: x - 6, right: x + 6, top: y - 6, bottom: y + 6})).toBe(false)
      if (mode === 'radius') expect(label.lines.join('').replaceAll(' ', '')).toBe(names[i].replaceAll(' ', ''))
      else expect(label.lines.length).toBeLessThanOrEqual(2)
    }
  })
}

test('truncation cuts with an ellipsis and keeps the whole name in the tooltip and accessible name', () => {
  const out = render({maxNodes: 12, labelLength: 0, minLabelPx: 13, labelFit: 'truncate', displayWidth: 350})
  expect(out).toContain('data-truncated="true"')
  expect(out.match(/<tspan[^>]*>[^<]*…<\/tspan>/g)!.length).toBeGreaterThan(0)
  const long = denseGraphNames[7]
  expect(out).toContain(`aria-label="${long} · Related"`)
  expect(out).toContain(`<title>${long} · Related</title>`)
  expect(out.match(/<a href=/g)).toHaveLength(12)
  // Fewer rows than the default allows more of the name; one row cuts every long name.
  const one = render({maxNodes: 12, labelLength: 0, minLabelPx: 13, labelFit: 'truncate', labelLines: 1, displayWidth: 350})
  expect(one).not.toContain('<tspan')
  expect(one.match(/data-truncated/g)!.length).toBeGreaterThanOrEqual(out.match(/data-truncated/g)!.length)
  // The default mode cuts nothing.
  expect(render({maxNodes: 12, labelLength: 0, minLabelPx: 13, displayWidth: 350})).not.toContain('data-truncated')
})

test('displayWidth sets the drawing the server renders, and the ring shrinks with it', () => {
  const [, , narrow] = viewBox(render({maxNodes: 12, labelLength: 0, minLabelPx: 13, displayWidth: 320}))
  const [, , wide] = viewBox(render({maxNodes: 12, labelLength: 0, minLabelPx: 13, displayWidth: 480}))
  expect(narrow).toBeLessThan(wide)
  expect(11 * 320 / narrow).toBeGreaterThanOrEqual(13 - .001)
})

test('an impossible size takes the narrowest drawing, keeps nodes 14 units apart and does not throw', () => {
  const count = 24, names = denseGraphNames, at = (size: number, radius: number) => radialLayout(count, size, radius)
  const fit = fitGraphLabels(360, 125, count, at, names, [], {minPx: 60, displayWidth: 300, mode: 'radius', lines: 2})
  expect(fit.scale).toBeGreaterThanOrEqual(.35)
  expect(2 * Math.PI * fit.radius / count).toBeGreaterThanOrEqual(14 - .001)
  expect(fit.layout.viewBox[2]).toBeLessThan(layoutGraphLabels(360, at(360, 125), names, []).viewBox[2])
  // A ring that was already tighter than that is left alone.
  const tight = fitGraphLabels(200, 20, 12, (size, radius) => radialLayout(12, size, radius), names.slice(0, 12), [], {minPx: 60, displayWidth: 300, mode: 'radius', lines: 2})
  expect(tight.scale).toBe(1)
})

test('the inputs are not changed', () => {
  const frozen = Object.freeze(nodes.map(node => Object.freeze({...node})))
  expect(() => render({nodes: frozen, maxNodes: 24, labelLength: 0, minLabelPx: 13, labelFit: 'truncate', displayWidth: 320})).not.toThrow()
})
