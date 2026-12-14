import {describe, expect, test} from 'bun:test'
import {geoArea, geoCentroid, geoEqualEarth, geoOrthographic, geoPath} from 'd3-geo'
import {geoMollweide} from 'd3-geo-projection'
import {seedPartition} from '../../src/content/seeds.ts'
import {splitAtAntimeridian, splitLayerAtAntimeridian, isSeamEdge} from '../../src/content/antimeridian.ts'
import {roundingGuard, roundingGuardWith} from '../../src/content/repair.ts'
import {
  buildRegionTopology, checkRegionTopology, createEdgeRefiner, decodeRecords, decodeRegionLayers, decodeRegionTopology, encodeRegionLayers, encodeRegionTopology,
  rankRegionTopology, refineRegionLayer, refineLine, regionArea, regionAt, topologyAtLevel, topologyToLayers,
} from '../../src/content/index.ts'
import {chooseDetailLevel, createDetailLoader, degreesPerPixel, encodeDetailSet, recordDetailEncoder, regionDetailEncoder} from '../../src/content/levels.ts'
import {sphereArea, sphereCentroid, centralAngle, windForSphere} from '../../src/geodesy/sphere.ts'
import {sphereSurface} from '../../src/content/sphereSurface.ts'
import {ringWinding, rewindForD3} from '../../src/geometry/winding.ts'
import {woundForSphere} from '../../src/overlays/regions.ts'

// 0.17.0 lib-geometry (docs/geometry-0170.md): spherical measures whichever way rings run (#103), rings round a pole
// and bands (#108, #111), refinement on the sphere (#111), composite masks and remainders in seedPartition (#106,
// #112, #83), encodings that rounding cannot break (#110), and coarse/full files (#104).
const generator = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647
const wrap = (x: number) => ((x + 180) % 360 + 360) % 360 - 180
const layerFields = {id: 'test', title: {en: 'Test'}, frame: 'test' as const, claims: []}
/** A closed ring once round the pole axis at about `lat`, running east (dir 1) or west (-1) from `start`. */
const polarRing = (lat: number, dir: number, phase: number, start = -180, n = 90, wiggle = 4) => {
  const ring = Array.from({length: n}, (_, k) => {const t = k / n * 360; return [wrap(start + dir * t), lat + wiggle * Math.sin(t * 3 * Math.PI / 180 + phase)]})
  ring.push([...ring[0]])
  return ring
}
/** A closed counter-clockwise ring round (cx, cy). */
const circle = (cx: number, cy: number, r: number, n = 48, ry = r) => {
  const ring = Array.from({length: n}, (_, k) => [cx + r * Math.cos(k / n * 2 * Math.PI), cy + ry * Math.sin(k / n * 2 * Math.PI)])
  ring.push([...ring[0]])
  return ring
}
const reversed = (ring: number[][]) => [...ring].reverse()
const inRing = (p: number[], ring: number[][]) => {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if ((ring[i][1] > p[1]) !== (ring[j][1] > p[1]) && p[0] < (ring[j][0] - ring[i][0]) * (p[1] - ring[i][1]) / (ring[j][1] - ring[i][1]) + ring[i][0]) hit = !hit
  return hit
}
/** Distance from p to the segments of a ring. */
const ringDistance = (p: number[], ring: number[][]) => {
  let best = Infinity
  for (let i = 0; i + 1 < ring.length; i++) {
    const [ax, ay] = ring[i], dx = ring[i + 1][0] - ax, dy = ring[i + 1][1] - ay, len2 = dx * dx + dy * dy
    const t = len2 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / len2)) : 0
    best = Math.min(best, Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy))
  }
  return best
}
const shoelace = (ring: number[][]) => {let s = 0; for (let i = 0; i + 1 < ring.length; i++) s += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]; return s / 2}

describe('#103 windForSphere: sphereArea and sphereCentroid whichever way rings run', () => {
  test('every orientation of caps, bands and plain rings measures what d3 measures for the planar figure', () => {
    let cases = 0
    for (let phase = 0; phase < 6.28; phase += 0.4) for (const start of [-180, -97, 13, 150]) for (const d1 of [1, -1]) for (const d2 of [1, -1]) {
      const square = d1 > 0 ? [[10, 10], [20, 10], [20, 20], [10, 20], [10, 10]] : [[10, 10], [10, 20], [20, 20], [20, 10], [10, 10]]
      for (const [given, d3] of [
        [[polarRing(60, d1, phase, start)], [polarRing(60, -1, phase, start)]],
        [[polarRing(-60, d1, phase, start)], [polarRing(-60, 1, phase, start)]],
        [[polarRing(30, d1, phase, start), polarRing(-30, d2, phase + 1, start + 40)], [polarRing(30, 1, phase, start), polarRing(-30, -1, phase + 1, start + 40)]],
        [[square], [[[10, 10], [10, 20], [20, 20], [20, 10], [10, 10]]]],
        [[square, d2 > 0 ? circle(15, 15, 2) : reversed(circle(15, 15, 2))], [[[10, 10], [10, 20], [20, 20], [20, 10], [10, 10]], circle(15, 15, 2)]],
      ]) {
        const object = {type: 'Polygon' as const, coordinates: given}, before = JSON.stringify(object)
        expect(Math.abs(sphereArea(windForSphere(object), 1) - geoArea({type: 'Polygon', coordinates: d3}))).toBeLessThan(1e-12)
        const c = sphereCentroid(windForSphere(object)), want = geoCentroid({type: 'Polygon', coordinates: d3})
        // A band symmetric about the axis has no centroid direction: NaN from both.
        if (Number.isNaN(want[0])) expect(Number.isNaN(c[0])).toBe(true)
        else expect(centralAngle(c, want)).toBeLessThan(1e-9)
        expect(JSON.stringify(object)).toBe(before)
        cases++
      }
    }
    expect(cases).toBe(1280)
  })
  test('sphereArea is d3 as before; windForSphere leaves rightly wound objects alone and goes into collections', () => {
    const ccw = {type: 'Polygon' as const, coordinates: [[[10, 10], [20, 10], [20, 20], [10, 20], [10, 10]]]}
    expect(sphereArea(ccw, 2)).toBeCloseTo((4 * Math.PI - geoArea(rewindForD3(ccw))) * 4, 9)
    const small = sphereArea(windForSphere(ccw), 6371008.8)
    expect(small).toBeCloseTo(geoArea(rewindForD3(ccw)) * 6371008.8 ** 2, 0)
    const collection = {type: 'FeatureCollection' as const, features: [{type: 'Feature' as const, properties: {}, geometry: ccw}, {type: 'Feature' as const, properties: {}, geometry: {type: 'GeometryCollection' as const, geometries: [ccw]}}]}
    expect(sphereArea(windForSphere(collection), 1)).toBeCloseTo(2 * geoArea(rewindForD3(ccw)), 14)
    const wound = rewindForD3(ccw)
    expect(windForSphere(wound)).toBe(wound)
    const fc = {type: 'FeatureCollection' as const, features: [{type: 'Feature' as const, properties: {}, geometry: wound}]}
    expect(windForSphere(fc)).toBe(fc)
  })
  test('a sphere partition from seedPartition (exteriors counter-clockwise) adds up to 4π to 1e-9', () => {
    const random = generator(103)
    const seeds = Array.from({length: 150}, (_, i) => {const z = random() * 2 - 1; return {id: `s${i}`, point: [random() * 360 - 180, Math.asin(z) * 180 / Math.PI]}})
    const {layer} = seedPartition({surface: 'sphere', seeds, masks: [{id: 'all'}], layer: layerFields, maxSegment: 1})
    expect(checkRegionTopology(layer)).toEqual([])
    const t = performance.now()
    let total = 0
    for (const region of layer.regions) total += sphereArea(windForSphere(region.geometry), 1)
    const ms = performance.now() - t
    expect(Math.abs(total - 4 * Math.PI)).toBeLessThan(1e-9)
    // Without windForSphere d3 reads every counter-clockwise exterior as the rest of the globe.
    expect(layer.regions.reduce((s, r) => s + sphereArea(r.geometry, 1), 0)).toBeGreaterThan(100 * 4 * Math.PI)
    console.log(`#103 windForSphere: ${layer.regions.length} regions, ${layer.regions.reduce((n, r) => n + JSON.stringify(r.geometry).split('],[').length, 0)} points measured in ${ms.toFixed(1)} ms`)
  })
})

describe('#111 ringWinding and rewindForD3 round a pole', () => {
  test('a ring round a pole is the boundary of the nearer cap; a pair of them is a band', () => {
    expect(ringWinding(polarRing(60, 1, 0))).toBe(1)
    expect(ringWinding(polarRing(60, -1, 0))).toBe(-1)
    expect(ringWinding(polarRing(-60, 1, 0))).toBe(-1)
    expect(ringWinding(polarRing(-60, -1, 0))).toBe(1)
    expect(() => ringWinding([[0, 0], [1, 0], [2, 0], [0, 0]])).toThrow('Ambiguous')
    for (const lat of [-70, -20, 20, 70]) for (const dir of [1, -1]) {
      const ring = polarRing(lat, dir, 1)
      const cap = rewindForD3({type: 'Polygon', coordinates: [ring]})
      // The nearer cap: smaller than a hemisphere.
      expect(geoArea(cap)).toBeLessThan(2 * Math.PI)
      expect(geoArea(cap)).toBeGreaterThan(0.3)
    }
    for (const d1 of [1, -1]) for (const d2 of [1, -1]) {
      const band = rewindForD3({type: 'Polygon', coordinates: [polarRing(-30, d1, 0), polarRing(30, d2, 2)]})
      expect(Math.abs(geoArea(band) - geoArea({type: 'Polygon', coordinates: [polarRing(30, 1, 2), polarRing(-30, -1, 0)]}))).toBeLessThan(1e-12)
    }
  })
})

describe('#108 whole-sphere fills of caps and bands', () => {
  const projections = [geoOrthographic().rotate([20, -40]), geoEqualEarth(), geoMollweide()]
  test('unsplit rings round a pole fill wrongly through the painters; split first, they fill as d3 draws the source', () => {
    let wrong = 0, splitWrong = 0, n = 0, painted = 0
    for (let phase = 0; phase < 6.28; phase += 0.8) for (const start of [-180, -97, 13, 150]) {
      // Wound for d3 (the region on the right): an Arctic cap, an Antarctic cap and an equatorial band.
      for (const source of [
        {type: 'Polygon' as const, coordinates: [polarRing(60, -1, phase, start)]},
        {type: 'Polygon' as const, coordinates: [polarRing(-60, 1, phase, start)]},
        {type: 'Polygon' as const, coordinates: [polarRing(30, 1, phase, start), polarRing(-30, -1, phase + 1, start + 40)]},
      ]) {
        n++
        const want = geoArea(source)
        // The painters' reading of 0.17.0 (`polar: false`); since 0.18.0 they read polar rings themselves (render-polar-0180).
        if (Math.abs(geoArea(woundForSphere(source, false)) - want) > 1e-3) wrong++
        const split = splitAtAntimeridian(source)
        if (Math.abs(geoArea(woundForSphere(split)) - want) > 1e-4 * want) splitWrong++
        for (const projection of projections) {
          // The projected (clipped) area of what the painter draws equals d3's own path of the source.
          const a = geoPath(projection).area(woundForSphere(split)), b = geoPath(projection).area(source)
          expect(Math.abs(a - b)).toBeLessThan(2e-3 * Math.max(b, 1e3))
          painted++
        }
      }
    }
    expect(n).toBe(96)
    expect(wrong).toBeGreaterThan(40)
    expect(splitWrong).toBe(0)
    console.log(`#108: ${wrong}/${n} unsplit polar polygons wound wrongly by the painter winding; 0 after splitLayerAtAntimeridian; ${painted} projected fills match d3`)
  })
  test("caps: 'd3' takes the cap on a ring's right, so caps larger than a hemisphere survive the split", () => {
    let bad = 0, n = 0
    for (let phase = 0; phase < 6.28; phase += 0.8) for (const start of [-180, -97, 13, 150]) for (const lat of [-60, -20, 20, 60]) for (const dir of [1, -1]) {
      const source = {type: 'Polygon' as const, coordinates: [polarRing(lat, dir, phase, start)]}
      n++
      if (Math.abs(geoArea(woundForSphere(splitAtAntimeridian(source, {caps: 'd3'}))) - geoArea(source)) > 1e-4 * geoArea(source)) bad++
    }
    expect([n, bad]).toEqual([256, 0])
    const big = {id: 'big', name: {en: 'big'}, geometry: {type: 'Polygon' as const, coordinates: [polarRing(-20, -1, 0)]}}
    const layer = splitLayerAtAntimeridian({...layerFields, regions: [big]}, {caps: 'd3'})
    expect(checkRegionTopology(layer)).toEqual([])
    expect(geoArea(woundForSphere(layer.regions[0].geometry))).toBeGreaterThan(2 * Math.PI)
    // The default keeps the nearer cap, as in 0.16.0.
    expect(geoArea(woundForSphere(splitAtAntimeridian(big.geometry)))).toBeLessThan(2 * Math.PI)
  })
})

describe('#106 #112 #83 composite masks, remainders and kept pieces in seedPartition', () => {
  // Two overlapping mainlands, an island, a lake with an island in it; a lake kept whole (with its own islet) and the
  // sea as the rest of the domain. No polygon is clipped beforehand.
  const main1 = circle(3, 5, 2.5, 60), main2 = circle(6, 5, 2, 60, 1.6), isle = circle(9, 2, 0.8, 24)
  const lake = circle(2.6, 5.3, 1, 40), lakeIsle = circle(2.6, 5.3, 0.3, 16)
  const kept = circle(6.5, 5.2, 0.6, 32), keptIsle = circle(6.5, 5.2, 0.15, 12)
  const domain = [[0, 0], [10, 0], [10, 8], [0, 8], [0, 0]]
  const land = [
    {add: {type: 'MultiPolygon' as const, coordinates: [[main1], [reversed(main2)]]}}, {add: {type: 'Polygon' as const, coordinates: [isle]}},
    {subtract: {type: 'Polygon' as const, coordinates: [lake]}}, {add: {type: 'Polygon' as const, coordinates: [lakeIsle]}},
  ]
  const inLand = (p: number[]) => {
    let v = inRing(p, main1) || inRing(p, main2)
    if (inRing(p, isle)) v = true
    if (inRing(p, lake)) v = false
    if (inRing(p, lakeIsle)) v = true
    return v
  }
  const rings = [main1, main2, isle, lake, lakeIsle, kept, keptIsle]
  const random = generator(106)
  const landSeeds: { id: string; point: number[]; mask: string; region: string; }[] = [], seaSeeds: { id: string; point: number[]; mask: string; region: string; }[] = []
  while (landSeeds.length < 40 || seaSeeds.length < 12) {
    const p = [random() * 10, random() * 8]
    if (inLand(p)) {if (landSeeds.length < 40) landSeeds.push({id: `l${landSeeds.length}`, point: p, mask: 'land', region: `land-${landSeeds.length % 15}`})}
    else if (seaSeeds.length < 12) seaSeeds.push({id: `w${seaSeeds.length}`, point: p, mask: 'sea', region: `sea-${seaSeeds.length % 5}`})
  }
  const options = {
    surface: 'plane' as const, layer: layerFields, seeds: [...landSeeds, ...seaSeeds],
    masks: [{id: 'land', geometry: land, kind: 'land' as const}, {id: 'sea', geometry: {type: 'Polygon' as const, coordinates: [domain]}, kind: 'water' as const}],
    fixed: [{id: 'tarn', mask: 'land', kind: 'water' as const, geometry: [{add: {type: 'Polygon' as const, coordinates: [kept]}}, {subtract: {type: 'Polygon' as const, coordinates: [keptIsle]}}]}],
  }
  const before = JSON.stringify(options)
  const t = performance.now()
  const {layer, empty} = seedPartition(options)
  const ms = performance.now() - t

  test('the audit finds nothing, the regions tile the domain and the kept lake keeps its exact area', () => {
    expect(checkRegionTopology(layer)).toEqual([])
    expect(JSON.stringify(options)).toBe(before)
    expect(empty).toEqual([])
    const total = layer.regions.reduce((s, r) => s + regionArea(r), 0)
    expect(Math.abs(total - 80)).toBeLessThan(80 * 1e-9)
    const tarn = layer.regions.find(r => r.id === 'tarn')
    expect(tarn!.kind).toBe('water')
    expect(Math.abs(regionArea(tarn!) - (shoelace(kept) - shoelace(keptIsle)))).toBeLessThan(1e-9)
    expect(layer.regions.filter(r => r.kind === 'land').length).toBe(15)
    console.log(`#106: composite land mask (4 steps, overlapping mainlands), a kept lake with an islet and the sea as the rest: ${layer.regions.length} regions in ${ms.toFixed(1)} ms`)
  })
  test('4,000 points lie in the kept lake or the region of the nearest seed of their mask', () => {
    let checked = 0
    const nearest = (list: typeof landSeeds, p: number[]) => {
      const d = list.map(s => Math.hypot(s.point[0] - p[0], s.point[1] - p[1])).sort((a: number, b: number) => a - b)
      return {seed: list.reduce((b, s) => Math.hypot(s.point[0] - p[0], s.point[1] - p[1]) < Math.hypot(b.point[0] - p[0], b.point[1] - p[1]) ? s : b), gap: d[1] - d[0]}
    }
    for (let i = 0; i < 4000; i++) {
      const p = [random() * 10, random() * 8]
      if (rings.some(ring => ringDistance(p, ring) < 1e-6)) continue
      const found = regionAt(layer, p)?.id
      if (inLand(p) && inRing(p, kept) && !inRing(p, keptIsle)) {expect(found).toBe('tarn'); checked++; continue}
      const {seed, gap} = nearest(inLand(p) ? landSeeds : seaSeeds, p)
      if (gap < 1e-6) continue
      expect(found).toBe(seed.region)
      checked++
    }
    expect(checked).toBeGreaterThan(3900)
  })
  test('steps and a remainder give the regions that masks clipped beforehand give (the 0.16.0 way)', () => {
    // Without the second mainland the land can be written by hand as clean polygons, and the sea as the domain minus it.
    const seeds = options.seeds
    const stepped = seedPartition({surface: 'plane', layer: layerFields, seeds, masks: [
      {id: 'land', geometry: [{add: {type: 'MultiPolygon', coordinates: [[main1], [isle]]}}, {subtract: {type: 'Polygon', coordinates: [lake]}}, {add: {type: 'Polygon', coordinates: [lakeIsle]}}]},
      {id: 'sea', geometry: {type: 'Polygon', coordinates: [domain]}},
    ]})
    const clipped = seedPartition({surface: 'plane', layer: layerFields, seeds, masks: [
      {id: 'land', geometry: {type: 'MultiPolygon', coordinates: [[main1, reversed(lake)], [lakeIsle], [isle]]}},
      {id: 'sea', geometry: {type: 'MultiPolygon', coordinates: [[domain, reversed(main1), reversed(isle)], [lake, reversed(lakeIsle)]]}},
    ]})
    expect(checkRegionTopology(stepped.layer)).toEqual([])
    const areas = (l: import('../../src/content/types').RegionLayer) => Object.fromEntries(l.regions.map((r: import('../../src/content/types').Region) => [r.id, regionArea(r)]))
    const a = areas(stepped.layer), b = areas(clipped.layer)
    expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort())
    for (const id of Object.keys(a)) expect(Math.abs(a[id] - b[id])).toBeLessThan(1e-12)
  })
  test('on the sphere a mask with no geometry is the whole sphere: the sea is what the land masks leave', () => {
    const rnd = generator(112)
    const continents = [circle(-40, 20, 25, 72, 18), circle(60, -10, 20, 72, 30), circle(150, 50, 15, 60), circle(-120, -40, 22, 60, 14), circle(100, 60, 20, 60, 10), circle(-160, 40, 12, 40), circle(20, -60, 30, 72, 12)]
    const lakeS = circle(-40, 22, 6, 30), isleS = circle(-40, 22, 2, 16)
    const inLandS = (p: number[]) => {let v = continents.some(c => inRing(p, c)); if (inRing(p, lakeS)) v = false; if (inRing(p, isleS)) v = true; return v}
    const seeds = []
    while (seeds.length < 400) {
      const z = rnd() * 2 - 1, p = [rnd() * 360 - 180, Math.asin(z) * 180 / Math.PI]
      seeds.push(inLandS(p) ? {id: `l${seeds.length}`, point: p, mask: 'land'} : {id: `w${seeds.length}`, point: p, mask: 'sea'})
    }
    const t0 = performance.now()
    const result = seedPartition({
      surface: 'sphere', seeds, layer: layerFields, maxSegment: 1,
      masks: [{id: 'land', kind: 'land', geometry: [{add: {type: 'MultiPolygon', coordinates: continents.map(c => [c])}}, {subtract: {type: 'Polygon', coordinates: [lakeS]}}, {add: {type: 'Polygon', coordinates: [isleS]}}]}, {id: 'sea', kind: 'water'}],
    })
    const sms = performance.now() - t0
    expect(checkRegionTopology(result.layer)).toEqual([])
    const total = result.layer.regions.reduce((s, r) => s + sphereArea(windForSphere(r.geometry), 1), 0)
    expect(Math.abs(total - 4 * Math.PI)).toBeLessThan(1e-9)
    const vec = ([lon, lat]: [number, number]) => [Math.cos(lat * Math.PI / 180) * Math.cos(lon * Math.PI / 180), Math.cos(lat * Math.PI / 180) * Math.sin(lon * Math.PI / 180), Math.sin(lat * Math.PI / 180)]
    let checked = 0
    for (let i = 0; i < 3000; i++) {
      const z = rnd() * 2 - 1, p = [rnd() * 360 - 180, Math.asin(z) * 180 / Math.PI]
      if ([...continents, lakeS, isleS].some(ring => ringDistance(p, ring) < 0.05)) continue
      const own = seeds.filter(s => (s.mask === 'land') === inLandS(p))
      const v = vec(p as [number, number]), angles = own.map(s => {const w = vec(s.point as [number, number]); return Math.acos(Math.min(1, v[0] * w[0] + v[1] * w[1] + v[2] * w[2]))})
      const order = angles.map((a, k) => k).sort((a, b) => angles[a] - angles[b])
      if (angles[order[1]] - angles[order[0]] < 2e-3) continue
      expect(regionAt(result.layer, p)?.id).toBe(own[order[0]].id)
      checked++
    }
    expect(checked).toBeGreaterThan(2500)
    console.log(`#112 sphere: 400 seeds, 7 continents with a lake and an islet, sea as the rest: ${result.layer.regions.length} regions in ${sms.toFixed(0)} ms`)
  })
  test('mistakes are named', () => {
    expect(() => seedPartition({...options, masks: [{id: 'land', geometry: land}, {id: 'sea'}]})).toThrow('mask sea has no geometry')
    expect(() => Reflect.apply(seedPartition, undefined, [{...options, masks: [{id: 'land', geometry: [{grow: 1}]}, options.masks[1]]}])).toThrow('neither adds nor subtracts')
  })
})

describe('#111 refinement on the sphere', () => {
  const random = generator(111)
  const seeds = Array.from({length: 160}, (_, i) => {const z = random() * 2 - 1; return {id: `s${i}`, point: [random() * 360 - 180, Math.asin(z) * 180 / Math.PI]}})
  const {layer} = seedPartition({surface: 'sphere', seeds, masks: [{id: 'all'}], layer: layerFields, maxSegment: 2})
  const lock = (edge: import('../../src/content/refine').EdgeInfo) => isSeamEdge(edge.a, edge.b)
  /** Largest ground offset (radians) of an edge's points from the great circle of its ends, over the edge's arc. */
  const spread = (refined: import('../../src/content/refine').RefinedLayer) => {
    const byBand: {low: number[]; high: number[]} = {low: [], high: []}, refiner = createEdgeRefiner(refined.recipe, refined.recipe.surface ? {surface: sphereSurface} : {}), seen = new Set()
    for (const region of layer.regions) for (const ring of region.geometry.type === 'Polygon' ? region.geometry.coordinates : region.geometry.coordinates.flat()) for (let i = 0; i + 1 < ring.length; i++) {
      const a = ring[i], b = ring[i + 1], key = [a, b].map(String).sort().join('|')
      if (seen.has(key)) continue
      seen.add(key)
      const points = refiner.between(a, b)
      if (!points.length) continue
      const vec = ([lon, lat]: [number, number]) => [Math.cos(lat * Math.PI / 180) * Math.cos(lon * Math.PI / 180), Math.cos(lat * Math.PI / 180) * Math.sin(lon * Math.PI / 180), Math.sin(lat * Math.PI / 180)]
      const A = vec(a as [number, number]), B = vec(b as [number, number]), n = [A[1] * B[2] - A[2] * B[1], A[2] * B[0] - A[0] * B[2], A[0] * B[1] - A[1] * B[0]], nn = Math.hypot(...n)
      if (!(nn > 1e-9)) continue
      let far = 0
      for (const p of points) {const v = vec(p as [number, number]); far = Math.max(far, Math.abs(v[0] * n[0] + v[1] * n[1] + v[2] * n[2]) / nn)}
      const arc = centralAngle(a as [number, number], b as [number, number]), lat = Math.abs((a[1] + b[1]) / 2)
      if (arc > 0.02) (lat < 30 ? byBand.low : lat > 65 ? byBand.high : []).push(far / arc)
    }
    const mean = (list: number[]) => list.reduce((s, v) => s + v, 0) / list.length
    return mean(byBand.high) / mean(byBand.low)
  }
  test('clean, reproducible from its recipe, and detail of one size on the ground at every latitude', () => {
    const t0 = performance.now()
    const plane = refineRegionLayer(layer, {maxSegment: 0.5, seed: 'x', lock})
    const t1 = performance.now()
    const sphere = refineRegionLayer(layer, {maxSegment: 0.5, seed: 'x', lock, surface: sphereSurface})
    const t2 = performance.now()
    expect(checkRegionTopology(sphere.layer)).toEqual([])
    expect(sphere.recipe.surface).toBe('sphere')
    expect(() => createEdgeRefiner(sphere.recipe)).toThrow('pass the surface sphere')
    expect(plane.recipe.surface).toBeUndefined()
    expect(JSON.stringify(createEdgeRefiner(sphere.recipe, {surface: sphereSurface}).layer(layer).regions)).toBe(JSON.stringify(sphere.layer.regions))
    const total = sphere.layer.regions.reduce((s, r) => s + sphereArea(windForSphere(r.geometry), 1), 0)
    expect(Math.abs(total - 4 * Math.PI)).toBeLessThan(1e-9)
    // Steps along the ground no longer than maxSegment (the gnomonic plane stretches the ends of an edge a little).
    let longest = 0
    for (const r of sphere.layer.regions) for (const polygon of r.geometry.type === 'Polygon' ? [r.geometry.coordinates] : r.geometry.coordinates) for (const ring of polygon) {
      for (let i = 0; i + 1 < ring.length; i++) if (!isSeamEdge(ring[i], ring[i + 1])) longest = Math.max(longest, centralAngle(ring[i] as [number, number], ring[i + 1] as [number, number]) * 180 / Math.PI)
    }
    const ratios = {plane: spread(plane), sphere: spread(sphere)}
    // Near the poles plane detail is squeezed east–west; on the sphere it has the same proportions everywhere.
    expect(Math.abs(ratios.sphere - 1)).toBeLessThan(0.25)
    expect(Math.abs(ratios.plane - 1)).toBeGreaterThan(Math.abs(ratios.sphere - 1))
    console.log(`#111 refine: 160 regions, plane ${(t1 - t0).toFixed(0)} ms, sphere ${(t2 - t1).toFixed(0)} ms; ground offset high/low latitude ${ratios.plane.toFixed(2)} (plane) vs ${ratios.sphere.toFixed(2)} (sphere); longest step ${longest.toFixed(3)}°`)
    expect(longest).toBeLessThan(2)
  })
  test('refineLine follows the same edges on the sphere', () => {
    const sphere = refineRegionLayer(layer, {maxSegment: 0.5, seed: 'x', lock, surface: sphereSurface})
    const ring = (layer.regions[3].geometry as GeoJSON.Polygon).coordinates[0]
    const line = refineLine(ring, {maxSegment: 0.5, seed: 'x', surface: sphereSurface, edges: sphere.edges})
    expect(line).toEqual((sphere.layer.regions[3].geometry as GeoJSON.Polygon).coordinates[0])
    const free = refineLine([[10, 80], [100, 80]], {maxSegment: 2, seed: 'y', surface: sphereSurface})
    // Along the great circle (which passes nearer the pole than the parallel), not along the parallel.
    expect(Math.max(...free.map(p => p[1]))).toBeGreaterThan(84)
  })
})

describe('#110 encodings that rounding cannot break', () => {
  const random = generator(110)
  const seeds = Array.from({length: 300}, (_, i) => ({id: `s${i}`, point: [random() * 10, random() * 10]}))
  const {layer} = seedPartition({surface: 'plane', seeds, masks: [{id: 'm', geometry: {type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]]}}], layer: layerFields})
  const fine = refineRegionLayer(layer, {maxSegment: 0.02, seed: 'q', roughness: 0.4, lock: edge => edge.regions.length === 1}).layer
  const problems = (bytes: Uint8Array<ArrayBufferLike>) => decodeRegionLayers(bytes).flatMap(l => checkRegionTopology(l))
  test('rounding breaks the plain encoding; the guard mends it and the result decodes clean with areas kept', () => {
    for (const digits of [1, 2, 3]) {
      const plain = encodeRegionLayers(fine, {digits})
      expect(problems(plain).length).toBeGreaterThan(0)
      expect(() => encodeRegionLayers(fine, {digits, verify: roundingGuardWith({repair: false})})).toThrow(/topology problem/)
      const t = performance.now()
      const guarded = encodeRegionLayers(fine, {digits, verify: roundingGuard})
      const ms = performance.now() - t
      expect(problems(guarded)).toEqual([])
      const decoded = decodeRegionLayers(guarded)[0]
      const total = decoded.regions.reduce((s, r) => s + regionArea(r), 0)
      // The outline is on the grid, so only loops that the repair removed (each smaller than a few grid cells) leave the total.
      expect(Math.abs(total - 100)).toBeLessThan(100 * (10 ** -digits) ** 2)
      console.log(`#110 digits ${digits}: plain ${plain.length} B with ${problems(plain).length} problems; guarded ${guarded.length} B, 0 problems, ${ms.toFixed(0)} ms; area change ${Math.abs(total - 100).toExponential(1)}`)
    }
  })
  test('with levels of detail every level is checked, and the repaired topology is ranked again', () => {
    const topology = buildRegionTopology(fine, {tolerance: 1e-9})
    const detail = rankRegionTopology(topology, [0.05, 0.2])
    const levelProblems = (bytes: Uint8Array<ArrayBufferLike>) => {
      const {topology: t, detail: d} = decodeRegionTopology(bytes)
      return d!.tolerances.flatMap((_, k) => topologyToLayers(topologyAtLevel(t, d!, k)).flatMap(l => checkRegionTopology(l)))
    }
    expect(levelProblems(encodeRegionTopology(topology, {digits: 2, detail})).length).toBeGreaterThan(0)
    const guarded = encodeRegionTopology(topology, {digits: 2, detail, verify: roundingGuard})
    expect(levelProblems(guarded)).toEqual([])
    expect(decodeRegionTopology(guarded).detail!.tolerances).toEqual([0, 0.05, 0.2])
  })
  test('when nothing breaks the bytes are the same as without the guard, and exact encodings are not checked', () => {
    expect(encodeRegionLayers(layer, {digits: 9, verify: roundingGuard})).toEqual(encodeRegionLayers(layer, {digits: 9}))
    let calls = 0
    expect(encodeRegionLayers(layer, {verify: bytes => {calls++; return bytes}})).toEqual(encodeRegionLayers(layer))
    expect(calls).toBe(0)
    // Any function is a guard: here one that counts its calls and keeps the bytes.
    expect(encodeRegionLayers(layer, {digits: 4, verify: bytes => {calls++; return bytes}})).toEqual(encodeRegionLayers(layer, {digits: 4}))
    expect(calls).toBe(1)
    expect(encodeRegionLayers(layer, {digits: 9, verify: roundingGuardWith({overlap: 'first', check: () => []})})).toEqual(encodeRegionLayers(layer, {digits: 9}))
  })
})

describe('#104 coarse and full files', () => {
  const random = generator(104)
  const seeds = Array.from({length: 120}, (_, i) => ({id: `s${i}`, point: [random() * 20, random() * 10]}))
  const box = [[0, 0], [20, 0], [20, 10], [0, 10], [0, 0]]
  const {layer} = seedPartition({surface: 'plane', seeds, masks: [{id: 'm', geometry: {type: 'Polygon', coordinates: [box]}}], layer: layerFields})
  const fine = refineRegionLayer(layer, {maxSegment: 0.01, seed: 'z', lock: edge => edge.regions.length === 1}).layer
  test('regions: every level is a clean partition of the same box, the coarse file a fraction of the full one', () => {
    const t = performance.now()
    const {set, files} = encodeDetailSet(fine, regionDetailEncoder(), [{tolerance: 0}, {tolerance: 0.2, digits: 3}, {tolerance: 0.02, digits: 4}], {name: 'regions'})
    const ms = performance.now() - t
    expect(set.encoding).toBe('orbcraft.regions/v2')
    expect(set.levels.map(l => l.tolerance)).toEqual([0.2, 0.02, 0])
    expect(set.levels.map(l => l.file)).toEqual(['regions-0.bin', 'regions-1.bin', 'regions-2.bin'])
    expect(set.levels.map(l => l.bytes)).toEqual(files.map(f => f.length))
    files.forEach((file, k) => {
      const [decoded] = decodeRegionLayers(file)
      expect(checkRegionTopology(decoded)).toEqual([])
      // The full file is the box exactly; a coarse one within its tolerance along the box's perimeter (60): since 0.20.0
      // (#161) the box's corners are no arc ends unless a ring happens to start there, and simplification may cut them.
      expect(Math.abs(decoded.regions.reduce((s, r) => s + regionArea(r), 0) - 200)).toBeLessThan(200 * 1e-9 + set.levels[k].tolerance * 60)
      expect(decoded.regions.map(r => r.id)).toEqual(fine.regions.map(r => r.id))
    })
    expect(files[2]).toEqual(encodeRegionLayers(fine))
    expect(files[0].length * 5).toBeLessThan(files[2].length)
    console.log(`#104 regions: ${fine.regions.length} regions, levels ${set.levels.map(l => `${l.tolerance}:${l.bytes} B`).join(', ')} in ${ms.toFixed(0)} ms`)
  })
  test('records: thinned within the tolerance, shared geometries stay shared, rings keep three corners', () => {
    const shared = {type: 'LineString' as const, coordinates: Array.from({length: 400}, (_, k) => [k / 40, Math.sin(k / 10) + random() * 0.01])}
    const ring = circle(5, 5, 0.001, 50)
    const records = [{id: 'a', geometry: shared}, {id: 'b', geometry: shared}, {id: 'c', geometry: {type: 'Polygon' as const, coordinates: [ring]}}, {id: 'd', geometry: {type: 'Point' as const, coordinates: [1, 2]}}, {id: 'e', geometry: null}]
    const before = JSON.stringify(records)
    const {set, files} = encodeDetailSet(records, recordDetailEncoder(), [{tolerance: 0.05}, {tolerance: 0}])
    expect(JSON.stringify(records)).toBe(before)
    expect(set.encoding).toBe('orbcraft.records/v1')
    const coarse = decodeRecords(files[0]), full = decodeRecords(files[1])
    expect(full).toEqual(records)
    expect(coarse[0].geometry).toBe(coarse[1].geometry)
    expect((coarse[0].geometry as GeoJSON.LineString).coordinates.length).toBeLessThan(80)
    for (const p of shared.coordinates) expect(ringDistance(p, (coarse[0].geometry as GeoJSON.LineString).coordinates)).toBeLessThanOrEqual(0.05 + 1e-12)
    expect((coarse[2].geometry as GeoJSON.Polygon).coordinates[0].length).toBeGreaterThanOrEqual(4)
    expect(coarse[3]).toEqual(records[3])
  })
  test('the level for a zoom, and a loader that shows what it has while finer levels load', async () => {
    const set = {levels: [{tolerance: 0.2, file: 'a', bytes: 1}, {tolerance: 0.02, file: 'b', bytes: 1}, {tolerance: 0, file: 'c', bytes: 1}]}
    expect(chooseDetailLevel(set, 1)).toBe(0)
    expect(chooseDetailLevel(set, 0.05)).toBe(1)
    expect(chooseDetailLevel(set, 0.001)).toBe(2)
    expect(chooseDetailLevel(set, 0.05, 0.1)).toBe(2)
    expect(degreesPerPixel(180 / Math.PI)).toBeCloseTo(1, 12)
    const asked: number[] = [], loaded: number[] = []
    const resolvers: Record<number, (value: string) => void> = {}
    const loader = createDetailLoader(set, (level, k) => {asked.push(k); return new Promise<string>(resolve => {resolvers[k] = resolve})}, {onLoad: k => loaded.push(k)})
    expect(loader.at(0.001)).toBeNull()
    expect(asked).toEqual([0, 2])
    resolvers[0]('coarse')
    await Promise.resolve(); await Promise.resolve()
    expect(loader.at(0.001)).toEqual({level: 0, data: 'coarse'})
    expect(asked).toEqual([0, 2])
    resolvers[2]('full')
    expect(await loader.load(2)).toBe('full')
    expect(loader.at(0.001)).toEqual({level: 2, data: 'full'})
    // Level 1 is wanted; of the loaded levels nearest to it the finer is shown.
    expect(loader.at(0.05)).toEqual({level: 2, data: 'full'})
    expect(asked).toEqual([0, 2, 1])
    expect(loaded).toEqual([0, 2])
    await expect(loader.load(7)).rejects.toThrow('no detail level 7')
  })
})
