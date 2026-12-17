import {lcg} from '../../src/core/random'
import {expect, test} from 'bun:test'
import {createDiscIndex, labelMarkers, layoutLabels, createLabelLayoutCache, type LabelBox, type LabelMarkers} from '../../src/labels/index'

test('box selection keeps source indices across invalid, point, oversized and tangent markers', () => {
  const data = [100, 0, 101, NaN, 0, 2, 0, 0, 0, 3, 0, 2, -1, 2, -2, 0, 0, 1, 3]
  const index = labelMarkers(data)
  data.fill(0)
  expect(index.size).toBe(4)
  expect(index.select(-1, -1, 1, 1)).toEqual([0, 2, 5])
  expect(index.select(0, 0, 1, 1)).toEqual([0, 5])
  expect(index.hits(500, 100, 600, 200)).toBe(false)
  expect(createDiscIndex([]).select(0, 0, 1, 1)).toEqual([])
  expect(() => createDiscIndex([], 0)).toThrow(RangeError)
})

test('soft scoring skips blocked rectangles and preserves custom cost calls and placement', () => {
  const requests = [
    {width: 10, height: 10, candidates: [10, 10, 0]},
    {width: 10, height: 10, candidates: [21, 10, 0, 40, 10, 1, 60, 10, 2]},
  ]
  const queried: number[] = []
  const markers = {cost: 2, countParts: () => 0, count(l: number) {queried.push(l); return l === 35 ? 1 : 0}}
  const options = {markers, gap: 2}
  const fast = layoutLabels(requests, options)
  expect(fast.map(p => p.x)).toEqual([10, 60])
  expect(queried).toEqual([5, 35, 55])
  queried.length = 0
  expect(layoutLabels(requests, {...options, cost: (_x, _y, value) => value})).toEqual(fast)
  expect(queried).toEqual([5, 16, 35, 55])
})

test('very long rows and columns remain bounded', () => {
  for (const cell of [0.01, 32, Infinity]) {
    for (const [x, y] of [[1e14, 0], [0, 1e14], [1e14, 1e14]]) {
      const index = createDiscIndex([-x, -y, 1, x, y, 1], cell)
      expect(index.select(x - 2, y - 2, x + 2, y + 2)).toEqual([1])
    }
  }
})

test('selection, counts, multipart unions and early exits agree with a direct scan', () => {
  const rnd = lcg(91)
  const points = Array.from({length: 500}, (_, i) => [rnd() * 900 - 450, rnd() * 600 - 300, i % 11 === 0 ? 0 : i % 43 === 0 ? 105 : rnd() * 10])
  const index = createDiscIndex(new Float64Array(points.flat()))
  for (let k = 0; k < 200; k++) {
    const x = rnd() * 1400 - 700, y = rnd() * 900 - 450
    const a: LabelBox = [x, y, x + 29, y + 13], b: LabelBox = [x + 4, y - 20, x + 11, y + 32]
    const scan = (boxes: LabelBox[]) => points.flatMap(([u, v, radius], i) =>
      boxes.some(([l, t, r, bottom]) => radius === 0 ? u > l && u < r && v > t && v < bottom :
        Math.hypot(Math.max(l - u, u - r, 0), Math.max(t - v, v - bottom, 0)) < radius) ? [i] : [])
    const expected = scan([a]), union = scan([a, b])
    expect(index.select(...a)).toEqual(expected)
    expect(index.count(...a)).toBe(expected.length)
    expect(index.hits(...a)).toBe(Boolean(expected.length))
    expect(index.countParts([...a, ...b, ...a])).toBe(union.length)
    expect(index.hitsParts([...b, ...a])).toBe(Boolean(union.length))
  }
})

test('hard obstacles short circuit in layouts and caches, finite costs still count every hit', () => {
  const boxes = [0, 0, 5, 5]
  const request = {width: 5, height: 5, candidates: [3, 3, 0], data: 'A'}
  const fail = (): never => { throw Error('unexpected count') }
  const markers: LabelMarkers = {cost: Infinity, count: fail, countParts: fail, hits: () => true, hitsParts: () => true}
  for (const r of [request, {...request, parts: () => boxes}]) {
    expect(layoutLabels([r], {markers})).toEqual([])
    for (const mode of ['sticky', 'incremental'] as const) {
      const cache = createLabelLayoutCache<string>({key: r => r.data})
      expect(cache.layout([r], {padding: 0})).toHaveLength(1)
      expect(cache.layout([r], {mode, padding: 0, markers})).toEqual([])
    }
  }
  const custom = {cost: Infinity, count: () => 1, countParts: () => 1}
  expect(layoutLabels([request], {markers: custom})).toEqual([])
  const soft = labelMarkers([3, 3, 1, 3, 3, 1], {cost: 2})
  expect(layoutLabels([{...request, candidates: [3, 3, 0, 20, 20, 3]}], {markers: soft})[0].candidate).toBe(1)
})
