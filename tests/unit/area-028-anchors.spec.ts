import {expect, test} from 'bun:test'
import {addAreaLabels, areaLabelAnchors, createMapLabels, type AreaLabelItem} from '../../src/labels/index.ts'

// 0.28: `addAreaLabels`' `anchors` callback may return undefined (or null) to leave an area to its `point`.
// The projector is a plain function (scale 10, origin (300, 150)); the square's pole is its centre (0, 0) → (300, 150).
const project = (p: readonly [number, number]) => [p[0] * 10 + 300, 150 - p[1] * 10] as [number, number]
const measure = (text: string) => [text.length * 6 + 4, 14] as [number, number]
const square = (x: number, y: number, r: number) => ({
  type: 'Polygon' as const,
  coordinates: [[[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r], [x - r, y - r]]],
})
const near = (a: number, b: number) => Math.abs(a - b) < 5
const candidatesOf = (labels: ReturnType<typeof createMapLabels>, id: string) => {
  const request = labels.requests.find(r => r.data!.id === id)
  return request ? Array.from(request.candidates) : null
}

test('an anchors callback returning undefined falls back to the point, not the geometry', () => {
  const items: AreaLabelItem[] = [{id: 'a', text: 'Alpha', geometry: square(0, 0, 20), point: [30, 5]}]
  const labels = createMapLabels()
  addAreaLabels(labels, items, project, {measure, anchors: () => undefined})
  const c = candidatesOf(labels, 'a')!
  expect(near(c[0], 600)).toBe(true)
  expect(near(c[1], 100)).toBe(true)
})

test('an anchors callback returning null also falls back to the point', () => {
  const items: AreaLabelItem[] = [{id: 'a', text: 'Alpha', geometry: square(0, 0, 20), point: [30, 5]}]
  const labels = createMapLabels()
  addAreaLabels(labels, items, project, {measure, anchors: () => null})
  const c = candidatesOf(labels, 'a')!
  expect(near(c[0], 600)).toBe(true)
  expect(near(c[1], 100)).toBe(true)
})

test('the callback can decline per area: declined areas use their point, the others their anchors', () => {
  const items: AreaLabelItem[] = [
    {id: 'a', text: 'Alpha', geometry: square(0, 0, 20), point: [30, 5]},
    {id: 'b', text: 'Beta', geometry: square(0, 0, 20)},
  ]
  const labels = createMapLabels()
  addAreaLabels(labels, items, project, {measure, anchors: item => item.id === 'a' ? undefined : areaLabelAnchors(item.geometry!)})
  const a = candidatesOf(labels, 'a')!
  const b = candidatesOf(labels, 'b')!
  expect(near(a[0], 600)).toBe(true)
  expect(near(b[0], 300)).toBe(true)
  expect(near(b[1], 150)).toBe(true)
})

test('an area with no point and an anchors callback returning undefined gets no request', () => {
  const items: AreaLabelItem[] = [{id: 'n', text: 'Nowhere', geometry: square(0, 0, 20)}]
  const labels = createMapLabels()
  addAreaLabels(labels, items, project, {measure, anchors: () => undefined})
  expect(labels.requests).toHaveLength(0)
})

test('an anchors callback returning anchors is used as before', () => {
  const items: AreaLabelItem[] = [{id: 'a', text: 'Alpha', geometry: square(0, 0, 20), point: [30, 5]}]
  const labels = createMapLabels()
  addAreaLabels(labels, items, project, {measure, anchors: () => [{point: [-40, -20], distance: 5, cost: 0, source: 'seed'}]})
  const c = candidatesOf(labels, 'a')!
  expect(near(c[0], project([-40, -20])[0])).toBe(true)
  expect(near(c[1], project([-40, -20])[1])).toBe(true)
})

test('without an anchors callback the geometry is used, and the source is not changed', () => {
  const geometry = square(0, 0, 20)
  const snapshot = JSON.stringify(geometry)
  const items: AreaLabelItem[] = [{id: 'a', text: 'Alpha', geometry, point: [30, 5]}]
  const labels = createMapLabels()
  addAreaLabels(labels, items, project, {measure})
  const c = candidatesOf(labels, 'a')!
  expect(near(c[0], 300)).toBe(true)
  expect(near(c[1], 150)).toBe(true)
  expect(JSON.stringify(geometry)).toBe(snapshot)
})
