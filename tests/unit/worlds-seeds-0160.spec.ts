import {describe, expect, test} from 'bun:test'
import {seedPartition} from '../../src/content/seeds.ts'
import {
  buildRegionTopology, checkRegionTopology, decodeRegionTopology, encodeRegionTopology, refineRegionLayer, regionArea, regionAt, regionSphericalArea,
  topologyToLayers,
} from '../../src/content/index.ts'

// 0.16.0 lib-worlds (docs/worlds-0160.md, #73): partitions grown from seeds inside masks go straight into the
// partition pipeline. Proof: the library's own topology audit finds nothing, areas add up to the masks', every
// sampled point lies in the region of its nearest seed, and the layer passes topology, refinement and encoding.
const generator = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647
const layer = {id: 'test', title: {en: 'Test'}, claims: []}
const ringArea = (ring: number[][]) => {let a = 0; for (let i = 0; i + 1 < ring.length; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]; return Math.abs(a) / 2}
const inRing = (p: number[], ring: number[][]) => {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if ((ring[i][1] > p[1]) !== (ring[j][1] > p[1]) && p[0] < (ring[j][0] - ring[i][0]) * (p[1] - ring[i][1]) / (ring[j][1] - ring[i][1]) + ring[i][0]) hit = !hit
  return hit
}
const inPolygon = (p: number[], polygon: number[][][]) => inRing(p, polygon[0]) && !polygon.slice(1).some((hole: number[][]) => inRing(p, hole))
const polygonsOf = (g: GeoJSON.Polygon | GeoJSON.MultiPolygon) => g.type === 'Polygon' ? [g.coordinates] : g.coordinates
const inGeometry = (p: number[], g: { type: "MultiPolygon"; coordinates: number[][][][]; }) => polygonsOf(g).some(polygon => inPolygon(p, polygon))

/** A coast: a ragged continent with a lake (with an island in it) and two islands offshore; water is the rest of a box. */
function coast(random: () => number) {
  const continent = Array.from({length: 90}, (_, k) => {
    const a = k / 90 * 2 * Math.PI, r = 8 + 2.5 * Math.sin(3 * a) + random() * 0.8
    return [10 + r * Math.cos(a), 9 + 0.7 * r * Math.sin(a)]
  })
  continent.push(continent[0])
  const lake = [[9, 8], [12, 8], [12.5, 10], [10, 11], [9, 8]].reverse()
  const islet = [[10.2, 9], [11, 9], [10.6, 9.8], [10.2, 9]]
  const isles = [[[24, 3], [27, 3.5], [25, 6], [24, 3]], [[-4, 14], [-2, 14], [-3, 16], [-4, 14]]]
  const land = {type: 'MultiPolygon' as const, coordinates: [[continent, lake], [islet], ...isles.map(r => [r])]}
  const box = [[-8, -6], [30, -6], [30, 22], [-8, 22], [-8, -6]]
  const water = {type: 'Polygon' as const, coordinates: [box, [...continent].reverse(), ...isles.map(r => [...r].reverse())]}
  // The lake is water too: a second water polygon, the lake without its islet.
  const waterAll = {type: 'MultiPolygon' as const, coordinates: [water.coordinates, [[...lake].reverse(), [...islet].reverse()]]}
  return {land, water: waterAll, box}
}

describe('seedPartition on a plane', () => {
  const random = generator(20261212)
  const {land, water, box} = coast(random)
  const seeds = [
    ...Array.from({length: 60}, (_, i) => ({id: `l${i}`, point: [-6 + random() * 34, -4 + random() * 24], mask: 'land', region: `land-${i % 23}`})),
    ...Array.from({length: 14}, (_, i) => ({id: `w${i}`, point: [-6 + random() * 34, -4 + random() * 24], mask: 'water', region: `sea-${i % 9}`})),
  ]
  const masks = [{id: 'land', geometry: land, kind: 'land' as const}, {id: 'water', geometry: water, kind: 'water' as const}]
  const before = JSON.stringify({seeds, masks})
  const result = seedPartition({surface: 'plane', seeds, masks, layer, region: (id, own) => ({name: {en: id, zh: id}, attributes: {seeds: own.length}})})

  test('the topology audit finds nothing, and nothing of the input changed', () => {
    expect(checkRegionTopology(result.layer)).toEqual([])
    expect(JSON.stringify({seeds, masks})).toBe(before)
    expect(result.layer.regions.length + result.empty.length).toBe(32)
    expect(result.layer.regions.filter(r => r.kind === 'water').length).toBeGreaterThan(0)
    expect(result.layer.regions.every(r => r.name.zh === r.id && Number(r.attributes!.seeds) > 0)).toBe(true)
    // Islands and the lake make polygons with holes and multi-polygons.
    expect(result.layer.regions.some(r => r.geometry.type === 'MultiPolygon')).toBe(true)
    expect(result.layer.regions.some(r => polygonsOf(r.geometry).some(p => p.length > 1))).toBe(true)
  })

  test('no gaps: the regions cover the box exactly once', () => {
    const total = result.layer.regions.reduce((sum, r) => sum + regionArea(r), 0)
    expect(Math.abs(total - ringArea(box))).toBeLessThan(1e-9 * ringArea(box))
    const landArea = result.layer.regions.filter(r => r.kind === 'land').reduce((sum, r) => sum + regionArea(r), 0)
    const expected = polygonsOf(land).reduce((sum: number, p) => sum + ringArea(p[0]) - p.slice(1).reduce((s: number, h: number[][]) => s + ringArea(h), 0), 0)
    expect(Math.abs(landArea - expected)).toBeLessThan(1e-9 * expected)
  })

  test('every point lies in the region of the nearest seed of its mask', () => {
    const probe = generator(5)
    let checked = 0
    for (let k = 0; k < 4000; k++) {
      const p = [-8 + probe() * 38, -6 + probe() * 28]
      const mask = inGeometry(p, land) ? 'land' : 'water'
      const distances = seeds.filter(s => s.mask === mask).map(s => [Math.hypot(s.point[0] - p[0], s.point[1] - p[1]), s] as const).sort((a, b) => a[0] - b[0])
      if (distances[1][0] - distances[0][0] < 1e-9) continue
      expect(regionAt(result.layer, p)?.id).toBe(distances[0][1].region)
      checked++
    }
    expect(checked).toBeGreaterThan(3900)
  })

  test('the layer goes on through topology, refinement and encoding', () => {
    const topology = buildRegionTopology(result.layer)
    expect(topologyToLayers(topology)[0].regions.length).toBe(result.layer.regions.length)
    const decoded = decodeRegionTopology(encodeRegionTopology(topology, {digits: 9}))
    expect(decoded.topology.layers[0].regions.length).toBe(result.layer.regions.length)
    const refined = refineRegionLayer(result.layer, {seed: 'worlds-0160', maxSegment: 0.3, roughness: 0.25})
    expect(refined.stats.verticesAfter).toBeGreaterThan(refined.stats.verticesBefore)
    expect(checkRegionTopology(refined.layer)).toEqual([])
  })

  test('the same input gives the same layer', () => {
    expect(JSON.stringify(seedPartition({surface: 'plane', seeds, masks, layer}).layer)).toBe(JSON.stringify(seedPartition({surface: 'plane', seeds, masks, layer}).layer))
  })

  test('a lone seed, a seed outside its mask and a region with no room', () => {
    const square = {type: 'Polygon' as const, coordinates: [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]]]}
    const one = seedPartition({surface: 'plane', seeds: [{id: 'a', point: [1, 1] as [number, number]}], masks: [{id: 'm', geometry: square}], layer})
    expect(one.layer.regions.map(r => r.geometry)).toEqual([{type: 'Polygon', coordinates: [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]]]}])
    const two = seedPartition({surface: 'plane', seeds: [{id: 'a', point: [1, 2] as [number, number]}, {id: 'b', point: [3, 2] as [number, number]}, {id: 'far', point: [40, 2] as [number, number]}], masks: [{id: 'm', geometry: square}], layer})
    expect(two.empty).toEqual(['far'])
    expect(checkRegionTopology(two.layer)).toEqual([])
    for (const region of two.layer.regions) expect(regionArea(region)).toBeCloseTo(8, 12)
  })

  test('mistakes are named', () => {
    const square = {type: 'Polygon' as const, coordinates: [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]]]}
    const masks2 = [{id: 'a', geometry: square}, {id: 'b', geometry: square}]
    expect(() => seedPartition({surface: 'plane', seeds: [{id: 's', point: [1, 1] as [number, number]}], masks: masks2, layer})).toThrow('names no mask')
    expect(() => seedPartition({surface: 'plane', seeds: [{id: 's', point: [1, 1] as [number, number]}, {id: 's', point: [2, 1] as [number, number]}], masks: [masks2[0]], layer})).toThrow('duplicate seed id')
    expect(() => seedPartition({surface: 'plane', seeds: [{id: 's', point: [1, 1] as [number, number]}, {id: 't', point: [1, 1] as [number, number]}], masks: [masks2[0]], layer})).toThrow('at one place')
    expect(() => seedPartition({surface: 'plane', seeds: [{id: 's', point: [1, 1] as [number, number], mask: 'a', region: 'r'}, {id: 't', point: [2, 1] as [number, number], mask: 'b', region: 'r'}], masks: masks2, layer})).toThrow('two masks')
    expect(() => seedPartition({surface: 'plane', seeds: [{id: 's', point: [1, 1] as [number, number], mask: 'a'}], masks: masks2, layer})).toThrow('mask b has no seeds')
  })
})

describe('seedPartition on a sphere', () => {
  const random = generator(7)
  const point = () => [random() * 360 - 180, Math.asin(random() * 2 - 1) * 180 / Math.PI]
  const continent = [[-30, -20], [40, -25], [50, 30], [0, 45], [-40, 20], [-30, -20]]
  // An island cut at the antimeridian, as the library keeps every partition, and a polar cap.
  const east = [[150, -10], [180, -10], [180, 20], [150, 20], [150, -10]], west = [[-180, -10], [-160, -10], [-160, 20], [-180, 20], [-180, -10]]
  const cap = [[-180, 60], [180, 60], [180, 90], [-180, 90], [-180, 60]]
  const land = {type: 'MultiPolygon' as const, coordinates: [[continent], [east], [west], [cap]]}
  const world = {type: 'Polygon' as const, coordinates: [[[-180, -90], [180, -90], [180, 90], [-180, 90], [-180, -90]]]}
  const seeds = [
    ...Array.from({length: 150}, (_, i) => ({id: `l${i}`, point: point(), mask: 'land', region: `L${i % 60}`})),
    ...Array.from({length: 60}, (_, i) => ({id: `w${i}`, point: point(), mask: 'water'})),
  ]
  const masks = [{id: 'land', geometry: land, kind: 'land' as const}, {id: 'water', geometry: world, kind: 'water' as const}]
  const result = seedPartition({surface: 'sphere', seeds, masks, layer: {...layer, frame: 'globe'}})
  const vector = ([lon, lat]: [number, number]) => {const l = lon * Math.PI / 180, f = lat * Math.PI / 180; return [Math.cos(f) * Math.cos(l), Math.cos(f) * Math.sin(l), Math.sin(f)]}
  const angle = (a: [number, number], b: [number, number]) => {const p = vector(a), q = vector(b); return Math.acos(Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]))}

  test('the topology audit finds nothing; the regions cover the sphere once; no ring crosses the antimeridian', () => {
    expect(checkRegionTopology(result.layer)).toEqual([])
    const total = result.layer.regions.reduce((sum, r) => sum + regionSphericalArea(r, 1), 0)
    expect(Math.abs(total - 4 * Math.PI)).toBeLessThan(1e-9)
    for (const region of result.layer.regions) for (const polygon of polygonsOf(region.geometry)) for (const ring of polygon) for (let i = 1; i < ring.length; i++) {
      expect(Math.abs(ring[i][0])).toBeLessThanOrEqual(180)
      // Only the edge of a polar cell along the top or bottom of the lon/lat box (the pole itself) spans the map.
      if (Math.abs(ring[i][1]) !== 90 || ring[i][1] !== ring[i - 1][1]) expect(Math.abs(ring[i][0] - ring[i - 1][0])).toBeLessThanOrEqual(180)
    }
    // Some region is cut at the antimeridian, and the pole caps of the polar cells run along the box's top and bottom.
    expect(result.layer.regions.some(r => r.geometry.type === 'MultiPolygon' && JSON.stringify(r.geometry).includes('[180,') && JSON.stringify(r.geometry).includes('[-180,'))).toBe(true)
    expect(result.layer.frame).toBe('globe')
  })

  test('every point lies in the region of its nearest seed along great circles (away from the borders)', () => {
    const probe = generator(11)
    let checked = 0
    for (let k = 0; k < 4000; k++) {
      const p = [probe() * 360 - 180, Math.asin(probe() * 2 - 1) * 180 / Math.PI]
      const mask = inGeometry(p, land) ? 'land' : 'water'
      const ranked = seeds.filter(s => s.mask === mask).map(s => [angle((s.point as [number, number]), p as [number, number]), s] as const).sort((a, b) => a[0] - b[0])
      // Borders are polylines of 1° steps; a point within 1e-3 rad of the bisector is left out.
      if (ranked[1][0] - ranked[0][0] < 1e-3) continue
      expect(regionAt(result.layer, p)?.id).toBe(('region' in ranked[0][1] ? String(ranked[0][1].region) : undefined) ?? ranked[0][1].id)
      checked++
    }
    expect(checked).toBeGreaterThan(3800)
  })

  test('a finer maxSegment gives more vertices and the same audit', () => {
    const fine = seedPartition({surface: 'sphere', seeds, masks, layer, maxSegment: 0.25})
    expect(checkRegionTopology(fine.layer)).toEqual([])
    const count = (l: import('../../src/content/types').RegionLayer) => l.regions.reduce((n: number, r) => n + polygonsOf(r.geometry).reduce((m, p) => m + p.reduce((s, ring: number[][]) => s + ring.length, 0), 0), 0)
    expect(count(fine.layer)).toBeGreaterThan(count(result.layer) * 2)
  })

  test('a cell larger than a hemisphere is cut on the sphere (0.18.0; 0.16.0 refused it), not cut short', () => {
    const {layer: two} = seedPartition({surface: 'sphere', seeds: [{id: 'a', point: [0, 0] as [number, number]}, {id: 'b', point: [90, 0] as [number, number]}], masks: [{id: 'w', geometry: world}], layer})
    expect(checkRegionTopology(two)).toEqual([])
    for (const r of two.regions) expect(regionSphericalArea(r, 1)).toBeCloseTo(2 * Math.PI, 9)
  })
})
