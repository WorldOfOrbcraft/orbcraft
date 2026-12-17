import {expect, test} from 'bun:test'
import {clusterMapPoints, drawPointBubbles, groupMapPoints, pickMapPoint, pointFill, regionFill, shade} from '../../src/overlays/index'

test('invalid cell sizes and nonfinite coordinates do not merge points', () => {
  const points = [{id:'a', x:NaN, y:0}, {id:'b', x:NaN, y:0}, {id:'c', x:0, y:0}]
  for (const size of [NaN, Infinity, 0, -1, 1]) {
    const groups = groupMapPoints(points, size)
    expect(groups.map(g => g.count)).toEqual([1, 1, 1])
  }
  const large = [{x:1e308,y:0}, {x:1e307,y:0}]
  expect(clusterMapPoints(large, {cellSize:1e-308, aggregate: p => p[0]})).toHaveLength(2)
})

test('map point picking preserves topmost ties and rejects negative radius', () => {
  const groups = groupMapPoints([{id:'b', x:0, y:0}, {id:'a', x:0, y:0}], 0)
  expect(pickMapPoint(groups, [0,0], 0)?.point.id).toBe('b')
  expect(pickMapPoint(groups, [0,0], -1)).toBeNull()
  expect(pickMapPoint(groups, [0,0], NaN)).toBeNull()
})

test('neighbour shading is opt-in for water, independent of land override', () => {
  const water = {kind: 'water', id: 'shelf'}, land = {kind: 'land', id: 'island'}
  const theme = {region: {water: '#6699cc', land: '#998866'}}
  const color = () => '#553311'
  expect(regionFill(theme, {color, neighbours: true})(water)).toBe(theme.region.water)
  const fill = regionFill(theme, {color, neighbours: 'all'})
  expect(fill(water)).toBe(shade(theme.region.water, water.id))
  expect(fill(land)).toBe(shade(color(), land.id))
})

test('marker swatches share category resolution, inherited names fall back, explicit fill wins', () => {
  const theme = {point: {fill: '#445566', kinds: {port: '#336699', city: '#996633'}}}
  const colors: string[] = []
  const ctx = {fillStyle: '', save() {}, restore() {}, arc() {}, beginPath() {}, stroke() {},
    fill() { colors.push(this.fillStyle) }}
  const groups = groupMapPoints([{id:'a', x:0, y:0, kind:'port'}, {id:'b', x:100, y:0, kind:'toString'}], 0)
  drawPointBubbles(ctx as unknown as CanvasRenderingContext2D, groups, {theme})
  drawPointBubbles(ctx as unknown as CanvasRenderingContext2D, groups, {theme, kind: () => 'city'})
  drawPointBubbles(ctx as unknown as CanvasRenderingContext2D, groups, {theme, fill: 'red', kind() {throw Error('unnecessary lookup')}})
  const swatch = pointFill(theme)
  expect(colors).toEqual([swatch('port'), theme.point.fill, swatch('city'), theme.point.kinds.city, 'red', 'red'])
})
