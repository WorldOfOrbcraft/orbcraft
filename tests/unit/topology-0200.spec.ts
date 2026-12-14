// lib-topology-0200: arcs independent of ring starts (#161), blocks within their mask's ground (#166), the rounding
// guard across layers with a baseline and a typed error (#155, #175), lakes nested with nestRings (#181), rings
// hugging a pole read as the pole (#172), topologyBounds (#165), transformRegionLayer without maxSegment (#164).
import {describe, expect, test} from 'bun:test'
import {
  buildRegionTopology, checkRegionTopology, decodeRegionLayers, decodeRegionTopology, encodeRegionLayers, encodeRegionTopology,
  EncodingCheckError, isEncodingCheckError, rankRegionTopology, refineRegionLayer, regionBounds, topologyBounds, topologyStats, topologyToLayers,
} from '../../src/content/index.ts'
import {seedPartition} from '../../src/content/seeds.ts'
import {roundingGuard, roundingGuardWith} from '../../src/content/repair.ts'
import {isSeamStep, splitAtAntimeridian, splitLayerAtAntimeridian} from '../../src/content/antimeridian.ts'
import {transformRegionLayer} from '../../src/content/transform.ts'
import {extractLakes, fillDepressions, flowDirectionsD8} from '../../src/simulation/hydrology.ts'

function generator(seed: number) {
  let s = seed >>> 0
  return () => {s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32}
}
const layerFields = {id: 'cells', title: {en: 'Cells'}, claims: []}
const box = (x0: number, y0: number, x1: number, y1: number) => ({type: 'Polygon' as const, coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]})
/** Every ring of a layer turned to start `k(ring)` vertices later; the geometry is the same. */
function turned(layer: import('../../src/content/types').RegionLayer, k: (points: number[][], at: number) => number) {
  const ring = (points: number[][], at: number) => {
    const open = points.slice(0, -1), s = k(open, at) % open.length
    const out = [...open.slice(s), ...open.slice(0, s)]
    return [...out, out[0]]
  }
  return {...layer, regions: layer.regions.map((region, r: number) => ({...region, geometry: region.geometry.type === 'Polygon'
    ? {type: 'Polygon' as const, coordinates: region.geometry.coordinates.map((p, i: number) => ring(p, r * 31 + i))}
    : {type: 'MultiPolygon' as const, coordinates: region.geometry.coordinates.map((polygon, j: number) => polygon.map((p, i: number) => ring(p, r * 31 + j * 7 + i)))}}))}
}
/** A ring as a cycle of vertices from its least vertex, so rings that differ only in their start compare equal. */
const cycle = (ring: number[][]) => {
  const open = ring.slice(0, -1).map(p => `${p[0]},${p[1]}`)
  let s = 0
  open.forEach((v: string, i: number) => {if (v < open[s]) s = i})
  return [...open.slice(s), ...open.slice(0, s)].join(' ')
}
const cycles = (layer: import('../../src/content/types').RegionLayer) => layer.regions.map(r => (r.geometry.type === 'Polygon' ? [r.geometry.coordinates] : r.geometry.coordinates).map(p => p.map(cycle)))

describe('#161 arcs break only at junctions by default', () => {
  const random = generator(161)
  const seeds = Array.from({length: 300}, (_, i) => ({id: `s${i}`, point: [random() * 30, random() * 20], region: `r${i % 120}`}))
  const {layer} = seedPartition({surface: 'plane' as const, seeds, masks: [{id: 'm', geometry: box(0, 0, 30, 20)}], layer: layerFields})
  const other = turned(layer, (open, at: number) => (at * 13 + 5))

  test('the same geometry with other ring starts gives the same arcs and the same bytes', () => {
    const t = performance.now()
    const a = buildRegionTopology(layer), b = buildRegionTopology(other)
    const ms = performance.now() - t
    expect(topologyStats(a).arcs).toBe(topologyStats(b).arcs)
    expect(a.arcs.map(xy => [...xy].join()).sort()).toEqual(b.arcs.map(xy => [...xy].join()).sort())
    const bytesA = encodeRegionLayers(layer), bytesB = encodeRegionLayers(other)
    expect(bytesA.length).toBe(bytesB.length)
    // The old behaviour, on request: a cut at every ring start that is no junction.
    const keepA = topologyStats(buildRegionTopology(layer, {ringStarts: true})).arcs, keepB = topologyStats(buildRegionTopology(other, {ringStarts: true})).arcs
    const oldA = encodeRegionLayers(layer, {ringStarts: true}).length, oldB = encodeRegionLayers(other, {ringStarts: true}).length
    expect(keepB).toBeGreaterThan(topologyStats(b).arcs)
    expect(oldB).toBeGreaterThan(bytesB.length)
    console.log(`#161 ${layer.regions.length} regions: arcs ${topologyStats(a).arcs} / ${topologyStats(b).arcs} (ringStarts:true ${keepA} / ${keepB}), bytes ${bytesA.length} / ${bytesB.length} (ringStarts:true ${oldA} / ${oldB}), two builds ${ms.toFixed(1)} ms`)
  })

  test('decoded rings are the source rings, from another start; ringStarts: true keeps the starts', () => {
    const json = JSON.stringify(other)
    const back = decodeRegionLayers(encodeRegionLayers(other))[0]
    expect(JSON.stringify(other)).toBe(json)
    expect(cycles(back)).toEqual(cycles(other))
    expect(checkRegionTopology(back)).toEqual([])
    expect(JSON.stringify(decodeRegionLayers(encodeRegionLayers(other, {ringStarts: true}))[0])).toBe(json)
    expect(JSON.stringify(topologyToLayers(buildRegionTopology(other, {ringStarts: true}))[0])).toBe(json)
  })
})

describe('#166 a block owns only ground its mask owns', () => {
  const land = box(2, 2, 8, 8)
  const options = {
    surface: 'plane' as const, layer: layerFields,
    masks: [{id: 'land', kind: 'land' as const, geometry: land}, {id: 'sea', kind: 'water' as const, geometry: box(0, 0, 10, 10)}],
    seeds: [{id: 'a', point: [3, 5] as [number, number], mask: 'land'}, {id: 'b', point: [7, 5] as [number, number], mask: 'land'}],
  }
  const area = (geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon) => (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates).reduce((sum, polygon) => sum + polygon.reduce((s: number, ring: number[][], k: number) => {
    let a = 0
    for (let i = 0; i + 1 < ring.length; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
    return s + (k ? -Math.abs(a / 2) : Math.abs(a / 2))
  }, 0), 0)

  test('a sea block drawn as the whole extent leaves the land to its seeds', () => {
    const {layer, empty} = seedPartition({...options, fixed: [{id: 'ocean', mask: 'sea', geometry: box(0, 0, 10, 10)}]})
    expect(empty).toEqual([])
    const byId = new Map(layer.regions.map(r => [r.id, r]))
    expect(area(byId.get('a')!.geometry) + area(byId.get('b')!.geometry)).toBeCloseTo(36, 9)
    expect(area(byId.get('ocean')!.geometry)).toBeCloseTo(64, 9)
    expect(byId.get('ocean')!.kind).toBe('water')
    expect(checkRegionTopology(layer)).toEqual([])
    // The same as the work-around the site had to write.
    const written = seedPartition({...options, fixed: [{id: 'ocean', mask: 'sea', geometry: [{add: box(0, 0, 10, 10)}, {subtract: land}]}]}).layer
    expect(cycles(layer)).toEqual(cycles(written))
  })

  test('a block of the first mask still wins over that mask\'s cells, and nothing outside its mask', () => {
    const {layer} = seedPartition({...options, seeds: [...options.seeds, {id: 'open-sea', point: [1, 1] as [number, number], mask: 'sea'}], fixed: [{id: 'lake', mask: 'land', kind: 'water' as const, geometry: box(4, 4, 12, 6)}]})
    const lake = layer.regions.find(r => r.id === 'lake')
    expect(area(lake!.geometry)).toBeCloseTo(8, 9)
    expect(regionBounds(lake!)).toEqual([4, 4, 8, 6])
  })
})

describe('#155 #175 the rounding guard across layers, with a baseline and a typed error', () => {
  // Counties (layer 1) and the towns under them (layer 0): every town's parent is a region of the other layer.
  const random = generator(155)
  const seeds = Array.from({length: 80}, (_, i) => ({id: `t${i}`, point: [random() * 8 + 0.123456, random() * 4 + 0.654321]}))
  const cells = seedPartition({surface: 'plane' as const, seeds, masks: [{id: 'm', geometry: box(0.123456, 0.654321, 8.123456, 4.654321)}], layer: {id: 'towns', title: {en: 'Towns'}, claims: []}}).layer
  // Wiggly borders, so that one or two decimals break them and six do not.
  const towns = refineRegionLayer(cells, {maxSegment: 0.05, roughness: 0.3, seed: 't'}).layer
  const county = (region: import('../../src/content/types').Region) => `c${Math.floor((regionBounds(region)![0] + regionBounds(region)![2]) / 4)}`
  towns.regions = towns.regions.map(region => ({...region, parent: county(region)}))
  const counties = {id: 'counties', title: {en: 'Counties'}, claims: [], regions: [...new Set(towns.regions.map(r => r.parent!))].map(id => ({id, name: {en: id}, geometry: {type: 'MultiPolygon' as const, coordinates: []}}))}

  test('parents in another layer of the topology are no problem; per layer they are, as before', () => {
    const topology = buildRegionTopology([towns, counties])
    expect(checkRegionTopology(towns).filter(p => p.kind === 'parent').length).toBe(towns.regions.length)
    const bytes = encodeRegionTopology(topology, {digits: 6, verify: roundingGuard})
    expect(decodeRegionTopology(bytes).topology.layers.length).toBe(2)
    let error
    try {encodeRegionTopology(topology, {digits: 6, verify: roundingGuardWith({parents: 'layer', repair: false})})} catch (e) {error = e}
    expect(error).toBeInstanceOf(EncodingCheckError)
    expect(error).toBeInstanceOf(RangeError)
    expect(isEncodingCheckError(error)).toBe(true)
    expect(isEncodingCheckError(new RangeError('x'))).toBe(false)
    if (!isEncodingCheckError(error)) throw error
    expect(error.found.length).toBe(towns.regions.length)
    expect(error.found.every(entry => entry.layer === 0 && entry.level === 0 && entry.problem.kind === 'parent')).toBe(true)
    expect(error.problems).toEqual(error.found.map(entry => entry.problem))
    expect(error.digits).toBe(6)
    expect(error.repaired).toBe(false)
  })

  test('a baseline fails only on what rounding introduced, with its layer and level', () => {
    // A source that is broken already: a town drawn twice under another id overlaps it.
    const broken = {...towns, regions: [...towns.regions, {...towns.regions[0], id: 'twice', geometry: structuredClone(towns.regions[0].geometry)}]}
    const source = checkRegionTopology(broken)
    expect(source.some(p => p.kind !== 'parent')).toBe(true)
    const topology = buildRegionTopology([broken, counties])
    const detail = rankRegionTopology(topology, [0.01])
    expect(() => encodeRegionTopology(topology, {digits: 6, detail, verify: roundingGuardWith({repair: false})})).toThrow(EncodingCheckError)
    const bytes = encodeRegionTopology(topology, {digits: 6, detail, verify: roundingGuardWith({repair: false, baseline: true})})
    expect(bytes).toEqual(encodeRegionTopology(topology, {digits: 6, detail}))
    // Rounding to one digit breaks more than the source had: that is still reported, by layer and level.
    let error
    try {encodeRegionTopology(topology, {digits: 1, detail, verify: roundingGuardWith({repair: false, baseline: true})})} catch (e) {error = e}
    expect(isEncodingCheckError(error)).toBe(true)
    if (!isEncodingCheckError(error)) throw error
    expect(error.found.length).toBeGreaterThan(0)
    expect(new Set(error.found.map(entry => entry.level))).toEqual(new Set([0, 1]))
    expect(error.found.every(entry => entry.layer === 0)).toBe(true)
  })
})

describe('#181 lake holes with nestRings, also across the antimeridian', () => {
  const R = 6.0e6, rad = Math.PI / 180
  const angular = (a: number[], b: number[]) => Math.acos(Math.min(1, Math.sin(a[1] * rad) * Math.sin(b[1] * rad) + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.cos((a[0] - b[0]) * rad))) / rad
  const inRing = (ring: number[][], x: number, y: number) => {
    let hit = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if ((ring[i][1] > y) !== (ring[j][1] > y) && x < (ring[j][0] - ring[i][0]) * (y - ring[i][1]) / (ring[j][1] - ring[i][1]) + ring[i][0]) hit = !hit
    return hit
  }
  /** A bowl round `centre` with an island in it, on a global grid of 1° (wrapping). */
  function lake(centre: number[]) {
    const width = 361, height = 181, values = new Float32Array(width * height)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const d = angular([-180 + x, 90 - y], centre)
      values[y * width + x] = d < 1.5 ? 1500 : d < 6 ? 500 + 50 * d : d < 15 ? 1000 : -100
    }
    const surface = fillDepressions({width, height, bounds: [-180, -90, 180, 90] as [number, number, number, number], values}, {radiusM: R})
    return extractLakes(surface, flowDirectionsD8(surface))
  }
  // At 177° E the hole was traced a turn west of its outline: before 0.20.0 it was kept there, outside its polygon in the plane.
  for (const centre of [[0, 0], [180, 0], [-178.5, 10], [177, 0], [177.5, 0]]) test(`a lake round an island at ${centre}: one polygon whose hole lies inside it in the plane`, () => {
    const lakes = lake(centre)
    expect(lakes.length).toBe(1)
    const {geometry} = lakes[0]
    expect(geometry.type).toBe('Polygon')
    expect(geometry.coordinates.length).toBe(2)
    const [outer, hole] = (geometry as GeoJSON.Polygon).coordinates
    for (const p of hole) expect(inRing(outer, p[0], p[1])).toBe(true)
  })
})

describe('#172 a ring hugging a pole read as the pole', () => {
  // Antarctica as world-atlas writes it: a ring round the pole at -89.999° with the coastline (also round the pole) as its hole.
  const coast = Array.from({length: 73}, (_, k) => [-180 + k * 5 === 180 ? 180 : -180 + k * 5, -70 + 4 * Math.sin(k)]).slice(0, 72)
  const rim = Array.from({length: 72}, (_, k) => [180 - k * 5, -89.999])
  const antarctica = {type: 'Polygon' as const, coordinates: [[...rim, rim[0]], [...coast, coast[0]]]}
  const lowest = (geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon) => Math.min(...(geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates).flat(3).filter((v, i: number) => i % 2 === 1))

  test('off by default: the land stops at -89.999°', () => {
    expect(lowest(splitAtAntimeridian(antarctica))).toBe(-89.999)
  })
  test('with poleSnap the land reaches the pole along a seam, and the snap is reported', () => {
    const snaps: import('../../src/content/antimeridian').PoleSnap[] = []
    const out = splitAtAntimeridian(antarctica, {poleSnap: 1e-2, onPoleSnap: snap => snaps.push(snap)})
    expect(lowest(out)).toBe(-90)
    expect(snaps).toEqual([{polygon: 0, ring: 0, pole: -90, latitude: -89.999}])
    const ring = out.type === 'Polygon' ? out.coordinates[0] : out.coordinates[0][0]
    let seam = 0
    for (let i = 0; i + 1 < ring.length; i++) if (isSeamStep(ring[i][0], ring[i][1], ring[i + 1][0], ring[i + 1][1]) && ring[i][1] === -90) seam++
    expect(seam).toBeGreaterThan(0)
    // The coastline is kept vertex for vertex.
    for (const p of coast) expect(ring.some(q => q[0] === p[0] && q[1] === p[1]) || Math.abs(p[0]) === 180).toBe(true)
    // A tolerance too small to reach the ring changes nothing.
    expect(lowest(splitAtAntimeridian(antarctica, {poleSnap: 1e-4}))).toBe(-89.999)
    const layer = splitLayerAtAntimeridian({id: 'w', title: {en: 'World'}, claims: [], regions: [{id: 'ata', name: {en: 'Antarctica'}, geometry: antarctica}]}, {poleSnap: 1e-2, onPoleSnap: snap => snaps.push(snap)})
    expect(lowest(layer.regions[0].geometry)).toBe(-90)
    expect(snaps[1]).toEqual({polygon: 0, ring: 0, pole: -90, latitude: -89.999, region: 'ata'})
  })
})

describe('#165 topologyBounds', () => {
  const random = generator(165)
  const seeds = Array.from({length: 2000}, (_, i) => ({id: `s${i}`, point: [random() * 100, random() * 50], region: `r${i % 700}`}))
  const {layer} = seedPartition({surface: 'plane' as const, seeds, masks: [{id: 'm', geometry: box(0, 0, 100, 50)}], layer: layerFields})
  const groups = {...layer, id: 'groups', regions: [{id: 'g', name: {en: 'G'}, geometry: box(10, 10, 20, 20)}, {id: 'none', name: {en: 'None'}, geometry: {type: 'Polygon' as const, coordinates: []}}]}
  const topology = buildRegionTopology([layer, groups])

  test('the boxes of regionBounds, without rebuilding rings', () => {
    const t0 = performance.now()
    const fast = topologyBounds(topology)
    const t1 = performance.now()
    const layers = topologyToLayers(topology)
    const slow = layers.map(l => l.regions.map(regionBounds))
    const t2 = performance.now()
    expect(fast.layers).toEqual(slow)
    expect(fast.bounds).toEqual([0, 0, 100, 50])
    expect(fast.layers[1][1]).toBeNull()
    expect(topologyBounds(topology, 1).layers).toEqual([slow[1]])
    expect(topologyBounds(topology, [1, 0]).layers).toEqual([slow[1], slow[0]])
    expect(() => topologyBounds(topology, 5)).toThrow(RangeError)
    console.log(`#165 ${layer.regions.length + 2} regions: topologyBounds ${(t1 - t0).toFixed(2)} ms, topologyToLayers + regionBounds ${(t2 - t1).toFixed(2)} ms`)
  })
})

describe('#164 transformRegionLayer without maxSegment', () => {
  test('no densification, the same as maxSegment Infinity', () => {
    const layer = {id: 'p', title: {en: 'Plane'}, claims: [], regions: [{id: 'a', name: {en: 'A'}, geometry: box(0, 0, 10, 10)}]}
    const move = (p: number[]) => [p[0] / 100, p[1] / 100]
    const out = transformRegionLayer(layer, move)
    expect(out).toEqual(transformRegionLayer(layer, move, {maxSegment: Infinity}))
    expect(out.regions[0].geometry.coordinates[0].length).toBe(5)
    expect(transformRegionLayer(layer, move, {layer: {frame: 'globe' as const}}).frame).toBe('globe')
    expect(() => transformRegionLayer(layer, move, {maxSegment: 0})).toThrow(RangeError)
  })
})
