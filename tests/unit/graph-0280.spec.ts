import {expect, test} from 'bun:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {radialLayout, RelationGraph} from '../../src/react/graph'
import {layoutGraphLabels} from '../../src/react/graphLabels'
import {denseGraphNames} from '../fixtures/graph-0280-labels'

function overlaps(a: {left: number; right: number; top: number; bottom: number}, b: typeof a) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

test('long and short names clear each other and every node in dense radial layouts', () => {
  for (const [size, radius, count] of [[360, 125, 24], [300, 87, 23], [200, 55, 36]]) {
    const places = radialLayout(count, size, radius)
    const names = Array.from({length: count}, (_, i) => denseGraphNames[i % denseGraphNames.length])
    const layout = layoutGraphLabels(size, places, names, [])
    expect(layoutGraphLabels(size, places, names, [])).toEqual(layout)
    expect(layout.labels[0].anchor).toBe('middle')
    expect(layout.labels[0].box.bottom).toBeLessThan(places[0].y - 6)
    if (count % 2 === 0) {
      expect(layout.labels[count / 2].anchor).toBe('middle')
      expect(layout.labels[count / 2].box.top).toBeGreaterThan(places[count / 2].y + 6)
    }
    const [left, top, width, height] = layout.viewBox
    for (const [i, label] of layout.labels.entries()) {
      expect(label.box.left).toBeGreaterThanOrEqual(left)
      expect(label.box.right).toBeLessThanOrEqual(left + width)
      expect(label.box.top).toBeGreaterThanOrEqual(top)
      expect(label.box.bottom).toBeLessThanOrEqual(top + height)
      expect(label.lines.join('').replaceAll(' ', '')).toBe(names[i].replaceAll(' ', ''))
      for (const other of layout.labels.slice(i + 1)) expect(overlaps(label.box, other.box)).toBe(false)
      for (const {x, y} of [...places, {x: size / 2, y: size / 2}]) {
        expect(overlaps(label.box, {left: x - 6, right: x + 6, top: y - 6, bottom: y + 6})).toBe(false)
      }
    }
  }
})

test('all dense graph links retain full accessible names and stable DOM order', () => {
  const nodes = denseGraphNames.map((label, i) => ({id: `${i}`, label, href: `/entry/${i}`, relation: '关系 · Related'}))
  const out = renderToStaticMarkup(createElement(RelationGraph, {center: {id: 'center', label: '暴风城'},
    nodes, title: '暴风城的关系', maxNodes: nodes.length, labelLength: 0, edgeLabels: true}))
  expect(out).toContain('aria-label="暴风城的关系"')
  expect(out).toContain('oc-relation-leader')
  expect(out).toContain('<tspan')
  expect(out.match(/<a href=/g)).toHaveLength(nodes.length)
  let offset = 0
  for (const node of nodes) {
    const position = out.indexOf(`<a href="${node.href}" class="oc-relation-node" aria-label="${node.label} · ${node.relation}">`)
    expect(position).toBeGreaterThan(offset)
    offset = position
  }
})
