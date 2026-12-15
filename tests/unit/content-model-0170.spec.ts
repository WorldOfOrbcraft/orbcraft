import {describe, expect, test} from 'bun:test'
import {
  CONTENT_PACK_FORMAT, auditContentPack, coreProfile, createRegistry, defineWorld, eraAt, extendRegistry,
  fillContentOutline, formatTime, frameDistanceM, mergeContentPacks, outlineContentPack, searchDocumentsOf,
  splitContentPack, toAxis, validateContentPack, entityTimeIndex,
} from '../../src/content/index.ts'
import {frameTree, nestedLayout, nestingTree} from '../../src/content/frames.ts'
import {
  PLACEMENT_BASES, LOCATOR_KINDS, eraInterval, checkOrdinalCalendar, nameRecordsFrom, relativeInterval, MODEL_PROFILE, modelProblems, modelProfile, modelRules, textPolicyProblems, comparePlacements, formatLocator, formatRelativeTime, placeStacks, placementLabel, realmTree, regionPlacement, resolveRelativeTimes,
} from '../../src/content/model.ts'

const square = (x: number, y: number, s = 1) => ({type: 'Polygon' as const, coordinates: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]]})
const frames = [
  {id: 'surface', label: {en: 'Surface'}, shape: 'plane' as const, extent: [0, 0, 10, 10] as [number, number, number, number], unit: 'league' as const, nature: 'editorial' as const},
  {id: 'earth', label: {en: 'Earth'}, shape: 'sphere' as const, radiusM: 6371008.8, nature: 'measured' as const},
  {id: 'cosmos', label: {en: 'Cosmos'}, shape: 'schematic' as const, extent: [-1, -1, 1, 1] as [number, number, number, number], nature: 'illustrative' as const},
]
type Pack = import('../../src/content/types').ContentPack
type Fixture = Pack & Required<Pick<Pack, 'frames' | 'regionLayers' | 'entities'>>
const base = (): Fixture => ({
  format: CONTENT_PACK_FORMAT as typeof CONTENT_PACK_FORMAT, id: 'w', version: '1', producer: 'w', generatedAt: '2026-12-11T00:00:00Z', frames: structuredClone(frames),
  sources: [{id: 'guide', title: 'Guide'}, {id: 'game', title: 'The game'}],
  claims: [
    {id: 'c1', subject: 'w:place:a', statement: {en: 'A is named in the guide.'}, nature: 'editorial', confidence: 'medium', links: [{sourceId: 'guide', relation: 'supports', locator: {kind: 'book', chapter: '3', page: '41', checked: true}}]},
    {id: 'c2', subject: 'w:place:b', statement: {en: 'B is in the game.'}, nature: 'editorial', confidence: 'medium', links: [{sourceId: 'game', relation: 'supports', locator: {kind: 'game', area: 'Mondstadt', text: {en: 'world map', zh: '世界地图'}}}]},
  ],
  entities: [
    {id: 'a', ref: 'w:place:a', type: 'place', name: {en: 'A', zh: '甲'}, claims: ['c1'], places: [{kind: 'place', position: [2, 2] as [number, number], frame: 'surface', placement: {basis: 'stated', claims: ['c1'], note: {en: 'from the chapter map'}}}]},
    {id: 'b', ref: 'w:place:b', type: 'place', name: {en: 'B', zh: '乙'}, claims: ['c2'], places: [{kind: 'place', position: [2, 2] as [number, number], frame: 'surface', level: {index: -1, label: {en: 'Undercity'}}, placement: {basis: 'unverified'}}]},
  ],
  regionLayers: [{id: 'land', title: {en: 'Land'}, frame: 'surface', placement: {basis: 'inferred'}, claims: ['c1'], regions: [
    {id: 'r1', name: {en: 'West'}, geometry: square(0, 0, 5)}, {id: 'r2', name: {en: 'East'}, geometry: square(5, 0, 5), placement: {basis: 'schematic'}},
  ]}],
})
const model = createRegistry([coreProfile, modelProfile])
const problems = (pack: import('../../src/content/types').ContentPack) => validateContentPack(pack, {registry: model, topology: false}).map(p => `${p.path}: ${p.message}`)
const audit = (pack: import('../../src/content/types').ContentPack, options = {}) => auditContentPack(pack, {registry: model, ...options})

describe('placement', () => {
  test('placements validate, and each broken one is reported', () => {
    expect(problems(base())).toEqual([])
    const p = base()
    p.entities[0].places![0].placement = {basis: 'guessed'}
    p.entities[1].places![0].placement = {basis: 'measured'}
    p.regionLayers[0].placement!.claims = ['nope']
    p.entities.push({id: 'c', ref: 'w:realm:c', type: 'place', name: {en: 'C'}, claims: [], places: [{kind: 'place', position: [0.5, 0.5] as [number, number], frame: 'cosmos', placement: {basis: 'stated'}}]})
    expect(problems(p)).toEqual([
      'entities/w:place:a/places/0/placement: unknown placement basis guessed',
      'entities/w:place:b/places/0/placement: a measured placement needs a measured frame; surface is editorial',
      'entities/w:realm:c/places/0/placement: positions in schematic frame cosmos are schematic',
      'regionLayers/land/placement: unknown claim nope',
    ])
    // A position in a schematic frame is not a longitude and latitude.
    p.entities[2].places![0] = {kind: 'place', position: [0.5, 0.5] as [number, number], frame: 'cosmos', placement: {basis: 'schematic'}}
    expect(problems(p).some(m => m.includes('w:realm:c'))).toBe(false)
  })
  test('profiles add bases; an open registry accepts any', () => {
    const p = base()
    p.entities[0].places![0].placement = {basis: 'surveyed-1820'}
    const registry = createRegistry([coreProfile, modelProfile, {id: 'x', label: {en: 'x'}, placementBases: [{id: 'surveyed-1820', label: {en: 'Survey of 1820'}, nature: 'editorial', rank: 1.5}]}], {open: true})
    expect(validateContentPack(p, {registry, topology: false})).toEqual([])
    expect(problems(p)).toEqual(['entities/w:place:a/places/0/placement: unknown placement basis surveyed-1820'])
    expect(placementLabel('surveyed-1820', 'en', registry)).toBe('Survey of 1820')
    expect(comparePlacements({basis: 'surveyed-1820'}, {basis: 'inferred'}, registry)).toBe(-1)
    expect(comparePlacements({basis: 'stated'}, undefined)).toBe(-1)
    expect(extendRegistry(registry, {id: 'y', label: {en: 'y'}}).placementBases!.get('surveyed-1820')!.rank).toBe(1.5)
    expect(PLACEMENT_BASES.map(b => b.id)).toEqual(['measured', 'stated', 'inferred', 'schematic', 'unverified'])
  })
  test('outline keeps the basis only, and still validates; audit counts bases', () => {
    const pack = base()
    const outline = outlineContentPack(pack)
    expect(outline.entities![0].places![0].placement).toEqual({basis: 'stated'})
    expect(pack.entities[0].places![0].placement!.claims).toEqual(['c1'])
    expect(outline.entities![1].places![0]).toBe(pack.entities[1].places![0])
    expect(problems(outline)).toEqual([])
    expect(regionPlacement(pack.regionLayers[0], pack.regionLayers[0].regions[0])).toEqual({basis: 'inferred'})
    expect(regionPlacement(pack.regionLayers[0], pack.regionLayers[0].regions[1])).toEqual({basis: 'schematic'})
    const report = audit(pack)
    expect(report.totals['placement:stated']).toBe(1)
    expect(report.totals['placement:inferred']).toBe(1)
    expect(report.totals['placement:schematic']).toBe(1)
    expect(report.issueCounts['unverified-placement']).toBe(1)
    const filled = fillContentOutline(outline, [pack])
    expect(filled.outlined).toBe(0)
  })
})

describe('citation locators', () => {
  test('locators validate by kind; profiles add kinds with their own format', () => {
    const p = base()
    p.claims[0].links[0].locator = {kind: 'book'}
    p.claims[1].links[0].locator = {kind: 'wiki', title: 'Mondstadt'}
    p.claims.push({id: 'c3', subject: 'w:place:a', statement: {en: 'x'}, nature: 'editorial', confidence: 'low', links: [{sourceId: 'game', relation: 'supports', locator: {kind: 'url', url: 'not a url', accessed: 'yesterday'}}]})
    p.entities[0].claims.push('c3')
    expect(problems(p)).toEqual([
      'claims/c1: book locator needs one of volume, part, chapter, section, page or text',
      'claims/c2: unknown locator kind wiki',
      'claims/c3: url locator needs url',
      'claims/c3: locator url is not an absolute URL',
      'claims/c3: locator accessed is not an ISO date',
    ].filter(m => m !== 'claims/c3: url locator needs url'))
    const registry = createRegistry([coreProfile, modelProfile, {id: 'x', label: {en: 'x'}, locatorKinds: [{id: 'wiki', label: {en: 'Wiki'}, required: ['title', 'revision'], format: (l, lang) => `${l.title}@${l.revision ?? '?'}${lang === 'zh' ? '（维基）' : ' (wiki)'}`}]}], {open: true})
    const wiki = validateContentPack(p, {registry, topology: false}).filter(x => x.path === 'claims/c2').map(x => x.message)
    expect(wiki).toEqual(['wiki locator needs revision'])
    expect(formatLocator({kind: 'wiki', title: 'Mondstadt', revision: '42'}, {registry, language: 'zh'})).toBe('Mondstadt@42（维基）')
    expect(LOCATOR_KINDS.map(k => k.id)).toEqual(['book', 'game', 'page', 'url', 'map', 'note']) // 0.25.0: 'note', the kind of a string locator
  })
  test('formatLocator and the audit', () => {
    expect(formatLocator({kind: 'book', volume: '2', chapter: '7', page: '113'})).toBe('vol. 2, ch. 7, p. 113')
    expect(formatLocator({kind: 'book', volume: '2', chapter: '7'}, {language: 'zh'})).toBe('第2卷，第7章')
    expect(formatLocator({kind: 'game', area: 'Mondstadt', text: {en: 'world map', zh: '世界地图'}}, {language: 'zh'})).toBe('世界地图，Mondstadt')
    expect(formatLocator({kind: 'page', title: 'Nirn', revision: '1234', extra: {wiki: 'UESP'}})).toBe('Nirn, rev. 1234, wiki UESP')
    const report = audit(base())
    expect(report.coverage.find(c => c.metric === 'locators.checked')).toEqual({metric: 'locators.checked', have: 1, of: 2})
    expect(report.coverage.find(c => c.metric === 'claims.located')).toEqual({metric: 'claims.located', have: 2, of: 2})
  })
})

describe('names-only packs', () => {
  const namesOnly = () => ({...base(), textPolicy: {mode: 'names-only' as const, maxLine: 20}})
  test('reader text and long or broken lines are rejected by validation and the audit', () => {
    expect(problems(namesOnly())).toEqual([
      'entities/w:place:a/places/0/placement/note: note is reader text, which a names-only pack does not carry',
    ])
    const p = namesOnly()
    delete p.entities[0].places![0].placement!.note
    p.entities[0].summary = {en: 'A town.'}
    p.entities[1].name.en = 'A name that is far too long'
    p.entities[1].aliases = [{en: 'line one\nline two'}]
    p.claims[1].verbatim = true
    p.claims[1].statement.en = 'one\ntwo'
    p.claims[0].statement.en = 'A statement longer than twenty characters is fine.'
    const expected = [
      'claims/c2/verbatim: a quotation is reader text, which a names-only pack does not carry',
      'claims/c2/statement.en: more than one line',
      'entities/w:place:a/summary: summary is reader text, which a names-only pack does not carry',
      'entities/w:place:b/name.en: 27 characters, more than one line of 20',
      'entities/w:place:b/aliases/0.en: more than one line',
    ]
    expect(problems(p)).toEqual(expected)
    expect(textPolicyProblems(p).map(x => `${x.path}: ${x.message}`)).toEqual(expected)
    const report = audit(p)
    expect(report.issueCounts['names-only']).toBe(5)
    expect(report.issues.filter(i => i.code === 'names-only').every(i => i.severity === 'error')).toBe(true)
    // Checked before declaring: the policy can be passed in.
    expect(textPolicyProblems(base(), {mode: 'names-only'}).length).toBe(1)
    expect(textPolicyProblems(base())).toEqual([])
    expect(Reflect.apply(textPolicyProblems, undefined, [{...base(), textPolicy: {mode: 'short'}}])).toEqual([{path: 'textPolicy', message: 'unknown text policy short'}])
  })
  test('outlines, chunks and merges carry the policy', () => {
    const p = namesOnly()
    delete p.entities[0].places![0].placement!.note
    const outline = outlineContentPack(p)
    expect(outline.textPolicy).toEqual(p.textPolicy)
    const chunks = splitContentPack(p, {chunkOf: item => item.kind === 'entity' ? 'e' : 'rest'})
    for (const chunk of chunks.values()) expect(chunk.textPolicy).toEqual(p.textPolicy)
    const filled = fillContentOutline(outline, [...chunks.values()])
    expect(filled.conflicts).toEqual([])
    expect(filled.pack.textPolicy).toEqual(p.textPolicy)
    expect(mergeContentPacks('m', [p, p], 'x').pack.textPolicy).toEqual(p.textPolicy)
    const mixed = mergeContentPacks('m', [p, base()], 'x')
    expect(mixed.pack.textPolicy).toBeUndefined()
    expect(mixed.conflicts).toContain('textPolicy: packs declare different text policies')
    expect(searchDocumentsOf(p).filter(d => d.kind?.startsWith('entity')).map(d => d.ref)).toEqual(['w:place:a', 'w:place:b'])
  })
})

describe('names by language', () => {
  test('nameRecordsFrom builds records and the claims validation asks for', () => {
    const {names, claims, problems: missing} = nameRecordsFrom({
      'w:place:a': {en: 'A', 'zh-Hans': '甲', ja: {text: 'エー', verification: 'unverified', locator: {kind: 'game', area: 'Inazuma'}}},
      'w:place:b': {en: 'B', 'zh-Hans': {text: '乙', standing: 'editorial'}, fr: 'Bé'},
    }, {standing: {en: 'original', 'zh-Hans': 'official', ja: 'official'}, source: 'game'})
    expect(missing).toEqual(['w:place:b: no standing for fr'])
    expect(names.get('w:place:a')!.map(n => [n.text, n.standing, n.claims.length, n.verification])).toEqual([['A', 'original', 0, undefined], ['甲', 'official', 1, undefined], ['エー', 'official', 1, 'unverified']])
    expect(names.get('w:place:b')!.map(n => n.standing)).toEqual(['original', 'editorial'])
    expect(claims.map(c => c.id)).toEqual(['name:w:place:a:zh-Hans', 'name:w:place:a:ja'])
    expect(claims[1].links[0].locator).toEqual({kind: 'game', area: 'Inazuma'})
    const p = base()
    p.claims.push(...claims)
    p.entities[0].names = names.get('w:place:a'); p.entities[1].names = names.get('w:place:b')
    expect(problems(p)).toEqual([])
    const report = audit(p)
    expect(report.issueCounts['unverified-name']).toBe(1)
    expect(report.issueCounts['unused-claim'] ?? 0).toBe(0)
    Reflect.set(p.entities[0].names![0], 'verification', 'maybe')
    expect(problems(p)).toEqual(['entities/w:place:a/names/0: unknown name verification maybe'])
    expect(nameRecordsFrom({'w:x': {en: 'X'}}, {standing: {en: 'official'}}).problems).toEqual(['w:x: official name "X" (en) has no source'])
  })
})

describe('time', () => {
  const ordinal = {id: 'gods-time', kind: 'ordinal' as const, label: {en: 'Gods Time'}, eras: [
    {id: 'green', name: {en: 'Green Age', zh: '绿之纪'}, older: 5005, younger: 5004},
    {id: 'golden', name: {en: 'Golden Age', zh: '金之纪'}, older: 5004, younger: 5003},
    {id: 'storm', name: {en: 'Storm Age', zh: '风暴纪'}, older: 5003, younger: 5002},
  ]}
  const system = {id: 'g', label: {en: 'Glorantha'}, nature: 'fictional' as const, calendars: [
    {id: 'st', kind: 'year-count' as const, label: {en: 'Solar'}, era: {en: 'ST'}, epochOffset: 5000}, ordinal,
  ], preferred: [{calendar: 'gods-time', olderThan: 5001}, {calendar: 'st'}]}
  test('ordinal eras: intervals, formatting and checks', () => {
    const golden = eraInterval(ordinal, 'golden')
    expect(golden).toEqual({older: 5004, younger: 5003, basis: 'ordinal', display: 'gods-time'})
    expect(formatTime(golden, system)).toBe('Golden Age')
    expect(formatTime(eraInterval(ordinal, 'green', 'storm'), system, {language: 'zh'})).toBe('绿之纪–风暴纪')
    expect(formatTime({...golden, qualifier: 'disputed'}, system)).toBe('Golden Age (disputed)')
    expect(formatTime({older: 1000, younger: 990, basis: 'fictional'}, system)).toBe('4,000 ST–4,010 ST')
    expect(eraAt(ordinal, 5003.5)!.id).toBe('golden')
    expect(() => eraInterval(ordinal, 'storm', 'green')).toThrow('storm')
    expect(() => toAxis(ordinal, 1)).toThrow('ordinal')
    expect(checkOrdinalCalendar({...ordinal, eras: [ordinal.eras[1], ordinal.eras[0]]})).toEqual(['gods-time: era green is not younger than golden'])
    const p = {...base(), timeAxis: {kind: 'system' as const, system}}
    p.entities[0].time = golden
    p.entities[1].time = {older: 9000, younger: 5003, basis: 'ordinal'}
    expect(problems(p)).toEqual(['entities/w:place:b/time: 9000 lies in no era of an ordinal calendar'])
    const q = base()
    q.entities[0].time = golden
    expect(problems(q)).toEqual(['entities/w:place:a/time: an ordinal interval needs an ordinal calendar in the time system'])
  })
  test('relative times: bounds, validation and resolution through chains', () => {
    const anchor = {older: 100, younger: 100}
    expect(relativeInterval({anchor: 'x', direction: 'before', amount: 1000, approx: 'more-than'}, anchor)).toEqual({older: 1100, younger: 1100, openOlder: true})
    expect(relativeInterval({anchor: 'x', direction: 'before', amount: 1000, approx: 'more-than', upTo: 2000}, anchor)).toEqual({older: 2100, younger: 1100})
    expect(relativeInterval({anchor: 'x', direction: 'before', amount: 1000, approx: 'about'}, anchor)).toEqual({older: 1200, younger: 1000})
    expect(relativeInterval({anchor: 'x', direction: 'after', amount: 50, approx: 'less-than'}, anchor)).toEqual({older: 100, younger: 50})
    expect(relativeInterval({anchor: 'x', direction: 'after', amount: 50, approx: 'more-than'}, anchor)).toEqual({older: 50, younger: 50, openYounger: true})
    expect(relativeInterval({anchor: 'x', direction: 'before', amount: -1, approx: 'exact'}, anchor)).toBeNull()

    const p = base()
    p.events = [{id: 'sundering', ref: 'w:event:sundering', kind: 'cataclysm', title: {en: 'Sundering'}, time: {older: 500, younger: 500, basis: 'fictional'}, claims: ['c1']}]
    // The city was founded more than a thousand years before the Sundering; the undercity a century after the city.
    p.entities[0].time = {older: 0, younger: 0, basis: 'fictional', relative: {anchor: 'w:event:sundering', direction: 'before', amount: 1000, approx: 'more-than', wording: {en: 'over a thousand years before the Sundering', zh: '大分裂一千多年前'}}}
    p.entities[1].time = {older: 0, younger: 0, basis: 'fictional', relative: {anchor: 'w:place:a', direction: 'after', amount: 100, approx: 'about', tolerance: 10}}
    expect(problems(p)).toEqual([
      'entities/w:place:a/time/relative: the bounds differ from those of the relative statement: resolve them again (resolveRelativeTimes)',
      'entities/w:place:b/time/relative: the bounds differ from those of the relative statement: resolve them again (resolveRelativeTimes)',
    ])
    const resolved = resolveRelativeTimes(p)
    expect(resolved.problems).toEqual([])
    expect(resolved.changed).toEqual(['entities/w:place:a/time', 'entities/w:place:b/time'])
    expect(resolved.pack.entities![0].time).toMatchObject({older: 1500, younger: 1500, openOlder: true})
    expect(resolved.pack.entities![1].time).toMatchObject({older: 1410, younger: 1390})
    expect(resolved.pack.events).toBe(p.events)
    expect(p.entities[0].time.older).toBe(0)
    expect(problems(resolved.pack)).toEqual([])
    // Feeds the time index like any interval.
    expect(entityTimeIndex(resolved.pack).at(1400).map(e => e.id)).toEqual(['b'])
    expect(resolveRelativeTimes(resolved.pack).changed).toEqual([])
    // Re-dating the anchor carries through the chain.
    resolved.pack.events = [{...p.events[0], time: {older: 600, younger: 600, basis: 'fictional'}}]
    expect(resolveRelativeTimes(resolved.pack).pack.entities![1].time).toMatchObject({older: 1510, younger: 1490})
    // Cycles and missing anchors are reported, and the bounds stay.
    const c = structuredClone(p)
    c.entities[0].time!.relative!.anchor = 'w:place:b'
    c.entities[1].time!.relative!.anchor = 'w:place:a'
    expect(resolveRelativeTimes(c).problems.map(x => x.message)).toContain('anchors form a cycle through w:place:a')
    const m = structuredClone(p)
    m.entities[0].time!.relative!.anchor = 'w:event:elsewhere'
    expect(resolveRelativeTimes(m).problems[0].message).toBe('anchor w:event:elsewhere is not in the pack')
    expect(resolveRelativeTimes(m, {resolveAnchor: () => ({older: 0, younger: 0})}).pack.entities![0].time!.older).toBe(1000)
    const report = audit(m)
    expect(report.totals.relativeTimes).toBe(2)
    expect(report.issues.some(i => i.code === 'dangling-ref' && i.ref === 'w:event:elsewhere')).toBe(true)
    expect(formatRelativeTime(p.entities[0].time.relative!, {language: 'zh'})).toBe('大分裂一千多年前')
    expect(formatRelativeTime({anchor: 'x', direction: 'before', amount: 1000, approx: 'more-than'}, {anchor: 'the Sundering'})).toBe('more than 1,000 years before the Sundering')
    expect(formatRelativeTime({anchor: 'x', direction: 'before', amount: 1000, approx: 'more-than'}, {language: 'zh', anchor: '大分裂'})).toBe('大分裂之前1,000多年')
    expect(formatRelativeTime({anchor: 'x', direction: 'after', amount: 1, approx: 'about'})).toBe('about 1 year later')
  })
})

describe('schematic frames, realms and stacked places', () => {
  test('a schematic frame is illustrative and has no distances', () => {
    expect(() => defineWorld({id: 'x', title: {en: 'x'}, frames: [{...frames[2], nature: 'editorial'}], profiles: [coreProfile]})).toThrow('Schematic frame cosmos')
    const world = defineWorld({id: 'x', title: {en: 'x'}, frames, profiles: [coreProfile], open: true})
    expect(() => frameDistanceM(frames[2], [0, 0], [1, 1], 1)).toThrow('schematic')
    expect(world.frames.length).toBe(3)
  })
  test('realms: off the map, nested, counted and laid out', () => {
    const p = base()
    p.entities.push(
      {id: 'aurbis', ref: 'w:realm:aurbis', type: 'place', name: {en: 'Aurbis'}, claims: ['c1'], realm: {frame: 'cosmos'}},
      {id: 'oblivion', ref: 'w:realm:oblivion', type: 'place', name: {en: 'Oblivion'}, claims: ['c1'], realm: {within: 'w:realm:aurbis', relation: 'inside'}, places: [{kind: 'place', position: [0.2, 0.3] as [number, number], frame: 'cosmos', placement: {basis: 'schematic'}}]},
      {id: 'void', ref: 'w:realm:void', type: 'place', name: {en: 'Void'}, claims: ['c1'], realm: {within: 'w:place:a', relation: 'below'}},
    )
    expect(problems(p)).toEqual([])
    p.entities[3].places!.push({kind: 'place', position: [3, 3] as [number, number], frame: 'surface'})
    expect(problems(p)).toEqual(['entities/w:realm:oblivion/places/1: realm w:realm:oblivion is off the map, but this place is in plane frame surface'])
    p.entities[3].places!.pop()
    const report = audit(p)
    expect(report.totals.realms).toBe(3)
    // Oblivion and the Void name a parent; the Aurbis is linked by Oblivion.
    const orphans = report.issues.filter(i => i.code === 'orphan-entity').map(i => i.ref)
    expect(orphans).not.toContain('w:realm:oblivion')
    expect(orphans).not.toContain('w:realm:aurbis')
    const tree = realmTree(p)
    expect(tree.map(n => n.id)).toEqual(['w:place:a', 'w:realm:aurbis'])
    expect(tree[1].children.map(n => [n.id, n.depth])).toEqual([['w:realm:oblivion', 1]])
    expect(searchDocumentsOf(p).map(d => d.ref)).toContain('w:realm:void')
    const outline = outlineContentPack(p)
    expect(outline.entities![3].realm).toEqual({within: 'w:realm:aurbis', relation: 'inside'})
  })
  test('stacked places and levels', () => {
    const p = base()
    const stacks = placeStacks(p.entities)
    expect(stacks.length).toBe(1)
    expect(stacks[0].places.map(s => s.entity.id)).toEqual(['b', 'a'])
    p.entities[1].places![0].level = {index: 0.5}
    expect(problems(p)).toEqual(['entities/w:place:b/places/0/level: level index must be an integer'])
    delete p.entities[1].places![0].level
    expect(placeStacks(p.entities)).toEqual([])
  })
  test('nesting trees cut cycles and lay out as rings or boxes', () => {
    const items = [{id: 'a'}, {id: 'b', p: 'a'}, {id: 'c', p: 'b'}, {id: 'd', p: 'e'}, {id: 'e', p: 'd'}, {id: 'f', p: 'missing'}, {id: 'b', p: 'x'}]
    const roots = nestingTree(items, i => i.id, i => i.p)
    expect(roots.map(n => n.id)).toEqual(['a', 'd', 'f'])
    expect(roots[0].children[0].children[0].depth).toBe(2)
    expect(roots[1].children.map(n => n.id)).toEqual(['e'])
    const tree = frameTree([{id: 'sys', label: {en: 'sys'}, nature: 'editorial', shape: 'plane', unit: 'm', extent: [0, 0, 1, 1]}, {id: 'planet', label: {en: 'planet'}, nature: 'editorial', shape: 'plane', unit: 'm', extent: [0, 0, 1, 1], parent: {frame: 'sys', position: [0, 0] as [number, number]}}, {id: 'region', label: {en: 'region'}, nature: 'editorial', shape: 'plane', unit: 'm', extent: [0, 0, 1, 1], parent: {frame: 'planet', position: [0, 0] as [number, number]}}])
    expect(tree[0].children[0].children[0].id).toBe('region')
    const rings = nestedLayout(roots, {layout: 'rings', size: 3})
    expect(rings.map(c => c.node.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
    expect(rings[0]).toMatchObject({r0: 0, r1: 1, a0: 0})
    expect(rings[2]).toMatchObject({r0: 2, r1: 3})
    expect(rings[0].a1).toBeCloseTo(2 * Math.PI / 3)
    const boxes = nestedLayout(roots, {size: [300, 100]})
    expect(boxes[0]).toMatchObject({x: 0, y: 0, width: 100, height: 100})
    const inner = boxes[1]
    expect(inner.x).toBeGreaterThan(0); expect(inner.y).toBeGreaterThan(boxes[0].y!); expect(inner.x! + inner.width!).toBeLessThan(100)
    expect(boxes[5]).toMatchObject({x: 200, width: 100})
  })
})

describe('extension points', () => {
  test('field validators run on their targets, after the built-in rules', () => {
    const seen: unknown[] = []
    const profile: import('../../src/content/registry').ContentProfile = {id: 'site', label: {en: 'site'}, fieldValidators: [
      {target: 'entity', field: 'attributes.kind', required: true, check: v => typeof v === 'string' ? [] : ['kind must be a string']},
      {target: 'place', field: 'placement', check: (v, item, {path}) => {seen.push(path); return (v as {basis: string}).basis === 'unverified' ? ['placement still to be checked'] : []}},
      {target: 'region', field: 'name', check: v => (v as {zh?: string}).zh ? [] : ['region needs a zh name']},
      {target: 'claim', field: 'links', check: v => Array.isArray(v) && v.every(l => l.locator) ? [] : ['every link needs a locator']},
    ]}
    const registry = createRegistry([coreProfile, modelProfile, profile], {open: true})
    const p = base()
    p.entities[0].attributes = {kind: 3}
    expect(validateContentPack(p, {registry, topology: false}).map(x => `${x.path}: ${x.message}`)).toEqual([
      'entities/w:place:a: kind must be a string',
      'entities/w:place:b: attributes.kind is required',
      'entities/w:place:b/places/0: placement still to be checked',
      'regionLayers/land/r1: region needs a zh name',
      'regionLayers/land/r2: region needs a zh name',
    ])
    expect(seen).toEqual(['entities/w:place:a/places/0', 'entities/w:place:b/places/0'])
  })
  test('audit rules from options and from profiles', () => {
    const lonely = {code: 'no-zh-region', severity: 'warning' as const, check: function* (pack: Pack) {
      for (const l of pack.regionLayers ?? []) for (const r of l.regions) if (!r.name.zh) yield {path: `regionLayers/${l.id}/${r.id}`, message: `${r.id} has no zh name`}
    }}
    const registry = createRegistry([coreProfile, {id: 'p', label: {en: 'p'}, auditRules: [{code: 'site-rule', severity: 'info', check: () => [{message: 'hello', severity: 'error'}]}]}])
    const report = auditContentPack(base(), {rules: [lonely], registry, maxIssuesPerCode: 1})
    expect(report.issueCounts['no-zh-region']).toBe(2)
    expect(report.issues.filter(i => i.code === 'no-zh-region')).toEqual([{code: 'no-zh-region', severity: 'warning', path: 'regionLayers/land/r1', message: 'r1 has no zh name'}])
    expect(report.issues.find(i => i.code === 'site-rule')).toEqual({code: 'site-rule', severity: 'error', message: 'hello'})
  })
})

describe('modelProfile wiring', () => {
  test('a text policy is not left unchecked; the rules run without a registry too', () => {
    const p = {...base(), textPolicy: {mode: 'names-only' as const}}
    expect(validateContentPack(p, {topology: false})).toEqual([{path: 'textPolicy', message: `checked only with ${MODEL_PROFILE} (modelProfile of /content/model) in the registry`}])
    expect(validateContentPack(p, {registry: model, topology: false}).map(x => x.path)).toEqual(['entities/w:place:a/places/0/placement/note'])
    // Without the profile, the 0.17.0 fields are not checked by validation (the core rules still apply).
    const q = base(); q.entities[0].places![0].placement!.basis = 'guessed'
    expect(validateContentPack(q, {topology: false})).toEqual([])
    const plain = auditContentPack(base())
    expect(plain.totals['placement:stated']).toBeUndefined()
    const withRules = auditContentPack(base(), {rules: modelRules})
    expect(withRules.totals['placement:stated']).toBe(1)
    expect(withRules.coverage.at(-1)).toEqual({metric: 'locators.checked', have: 1, of: 2})
  })
  test('modelProblems takes a world: its frames and primary frame', () => {
    const world = defineWorld({id: 'w', title: {en: 'w'}, frames, primaryFrame: 'earth', profiles: [coreProfile, modelProfile]})
    const p = base()
    delete (p as Pack).frames
    p.entities[0].places![0] = {kind: 'place', position: [10, 20] as [number, number], placement: {basis: 'measured'}}
    p.entities.push({id: 'r', ref: 'w:realm:r', type: 'place', name: {en: 'R'}, claims: [], realm: {}, places: [{kind: 'place', position: [1, 1] as [number, number]}]})
    expect(modelProblems(p, {world}).map(x => x.message)).toEqual(['realm w:realm:r is off the map, but this place is in sphere frame earth'])
    expect(validateContentPack(p, {world, topology: false}).map(x => x.message)).toContain('realm w:realm:r is off the map, but this place is in sphere frame earth')
  })
})
