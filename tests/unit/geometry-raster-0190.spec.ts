import {afterAll, beforeAll, expect, test} from 'bun:test'
import {buildRegionTopology, encodeRegionTopology} from '../../src/content/index.ts'
import {createRegionPainter} from '../../src/overlays/index.ts'
import {createProjection} from '../../src/core/projection.ts'
import {createMapRaster} from '../../src/raster/index.ts'
import {serveRegionRaster} from '../../src/raster/regions.ts'

// 0.19.0 lib-geometry (docs/geometry-0190.md, #154): region maps drawn whole in the Worker with `serveRegionRaster`:
// decode, painters, a frame of several layers with plain parameters, labels kept apart across layers, and pick.
import {pair} from '../fixtures/ports'
import {installOffscreenCanvas} from '../fixtures/canvas'
let restore: () => void
beforeAll(() => {restore = installOffscreenCanvas()})
afterAll(() => restore())


const square = (lon: number, lat: number, r: number) => [[[lon - r, lat - r], [lon + r, lat - r], [lon + r, lat + r], [lon - r, lat + r], [lon - r, lat - r]]]
const layer = {id: 'w', title: {en: 'W'}, frame: 'earth' as const, claims: [], regions: [
  {id: 'a', name: {en: 'Alpha'}, geometry: {type: 'Polygon' as const, coordinates: square(10, 20, 6)}},
  {id: 'b', name: {en: 'Beta'}, geometry: {type: 'Polygon' as const, coordinates: square(30, 20, 6)}},
]}
const top = {id: 't', title: {en: 'T'}, frame: 'earth' as const, claims: [], regions: [{id: 'lake', name: {en: 'Lake'}, geometry: {type: 'Polygon' as const, coordinates: square(10, 20, 2)}}]}

test('a frame of two layers, styled by plain data and by the Worker, picked by the painters', async () => {
  const [page, worker] = pair()
  const styled: string[] = []
  serveRegionRaster({
    painter: (name, l) => ({pixelTolerance: name === 'base' ? 0.5 : 1}),
    style: (l, base) => {styled.push(l.data); return l.data === 'top' ? {...base, fill: () => '#00f'} : undefined},
  }, worker)
  const raster = createMapRaster(page)
  expect(await raster.supported).toBe(true)
  await raster.load('base', encodeRegionTopology(buildRegionTopology(layer)))
  await raster.load('top', encodeRegionTopology(buildRegionTopology(top)))
  const camera = {longitude: 20, latitude: 20, zoom: 2}, viewport = {width: 600, height: 400}
  const frame = await raster.render({projection: {kind: 'map', id: 'equal-earth', camera}, viewport, params: {
    background: '#123', layers: [{data: 'base', fill: {a: '#f00'}, labels: true, selected: 'b'}, {data: 'top', labels: {lake: 'The Lake'}, pickable: true}],
  }})
  expect(frame!.bitmap.width).toBe(600)
  expect(styled).toEqual(['base', 'top'])
  // Labels of both layers came back, and none overlaps another.
  expect(frame!.labels!.length).toBeGreaterThanOrEqual(2)
  for (let i = 0; i < frame!.labels!.length; i++) for (let j = i + 1; j < frame!.labels!.length; j++) {
    const [a, b] = [frame!.labels![i], frame!.labels![j]]
    expect(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1]).toBe(true)
  }
  // The page's projection puts each region where the Worker's pick finds it.
  const projection = createProjection('equal-earth', camera, viewport)
  expect(await raster.pick(projection([10, 20])!)).toBe('lake')
  expect(await raster.pick(projection([7, 16])!)).toBe('a')
  expect(await raster.pick(projection([30, 20])!)).toBe('b')
  expect(await raster.pick(projection([-60, -40])!)).toBeNull()
  // Without the top layer pickable, its ground picks the region below.
  await raster.render({projection: {kind: 'map', id: 'equal-earth', camera}, viewport, params: {layers: [{data: 'base'}, {data: 'top', pickable: false}]}})
  expect(await raster.pick(projection([10, 20])!)).toBe('a')
  raster.dispose()
})
