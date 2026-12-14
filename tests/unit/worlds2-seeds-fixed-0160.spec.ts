import {describe, expect, test} from 'bun:test'
import {seedPartition} from '../../src/content/seeds.ts'
import {buildRegionTopology, checkRegionTopology, decodeRegionTopology, encodeRegionTopology, refineRegionLayer, regionArea, regionAt, regionSphericalArea, topologyToLayers} from '../../src/content/index.ts'

// 0.16.0 lib-worlds2 (docs/worlds2-0160.md, #83): seedPartition with fixed blocks, kept whole (islands, city states)
// while the seeds' cells give way round them. Proof: the audit finds nothing; areas add up to the box and the land
// mask to 1e-9; each block is its region exactly (an island the mask's own island, an inland block its own area, a
// block over the coast its land part); every other point lies in the region of its nearest seed; the layer goes
// through topology, encoding and refinement clean; on the sphere too.
const generator = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647
const layer = {id: 'test', title: {en: 'Test'}, claims: []}
const ringArea = (ring: number[][]) => {let a = 0; for (let i = 0; i + 1 < ring.length; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]; return Math.abs(a) / 2}
const inRing = (p: number[], ring: number[][]) => {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if ((ring[i][1] > p[1]) !== (ring[j][1] > p[1]) && p[0] < (ring[j][0] - ring[i][0]) * (p[1] - ring[i][1]) / (ring[j][1] - ring[i][1]) + ring[i][0]) hit = !hit
  return hit
}
const polygonsOf = (g: GeoJSON.Polygon | GeoJSON.MultiPolygon) => g.type === 'Polygon' ? [g.coordinates] : g.coordinates
const inGeometry = (p: number[], g: Parameters<typeof polygonsOf>[0]) => polygonsOf(g).some(polygon => inRing(p, polygon[0]) && !polygon.slice(1).some((hole: number[][]) => inRing(p, hole)))
const geometryArea = (g: { type: "MultiPolygon"; coordinates: number[][][][]; }) => polygonsOf(g).reduce((s: number, p) => s + ringArea(p[0]) - p.slice(1).reduce((h: number, r: number[][]) => h + ringArea(r), 0), 0)

/** The coast of the 0.16.0 seeds test: a ragged continent with a lake (an islet in it) and two islands. */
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
  const water = {type: 'MultiPolygon' as const, coordinates: [[box, [...continent].reverse(), ...isles.map(r => [...r].reverse())], [[...lake].reverse(), [...islet].reverse()]]}
  return {land, water, box, isles}
}

describe('fixed blocks on a plane', () => {
  const random = generator(83)
  const {land, water, box, isles} = coast(random)
  const hexagon = Array.from({length: 7}, (_, k) => [8 + 1.2 * Math.cos(k * Math.PI / 3), 6 + 1.2 * Math.sin(k * Math.PI / 3)])
  hexagon[6] = hexagon[0]
  const overCoast = [[12, 1], [18, 1], [18, 5], [12, 5], [12, 1]]
  const fixed = [
    {id: 'isle', geometry: {type: 'Polygon' as const, coordinates: [isles[0]]}, mask: 'land'},
    {id: 'free-city', geometry: {type: 'Polygon' as const, coordinates: [hexagon]}, mask: 'land'},
    {id: 'march', geometry: {type: 'Polygon' as const, coordinates: [overCoast]}, mask: 'land', region: 'land-3'},
  ]
  const seeds = [
    ...Array.from({length: 50}, (_, i) => ({id: `l${i}`, point: [-6 + random() * 34, -4 + random() * 24], mask: 'land', region: `land-${i % 19}`})),
    ...Array.from({length: 14}, (_, i) => ({id: `w${i}`, point: [-6 + random() * 34, -4 + random() * 24], mask: 'water', region: `sea-${i % 9}`})),
  ]
  const masks = [{id: 'land', geometry: land, kind: 'land' as const}, {id: 'water', geometry: water, kind: 'water' as const}]
  const before = JSON.stringify({seeds, masks, fixed})
  const result = seedPartition({surface: 'plane', seeds, masks, fixed, layer})
  const byId = new Map(result.layer.regions.map(r => [r.id, r]))

  test('the audit finds nothing; areas add up to the box and the land', () => {
    expect(checkRegionTopology(result.layer)).toEqual([])
    expect(JSON.stringify({seeds, masks, fixed})).toBe(before)
    const total = result.layer.regions.reduce((s, r) => s + regionArea(r), 0)
    expect(Math.abs(total - ringArea(box)) / ringArea(box)).toBeLessThan(1e-9)
    const landArea = result.layer.regions.filter(r => r.kind === 'land').reduce((s, r) => s + regionArea(r), 0)
    expect(Math.abs(landArea - geometryArea(land)) / geometryArea(land)).toBeLessThan(1e-9)
  })

  test('each block is its region, whole', () => {
    const isle = byId.get('isle'), city = byId.get('free-city')
    expect(isle!.kind).toBe('land')
    expect(Math.abs(regionArea(isle!) - ringArea(isles[0]))).toBeLessThan(1e-9 * ringArea(isles[0]))
    // Its ring is the island's, with a vertex added on its coast where a sea border meets it (a junction of three regions).
    const ring = polygonsOf(isle!.geometry)[0][0], kept = new Set(ring.map(String))
    for (const p of isles[0]) expect(kept.has(String(p))).toBe(true)
    for (const p of ring) expect(isles[0].slice(1).some((q, k) => {const o = isles[0][k]; return Math.abs((q[0] - o[0]) * (p[1] - o[1]) - (q[1] - o[1]) * (p[0] - o[0])) < 1e-12})).toBe(true)
    expect(Math.abs(regionArea(city!) - ringArea(hexagon))).toBeLessThan(1e-9 * ringArea(hexagon))
    expect(city!.geometry.type).toBe('Polygon')
    // No seed's region reaches into the inland block, though seeds lie around it.
    expect(seeds.some(s => s.mask === 'land' && Math.hypot(s.point[0] - 8, s.point[1] - 6) < 4)).toBe(true)
  })

  test('every point lies in its block, or in the region of the nearest seed of its mask', () => {
    const probe = generator(7)
    let checked = 0, inBlocks = 0
    for (let k = 0; k < 6000; k++) {
      const p = [-8 + probe() * 38, -6 + probe() * 28]
      const onLand = inGeometry(p, land)
      const block = onLand ? fixed.find(b => inGeometry(p, b.geometry)) : undefined
      if (block) {expect(regionAt(result.layer, p)?.id).toBe(block.region ?? block.id); inBlocks++; checked++; continue}
      const distances = seeds.filter(s => s.mask === (onLand ? 'land' : 'water')).map(s => [Math.hypot(s.point[0] - p[0], s.point[1] - p[1]), s] as const).sort((a, b) => a[0] - b[0])
      if (distances[1][0] - distances[0][0] < 1e-9) continue
      expect(regionAt(result.layer, p)?.id).toBe(distances[0][1].region)
      checked++
    }
    expect(checked).toBeGreaterThan(5900)
    expect(inBlocks).toBeGreaterThan(25)
  })

  test('the block over the coast keeps only its land and joins the region it names', () => {
    const march = byId.get('land-3')
    let inLand = 0
    const probe = generator(9)
    for (let k = 0; k < 3000; k++) {
      const p = [12 + probe() * 6, 1 + probe() * 4]
      const region = regionAt(result.layer, p)?.id
      if (inGeometry(p, land)) {expect(region).toBe('land-3'); inLand++}
      else expect(region!.startsWith('sea-')).toBe(true)
    }
    expect(inLand).toBeGreaterThan(300)
    expect(inLand).toBeLessThan(2900)
    // Its seeds' cells are part of the region too: it is larger than the block.
    expect(regionArea(march!)).toBeGreaterThan(24 * inLand / 3000 + 1)
  })

  test('the layer goes on through topology, encoding and refinement', () => {
    const topology = buildRegionTopology(result.layer)
    const decoded = topologyToLayers(decodeRegionTopology(encodeRegionTopology(topology, {digits: 9})).topology)[0]
    expect(checkRegionTopology(decoded, {tolerance: 1e-8})).toEqual([])
    const refined = refineRegionLayer(result.layer, {seed: 'worlds2-0160', maxSegment: 0.3, roughness: 0.25})
    expect(checkRegionTopology(refined.layer)).toEqual([])
  })

  test('without blocks the result is what it was', () => {
    expect(JSON.stringify(seedPartition({surface: 'plane', seeds, masks, layer, fixed: []}).layer)).toBe(JSON.stringify(seedPartition({surface: 'plane', seeds, masks, layer}).layer))
  })

  test('a mask of blocks alone, and mistakes', () => {
    const square = {type: 'Polygon' as const, coordinates: [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]]]}
    const islands = {type: 'MultiPolygon' as const, coordinates: [[[[6, 0], [8, 0], [8, 2], [6, 0]]], [[[6, 3], [8, 3], [7, 4], [6, 3]]]]}
    const only = seedPartition({surface: 'plane', seeds: [{id: 'a', point: [1, 1] as [number, number], mask: 'main'}], masks: [{id: 'main', geometry: square}, {id: 'isles', geometry: islands}],
      fixed: [{id: 'north', geometry: {type: 'Polygon', coordinates: [islands.coordinates[1][0]]}, mask: 'isles'}], layer})
    expect(only.layer.regions.map(r => r.id)).toEqual(['a', 'north'])
    expect(checkRegionTopology(only.layer)).toEqual([])
    const masks2 = [{id: 'a', geometry: square}, {id: 'b', geometry: square}]
    expect(() => seedPartition({surface: 'plane', seeds: [{id: 's', point: [1, 1] as [number, number], mask: 'a'}], masks: masks2, fixed: [{id: 'f', geometry: square}], layer})).toThrow('block f names no mask')
    expect(() => seedPartition({surface: 'plane', seeds: [{id: 's', point: [1, 1] as [number, number], mask: 'a'}], masks: masks2, fixed: [{id: 'f', geometry: square, mask: 'b', region: 's'}], layer})).toThrow('two masks')
    expect(() => seedPartition({surface: 'plane', seeds: [{id: 's', point: [1, 1] as [number, number]}], masks: [square].map(g => ({id: 'm', geometry: g})), fixed: [{id: 'f', geometry: square}, {id: 'f', geometry: square}], layer})).toThrow('duplicate block id')
  })
})

describe('fixed blocks on a sphere', () => {
  test('a block amid seeds: audit clean, area 4π, the block its own (lon/lat) area', () => {
    const random = generator(830)
    const world = {type: 'Polygon' as const, coordinates: [[[-180, -90], [180, -90], [180, 90], [-180, 90], [-180, -90]]]}
    const seeds = Array.from({length: 120}, (_, i) => ({id: `s${i}`, point: [random() * 360 - 180, Math.asin(random() * 2 - 1) * 180 / Math.PI]}))
    const block = Array.from({length: 41}, (_, k) => {const a = k / 40 * 2 * Math.PI; return [20 + 6 * Math.cos(a), 40 + 4 * Math.sin(a)]})
    block[40] = block[0]
    const {layer: out} = seedPartition({surface: 'sphere', seeds, masks: [{id: 'world', geometry: world}], fixed: [{id: 'realm', geometry: {type: 'Polygon', coordinates: [block]}}], layer})
    expect(checkRegionTopology(out)).toEqual([])
    const total = out.regions.reduce((s, r) => s + regionSphericalArea(r, 1), 0)
    expect(Math.abs(total - 4 * Math.PI) / (4 * Math.PI)).toBeLessThan(1e-9)
    // The block's edges are straight in lon/lat as given; cell borders add vertices on them, which keeps its planar area.
    const realm = out.regions.find(r => r.id === 'realm'), own = regionArea({id: 'block', name: {en: 'Block'}, geometry: {type: 'Polygon', coordinates: [block]}})
    expect(Math.abs(regionArea(realm!) - own) / own).toBeLessThan(1e-9)
  })
})
