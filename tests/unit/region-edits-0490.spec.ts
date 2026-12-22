import {describe, expect, test} from 'bun:test'
import type {Polygon, Position} from '../../src/core/geojson'
import {RegionEditError, createPackSession, mergePackRegions, packLayerProblems, reshapePackBorder, splitPackRegion} from '../../src/editor/model'
import {reshapeBorder, snapPosition} from '../../src/editor/topology'
import {applyCommand} from '../../src/editor/vector'
import {checkRegionTopology, regionAdjacency} from '../../src/content/regions'
import {serializeContentPack} from '../../src/content/pack'
import type {ContentPack, Region} from '../../src/content/types'

const square = (x: number, y: number, w: number): Polygon => ({type: 'Polygon', coordinates: [[[x, y], [x + w, y], [x + w, y + w], [x, y + w], [x, y]]]})
/** A 3 × 3 partition of 10° squares, with assignments and declared adjacency. */
function gridPack(options: {adjacency?: boolean} = {}): ContentPack {
  const regions: Region[] = []
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) regions.push({id: `g${i}-${j}`, name: {en: `G ${i}-${j}`}, kind: 'land', geometry: square(i * 10, j * 10, 10)})
  const layer = {id: 'L', title: {en: 'Grid'}, regions, claims: []}
  const adjacency = options.adjacency ? Object.fromEntries([...regionAdjacency(layer)].map(([k, v]) => [k, [...v].sort()])) : undefined
  return {
    format: 'orbcraft.content/v1', id: 'grid', version: '1', producer: 'test', generatedAt: '2026-12-20T00:00:00Z', sources: [], claims: [],
    regionLayers: [{...layer, ...(adjacency ? {adjacency} : {})}],
    regionAssignments: [{id: 'a1', layer: 'L', region: 'g1-0', holder: 'x:y:z', time: {older: 2, younger: 1, basis: 'fictional'}, claims: []}],
  }
}
const ringOf = (pack: ContentPack, id: string) => (pack.regionLayers![0].regions.find(r => r.id === id)!.geometry as Polygon).coordinates[0]
const has = (ring: Position[], p: Position) => ring.some(q => q[0] === p[0] && q[1] === p[1])
const area = (ring: Position[]) => {let s = 0; for (let i = 0; i + 1 < ring.length; i++) s += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]; return Math.abs(s / 2)}

describe('split', () => {
  for (const surface of ['plane', 'sphere'] as const) test(`a cut across a region shares its ends with the neighbours (${surface})`, () => {
    const pack = gridPack()
    // On the sphere an edge is a great-circle arc, which (15, 10) is not on: the end is snapped onto the arc.
    const result = splitPackRegion(pack, 'L', 'g1-1', [[15, 10], [15, 20]], {id: 'g1-1b', name: {en: 'East half'}}, {surface, ...(surface === 'sphere' ? {snap: 0.5} : {})})
    expect(result.problems).toEqual([])
    const session = createPackSession(pack)
    const next = session.apply(result.edit)
    expect(next.regionLayers![0].regions.length).toBe(10)
    const piece = next.regionLayers![0].regions.find(r => r.id === 'g1-1b')!
    // The ends of the cut are vertices of both pieces and of the regions across.
    const lower = ringOf(next, 'g1-0').find(p => !has(square(10, 0, 10).coordinates[0], p))!, upper = ringOf(next, 'g1-2').find(p => !has(square(10, 20, 10).coordinates[0], p))!
    expect(lower[0]).toBeCloseTo(15, 12)
    expect(upper[0]).toBeCloseTo(15, 12)
    if (surface === 'plane') {expect(lower).toEqual([15, 10]); expect(upper).toEqual([15, 20])}
    else expect(lower[1]).toBeGreaterThan(10)
    for (const end of [lower, upper]) {expect(has(ringOf(next, 'g1-1'), end)).toBe(true); expect(has(ringOf(next, 'g1-1b'), end)).toBe(true)}
    expect(checkRegionTopology(next.regionLayers![0])).toEqual([])
    expect(piece).toMatchObject({kind: 'land', name: {en: 'East half'}})
    if (surface === 'plane') expect(area(ringOf(next, 'g1-1')) + area(ringOf(next, 'g1-1b'))).toBeCloseTo(100, 9)
    session.undo()
    expect(serializeContentPack(session.doc)).toBe(serializeContentPack(pack))
  })
  test('snapping puts ends that miss the boundary onto it, at the edge, not where the pointer was', () => {
    const pack = gridPack()
    expect(() => splitPackRegion(pack, 'L', 'g1-1', [[15.0004, 9.9996], [15, 20]], {id: 'x'}, {surface: 'plane'})).toThrow()
    const result = splitPackRegion(pack, 'L', 'g1-1', [[15.0004, 9.9996], [14.9997, 20.0003]], {id: 'x'}, {surface: 'plane', snap: 0.001})
    const next = createPackSession(pack).apply(result.edit)
    expect(has(ringOf(next, 'g1-0'), [15.0004, 10])).toBe(true)
    expect(has(ringOf(next, 'g1-2'), [14.9997, 20])).toBe(true)
    expect(checkRegionTopology(next.regionLayers![0])).toEqual([])
    // An end near a corner snaps to the corner: no vertex is added to the neighbours.
    const corner = splitPackRegion(pack, 'L', 'g1-1', [[10.0002, 10.0001], [20, 20]], {id: 'y'}, {surface: 'plane', snap: 0.001})
    const cornered = createPackSession(pack).apply(corner.edit)
    expect(ringOf(cornered, 'g1-0').length).toBe(5)
    expect(corner.changed.sort()).toEqual(['g1-1', 'y'])
  })
})

describe('merge', () => {
  test('two neighbours become one; assignments and children follow; declared adjacency is kept true', () => {
    const pack = gridPack({adjacency: true})
    pack.regionLayers![0].regions.push({id: 'child', name: {en: 'C'}, parent: 'g1-0', geometry: square(40, 0, 5)})
    const result = mergePackRegions(pack, 'L', 'g0-0', 'g1-0', {surface: 'plane'})
    const next = createPackSession(pack).apply(result.edit)
    const layer = next.regionLayers![0]
    expect(layer.regions.some(r => r.id === 'g1-0')).toBe(false)
    expect(area(ringOf(next, 'g0-0'))).toBeCloseTo(200, 9)
    expect(next.regionAssignments![0].region).toBe('g0-0')
    expect(layer.regions.find(r => r.id === 'child')!.parent).toBe('g0-0')
    expect(layer.adjacency!['g0-0']).toEqual(['g0-1', 'g1-1', 'g2-0'])
    expect(checkRegionTopology(layer).filter(p => p.kind !== 'parent')).toEqual([])
  })
  test('regions that share no border do not merge', () => {
    expect(() => mergePackRegions(gridPack(), 'L', 'g0-0', 'g2-2', {surface: 'plane'})).toThrow(/share no edge/)
  })
})

describe('reshape', () => {
  test('a border moves on both sides and stays shared', () => {
    const pack = gridPack()
    const result = reshapePackBorder(pack, 'L', 'g0-0', [10, 0], [10, 10], [[12, 4], [12, 6]], {surface: 'plane'})
    expect(result.changed.sort()).toEqual(['g0-0', 'g1-0'])
    const next = createPackSession(pack).apply(result.edit)
    for (const id of ['g0-0', 'g1-0']) {expect(has(ringOf(next, id), [12, 4])).toBe(true); expect(has(ringOf(next, id), [10, 0])).toBe(true)}
    expect(area(ringOf(next, 'g0-0'))).toBeCloseTo(112, 9)
    expect(area(ringOf(next, 'g0-0')) + area(ringOf(next, 'g1-0'))).toBeCloseTo(200, 9)
    expect(checkRegionTopology(next.regionLayers![0])).toEqual([])
  })
  test('direction picks the way round, and both ends may be snapped', () => {
    const pack = gridPack()
    // From the corner (10, 10) to (10, 0) the long way round g0-0 is the other three sides.
    const short = reshapePackBorder(pack, 'L', 'g0-0', [10.0001, 9.9999], [10, 0.0002], [[11, 5]], {surface: 'plane', snap: 0.001})
    expect(short.changed.sort()).toEqual(['g0-0', 'g1-0'])
    expect(() => reshapePackBorder(pack, 'L', 'g0-0', [10, 10], [10, 0], [[5, 5]], {surface: 'plane', direction: 'forward'})).toThrow(/shares only part/)
  })
  test('a stretch across a junction is refused', () => {
    const pack = gridPack()
    const merged = createPackSession(pack).apply(mergePackRegions(pack, 'L', 'g0-0', 'g0-1', {surface: 'plane'}).edit)
    expect(() => reshapePackBorder(merged, 'L', 'g0-0', [10, 0], [10, 20], [[12, 10]], {surface: 'plane'})).toThrow(/shares only part|junction|also a vertex/)
  })
  test('an edit that brings an overlap is refused, or reported; problems the layer had are not counted', () => {
    const pack = gridPack()
    pack.regionLayers![0].regions = [
      {id: 'a', name: {en: 'A'}, geometry: square(0, 0, 10)},
      {id: 'b', name: {en: 'B'}, geometry: square(12, 0, 8)},
    ]
    expect(() => reshapePackBorder(pack, 'L', 'a', [10, 0], [10, 10], [[15, 5]], {surface: 'plane'})).toThrow(RegionEditError)
    const reported = reshapePackBorder(pack, 'L', 'a', [10, 0], [10, 10], [[15, 5]], {surface: 'plane', policy: 'report'})
    expect(reported.problems.map(p => p.kind)).toContain('overlap')
    const broken = createPackSession(pack).apply(reported.edit)
    expect(packLayerProblems(broken, 'L').length).toBeGreaterThan(0)
    // A further, harmless edit of the broken layer brings nothing new.
    const harmless = reshapePackBorder(broken, 'L', 'b', [20, 0], [20, 8], [[21, 4]], {surface: 'plane'})
    expect(harmless.problems).toEqual([])
  })
  test('a line drawn along the border follows it (vector features)', () => {
    const features = [
      {id: 'w', geometry: square(0, 0, 10)},
      {id: 'e', geometry: square(10, 0, 10)},
      {id: 'river', geometry: {type: 'LineString' as const, coordinates: [[10, -5], [10, 0], [10, 10], [10, 15]]}},
    ]
    const command = reshapeBorder(features, 'w', [10, 0], [10, 10], [[11, 5]], {surface: 'plane'})
    const next = applyCommand(features, command, 'plane')
    expect((next[2].geometry as {coordinates: Position[]}).coordinates).toEqual([[10, -5], [10, 0], [11, 5], [10, 10], [10, 15]])
    expect(snapPosition(features, [10.0001, 3], 0.001)).toEqual({position: [10, 3], to: 'edge', featureId: 'w'})
    expect(snapPosition(features, [9.9999, 0.0001], 0.001)).toMatchObject({position: [10, 0], to: 'vertex'})
    expect(snapPosition(features, [50, 50], 0.001).to).toBe('none')
    // On the sphere a point near the middle of an edge along a parallel snaps onto the arc, poleward of the parallel.
    const arc = snapPosition([{id: 's', geometry: square(10, 10, 10)}], [15, 10], 0.2, 'sphere')
    expect(arc.to).toBe('edge')
    expect(arc.position[0]).toBeCloseTo(15, 9)
    expect(arc.position[1]).toBeCloseTo(10.0374, 4)
  })
})

describe('winding', () => {
  const signed = (ring: Position[]) => {let s = 0; for (let i = 0; i + 1 < ring.length; i++) s += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]; return Math.sign(s)}
  for (const surface of ['plane', 'sphere'] as const) for (const turn of [false, true]) test(`edits keep the winding the pack was written in (${surface}, ${turn ? 'clockwise' : 'counter-clockwise'} input)`, () => {
    const pack = gridPack()
    if (turn) for (const region of pack.regionLayers![0].regions) (region.geometry as Polygon).coordinates[0].reverse()
    const sign = signed(ringOf(pack, 'g0-0'))
    const split = splitPackRegion(pack, 'L', 'g1-1', [[15, 10], [15, 20]], {id: 'g1-1b'}, {surface, ...(surface === 'sphere' ? {snap: 0.5} : {})})
    const next = createPackSession(pack).apply(split.edit)
    for (const region of next.regionLayers![0].regions) expect(signed((region.geometry as Polygon).coordinates[0])).toBe(sign)
    const merged = createPackSession(next).apply(mergePackRegions(next, 'L', 'g0-0', 'g0-1', {surface}).edit)
    for (const region of merged.regionLayers![0].regions) expect(signed((region.geometry as Polygon).coordinates[0])).toBe(sign)
  })
})
