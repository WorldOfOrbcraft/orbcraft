import {describe, expect, test} from 'bun:test'
import {geoArea, geoContains} from 'd3-geo'
import {dissolveRegions, checkRegionTopology, regionArea} from '../../src/content/index.ts'
import {unionRegions, unionRegionGroups, nestRings} from '../../src/content/union.ts'
import {seedPartition} from '../../src/content/seeds.ts'
import {distanceCells, weightedDistance, warpedDistance, barrierDistance} from '../../src/content/seedDistance.ts'
import {splitAtAntimeridian} from '../../src/content/antimeridian.ts'
import {rewindForD3} from '../../src/geometry/winding.ts'
import {frameConverter, frameToParent, parentToFrame} from '../../src/content/frames.ts'
import {geoEquirectangular, geoMercator} from 'd3-geo'
import {geoMiller} from 'd3-geo-projection'

// 0.19.0 lib-geometry (docs/geometry-0190.md).
const layerFields = {id: 'test', title: {en: 'Test'}, frame: 'test' as const, claims: []}
const square = (cx: number, cy: number, r: number, ccw = true) => {
  const ring = [[cx - r, cy - r], [cx + r, cy - r], [cx + r, cy + r], [cx - r, cy + r], [cx - r, cy - r]]
  return ccw ? ring : [...ring].reverse()
}
const ringArea = (ring: number[][]) => {let s = 0; for (let i = 1; i < ring.length; i++) s += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1]; return s / 2}
const polygonsOf = (g: GeoJSON.Polygon | GeoJSON.MultiPolygon) => g.type === 'Polygon' ? [g.coordinates] : g.coordinates

/**
 * Land, lake, island, pond, islet… nested `depth` deep round (cx, cy): ring k has half-width `outer - k * step`, the
 * even rings are land (`l0`, `l2`, …) and the odd ones water, each region with the next ring as its hole.
 */
function nested(depth: number, cx = 0, cy = 0, outer = 20, step = 2) {
  const regions = []
  for (let k = 0; k < depth; k++) {
    const coordinates = [square(cx, cy, outer - k * step)]
    if (k + 1 < depth) coordinates.push(square(cx, cy, outer - (k + 1) * step, false))
    regions.push({id: `${k % 2 ? 'w' : 'l'}${k}`, name: {en: `${k}`}, kind: k % 2 ? 'water' : 'land', geometry: {type: 'Polygon' as const, coordinates}})
  }
  return {...layerFields, regions}
}
/** Every hole of the geometry lies in its own exterior and is smaller than it. */
function wellNested(geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon) {
  for (const polygon of polygonsOf(geometry)) {
    const [outer, ...holes] = polygon
    expect(ringArea(outer)).toBeGreaterThan(0)
    for (const hole of holes) {
      expect(ringArea(hole)).toBeLessThan(0)
      expect(Math.abs(ringArea(hole))).toBeLessThan(ringArea(outer))
    }
  }
}

describe('#130 holes go to the ring round them at any depth', () => {
  for (const depth of [3, 4, 5, 7]) test(`dissolve and union, ${depth} rings deep`, () => {
    const layer = nested(depth)
    expect(checkRegionTopology(layer)).toEqual([])
    const land = layer.regions.filter(r => r.kind === 'land').map(r => r.id), water = layer.regions.filter(r => r.kind === 'water').map(r => r.id)
    const groups = unionRegionGroups(layer, {land, water})
    const dissolved = dissolveRegions(layer, {group: region => region.kind})
    for (const [name, ids] of [['land', land], ['water', water]] as const) {
      const geometry = groups.get(name), merged = dissolved.regions.find(r => r.id === name)!.geometry
      expect(unionRegions(layer, ids)).toEqual(geometry!)
      for (const g of [geometry, merged]) {
        wellNested(g!)
        // One polygon per region of the group, each holding the ring inside it as its only hole.
        expect(polygonsOf(g!).length).toBe(ids.length)
        const sum = layer.regions.filter(r => ids.includes(r.id)).reduce((s, r) => s + regionArea(r), 0)
        expect(polygonsOf(g!).reduce((s, p) => s + p.reduce((t: number, ring: number[][]) => t + ringArea(ring), 0), 0)).toBeCloseTo(sum, 9)
      }
    }
  })

  test('on the sphere: d3 draws the land, not its complement', () => {
    // A continent at 150°E–190°E (cut at the antimeridian) with a lake, an island in the lake and a pond on the island.
    const layer = nested(4, 170, 40, 20, 4)
    const merged = dissolveRegions(layer, {group: region => region.kind}).regions.find(r => r.id === 'land')!.geometry
    const split = splitAtAntimeridian({type: 'MultiPolygon', coordinates: polygonsOf(merged).map(p => p.map((ring: number[][]) => ring.map(([x, y]) => [x > 180 ? x - 360 : x, y])))})
    wellNested(merged)
    const sr = geoArea(rewindForD3(merged)), cut = geoArea(rewindForD3(split))
    // Less than a tenth of the sphere either way; with the lake on the island d3 painted nearly the whole sphere.
    expect(sr).toBeLessThan(4 * Math.PI / 10)
    // Cut at 180° the edges there follow the meridian instead of a great circle: a little different, not the complement.
    expect(Math.abs(cut - sr) / sr).toBeLessThan(0.01)
  })

  test('nestRings regroups rings whichever way they run and however they were grouped', () => {
    const rings = [square(0, 0, 9, false), square(0, 0, 3), square(0, 0, 7), square(0, 0, 1, false), square(0, 0, 5), square(30, 0, 2, false)]
    const g = nestRings({type: 'Polygon', coordinates: rings})
    wellNested(g!)
    expect(polygonsOf(g!).map(p => p.map((r: number[][]) => Math.round(Math.abs(ringArea(r)))))).toEqual([[324, 196], [100, 36], [16], [4]])
    // Same answer from a bare list of rings, and the input is untouched.
    const copy = JSON.stringify(rings)
    expect(nestRings(rings)).toEqual(g)
    expect(JSON.stringify(rings)).toBe(copy)
    expect(nestRings([[[0, 0], [1, 1], [0, 0]]])).toBeNull()
  })

  test('seedPartition: an island of the region inside a lake of it', () => {
    // Land with a lake, an island in the lake and a pond on that island, all one region.
    const {layer} = seedPartition({
      surface: 'plane', layer: layerFields,
      masks: [{id: 'land', geometry: [{add: {type: 'Polygon', coordinates: [square(0, 0, 10)]}}, {subtract: {type: 'Polygon', coordinates: [square(0, 0, 6)]}},
        {add: {type: 'Polygon', coordinates: [square(0, 0, 4)]}}, {subtract: {type: 'Polygon', coordinates: [square(0, 0, 2)]}}]}],
      seeds: [{id: 'a', point: [8, 8] as [number, number]}, {id: 'b', point: [-8, -8] as [number, number], region: 'a'}],
    })
    expect(layer.regions.length).toBe(1)
    wellNested(layer.regions[0].geometry)
    expect(polygonsOf(layer.regions[0].geometry).length).toBe(2)
  })
})

describe('#150 #142 seedPartition: distance hooks and seed fields', () => {
  const generator = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const plane = (n: number, seed = 7) => {const r = generator(seed); return Array.from({length: n}, (_, k) => ({id: `s${k}`, point: [r() * 100, r() * 60]}))}
  const domain = {id: 'land', geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [100, 0], [100, 60], [0, 60], [0, 0]]]}}
  const areas = (layer: import('../../src/content/types').RegionLayer) => Object.fromEntries(layer.regions.map((r: import('../../src/content/types').Region) => [r.id, regionArea(r)]))
  const total = (layer: import('../../src/content/types').RegionLayer) => layer.regions.reduce((s: number, r: import('../../src/content/types').Region) => s + regionArea(r), 0)

  test('the plain distance through the grid gives the Voronoi cells, to a fraction of a grid cell', () => {
    const seeds = plane(30)
    const exact = seedPartition({surface: 'plane', layer: layerFields, masks: [domain], seeds}).layer
    const grid = seedPartition({surface: 'plane', layer: layerFields, masks: [domain], seeds, cells: distanceCells((p, s, i, base) => base)}).layer
    expect(checkRegionTopology(grid)).toEqual([])
    expect(total(grid)).toBeCloseTo(6000, 6)
    const a = areas(exact), b = areas(grid)
    // Border points lie within 1/16384 of a cell of the true border; corners are cut within a cell.
    for (const id in a) expect(Math.abs(a[id] - b[id])).toBeLessThan(0.6)
  })

  test('weights, additive weights and a chain of hooks', () => {
    const seeds = [{id: 'a', point: [30, 30] as [number, number], weight: 2}, {id: 'b', point: [70, 30] as [number, number]}]
    const plain = areas(seedPartition({surface: 'plane', layer: layerFields, masks: [domain], seeds}).layer)
    const heavy = seedPartition({surface: 'plane', layer: layerFields, masks: [domain], seeds, cells: distanceCells(weightedDistance(), {resolution: 128})}).layer
    const added = seedPartition({surface: 'plane', layer: layerFields, masks: [domain], seeds: seeds.map(s => ({...s, weight: s.weight ? 10 : 0})), cells: distanceCells(weightedDistance({additive: true}))}).layer
    expect(checkRegionTopology(heavy)).toEqual([])
    expect(plain.a).toBeCloseTo(3000, 6)
    // Apollonius circle of ratio 2 round b: centre (83.3, 30), radius 26.7, cut by the domain.
    expect(areas(heavy).b).toBeGreaterThan(1500); expect(areas(heavy).b).toBeLessThan(2000)
    // Additive weight 10: the border is the hyperbola branch 5 units nearer b than the bisector (x = 55 on y = 30).
    expect(areas(added).a).toBeGreaterThan(3100)
    expect(total(heavy)).toBeCloseTo(6000, 6); expect(total(added)).toBeCloseTo(6000, 6)
  })

  test('barriers: cells stop at a wall, and ground no seed reaches is a gap', () => {
    // A wall across the domain at x = 50, open at the top (y > 50).
    const wall = [[[50, -1], [50, 50]]]
    const seeds = [{id: 'a', point: [20, 20] as [number, number]}, {id: 'b', point: [45, 30] as [number, number]}, {id: 'c', point: [80, 20] as [number, number]}]
    const walled = seedPartition({surface: 'plane', layer: layerFields, masks: [domain], seeds, cells: distanceCells(barrierDistance(wall))}).layer
    expect(checkRegionTopology(walled)).toEqual([])
    expect(total(walled)).toBeCloseTo(6000, 6)
    // b, next to the wall, owns nothing beyond it below the opening (border points keep 1/1000 of a grid cell from nodes).
    const b = walled.regions.find(r => r.id === 'b')!.geometry
    for (const ring of polygonsOf(b).flat()) for (const [x, y] of ring) expect(x <= 50 + 0.001 || y >= 50 - 0.5).toBe(true)
    // Without c no seed reaches beyond the wall from below, so that part is a gap.
    const gap = seedPartition({surface: 'plane', layer: layerFields, masks: [domain], seeds: seeds.slice(0, 2), cells: distanceCells(barrierDistance(wall))}).layer
    expect(checkRegionTopology(gap)).toEqual([])
    expect(total(gap)).toBeLessThan(6000 - 50 * 48)
    // A finite penalty instead lets a seed reach past the wall when nobody else does.
    const soft = seedPartition({surface: 'plane', layer: layerFields, masks: [domain], seeds: seeds.slice(0, 2), cells: distanceCells(barrierDistance(wall, {penalty: 1000, base: weightedDistance()}))}).layer
    expect(total(soft)).toBeCloseTo(6000, 6)
  })

  test('warped borders stay a clean partition, on the plane and on the sphere', () => {
    const warp = ([x, y]: GeoJSON.Position): [number, number] => [x + 4 * Math.sin(y / 5), y + 3 * Math.cos(x / 7)]
    const seeds = plane(20, 3)
    const warped = seedPartition({surface: 'plane', layer: layerFields, masks: [domain], seeds, cells: distanceCells(warpedDistance(warp))}).layer
    expect(checkRegionTopology(warped)).toEqual([])
    expect(total(warped)).toBeCloseTo(6000, 6)
    const r = generator(11), globe = Array.from({length: 24}, (_, k) => ({id: `g${k}`, point: [r() * 360 - 180, Math.asin(r() * 2 - 1) * 180 / Math.PI]}))
    const sphereWarp = ([lon, lat]: GeoJSON.Position): [number, number] => [lon + 5 * Math.sin(lat / 9), Math.max(-90, Math.min(90, lat + 4 * Math.cos(lon / 11) * Math.cos(lat * Math.PI / 180)))]
    const identity: import('../../src/content/seedDistance').PartitionDistance = (p, s, i, base) => base
    for (const [plain, distance] of [[true, identity], [false, warpedDistance(sphereWarp, {surface: 'sphere'})]] as const) {
      const layer = seedPartition({surface: 'sphere', layer: layerFields, masks: [{id: 'world'}], seeds: globe, cells: distanceCells(distance, {resolution: 180})}).layer
      expect(checkRegionTopology(layer)).toEqual([])
      const sum = layer.regions.reduce((s, x) => s + geoArea(rewindForD3(x.geometry)), 0)
      expect(sum).toBeCloseTo(4 * Math.PI, 2)
      // Without a warp every seed lies in its own cell.
      if (plain) for (const seed of globe) expect(geoContains(rewindForD3(layer.regions.find(x => x.id === seed.id)!.geometry), seed.point as [number, number])).toBe(true)
    }
  })

  test('seed fields go into their regions (#142)', () => {
    const {layer} = seedPartition({
      surface: 'plane', layer: layerFields, masks: [{...domain, kind: 'land'}],
      seeds: [
        {id: 'a', point: [20, 30] as [number, number], kind: 'realm', props: {name: {en: 'Aquilonia'}, ref: 'site:aq', attributes: {hue: 30, capital: 'Tarantia'}}},
        {id: 'a2', region: 'a', point: [40, 30] as [number, number], props: {name: {en: 'ignored'}, attributes: {hue: 99, river: 'Khorotas'}}},
        {id: 'b', point: [80, 30] as [number, number]},
      ],
      fixed: [{id: 'lake', region: 'c', geometry: {type: 'Polygon', coordinates: [square(80, 50, 5)]}, kind: 'water', props: {attributes: {depth: 30}}}],
      region: id => id === 'b' ? {name: {en: 'Nemedia'}} : {},
    })
    const byId = Object.fromEntries(layer.regions.map(r => [r.id, r]))
    expect(byId.a).toMatchObject({id: 'a', kind: 'realm' as const, ref: 'site:aq', name: {en: 'Aquilonia'}, attributes: {hue: 30, capital: 'Tarantia', river: 'Khorotas'}})
    expect(byId.b).toMatchObject({kind: 'land' as const, name: {en: 'Nemedia'}})
    expect(byId.b.attributes).toBeUndefined()
    expect(byId.c).toMatchObject({kind: 'water' as const, attributes: {depth: 30}})
  })
})

describe('#149 cylindrical FrameLink', () => {
  const world = {id: 'world', label: {en: 'World'}, shape: 'sphere' as const, radiusStatus: 'unknown' as const, nature: 'editorial' as const}
  const chart = (link: import('../../src/content/types').FrameLink) => ({id: 'chart', label: {en: 'Chart'}, shape: 'plane' as const, unit: 'degree' as const, nature: 'editorial' as const, parent: {frame: 'world' as const, position: [0, 0] as [number, number], link}})
  const K = Math.cos(35 * Math.PI / 180)

  test('plate carrée with a standard parallel replaces a hand-written chartToWorld', () => {
    const c = chart({kind: 'cylindrical', projection: 'equirectangular', standardParallel: 35})
    // westeros-atlas: worldToChart = [lon · cos 35°, lat], chartToWorld its inverse.
    for (const [lon, lat] of [[-32, -10], [94, 78], [10.5, 42.25], [0, 0]] as const) {
      const xy = parentToFrame(c, world, [lon, lat])
      expect(xy![0]).toBeCloseTo(lon * K, 12); expect(xy![1]).toBeCloseTo(lat, 12)
      const back = frameToParent(c, world, xy!)
      expect(back![0]).toBeCloseTo(lon, 12); expect(back![1]).toBeCloseTo(lat, 12)
    }
    expect(frameConverter([world, c], 'chart', 'world').path).toEqual(['chart', 'world'])
  })

  test('every projection goes there and back, with origin, central meridian and units', () => {
    for (const projection of ['equirectangular', 'mercator', 'equal-area', 'miller'] as const) for (const standardParallel of [0, 30, -45]) {
      const c = chart({kind: 'cylindrical', projection, standardParallel, centralMeridian: 150, origin: [1000, -20] as [number, number], unitsPerDegree: 3})
      for (const [lon, lat] of [[150, 0], [-170, 60], [100, -75], [179.5, 12]] as const) {
        const xy = parentToFrame(c, world, [lon, lat])
        const back = frameToParent(c, world, xy!)
        expect(back![0]).toBeCloseTo(lon, 9); expect(back![1]).toBeCloseTo(lat, 9)
      }
      // Across the antimeridian the plane goes on east of the central meridian.
      expect(parentToFrame(c, world, [-170, 0])![0]).toBeGreaterThan(1000)
    }
    expect(parentToFrame(chart({kind: 'cylindrical', projection: 'mercator'}), world, [0, 90])).toBeNull()
    expect(frameToParent(chart({kind: 'cylindrical', projection: 'equal-area'}), world, [0, 60])).toBeNull()
    expect(() => parentToFrame(chart({kind: 'cylindrical', projection: 'equirectangular', standardParallel: 90}), world, [0, 0])).toThrow(RangeError)
  })

  test('the same shapes as d3 (scale aside)', () => {
    const rad = 180 / Math.PI
    for (const [projection, d3] of [['equirectangular', geoEquirectangular], ['mercator', geoMercator], ['miller', geoMiller]] as const) {
      const p = d3().scale(rad).translate([0, 0]), c = chart({kind: 'cylindrical', projection})
      for (const point of [[20, 10], [-100, 70], [60, -50]]) {
        const [x, y] = p(point as [number, number])!, ours = parentToFrame(c, world, point as [number, number])
        expect(ours![0]).toBeCloseTo(x, 9); expect(ours![1]).toBeCloseTo(-y, 9)
      }
    }
  })
})
