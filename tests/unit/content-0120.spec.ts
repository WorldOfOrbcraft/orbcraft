import {describe, expect, test} from 'bun:test'
import {
  CONTENT_PACK_FORMAT, calendarYearToBP, checkRegionTopology, coreProfile, createRegistry, dateToBP, defineWorld, dispersalFrames,
  earthTimeSystem, earthWorld, entityAttributes, extendRegistry, fictionalTimeSystem, followRelation, formatInAllCalendars, formatInterval,
  formatTime, fromDate, holdingsAt, indexEntities, interiorPoint, isCrossFrameLeg, isTypeOf, layerAt, mergeContentPacks, planarMetric,
  portalEndpoints, regionAdjacency, regionHoldersAt, relationsOf, settingProfile, snapRegionLayer, toAxis, validateContentPack, worldPackFields, yearToAxis,
} from '../../src/content/index.ts'

describe('calendars and time systems', () => {
  test('Earth is a time system whose CE calendar matches calendarYearToBP', () => {
    const ce = earthTimeSystem.calendars.find((c): c is Extract<typeof c, {kind: 'year-count'}> => c.kind === 'year-count' && c.id === 'BCE/CE')
    for (const year of [-2500, -1, 1, 1950, 2024]) expect(yearToAxis(ce!, year)).toBe(calendarYearToBP(year))
    expect(formatTime({older: 66.043e6, younger: 66.043e6, olderUncertainty: 43000, basis: 'radiometric'})).toBe('66.043 ± 0.043 Ma')
    expect(formatTime({older: 3450, younger: 3450, basis: 'historical'}, earthTimeSystem, {language: 'zh'})).toBe('公元前 1,501 年')
    expect(toAxis(earthTimeSystem.calendars.find(c => c.id === 'Ma')!, 66.043)).toBe(66043000)
  })
  test('day-precise dates are kept verbatim and placed on the axis', () => {
    const release = fromDate('2004-11-23')
    expect(release.older).toBeCloseTo(1950 - (2004 + 327 / 366), 9)
    expect(formatTime(release)).toBe('2004-11-23')
    expect(formatTime(release, earthTimeSystem, {language: 'zh'})).toBe('2004年11月23日')
    expect(formatInterval(undefined, fromDate('2024-01-01', '2024-12-31'))).toBe('2024-01-01–2024-12-31')
    expect(() => dateToBP('2023-02-29')).toThrow()
  })
  test('fictional systems carry several calendars over one axis', () => {
    const azeroth = fictionalTimeSystem('azeroth', {en: 'Azeroth'}, {id: 'portal', label: {en: 'Dark Portal'}, era: {en: 'ADP', zh: '黑暗之门后'}, eraBefore: {en: 'BDP', zh: '黑暗之门前'}, epochOffset: 0},
      [{id: 'kalimdor', kind: 'year-count', label: {en: 'Alt'}, era: {en: 'K'}, epochOffset: 10000}])
    const time = {older: yearToAxis(azeroth.calendars[0] as Parameters<typeof yearToAxis>[0], -10000), younger: yearToAxis(azeroth.calendars[0] as Parameters<typeof yearToAxis>[0], -10000), basis: 'fictional' as const, qualifier: 'approximate' as const}
    expect(formatTime(time, azeroth)).toBe('c. 10,000 BDP')
    expect(formatTime(time, azeroth, {language: 'zh'})).toBe('约黑暗之门前 10,000 年')
    expect(formatInAllCalendars(time, azeroth).map(x => x.text)).toEqual(['c. 10,000 BDP', 'c. 0 K'])
    expect(formatTime({...time, qualifier: 'before'}, azeroth)).toBe('before 10,000 BDP')
    expect(formatTime({older: 30, younger: 20, basis: 'fictional', openYounger: true}, azeroth)).toBe('30 BDP–?')
    expect(formatTime({older: 0, younger: 0, basis: 'fictional', qualifier: 'undated'}, azeroth)).toBe('undated')
    expect(formatInterval({kind: 'fictional', id: 'ic', label: {en: 'IC'}, era: {en: 'IC'}}, {older: -2522, younger: -2522, basis: 'fictional'})).toBe('2,522 IC')
  })
})

describe('registry and worlds', () => {
  test('profiles compose with inheritance and attribute schemas', () => {
    const registry = createRegistry([settingProfile])
    expect(registry.profiles).toEqual(['core', 'setting'])
    expect(isTypeOf(registry, 'fortress', 'place')).toBe(true)
    expect(isTypeOf(registry, 'character', 'person')).toBe(true)
    expect(Object.keys(entityAttributes(registry, 'settlement'))).toEqual(['elevationM', 'population'])
    const extended = extendRegistry(registry, {id: 'azeroth', label: {en: 'Azeroth'}, entityTypes: [{id: 'zone', label: {en: 'Zone'}, extends: 'region', attributes: {levelRange: {kind: 'string'}}}]})
    expect(extended.profiles).toEqual(['core', 'setting', 'azeroth'])
    expect(Object.keys(entityAttributes(extended, 'zone'))).toEqual(['elevationM', 'levelRange'])
    expect(() => createRegistry([{id: 'loop', label: {en: 'x'}, entityTypes: [{id: 'a', label: {en: 'a'}, extends: 'b'}, {id: 'b', label: {en: 'b'}, extends: 'a'}]}])).toThrow('extends itself')
  })
  test('Earth and fictional settings are instances of the same world model', () => {
    const earth = earthWorld()
    expect(earth.frames[0]).toMatchObject({id: 'earth', shape: 'sphere' as const, radiusM: 6371008.8})
    expect(earth.registry.entityTypes.has('haplogroup')).toBe(true)
    expect(earth.registry.entityTypes.has('taxon')).toBe(true)
    expect((worldPackFields(earth).timeAxis as {system: {id: string}}).system.id).toBe('earth-bp')
    const galaxy = defineWorld({id: 'stellaris', title: {en: 'Galaxy'}, profiles: [settingProfile], frames: [
      {id: 'galaxy', label: {en: 'Galaxy'}, shape: 'plane', extent: [-500, -500, 500, 500] as [number, number, number, number], unit: 'ly', nature: 'illustrative'},
      {id: 'earth-like', label: {en: 'Homeworld'}, shape: 'sphere', radiusM: 6e6, nature: 'illustrative', parent: {frame: 'galaxy', position: [10, 20] as [number, number]}},
    ]})
    expect(galaxy.primaryFrame).toBe('galaxy')
    expect(() => defineWorld({id: 'x', title: {en: 'x'}, profiles: [], frames: [{id: 'p', label: {en: 'p'}, shape: 'plane', nature: 'illustrative'}]})).toThrow('extent')
    expect(() => defineWorld({id: 'x', title: {en: 'x'}, profiles: [], frames: [{id: 's', label: {en: 's'}, shape: 'sphere', nature: 'illustrative'}]})).toThrow('radiusM')
  })
})

const entities = [
  {id: 'stormwind', ref: 'az:place:stormwind', type: 'settlement' as const, name: {en: 'Stormwind'}, claims: [], attributes: {population: 200000}},
  {id: 'elwynn', ref: 'az:place:elwynn', type: 'region' as const, name: {en: 'Elwynn'}, claims: []},
  {id: 'ek', ref: 'az:place:ek', type: 'continent' as const, name: {en: 'Eastern Kingdoms'}, claims: []},
  {id: 'varian', ref: 'az:person:varian', type: 'character' as const, name: {en: 'Varian'}, claims: []},
  {id: 'anduin', ref: 'az:person:anduin', type: 'character' as const, name: {en: 'Anduin'}, claims: []},
]
const relations = [
  {id: 'r1', type: 'located-in' as const, from: 'az:place:stormwind', to: 'az:place:elwynn', claims: []},
  {id: 'r2', type: 'located-in' as const, from: 'az:place:elwynn', to: 'az:place:ek', claims: []},
  {id: 'r3', type: 'parent-of' as const, from: 'az:person:varian', to: 'az:person:anduin', claims: []},
  {id: 'r4', type: 'allied-with' as const, from: 'az:person:varian', to: 'az:person:anduin', claims: [], time: {older: 10, younger: 5, basis: 'fictional' as const}},
]
describe('entities and relations', () => {
  const registry = createRegistry([settingProfile])
  const index = indexEntities(entities, relations)
  test('inverse and symmetric labels come from the registry', () => {
    const views = relationsOf(index, 'az:person:anduin', registry)
    expect(views.map(v => [v.type, v.label!.en, v.other])).toEqual([['child-of', 'child of', 'az:person:varian'], ['allied-with', 'allied with', 'az:person:varian']])
    expect(relationsOf(index, 'az:person:anduin', registry, {at: 20}).map(v => v.type)).toEqual(['child-of'])
    expect(followRelation(index, 'az:place:stormwind', 'located-in')).toEqual(['az:place:elwynn', 'az:place:ek'])
  })
})

const square = (x: number, y: number, s = 1) => ({type: 'Polygon' as const, coordinates: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]]})
const grid = {id: 'grid', title: {en: 'Grid'}, claims: [], regions: [
  {id: 'a', name: {en: 'A'}, geometry: square(0, 0)}, {id: 'b', name: {en: 'B'}, geometry: square(1, 0)},
  {id: 'c', name: {en: 'C'}, geometry: square(0, 1)}, {id: 'd', name: {en: 'D'}, geometry: square(1, 1)},
]}
describe('regions', () => {
  test('adjacency comes from shared edges, not shared corners', () => {
    const adj = regionAdjacency(grid)
    expect(adj.get('a')).toEqual(['b', 'c'])
    expect(adj.get('d')).toEqual(['b', 'c'])
    expect(checkRegionTopology(grid)).toEqual([])
    expect(interiorPoint(square(0, 0).coordinates)).toEqual([expect.any(Number), expect.any(Number)])
  })
  test('detects overlaps, self-intersections, containment and T-junctions', () => {
    const overlap = {...grid, regions: [...grid.regions, {id: 'e', name: {en: 'E'}, geometry: square(0.5, 0.5)}]}
    expect(checkRegionTopology(overlap).some(p => p.kind === 'overlap' && [p.region, p.other].includes('e'))).toBe(true)
    const bowtie = {...grid, regions: [{id: 'x', name: {en: 'X'}, geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [2, 2], [2, 0], [0, 2], [0, 0]]]}}]}
    expect(checkRegionTopology(bowtie).map(p => p.kind)).toContain('self-intersection')
    const inside = {...grid, regions: [{id: 'big', name: {en: 'Big'}, geometry: square(0, 0, 4)}, {id: 'small', name: {en: 'Small'}, geometry: square(1, 1)}]}
    expect(checkRegionTopology(inside).some(p => p.kind === 'overlap')).toBe(true)
    const nested = {...inside, regions: [inside.regions[0], {...inside.regions[1], parent: 'big'}]}
    expect(checkRegionTopology(nested)).toEqual([])
    const tee = {...grid, regions: [{id: 'l', name: {en: 'L'}, geometry: square(0, 0, 2)}, {id: 'r1', name: {en: 'R1'}, geometry: square(2, 0)}, {id: 'r2', name: {en: 'R2'}, geometry: square(2, 1)}]}
    expect(checkRegionTopology(tee).some(p => p.kind === 't-junction' && p.other === 'l')).toBe(true)
    const snapped = snapRegionLayer(tee, 1e-6)
    expect(checkRegionTopology(snapped)).toEqual([])
    expect(tee.regions[0].geometry.coordinates[0]).toHaveLength(5)
    expect(regionAdjacency(snapped).get('l')).toEqual(['r1', 'r2'])
  })
  test('declared adjacency is checked and holders change over time', () => {
    const declared = {...grid, adjacency: {a: ['b', 'd']}}
    const messages = checkRegionTopology(declared).map(p => p.message).join('\n')
    expect(messages).toContain('declared neighbour d shares no edge')
    expect(messages).toContain('shares an edge with c')
    const assignments = [
      {id: '1', layer: 'grid', region: 'a', holder: 'f:alliance', time: {older: 100, younger: 50, basis: 'fictional' as const}, claims: []},
      {id: '2', layer: 'grid', region: 'a', holder: 'f:horde', time: {older: 50, younger: 0, basis: 'fictional' as const}, claims: []},
    ]
    expect(regionHoldersAt(assignments, 70).get('a')!.map(a => a.holder)).toEqual(['f:alliance'])
    expect(holdingsAt(assignments, 'f:horde', 10)).toEqual(['a'])
    const layers = [{...grid, id: 'old', time: {older: 100, younger: 50, basis: 'fictional' as const}}, {...grid, id: 'now'}]
    expect(layerAt(layers, 70)!.id).toBe('old')
    expect(layerAt(layers, 10)!.id).toBe('now')
  })
})

describe('dispersal frames', () => {
  test('plane frames move in straight lines and portals cross frames', () => {
    const leg = {id: 'l', from: {kind: 'place' as const, position: [0, 0] as [number, number]}, to: {kind: 'place' as const, position: [100, 0] as [number, number]}, time: {older: 10, younger: 0, basis: 'fictional' as const}, routeStatus: 'schematic' as const, frame: {world: 'galaxy'}, claims: []}
    const portal = {id: 'p', from: {kind: 'place' as const, position: [0, 0] as [number, number], frame: 'draenor' as const}, to: {kind: 'place' as const, position: [5, 5] as [number, number], frame: 'azeroth' as const}, time: {older: 10, younger: 9, basis: 'fictional' as const}, routeStatus: 'schematic' as const, mode: 'portal' as const, frame: 'present-day' as const, claims: []}
    const d = {id: 'd', ref: 'x', title: {en: 'D'}, subject: 's', subjectKind: 'army' as const, legs: [leg, portal], claims: []}
    const frames = dispersalFrames([d], 5, {frame: 'galaxy', metric: planarMetric})
    expect(frames).toHaveLength(1)
    expect(frames[0].head[0]).toBeCloseTo(50)
    expect(frames[0].head[1]).toBeCloseTo(0)
    expect(isCrossFrameLeg(portal)).toBe(true)
    expect(portalEndpoints([d], 5).map(p => [p.from.frame, p.to.frame])).toEqual([['draenor', 'azeroth']])
  })
})

const world = defineWorld({id: 'azeroth', title: {en: 'Azeroth'}, profiles: [settingProfile], time: fictionalTimeSystem('az', {en: 'Az'}, {id: 'adp', label: {en: 'ADP'}, era: {en: 'ADP'}, epochOffset: 0}), frames: [
  {id: 'azeroth', label: {en: 'Azeroth'}, shape: 'plane', extent: [0, 0, 100, 100] as [number, number, number, number], unit: 'map', nature: 'editorial'},
]})
type TestPack = import('../../src/content/types').ContentPack
type TestWorld = TestPack & Required<Pick<TestPack, 'entities' | 'relations' | 'events'>>
const base = (): TestWorld => ({format: CONTENT_PACK_FORMAT as typeof CONTENT_PACK_FORMAT, id: 'az', version: '1', producer: 'azeroth-atlas', generatedAt: '2026-12-07', ...worldPackFields(world),
  sources: [{id: 's', title: 'Chronicle'}], claims: [{id: 'c', subject: 'x', statement: {en: 'x'}, nature: 'editorial', confidence: 'medium', links: [{sourceId: 's', relation: 'supports'}]}],
  entities: entities.map(e => ({...e, places: [{kind: 'place', position: [10, 10] as [number, number]}]})), relations, regionLayers: [grid],
  regionAssignments: [{id: 'h', layer: 'grid', region: 'a', holder: 'az:place:ek', time: {older: 10, younger: 0, basis: 'fictional'}, claims: ['c']}],
  events: [{id: 'war', ref: 'az:event:war', kind: 'war', title: {en: 'War'}, time: {older: 10, younger: 5, basis: 'fictional'}, claims: ['c'],
    participants: [{ref: 'az:person:varian', role: 'commander'}], datings: [{id: 'alt', label: {en: 'Older chronicle'}, time: {older: 12, younger: 6, basis: 'fictional'}, claims: ['c']}]}]})
describe('pack validation against a world', () => {
  test('a world-consistent pack passes', () => {
    expect(validateContentPack(base(), {world})).toEqual([])
  })
  test('reports vocabulary, attribute, frame and region problems', () => {
    const pack = base()
    pack.entities[0] = {...pack.entities[0], type: 'spaceship', attributes: {population: 'many'}}
    pack.entities[1] = {...pack.entities[1], type: 'settlement', attributes: {population: -1}, places: [{kind: 'place', position: [500, 10] as [number, number], frame: 'nowhere'}]}
    pack.entities[2] = {...pack.entities[2], places: [{kind: 'place', position: [500, 10] as [number, number]}]}
    pack.relations = [...relations, {id: 'bad', type: 'parent-of', from: 'az:place:ek', to: 'az:person:anduin', claims: []}, {id: 'odd', type: 'befriends', from: 'a', to: 'b', claims: []}]
    pack.events[0] = {...pack.events[0], kind: 'tea-party', participants: [{ref: 'x', role: 'host'}], measures: [{metric: 'x', scope: {en: 's'}, value: 1, unit: '%', claimId: 'c'}]}
    pack.regionAssignments = [{...pack.regionAssignments![0], region: 'zz'}]
    pack.regionLayers = [{...grid, regions: [...grid.regions, {id: 'e', name: {en: 'E'}, geometry: square(0.5, 0.5)}]}]
    const text = validateContentPack(pack, {world}).map(p => `${p.path}: ${p.message}`).join('\n')
    for (const expected of ['unknown entity type spaceship', 'attribute population is not defined for spaceship', 'population is out of range', 'unknown frame nowhere',
      'position lies outside frame azeroth', 'from az:place:ek is a continent, expected person', 'unknown relation type befriends', 'unknown event kind tea-party', 'unknown role host',
      'unknown region zz', 'overlap']) expect(text).toContain(expected)
  })
  test('open registries accept new vocabulary; verbatim dates must match the axis', () => {
    const open = defineWorld({id: 'azeroth', title: {en: 'A'}, profiles: [coreProfile], open: true, frames: world.frames})
    const pack = base()
    pack.events[0] = {...pack.events[0], kind: 'tea-party'}
    expect(validateContentPack(pack, {world: open}).filter(p => p.message.includes('tea-party'))).toEqual([])
    const earthPack = {...base(), ...worldPackFields(earthWorld()), entities: [], relations: [], regionLayers: [], regionAssignments: [],
      events: [{id: 'rel', ref: 'r', kind: 'release' as const, title: {en: 'R'}, time: {...fromDate('2004-11-23'), dates: {older: '2004-11-24', younger: '2004-11-23'}}, claims: ['c']}]}
    expect(validateContentPack(earthPack).map(p => p.message).join()).toContain('dates.older 2004-11-24 does not match')
  })
  test('merging keys entities by ref and refuses mixed worlds', () => {
    const a = base(), b = {...base(), id: 'b', world: 'other'}
    b.entities = [{...a.entities[0], name: {en: 'Stormwind City'}}]
    const {pack, conflicts} = mergeContentPacks('m', [a, b])
    expect(pack.entities!.find(e => e.ref === 'az:place:stormwind')!.name.en).toBe('Stormwind')
    expect(conflicts.join()).toContain('entities/az:place:stormwind')
    expect(conflicts.join()).toContain('different worlds')
  })
})
