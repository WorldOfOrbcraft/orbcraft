import {expect, test} from 'bun:test'
import {lcg} from '../../src/core/random'
import {cloudClusters, createCloudIndex, createPointCloud} from '../../src/overlays/cloud'
import {drawPointBubbles, groupMapPoints, mergeTheme, pointFill, themeFor} from '../../src/overlays'

test('cloud hover and rectangle queries agree with scanning projected centres in source order', () => {
  const rng = lcg(126)
  const points = Array.from({length: 3200}, () => [rng() * 1000 - 100, rng() * 800 - 100])
  const cloud = createPointCloud<number[]>()
  cloud.update(points, {width: 800, height: 600, padding: 30, order: points.map((_, i) => i).reverse(), project: p => p})
  const index = createCloudIndex(cloud)
  expect(index.size).toBe(cloud.visibleCount)
  const screen = cloud.screen
  for (let i = 0; i < 250; i++) {
    const x = rng() * 1000 - 100, y = rng() * 800 - 100, d = rng() * 42
    expect(index.pick([x, y], d)).toEqual(cloud.pick([x, y], d))
    const selected = points.flatMap((_, j) => screen[2*j] >= x && screen[2*j] <= x + d &&
      screen[2*j+1] >= y && screen[2*j+1] <= y + d ? [j] : [])
    expect(index.select(x, y, x + d, y + d)).toEqual(selected)
  }
})

test('an indexed snapshot survives later draws and invalid orders without repainting', () => {
  const cloud = createPointCloud<number>()
  const frame = {width: 100, height: 100, project: (i: number) => [i, 3]}
  expect(createCloudIndex(cloud).pick([0, 0])).toBeNull()
  expect(() => createCloudIndex(cloud, 0)).toThrow(RangeError)
  cloud.update([0, 1, 2, 40, 2], {...frame, order: [4, 3, 2, 0]})
  let paint = 0
  expect(() => cloud.update([3, 4], {...frame, order: [0, 1, 0], paint: () => paint++})).toThrow(RangeError)
  expect(paint).toBe(0)
  expect(cloud.visibleCount).toBe(4)
  const index = createCloudIndex(cloud, 1)
  cloud.update([1, 1, 1, 1, 1], frame)
  expect(index.pick([1, 3], 1)).toEqual({index: 4, item: 2, kind: 'point', distance: 1})
  expect(index.pick([2, 3], 0)?.index).toBe(4)
  expect(index.pick([0, 3], -1)).toBeNull()
  expect(index.select(0, 3, 2, 3)).toEqual([0, 2, 4])
  expect(index.select(4, 3, 0, 3)).toEqual([])
  expect(index.select(-Infinity, -Infinity, Infinity, Infinity)).toEqual([0, 2, 3, 4])
  for (const size of [Infinity, Number.MIN_VALUE]) expect(cloudClusters(cloud, size).clusters).toEqual([])
})

test('kind swatches and bubble painting use the same theme and explicit fill wins', () => {
  const theme = mergeTheme(themeFor('print', 'light'), {point: {fill: '#ccc', kinds: {hill: '#333', ruins: '#444'}}},
    {point: {kinds: {hill: '#666'}}})
  const fill = pointFill(theme)
  expect([fill('hill'), fill('ruins'), fill('other'), fill('toString'), fill()]).toEqual(['#666','#444','#ccc','#ccc','#ccc'])
  const painted: string[] = []
  const ctx = {fillStyle: '', fill() {painted.push(this.fillStyle)}, save() {}, restore() {}, beginPath() {}, arc() {}, stroke() {}}
  const groups = groupMapPoints([{id:'a', x:8, y:1, kind:'hill'}, {id:'b', x:30, y:2, kind:'other'}], 0)
  const painter = ctx as unknown as CanvasRenderingContext2D
  drawPointBubbles(painter, groups, {theme})
  drawPointBubbles(painter, groups, {theme, kind: () => 'ruins'})
  drawPointBubbles(painter, groups, {theme, fill: '#0f0'})
  expect(painted).toEqual(['#666','#ccc','#444','#444','#0f0','#0f0'])
})
