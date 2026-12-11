import {expect, test} from 'bun:test'
import {frameConverter, frameToParent, parentToFrame} from '../../src/content/frames.ts'
import {transformRegionLayer} from '../../src/content/transform.ts'
import {checkRegionTopology} from '../../src/content/regions.ts'
import {sphereDestination, sphereDistance} from '../../src/geodesy/sphere.ts'

// #95 (docs/data-0160.md): a city plane in metres on the globe is a `local-plane` link of /content/frames; this is
// megacity-atlas's own planeToGlobe (src/world/frames.ts), azimuthal equidistant about an editorial anchor.
const RADIUS = 6_371_008.8, ANCHOR = [-120.8, 35.4]
function planeToGlobe([x, y]) {
  const distance = Math.hypot(x, y)
  if (distance === 0) return [ANCHOR[0], ANCHOR[1]]
  return sphereDestination(ANCHOR, Math.atan2(x, y) * 180 / Math.PI, distance, RADIUS)
}
const earth = {id: 'earth', label: {en: 'Earth'}, shape: 'sphere', radiusM: RADIUS, nature: 'editorial'}
const city = {
  id: 'city-plane', label: {en: 'City plane'}, shape: 'plane', unit: 'm', nature: 'editorial', extent: [-14000, -12000, 14000, 12000],
  parent: {frame: 'earth', position: ANCHOR, link: {kind: 'local-plane', projection: 'azimuthal-equidistant', center: ANCHOR, metresPerUnit: 1}},
}

test('the local-plane link is megacity-atlas planeToGlobe, and goes back', () => {
  let worst = 0, back = 0
  for (let x = -14000; x <= 14000; x += 700) for (let y = -12000; y <= 12000; y += 600) {
    const ours = frameToParent(city, earth, [x, y]), theirs = planeToGlobe([x, y])
    worst = Math.max(worst, sphereDistance(ours, theirs, RADIUS))
    const [bx, by] = parentToFrame(city, earth, ours)
    back = Math.max(back, Math.hypot(bx - x, by - y))
  }
  expect(worst).toBeLessThan(1e-6) // metres
  expect(back).toBeLessThan(1e-6)
  expect(frameConverter([earth, city], 'city-plane', 'earth')([0, 0])).toEqual(ANCHOR)
})

test('districts moved onto the globe stay a clean partition (densified first)', () => {
  // A 4 × 3 grid of 7 km × 8 km districts with long straight edges.
  const regions = []
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
    const x0 = -14000 + i * 7000, y0 = -12000 + j * 8000
    regions.push({id: `d${i}${j}`, name: {en: `d${i}${j}`}, geometry: {type: 'Polygon', coordinates: [[[x0, y0], [x0 + 7000, y0], [x0 + 7000, y0 + 8000], [x0, y0 + 8000], [x0, y0]]]}})
  }
  const plane = {id: 'districts', frame: 'city-plane', title: {en: 'Districts'}, regions, claims: []}
  const toEarth = frameConverter([earth, city], 'city-plane', 'earth')
  const globe = transformRegionLayer(plane, toEarth, {maxSegment: 250, layer: {frame: 'earth'}})
  expect(checkRegionTopology(globe, {tolerance: 1e-12})).toEqual([])
  const ring = globe.regions[5].geometry.coordinates[0]
  expect(ring.length).toBeGreaterThan(100)
  expect(globe.frame).toBe('earth')
})
