import {describe, expect, test} from 'bun:test'
import {
  CONTENT_PACK_FORMAT, auditContentPack, coreProfile, createRegistry, fillContentOutline, outlineContentPack, splitContentPack, validateContentPack,
} from '../../src/content/index.ts'
import {nestedLayout, nestingTree, sectionLayout} from '../../src/content/frames.ts'
import {
  PLACEMENT_DESCRIPTIONS, formatRelativeSpan, formatSourcePointer, modelProblems, modelProfile, modelRules, placeGroups, placeStacks,
  placementDescription, relativeBounds, resolveRelativeTimes, sourcePointers, placeGeometryProblem,
} from '../../src/content/model.ts'
import {PLACE_DESCRIBERS, bearingOf, lineAnchor, placeDescribed, placedRef} from '../../src/content/placing.ts'
import {EVIDENCE_MANIFEST_FORMAT, createEvidenceLoader, evidenceBucket, evidenceChunkOf, splitEvidence} from '../../src/content/evidenceChunks.ts'
import {placeAll, syntheticWorld, toDescribed} from './rune-world-placing.ts'

const square = (x: number, y: number, s = 1) => ({type: 'Polygon' as const, coordinates: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]]})
type Pack = import('../../src/content/types').ContentPack
type Entity = import('../../src/content/types').ContentEntity
type PackFixture = Pack & {entities: Entity[]; frames: NonNullable<Pack['frames']>}
const pack = (extra = {}): PackFixture => ({
  format: CONTENT_PACK_FORMAT as typeof CONTENT_PACK_FORMAT, id: 'w', version: '1', producer: 'w', generatedAt: '2026-12-11T00:00:00Z',
  frames: [{id: 'surface', label: {en: 'Surface'}, shape: 'plane', extent: [0, 0, 10, 10] as [number, number, number, number], unit: 'league', nature: 'editorial'}],
  sources: [{id: 'guide', title: 'Guide'}, {id: 'wiki', title: 'Universe'}, {id: 'unused', title: 'Unused'}],
  claims: [
    {id: 'c1', subject: 'w:place:a', statement: {en: 'A.'}, nature: 'editorial', confidence: 'medium', links: [{sourceId: 'guide', relation: 'supports', locator: {kind: 'book', chapter: '3', page: '41'}}]},
    {id: 'n1', subject: 'w:place:a', statement: {en: 'Named A.'}, nature: 'editorial', confidence: 'medium', links: [{sourceId: 'guide', relation: 'supports', locator: {kind: 'book', page: '7'}}]},
  ],
  entities: [
    {id: 'a', ref: 'w:place:a', type: 'place', name: {en: 'A'}, claims: ['c1'], names: [{text: 'A', language: 'en', standing: 'original', claims: ['n1']}],
      places: [{kind: 'place', position: [2, 2] as [number, number], frame: 'surface'}]},
    {id: 'b', ref: 'w:place:b', type: 'place', name: {en: 'B'}, claims: [], cites: [{source: 'wiki', locator: {kind: 'page', title: 'B'}}],
      names: [{text: 'B', language: 'en', standing: 'original', claims: [], cites: [{source: 'wiki', locator: {kind: 'page', title: 'B', anchor: 'name'}}]}],
      places: [{kind: 'place', position: [3, 3] as [number, number], frame: 'surface'}]},
  ],
  ...extra,
})

describe('#139 #131 source pointers', () => {
  test('cites on entities and names are checked, count as source use and travel with outlines and chunks', () => {
    const p = pack()
    expect(modelProblems(p)).toEqual([])
    const bad = pack()
    bad.entities[1].cites = [{source: 'nope', locator: {kind: 'page'}}]
    expect(modelProblems(bad).map(x => x.message)).toEqual(['unknown source nope', 'page locator needs title'])
    const audit = auditContentPack(p)
    const unused = audit.issues.filter(i => i.code === 'unused-source').map(i => i.path)
    expect(unused).toEqual(['sources/unused'])
    // The outline keeps own cites and the sources they point at.
    const outline = outlineContentPack(p)
    expect(outline.entities![1].cites).toEqual(p.entities[1].cites)
    expect(outline.entities![1].names![0].cites).toEqual(p.entities[1].names![0].cites)
    expect(outline.sources.map(s => s.id)).toEqual(['wiki'])
    expect(outline.claims).toEqual([])
    expect(modelProblems(outline)).toEqual([])
    // A split chunk carries the cited source.
    const chunks = splitContentPack(p, {chunkOf: ({kind, id}) => kind === 'entity' ? id : null})
    expect(chunks.get('b')!.sources.map(s => s.id)).toEqual(['wiki'])
  })
  test('outline {locators} keeps the located links of the dropped claims as cites (#131)', () => {
    const p = pack()
    const outline = outlineContentPack(p, {locators: true})
    expect(outline.entities![0].cites).toEqual([{source: 'guide', locator: {kind: 'book', chapter: '3', page: '41'}}])
    expect(outline.entities![0].names![0].cites).toEqual([{source: 'guide', locator: {kind: 'book', page: '7'}}])
    expect(outline.sources.map(s => s.id)).toEqual(['guide', 'wiki'])
    expect(p.entities[0].cites).toBeUndefined() // input untouched
    // Filling with the whole pack gives the full items back.
    const filled = fillContentOutline(outline, [p])
    expect(filled.outlined).toBe(0)
    expect(filled.pack.entities![0].cites).toBeUndefined()
  })
  test('a pack without cites outlines as before, to the byte', () => {
    const p = pack()
    delete p.entities[1].cites; delete p.entities[1].names![0].cites
    const before = JSON.stringify(outlineContentPack(p))
    expect(before.includes('cites')).toBe(false)
    expect(JSON.parse(before).sources).toEqual([])
  })
  test('sourcePointers and formatSourcePointer', () => {
    const p = pack()
    const found = sourcePointers(p.entities[0], p.claims)
    expect(found.map(f => [f.from, f.claim])).toEqual([['claim', 'c1'], ['claim', 'n1']])
    expect(sourcePointers(p.entities[1]).map(f => f.from)).toEqual(['entity', 'name'])
    expect(formatSourcePointer(found[0], {sources: p.sources})).toBe('Guide, ch. 3, p. 41')
    expect(formatSourcePointer(found[0], {sources: new Map(p.sources.map(s => [s.id, s])), language: 'zh'})).toBe('Guide，第3章，第41页')
    expect(formatSourcePointer({source: 'x'})).toBe('x')
  })
})

describe('#119 evidence chunks', () => {
  const big = () => {
    const p = pack()
    for (let i = 0; i < 1000; i++) p.claims.push({id: `name:w:place:${i}:en`, subject: `w:place:${i % 50}`, statement: {en: 'x'}, nature: 'editorial', confidence: 'medium', links: [{sourceId: i % 2 ? 'guide' : 'wiki', relation: 'supports'}]})
    return p
  }
  test('hash scheme: every claim in one chunk, found without an index', async () => {
    const p = big()
    const {chunks, manifest} = await splitEvidence(p, {targetClaims: 100, subjects: true})
    expect(manifest.format).toBe(EVIDENCE_MANIFEST_FORMAT)
    expect(manifest.scheme).toBe('hash')
    expect(manifest.buckets).toBe(11)
    expect(manifest.claims).toBeUndefined()
    const all = [...chunks.values()].flatMap(c => c.claims.map(x => x.id))
    expect(all.length).toBe(p.claims.length)
    expect(new Set(all).size).toBe(p.claims.length)
    for (const claim of p.claims) expect(chunks.get(evidenceChunkOf(manifest, claim.id)!.id)!.claims.some(c => c.id === claim.id)).toBe(true)
    for (const chunk of chunks.values()) expect(validateContentPack(chunk, {topology: false})).toEqual([])
    expect(evidenceBucket('name:w:place:1:en', 11)).toBe(evidenceBucket('name:w:place:1:en', 11))
    let fetched = 0
    const loader = createEvidenceLoader(manifest, async entry => {fetched++; return chunks.get(entry.id)!})
    const [a, b] = await Promise.all([loader.claims(['c1', 'n1', 'missing']), loader.claims(['c1'])])
    expect(a.claims.map(c => c.id)).toEqual(['c1', 'n1'])
    expect(a.missing).toEqual(['missing'])
    expect(a.sources.map(s => s.id)).toEqual(['guide'])
    expect(b.claims.length).toBe(1)
    const before = fetched
    const about = await loader.about('w:place:a')
    expect(about.claims.map(c => c.id).sort()).toEqual(['c1', 'n1'])
    const zero = await loader.about('w:place:0')
    expect(zero.claims.map(c => c.id).sort()).toEqual(Array.from({length: 20}, (_, k) => `name:w:place:${k * 50}:en`).sort())
    expect(fetched).toBeGreaterThanOrEqual(before)
    // Evidence chunks fill an outline like any chunk.
    const filled = fillContentOutline(outlineContentPack(p), [...chunks.values()])
    expect(filled.pack.claims.length).toBe(p.claims.length)
    expect(filled.conflicts).toEqual([])
  })
  test('custom grouping writes an index; a failed fetch is retried', async () => {
    const p = big()
    const {chunks, manifest} = await splitEvidence(p, {chunkOf: c => c.subject.split(':')[2].length > 1 ? 'two' : 'one'})
    expect(manifest.scheme).toBe('index')
    expect([...chunks.keys()]).toEqual(['one', 'two'])
    expect(evidenceChunkOf(manifest, 'c1')!.id).toBe('one')
    let fail = true
    const loader = createEvidenceLoader(manifest, async entry => {if (fail) {fail = false; throw Error('offline')} return chunks.get(entry.id)!})
    await expect(loader.claims(['c1'])).rejects.toThrow('offline')
    expect((await loader.claims(['c1'])).claims.length).toBe(1)
    await expect(loader.about('w:place:a')).rejects.toThrow('subject index')
  })
})

describe('#135 placing from descriptions', () => {
  const regions = [{id: 'west', name: {en: 'West', zh: '西境'}, geometry: square(0, 0, 100)}, {id: 'east', name: {en: 'East'}, geometry: square(100, 0, 100)}]
  test('built-in kinds on a plane, with placements whose notes trace the description', () => {
    const {places, problems} = placeDescribed([
      {id: 'cap', region: 'west', where: {kind: 'centre'}, claims: ['c1']},
      {id: 'n', region: 'west', where: {kind: 'tenths', across: 2, up: 9}},
      {id: 'ne', region: 'west', where: {kind: 'beside', of: 'cap', bearing: 'ne', distanceM: 10000}},
      {id: 'mid', where: {kind: 'between', a: 'cap', b: 'n', t: 0.25}},
      {id: 'under', where: {kind: 'stacked', on: 'cap', level: -1}},
      {id: 'given', where: {kind: 'at', position: [150, 50] as [number, number]}},
      {id: 'deg', region: 'east', where: {kind: 'beside', of: 'given', bearing: 90, distanceM: 5000}},
    ], {regions, frame: {shape: 'plane', unitM: 1000}})
    expect(problems).toEqual([])
    expect(places.get('cap')!.position).toEqual([50, 50])
    expect(places.get('n')!.position).toEqual([20, 90])
    expect(places.get('ne')!.position[0]).toBeCloseTo(50 + 10 * Math.SQRT1_2, 12)
    expect(places.get('mid')!.position).toEqual([42.5, 60])
    expect(places.get('under')).toMatchObject({position: [50, 50] as [number, number], level: -1})
    expect(places.get('given')!.placement.basis).toBe('stated')
    expect(places.get('deg')!.position[0]).toBeCloseTo(155, 9)
    expect(places.get('cap')!.placement).toEqual({basis: 'inferred', note: {en: 'in the middle of West (its label point)', zh: '西境中部（区域标注点）'}, claims: ['c1']})
    expect(places.get('ne')!.placement.note).toEqual({en: 'about 10 km north-east of cap', zh: 'cap东北约10公里'})
    expect(placedRef(places.get('under')!, {frame: 'surface', ref: 'w:place:u'})).toEqual({kind: 'place', position: [50, 50] as [number, number], placement: places.get('under')!.placement, frame: 'surface', ref: 'w:place:u', level: {index: -1}})
  })
  test('pull-in, problems instead of throws, separation, custom describers', () => {
    const {places, problems} = placeDescribed([
      {id: 'a', region: 'west', where: {kind: 'tenths', across: 5, up: 5}},
      {id: 'out', region: 'west', where: {kind: 'beside', of: 'a', bearing: 'e', distanceM: 80000}},
      {id: 'same', region: 'west', where: {kind: 'tenths', across: 5, up: 5}},
      {id: 'cyc1', where: {kind: 'beside', of: 'cyc2', bearing: 'n', distanceM: 1}},
      {id: 'cyc2', where: {kind: 'beside', of: 'cyc1', bearing: 'n', distanceM: 1}},
      {id: 'noreg', region: 'nowhere', where: {kind: 'centre'}},
      {id: 'odd', where: {kind: 'coast'}},
      {id: 'dep', where: {kind: 'stacked', on: 'noreg'}},
      {id: 'corner', region: 'west', where: {kind: 'corner', which: 'ne'}},
    ], {regions, frame: {shape: 'plane', unitM: 1000}, minSeparationM: 500, describers: {
      corner: {resolve: (w, c) => {const e = c.extent(); return {position: [e[2] - 1, e[3] - 1]}}, describe: (w, language, name, region) => language === 'zh' ? `${name(region!)}东北角` : `the north-east corner of ${name(region!)}`},
    }})
    expect(places.get('out')!.pulledIn).toBe(true)
    expect(places.get('out')!.position[0]).toBeLessThan(100)
    expect(places.get('corner')).toMatchObject({position: [99, 99] as [number, number], placement: {note: {en: 'the north-east corner of West', zh: '西境东北角'}}})
    const byId = Object.fromEntries(problems.map(p => [p.id, p.message]))
    expect(byId.cyc1).toContain('described through itself')
    expect(byId.noreg).toBe('no region nowhere')
    expect(byId.odd).toBe('unknown description kind coast')
    expect(byId.dep).toContain('through noreg')
    expect(byId.same).toContain('fall on one spot')
    expect(places.has('a')).toBe(true)
    const strict = placeDescribed([{id: 'x', region: 'west', where: {kind: 'beside', of: 'y', bearing: 'e', distanceM: 1e6}}, {id: 'y', region: 'west', where: {kind: 'centre'}}],
      {regions, frame: {shape: 'plane', unitM: 1000}, pullIn: false})
    expect(strict.problems.map(p => p.message)).toEqual(['does not come out inside west'])
    expect(() => placeDescribed([], {regions, frame: {shape: 'plane', unitM: 0}})).toThrow(RangeError)
  })
  test('sphere frames: great-circle distance and bearing, metres, explicit radius', () => {
    const R = 6371008.8
    const sphere = [{id: 'band', name: {en: 'Band'}, geometry: square(-10, -10, 20)}]
    const {places, problems} = placeDescribed([
      {id: 'o', region: 'band', where: {kind: 'tenths', across: 5, up: 5}},
      {id: 'n', region: 'band', where: {kind: 'beside', of: 'o', bearing: 'n', distanceM: 2 * Math.PI * R / 360}},
      {id: 'e', where: {kind: 'between', a: 'o', b: 'n', t: 0.5}},
    ], {regions: {id: 'l', title: {en: 'L'}, regions: sphere, claims: []}, frame: {shape: 'sphere', radiusM: R}, minSeparationM: 1})
    expect(problems).toEqual([])
    expect(places.get('n')!.position[0]).toBeCloseTo(0, 9)
    expect(places.get('n')!.position[1]).toBeCloseTo(1, 9)
    expect(places.get('e')!.position[1]).toBeCloseTo(0.5, 9)
    expect(bearingOf('ese')).toBe(112.5)
    expect(Number.isNaN(Reflect.apply(bearingOf, undefined, ['up']))).toBe(true)
    expect(Object.keys(PLACE_DESCRIBERS).sort()).toEqual(['at', 'beside', 'between', 'centre', 'stacked', 'tenths', 'toward'])
  })
  test('the same points as rune-world-atlas scripts/placing.ts', () => {
    const {regions, places: described, unitKm} = syntheticWorld(6, 20)
    const theirs = placeAll(described, regions, unitKm)
    const ours = placeDescribed(toDescribed(described), {regions, frame: {shape: 'plane', unitM: unitKm * 1000}, round: 2})
    expect(ours.problems).toEqual([])
    let pulled = 0
    for (const [id, t] of theirs) {
      const o = ours.places.get(id)
      expect(o!.position).toEqual(t.position)
      expect(o!.pulledIn).toBe(t.pulledIn)
      expect(o!.level).toBe(t.level)
      if (t.pulledIn) pulled++
    }
    expect(pulled).toBeGreaterThan(10)
  })
  test('lineAnchor', () => {
    expect(lineAnchor([[0, 0], [10, 0], [10, 10]])).toEqual([10, 0])
    expect(lineAnchor([[[0, 0], [1, 0]], [[0, 5], [4, 5]]])).toEqual([2, 5])
  })
})

describe('#141 place shapes', () => {
  test('a line place with one placement; shapes are checked', () => {
    const p = pack()
    const line = [[1, 1], [4, 1], [4, 6]]
    p.entities.push({id: 'r', ref: 'w:range:r', type: 'range', name: {en: 'Range'}, claims: ['c1'],
      places: [{kind: 'place', position: lineAnchor(line), frame: 'surface', geometry: {type: 'LineString', coordinates: line}, placement: {basis: 'inferred', claims: ['c1']}}]})
    expect(modelProblems(p)).toEqual([])
    expect(validateContentPack(p, {topology: false, registry: createRegistry([coreProfile, modelProfile], {open: true})})).toEqual([])
    p.entities[2].places![0].geometry = {type: 'LineString', coordinates: [[1, 1]]}
    expect(modelProblems(p).map(x => x.path)).toEqual(['entities/w:range:r/places/0/geometry'])
    expect(placeGeometryProblem({type: 'Point' as const, coordinates: [0, 0]})).toContain('not Point')
    expect(placeGeometryProblem({type: 'Polygon' as const, coordinates: [[[0, 0], [1, 0], [0, 1], [0, 0]]]})).toBeUndefined()
    expect(placeGeometryProblem({type: 'MultiLineString' as const, coordinates: [[[0, 0], [1, NaN]]]})).toContain('MultiLineString')
  })
})

describe('#137 placeGroups, #129 placement descriptions', () => {
  const entities = [
    {id: 'a', ref: 'a', type: 'city' as const, name: {en: 'A'}, claims: [], places: [{kind: 'place' as const, position: [1, 1] as [number, number], level: {index: 1}}]},
    {id: 'b', ref: 'b', type: 'city' as const, name: {en: 'B'}, claims: [], places: [{kind: 'place' as const, position: [1, 1] as [number, number], level: {index: -1}}, {kind: 'place' as const, position: [5, 5] as [number, number]}]},
    {id: 'c', ref: 'c', type: 'city' as const, name: {en: 'C'}, claims: [], places: [{kind: 'place' as const, position: [9, 9] as [number, number], frame: 'other' as const}]},
  ]
  test('every place grouped, singletons included, stacks sorted by level', () => {
    const groups = placeGroups(entities)
    expect(groups.map(g => g.places.map(p => `${p.entity.id}${p.index}`))).toEqual([['b0', 'a0'], ['b1'], ['c0']])
    expect(placeStacks(entities).map(g => g.places.map(p => p.entity.id))).toEqual([['b', 'a']])
    expect(placeGroups(entities, {filter: place => place.frame === undefined}).length).toBe(2)
  })
  test('descriptions: built-in, from a profile, and absent', () => {
    expect(placementDescription('inferred')).toBe(PLACEMENT_DESCRIPTIONS.inferred.en)
    expect(placementDescription('schematic', 'zh')).toBe('只表示相对关系，距离与形状不按比例。')
    const registry = createRegistry([coreProfile, {id: 'x', label: {en: 'x'}, placementBases: [{id: 'traced', label: {en: 'Traced'}, nature: 'editorial', rank: 2, description: {en: 'Traced from the game map.', zh: '描自游戏地图。'}}]}])
    expect(placementDescription('traced', 'zh', registry)).toBe('描自游戏地图。')
    expect(placementDescription('nothing')).toBeUndefined()
    for (const id of ['measured', 'stated', 'inferred', 'schematic', 'unverified']) expect(PLACEMENT_DESCRIPTIONS[id].zh).toBeTruthy()
  })
})

describe('#153 two-ended relative spans', () => {
  const timed = (): Pack & {entities: (Entity & {time: import('../../src/content/types').AgeInterval})[]} => ({
    format: CONTENT_PACK_FORMAT as typeof CONTENT_PACK_FORMAT, id: 't', version: '1', producer: 't', generatedAt: '2026-12-11T00:00:00Z', sources: [], claims: [],
    events: [
      {id: 'cat', ref: 't:event:cat', kind: 'event', title: {en: 'Cataclysm'}, time: {older: 3000, younger: 3000, basis: 'fictional'}, claims: []},
      {id: 'fall', ref: 't:event:fall', kind: 'event', title: {en: 'Fall'}, time: {older: 0, younger: 0, basis: 'fictional', relative: {anchor: 't:event:cat', direction: 'after', amount: 2000, approx: 'about', tolerance: 100}}, claims: []},
    ],
    entities: [{id: 'age', ref: 't:age:a', type: 'age', name: {en: 'Age'}, claims: [], time: {older: 0, younger: 0, basis: 'fictional',
      relativeOlder: {anchor: 't:event:cat', direction: 'after', amount: 500, approx: 'exact'},
      relativeYounger: {anchor: 't:event:fall', direction: 'before', amount: 100, approx: 'about', tolerance: 10}}}],
  })
  test('each end from its own anchor, resolved in dependency order and checked', () => {
    const p = timed()
    expect(modelProblems(p).map(x => x.message)).toEqual(['the bounds differ from those of the relative statement: resolve them again (resolveRelativeTimes)', 'the bounds differ from those of the relative statement: resolve them again (resolveRelativeTimes)'])
    const {pack: r, changed, problems} = resolveRelativeTimes(p)
    expect(problems).toEqual([])
    expect(changed).toEqual(['events/fall/time', 'entities/t:age:a/time'])
    expect(r.events![1].time).toMatchObject({older: 1100, younger: 900})
    // older end: 500 after the Cataclysm (2500); younger end: about 100 before the Fall (its younger reading, 900 + 90).
    expect(r.entities![0].time).toMatchObject({older: 2500, younger: 990})
    expect(modelProblems(r)).toEqual([])
    expect(p.entities[0].time.older).toBe(0) // input untouched
    const re = structuredClone(r)
    re.events![0].time = {older: 3500, younger: 3500, basis: 'fictional'}
    const again = resolveRelativeTimes(re).pack
    expect(again.entities![0].time).toMatchObject({older: 3000, younger: 1490})
    expect(auditContentPack(r, {rules: modelRules}).totals.relativeTimes).toBe(2)
  })
  test('crossing ends, both forms together, one end only, open ends', () => {
    const p = timed()
    p.entities[0].time.relativeYounger = {anchor: {value: 2900}, direction: 'before', amount: 10, approx: 'exact'}
    expect(resolveRelativeTimes(p).problems.map(x => x.message)).toEqual(['the relative ends cross: the older end comes after the younger one'])
    const both = timed()
    both.entities[0].time.relative = {anchor: {value: 0}, direction: 'before', amount: 1, approx: 'exact'}
    expect(modelProblems(both).some(x => x.message.startsWith('relative states the whole interval'))).toBe(true)
    const one = {older: 5, younger: 1, basis: 'fictional' as const, openYounger: true, relativeOlder: {anchor: {value: 0}, direction: 'before' as const, amount: 10, approx: 'more-than' as const}}
    expect(relativeBounds(one, r => typeof r.anchor === 'string' ? undefined : {older: r.anchor.value, younger: r.anchor.value})).toEqual({older: 10, younger: 1, openOlder: true, openYounger: true})
  })
  test('formatRelativeSpan', () => {
    const t = timed().entities[0].time
    expect(formatRelativeSpan(t, {anchors: {older: 'the Cataclysm', younger: 'the Fall'}})).toBe('500 years after the Cataclysm – about 100 years before the Fall')
    expect(formatRelativeSpan(t, {language: 'zh', anchors: {older: '大灾变', younger: '陷落'}})).toBe('大灾变之后500年至陷落之前约100年')
    expect(formatRelativeSpan({relativeOlder: t.relativeOlder}, {fallback: () => 'now'})).toBe('500 years later – now')
  })
})

describe('#144 #115 nested layout', () => {
  const tree = () => nestingTree([
    {id: 'cosmos'}, {id: 'world', within: 'cosmos'}, {id: 'sky', within: 'world', relation: 'above'}, {id: 'stars', within: 'world', relation: 'above'},
    {id: 'under', within: 'world', relation: 'below'}, {id: 'city', within: 'world', relation: 'inside'}, {id: 'sea', within: 'world'},
  ], n => n.id, n => n.within)
  test('pixel paddings passed as shares throw; {abs} is in size units', () => {
    expect(() => nestedLayout(tree(), {size: [400, 300], padding: 8})).toThrow(/pass \{abs: 8\}/)
    expect(() => nestedLayout(tree(), {size: [400, 300], header: 20})).toThrow(RangeError)
    expect(() => nestedLayout(tree(), {padding: 0.3, header: 0.4})).toThrow(/no room/)
    expect(() => nestedLayout(tree(), {padding: {abs: -1}})).toThrow(RangeError)
    const cells = nestedLayout(tree(), {size: [400, 300], padding: {abs: 8}, header: {abs: 20}})
    const root = cells[0], child = cells[1]
    expect(child.x! - root.x!).toBe(8)
    expect(child.y! - root.y!).toBe(28)
    expect(child.width).toBeGreaterThan(0)
    // Rings ignore padding; the default boxes are unchanged.
    expect(nestedLayout(tree(), {layout: 'rings', padding: 8}).length).toBe(7)
    expect(nestedLayout(tree(), {padding: 0.02, header: 0.06})).toEqual(nestedLayout(tree()))
  })
  test('stack: above and below as bands in order, the rest inside', () => {
    const cells = sectionLayout(tree(), {size: [300, 600], padding: {abs: 0}, header: {abs: 0}, side: n => n.item.relation})
    const at = Object.fromEntries(cells.map(c => [c.node.id, c]))
    expect(cells.map(c => c.node.id)).toEqual(['cosmos', 'stars', 'sky', 'world', 'city', 'sea', 'under'])
    // In the cosmos' inner box, top to bottom: the stars (second above, farthest), the sky, the world, the underworld.
    expect(at.stars.y).toBeLessThan(at.sky.y!)
    expect(at.sky.y! + at.sky.height!).toBeCloseTo(at.world.y!, 9)
    expect(at.world.y! + at.world.height!).toBeCloseTo(at.under.y!, 9)
    expect(at.sky.side).toBe('above')
    expect(at.under.side).toBe('below')
    expect(at.city.side).toBe('inside')
    expect(at.city.y).toBeGreaterThanOrEqual(at.world.y!)
    expect(at.city.y! + at.city.height!).toBeLessThanOrEqual(at.world.y! + at.world.height! + 1e-9)
    expect(at.city.x! + at.city.width!).toBeCloseTo(at.sea.x!, 9)
    // Every band spans the column; heights add up to the root's inner box.
    const column = ['stars', 'sky', 'world', 'under'].map(id => at[id])
    expect(column.reduce((s, c) => s + c.height!, 0)).toBeCloseTo(600, 9)
    for (const c of column) expect(c.width).toBe(300)
  })
  test('stack reads realm relations by default (realmTree items)', () => {
    const roots = nestingTree([
      {ref: 'w', realm: {}}, {ref: 'sky', realm: {within: 'w', relation: 'above'}}, {ref: 'hell', realm: {within: 'w', relation: 'below'}},
    ], e => e.ref, e => e.realm.within)
    const cells = sectionLayout(roots, {size: [100, 300]})
    expect(() => sectionLayout(roots, {padding: 4})).toThrow(/abs: 4/)
    expect(cells.map(c => [c.node.id, c.y])).toEqual([['sky', 0], ['w', 100], ['hell', 200]])
  })
})

describe('React: PlacementLegend descriptions, NestingDiagram cells', async () => {
  const {createElement: h} = await import('react')
  const {renderToStaticMarkup} = await import('react-dom/server')
  const {PlacementLegend, NestingDiagram} = await import('../../src/react/model/index.ts')
  test('describe prop shows placementDescription after each basis', () => {
    const html = renderToStaticMarkup(h(PlacementLegend, {bases: ['inferred', 'unverified'], language: 'zh', describe: b => placementDescription(b.id, 'zh')}))
    expect(html).toContain('oc-placement-description')
    expect(html).toContain(PLACEMENT_DESCRIPTIONS.inferred.zh!)
    expect(renderToStaticMarkup(h(PlacementLegend, {bases: ['inferred']}))).not.toContain('oc-placement-description')
  })
  test('cells from sectionLayout draw as boxes', () => {
    const roots = nestingTree([{id: 'w', name: {en: 'World'}}, {id: 'sky', name: {en: 'Sky'}, within: 'w', realm: {relation: 'above'}}], n => n.id, n => n.within)
    const cells = sectionLayout(roots, {size: [200, 100]})
    const html = renderToStaticMarkup(h(NestingDiagram, {roots, cells, width: 200, height: 100, title: 'Section'}))
    expect(html).toContain('Sky')
    expect((html.match(/<rect/g) ?? []).length).toBe(2)
  })
})
