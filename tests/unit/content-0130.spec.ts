import {describe, expect, test} from 'bun:test'
import {
  CONTENT_PACK_FORMAT, checkLeg, checkRegionTopology, convertInstant, coreProfile, defineWorld, dispersalFrames, ephemerisCovers, fromDate,
  frameDistanceM, frameRadiusM, julianDate, portalEndpoints, refineLine, refineRegionLayer, refineRegionLayers, refineSegment, regionAdjacency,
  tdbMinusTt, validateContentPack,
} from '../../src/content/index.ts'

const square = (x: number, y: number, w = 10, h = w) => ({type: 'Polygon' as const, coordinates: [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]]})
function grid(n: number, size = 10) {
  const regions: import('../../src/content/types').Region[] = [{id: 'all', name: {en: 'All'}, geometry: {type: 'Polygon', coordinates: [[
    ...Array.from({length: n}, (_, i) => [i * size, 0]), ...Array.from({length: n}, (_, i) => [n * size, i * size]),
    ...Array.from({length: n}, (_, i) => [n * size - i * size, n * size]), ...Array.from({length: n}, (_, i) => [0, n * size - i * size]), [0, 0]]]}}]
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) regions.push({id: `r${i}${j}`, parent: 'all', name: {en: `R${i}${j}`}, geometry: square(i * size, j * size, size)})
  return {id: 'grid', title: {en: 'Grid'}, claims: [], regions}
}
const vertexCount = (layer: import('../../src/content/types').RegionLayer) => layer.regions.reduce((n: number, r) => n + (r.geometry as GeoJSON.Polygon).coordinates.reduce((m, ring: number[][]) => m + ring.length - 1, 0), 0)

describe('region refinement', () => {
  test('refines shared edges identically, keeps topology and adjacency, and leaves the input alone', () => {
    const layer = grid(4)
    const before = JSON.stringify(layer)
    const {layer: refined, stats} = refineRegionLayer(layer, {maxSegment: 0.25, roughness: 0.3, seed: 'az'})
    expect(JSON.stringify(layer)).toBe(before)
    expect(checkRegionTopology(layer)).toEqual([])
    expect(checkRegionTopology(refined)).toEqual([])
    expect(vertexCount(refined)).toBeGreaterThan(vertexCount(layer) * 20)
    expect(stats.verticesAfter).toBe(vertexCount(refined))
    expect(Object.fromEntries(regionAdjacency(refined))).toEqual(Object.fromEntries(regionAdjacency(layer)))
    expect(refined.refinement).toEqual({method: 'midpoint-displacement', seed: 'az', maxSegment: 0.25, source: 'grid', nature: 'illustrative'})
    // Deterministic, and a different seed changes the detail.
    expect(JSON.stringify(refineRegionLayer(layer, {maxSegment: 0.25, roughness: 0.3, seed: 'az'}).layer)).toBe(JSON.stringify(refined))
    expect(JSON.stringify(refineRegionLayer(layer, {maxSegment: 0.25, roughness: 0.3, seed: 'other'}).layer)).not.toBe(JSON.stringify(refined))
  })

  test('time slices that share an edge get the same detail; lines along a boundary follow it', () => {
    const a = {id: 'a', title: {en: 'A'}, claims: [], regions: [{id: 'w', name: {en: 'W'}, geometry: square(0, 0)}, {id: 'e', name: {en: 'E'}, geometry: square(10, 0)}]}
    const b = {id: 'b', title: {en: 'B'}, claims: [], regions: [{id: 'w', name: {en: 'W'}, geometry: square(0, 0)}, {id: 'e', name: {en: 'E'}, geometry: square(10, 0, 20, 10)}]}
    const [ra, rb] = refineRegionLayers([a, b], {maxSegment: 0.5, seed: 's'})
    const shared = '10000000000,0|10000000000,10000000000'
    expect(ra.edges.get(shared)!.length).toBeGreaterThan(10)
    expect(rb.edges.get(shared)).toEqual(ra.edges.get(shared))
    // A river drawn upward along the boundary reuses the edge's points.
    const river = refineLine([[10, 0], [10, 10], [15, 14]], {maxSegment: 0.5, seed: 's', edges: ra.edges})
    expect(river.slice(1, 1 + ra.edges.get(shared)!.length)).toEqual(ra.edges.get(shared)!)
    expect(river.at(-1)).toEqual([15, 14])
    // The same segment refined the other way round is the same curve reversed.
    expect(refineLine([[10, 10], [10, 0]], {maxSegment: 0.5, seed: 's'})).toEqual(refineLine([[10, 0], [10, 10]], {maxSegment: 0.5, seed: 's'}).reverse())
  })

  test('crossings are softened: narrow slivers stay valid at maximum roughness', () => {
    const layer = {id: 'thin', title: {en: 'Thin'}, claims: [], regions: [
      {id: 'a', name: {en: 'A'}, geometry: square(0, 0, 10, 0.2)}, {id: 'b', name: {en: 'B'}, geometry: square(0, 0.2, 10, 0.2)}, {id: 'c', name: {en: 'C'}, geometry: square(0, 0.4, 10, 0.2)}]}
    const {layer: refined, stats} = refineRegionLayer(layer, {maxSegment: 0.02, roughness: 0.45, seed: 'x'})
    expect(checkRegionTopology(refined)).toEqual([])
    expect(stats.softened).toBeGreaterThan(0)
    expect(vertexCount(refined)).toBeGreaterThan(vertexCount(layer) * 5)
  })

  test('locked edges and coast-specific roughness', () => {
    const layer = grid(2)
    const {layer: refined, stats} = refineRegionLayer(layer, {maxSegment: 0.5, seed: 'k', roughness: e => e.regions.length > 2 ? 0 : 0.3, lock: e => e.a[0] === 0 && e.b[0] === 0})
    expect(stats.locked).toBeGreaterThan(0)
    expect(checkRegionTopology(refined)).toEqual([])
    const west = (refined.regions.find(r => r.id === 'r00')!.geometry as GeoJSON.Polygon).coordinates[0]
    expect(west.filter(p => p[0] === 0 && p[1] > 0 && p[1] < 10)).toEqual([])
    expect(refineSegment([0, 0], [1, 0], {maxSegment: 2, roughness: 0.3})).toEqual([])
    expect(() => refineSegment([0, 0], [1, 0], {maxSegment: 0, roughness: 0.3})).toThrow()
  })
})

describe('time scales', () => {
  test('UTC, TAI, TT and TDB', () => {
    expect(convertInstant('2017-01-01T00:00:00Z', 'UTC', 'TAI')).toBe('2017-01-01T00:00:37.000Z')
    expect(convertInstant('2016-12-31T00:00:00Z', 'UTC', 'TAI')).toBe('2016-12-31T00:00:36.000Z')
    expect(convertInstant('2000-01-01T12:00:00Z', 'UTC', 'TT')).toBe('2000-01-01T12:01:04.184Z')
    expect(convertInstant('2015-07-14T11:49:57Z', 'UTC', 'TDB').slice(0, 19)).toBe('2015-07-14T11:51:05')
    expect(convertInstant(convertInstant('2015-07-14T11:49:57Z', 'UTC', 'TDB'), 'TDB', 'UTC')).toBe('2015-07-14T11:49:57.000Z')
    expect(Math.abs(tdbMinusTt(Date.parse('2015-07-14T12:00:00Z')))).toBeLessThan(0.0017)
    expect(julianDate('2000-01-01T12:00:00Z')).toBe(2451545)
    expect(() => convertInstant('1969-07-16T13:32:00Z', 'UTC', 'TAI')).toThrow()
  })
})

describe('frames and ephemerides', () => {
  const frames = [
    {id: 'earth', label: {en: 'Earth'}, shape: 'sphere' as const, radiusM: 6371008.8, nature: 'measured' as const},
    {id: 'moon', label: {en: 'Moon'}, shape: 'sphere' as const, radiusM: 1737400, nature: 'measured' as const},
    {id: 'arrokoth', label: {en: 'Arrokoth'}, shape: 'sphere' as const, radiusStatus: 'unknown' as const, nature: 'measured' as const},
    {id: 'icrf', label: {en: 'ICRF, solar-system barycentre'}, shape: 'inertial' as const, center: 'naif:0', axes: 'ICRF', unit: 'km' as const, nature: 'measured' as const},
  ]
  const world = defineWorld({id: 'solar', title: {en: 'Solar'}, nature: 'earth', frames, profiles: [coreProfile]})

  test('a body-centred sphere may have an unknown radius; distances then refuse', () => {
    expect(frameRadiusM(frames[2])).toBeUndefined()
    expect(frameDistanceM(frames[1], [0, 0], [180, 0]) / 1000).toBeCloseTo(Math.PI * 1737.4, 3)
    expect(() => frameDistanceM(frames[2], [0, 0], [1, 0])).toThrow()
    expect(() => frameDistanceM(frames[3], [0, 0], [1, 0])).toThrow()
    expect(() => defineWorld({id: 'x', title: {en: 'X'}, frames: [{id: 's', label: {en: 'S'}, shape: 'sphere', nature: 'measured'}], profiles: []})).toThrow()
    expect(() => defineWorld({id: 'x', title: {en: 'X'}, frames: [{id: 'i', label: {en: 'I'}, shape: 'inertial', nature: 'measured'}], profiles: []})).toThrow()
  })

  test('endpoints-only legs, ephemeris references and inertial frames in a pack', () => {
    const leg = {id: 'a11', from: {kind: 'place' as const, position: [-80.6041, 28.6083] as [number, number], frame: 'earth' as const}, to: {kind: 'place' as const, position: [23.4729, 0.6741] as [number, number], frame: 'moon' as const},
      time: fromDate('1969-07-16', '1969-07-20'), routeStatus: 'endpoints-only' as const, mode: 'space' as const, frame: {world: 'earth'}, ephemeris: 'a11-spk', claims: ['c']}
    const pack = {format: CONTENT_PACK_FORMAT as typeof CONTENT_PACK_FORMAT, id: 's', version: '1' as const, producer: 'solar', generatedAt: '2026-12-07', world: 'solar', frames,
      sources: [{id: 'nasa', title: 'NASA'}], claims: [{id: 'c', subject: 'x', statement: {en: 'x'}, nature: 'scientific' as const, confidence: 'high' as const, links: [{sourceId: 'nasa', relation: 'supports' as const}]}],
      ephemerides: [{id: 'a11-spk', kind: 'spk' as const, target: '-911', center: '399', frame: 'icrf' as const, url: 'https://example.org/a11.bsp', coverage: {start: '1969-07-16T13:32:00', end: '1969-07-24T16:50:35', scale: 'TDB' as const}, claims: ['c']}],
      dispersals: [{id: 'apollo', ref: 'solar:dispersal:apollo', title: {en: 'Apollo 11'}, subject: 'solar:craft:a11', subjectKind: 'technology' as const, claims: ['c'], legs: [leg]}]}
    expect(validateContentPack(pack, {world})).toEqual([])
    expect(checkLeg({...leg, via: [{kind: 'place', position: [0, 0] as [number, number]}]})).toContain('a11: an endpoints-only leg cannot have a route or via places')
    // Endpoints-only legs are markers, not drawn paths, even inside one frame.
    const same = {...pack.dispersals[0], legs: [{...leg, to: {...leg.to, frame: 'earth' as const}}]}
    expect(dispersalFrames([same], dateToBPmid(), {frame: 'earth'})).toEqual([])
    expect(portalEndpoints([same], dateToBPmid()).length).toBe(1)
    expect(ephemerisCovers(pack.ephemerides[0], '1969-07-20T20:17:40', 'TDB')).toBe(true)

    const bad = {...pack, ephemerides: [{...pack.ephemerides[0], frame: 'earth' as const, coverage: {start: '1970-01-01T00:00:00', end: '1969-01-01T00:00:00', scale: 'TDB' as const}}],
      dispersals: [{...pack.dispersals[0], legs: [{...leg, ephemeris: 'missing'}]}],
      entities: [{id: 'p', ref: 'solar:place:p', type: 'place' as const, name: {en: 'P'}, places: [{kind: 'place' as const, position: [1, 2] as [number, number], frame: 'icrf' as const}], claims: ['c']}]}
    const messages = validateContentPack(bad, {world}).map(p => p.message)
    expect(messages).toContain('frame earth is not inertial')
    expect(messages).toContain('coverage starts after it ends')
    expect(messages).toContain('unknown ephemeris missing')
    expect(messages.some(m => m.includes('is inertial'))).toBe(true)
  })
})
function dateToBPmid() {return 1950 - 1969.545}
