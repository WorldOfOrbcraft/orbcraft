import {expect, test} from 'bun:test'
import {geoDistance, geoInterpolate} from 'd3-geo'
import {nearestRegion} from '../../src/content/nearest.ts'
import {regionAt} from '../../src/content/index.ts'
import {seedPartition} from '../../src/content/seeds.ts'

// 0.16.0 lib-worlds2 (docs/worlds2-0160.md, #80): the region nearest a point within a distance, for places that a
// generalised coastline leaves in the sea. Proof: closed forms for a point east of a meridian edge and across the
// antimeridian and a pole; on random land partitions, the distance equals a brute-force minimum over finely sampled
// great-circle edges (and plane segments), and the region is the one that minimum names.
const R = 6371008.8
const generator = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647
const square = (x0: number, y0: number, x1: number, y1: number) => ({type: 'Polygon' as const, coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]})
const layerOf = (regions: import('../../src/content/types').Region[]) => ({id: 'l', title: {en: 'l'}, claims: [], regions})

test('closed forms: off a meridian, across the antimeridian, near a pole; inside is 0; beyond the distance is null', () => {
  const layer = layerOf([
    {id: 'a', name: {en: 'a'}, geometry: square(0, 0, 10, 10)},
    {id: 'east', name: {en: 'east'}, geometry: square(170, -10, 180, 10)},
    // A cap written with a vertex every degree along 85°.
    {id: 'cap', name: {en: 'cap'}, geometry: {type: 'Polygon', coordinates: [[...Array.from({length: 361}, (_, k) => [-180 + k, 85]), [180, 90], [-180, 90], [-180, 85]]]}},
  ])
  // From (10.5°, 5°) to the meridian 10° between 0° and 10°: asin(cos φ sin Δλ).
  const off = nearestRegion(layer, [10.5, 5], {surface: 'sphere', maxDistance: 100000, radiusM: R})
  expect(off!.region.id).toBe('a')
  expect(Math.abs(off!.distance - R * Math.asin(Math.cos(5 * Math.PI / 180) * Math.sin(0.5 * Math.PI / 180)))).toBeLessThan(1e-6)
  expect(nearestRegion(layer, [10.5, 5], {surface: 'sphere', maxDistance: 50000, radiusM: R})).toBeNull()
  expect(nearestRegion(layer, [5, 5], {surface: 'sphere', maxDistance: 0, radiusM: R})).toEqual({region: layer.regions[0], distance: 0})
  // West of the antimeridian's other side: 0.2° of longitude at the equator.
  const across = nearestRegion(layer, [-179.8, 0], {surface: 'sphere', maxDistance: 30000, radiusM: R})
  expect(across!.region.id).toBe('east')
  expect(Math.abs(across!.distance - R * 0.2 * Math.PI / 180)).toBeLessThan(1e-6)
  // 1° south of the polar cap, at any longitude.
  for (const lon of [-170, 0, 123]) {
    const near = nearestRegion(layer, [lon, 84], {surface: 'sphere', maxDistance: 120000, radiusM: R})
    expect(near!.region.id).toBe('cap')
    expect(Math.abs(near!.distance - R * Math.PI / 180)).toBeLessThan(1e-6)
  }
  expect(() => nearestRegion(layer, [0, 0], {surface: 'sphere', maxDistance: 1})).toThrow(/radiusM/)
})

/** Brute force: every edge sampled at 400 points along its great circle (or its segment), then searched near the best. */
function brute(layer: import('../../src/content/types').RegionLayer, point: number[], sphere: boolean) {
  let best = null, distance = Infinity
  for (const region of layer.regions) {
    const polygons = region.geometry.type === 'Polygon' ? [region.geometry.coordinates] : region.geometry.coordinates
    for (const polygon of polygons) for (const ring of polygon) for (let k = 1; k < ring.length; k++) {
      const along = sphere ? geoInterpolate(ring[k - 1] as [number, number], ring[k] as [number, number]) : (t: number) => [ring[k - 1][0] + (ring[k][0] - ring[k - 1][0]) * t, ring[k - 1][1] + (ring[k][1] - ring[k - 1][1]) * t]
      const at = (t: number) => {const q = along(t); return sphere ? geoDistance(point as [number, number], (q as [number, number])) * R : Math.hypot(point[0] - q[0], point[1] - q[1])}
      let low = 0, lowest = Infinity
      for (let s = 0; s <= 400; s++) {const d = at(s / 400); if (d < lowest) {lowest = d; low = s}}
      // Then a golden-section search next to the best sample: the distance along one edge has a single minimum.
      let a = Math.max(0, (low - 1) / 400), b = Math.min(1, (low + 1) / 400)
      for (let i = 0; i < 80; i++) {const m1 = b - (b - a) * 0.618, m2 = a + (b - a) * 0.618; if (at(m1) < at(m2)) b = m2; else a = m1}
      const d = Math.min(lowest, at((a + b) / 2))
      if (d < distance) {distance = d; best = region.id}
    }
  }
  return {id: best, distance}
}

test('against a brute-force minimum on random partitions, sphere and plane', () => {
  const random = generator(80)
  // Land: three islands; regions grown from seeds on them, so that sea lies between. The same coordinates are read
  // as lon/lat with great-circle edges on the sphere and as plane units on the plane.
  const islands = [[-20, -10, 5, 12], [12, -15, 30, 2], [8, 8, 25, 20]].map(([x0, y0, x1, y1]) => square(x0, y0, x1, y1).coordinates)
  const seeds = Array.from({length: 24}, (_, i) => ({id: `s${i}`, point: [random() * 50 - 20, random() * 35 - 15]}))
  const {layer} = seedPartition({surface: 'plane', seeds, masks: [{id: 'land', geometry: {type: 'MultiPolygon', coordinates: islands}}], layer: {id: 'l', title: {en: 'l'}, claims: []}})
  for (const surface of ['sphere', 'plane'] as const) {
    const sphere = surface === 'sphere'
    const max = sphere ? 400000 : 4
    let found = 0, missing = 0
    for (let k = 0; k < 150; k++) {
      const p = [random() * 70 - 30, random() * 50 - 25]
      const got = nearestRegion(layer, p, sphere ? {surface, maxDistance: max, radiusM: R} : {surface, maxDistance: max})
      if (regionAt(layer, p)) {expect(got!.distance).toBe(0); continue}
      const want = brute(layer, p, sphere)
      const slack = sphere ? 1e-3 : 1e-9
      if (want.distance > max + slack) {expect(got).toBeNull(); missing++; continue}
      if (want.distance < max - slack) {
        expect(got).not.toBeNull()
        expect(got!.distance).toBeLessThanOrEqual(want.distance + 1e-6)
        expect(want.distance - got!.distance).toBeLessThan(slack)
        // The region named is one at that distance (two regions tie where their border meets the coast).
        expect(brute(layerOf([got!.region]), p, sphere).distance - want.distance).toBeLessThan(slack)
        found++
      }
    }
    expect(found).toBeGreaterThan(30)
    expect(missing).toBeGreaterThan(5)
  }
})
