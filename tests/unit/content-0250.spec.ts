import {describe, expect, test} from 'bun:test'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {calendarTicks, datingsDisagree, fictionalTimeSystem, formatInCalendar, windowOfYears, earthTimeSystem} from '../../src/content/calendar.ts'
import {compareFrameConversion, frameConverter, nestingTree, sectionLayout} from '../../src/content/frames.ts'
import {fromJson, JsonShapeError, type JsonOf} from '../../src/content/json.ts'
import {citationLocator, formatLocator, locatorProblems, modelProblems, modelProfile, readsLikeSentence, sourcePointers, textPolicyProblems} from '../../src/content/model.ts'
import {CLAIM_NATURE_LABELS, claimNatureLabel} from '../../src/content/names.ts'
import {outlineContentPack} from '../../src/content/outline.ts'
import {coreProfile} from '../../src/content/profiles.ts'
import {createRegistry, type ContentProfile} from '../../src/content/registry.ts'
import {checkedFacet, locatorFacet} from '../../src/content/searchFacets.ts'
import type {Claim, ContentEntity, ContentPack, Dating, WorldFrame} from '../../src/content/types.ts'
import {Datings} from '../../src/react/content/Datings.tsx'
import {ClaimBadge, EvidenceList} from '../../src/react/content/EvidenceList.tsx'
import {TimeAxis} from '../../src/react/content/TimeAxis.tsx'
import {LocatorCite} from '../../src/react/model/Locator.tsx'
import {NameCard} from '../../src/react/model/NameCard.tsx'
import {NestingDiagram} from '../../src/react/model/NestingDiagram.tsx'

const count = (markup: string, needle: string) => markup.split(needle).length - 1
const registry = createRegistry([coreProfile, modelProfile])

function pack(extra: Partial<ContentPack> = {}): ContentPack {
  return {format: 'orbcraft-content-pack/1', id: 'p', world: 'w', sources: [{id: 'lol', title: 'League of Legends Universe'}], entities: [], claims: [], ...extra} as ContentPack
}

describe('locator shorthand (arda, teyvat, rune-world)', () => {
  test('a string reads as a note locator, shown as written in every language', () => {
    expect(citationLocator('Map of Runeterra, Piltover')).toEqual({kind: 'note', text: {en: 'Map of Runeterra, Piltover'}})
    const object = {kind: 'book', chapter: '14'} as const
    expect(citationLocator(object)).toBe(object)
    expect(formatLocator('ch. 14')).toBe('ch. 14')
    expect(formatLocator('ch. 14', {language: 'zh'})).toBe('ch. 14')
    expect(formatLocator({kind: 'book', chapter: '14'}, {language: 'zh'})).toBe('第14章')
    expect(locatorProblems('ch. 14')).toEqual([])
    expect(locatorProblems('  ')).toEqual(['a locator string is empty'])
    expect(locatorProblems('a\nb')).toEqual(['a locator string is one line'])
    expect(locatorProblems({kind: 'note'})).toEqual(['note locator needs text'])
  })
  test('packs validate with string locators on claim links, entity cites and name cites, and keep them as written', () => {
    const entity: ContentEntity = {
      id: 'piltover', ref: 'lol:place:piltover', type: 'place', name: {en: 'Piltover'}, claims: ['c1'],
      cites: [{source: 'lol', locator: 'Universe, Piltover'}], names: [{text: 'Piltover', language: 'en', standing: 'original', claims: [], cites: [{source: 'lol', locator: 'Map, sheet 2'}]}],
    }
    const claim: Claim = {id: 'c1', subject: entity.ref, statement: {en: 'Named.'}, nature: 'editorial', confidence: 'medium', links: [{sourceId: 'lol', relation: 'supports', locator: 'Universe, Piltover'}]}
    const p = pack({entities: [entity], claims: [claim]})
    expect(modelProblems(p, {registry}).filter(x => /locator/.test(x.message))).toEqual([])
    const bad = pack({entities: [{...entity, cites: [{source: 'lol', locator: ''}]}], claims: [claim]})
    expect(modelProblems(bad, {registry}).map(x => x.message)).toContain('a locator string is empty')
    // Pointers dedupe the same source and string; outlines keep the string as written.
    expect(sourcePointers(entity, [claim]).map(p => [p.from, p.locator])).toEqual([['entity', 'Universe, Piltover'], ['name', 'Map, sheet 2']])
    const outline = outlineContentPack(p, {locators: true})
    expect(outline.entities![0].cites).toEqual([{source: 'lol', locator: 'Universe, Piltover'}])
    expect(entity.cites![0].locator).toBe('Universe, Piltover')
  })
  test('LocatorCite, NameCard and EvidenceList take the shorthand', () => {
    const cite = renderToStaticMarkup(h(LocatorCite, {locator: 'Map of Runeterra, Piltover', language: 'zh'}))
    expect(cite).toContain('data-kind="note"')
    expect(cite).toContain('Map of Runeterra, Piltover')
    expect(renderToStaticMarkup(h(LocatorCite, {link: {locator: 'ch. 14'}}))).toContain('ch. 14')
    const entity = {ref: 'lol:place:piltover', type: 'place', name: {en: 'Piltover', zh: '皮尔特沃夫'}, cites: [{source: 'lol', locator: 'Universe, Piltover'}, {source: 'riot'}]}
    const card = renderToStaticMarkup(h(NameCard, {entity, language: 'zh', sources: [{id: 'lol', title: 'League of Legends Universe'}]}))
    expect(card).toContain('<dt class="oc-name-card-term">出处</dt>')
    expect(card).toContain('League of Legends Universe，<span class="oc-locator" data-kind="note">Universe, Piltover</span>')
    expect(card).toContain('data-source="riot"')
    expect(renderToStaticMarkup(h(NameCard, {entity, showCites: false}))).not.toContain('Sources')
    // Without cites the card is as before.
    expect(renderToStaticMarkup(h(NameCard, {entity: {ref: 'x', type: 'place', name: {en: 'X'}}}))).not.toContain('<dl')
    const claim: Claim = {id: 'c', subject: 'x', statement: {en: 'S'}, nature: 'editorial', confidence: 'high', links: [{sourceId: 'lol', relation: 'supports', locator: 'Universe, X'}]}
    const list = renderToStaticMarkup(h(EvidenceList, {claimIds: ['c'], index: {claims: new Map([['c', claim]]), sources: new Map()} as never}))
    expect(list).toContain(', Universe, X')
  })
  test('search facets read a string locator as a note that says nothing of checking', () => {
    const claims = [{id: 'c', subject: 'x', statement: {en: 'S'}, nature: 'editorial', confidence: 'high', links: [{sourceId: 's', relation: 'supports', locator: 'p. 4'}, {sourceId: 's', relation: 'supports', locator: {kind: 'book', page: '5', checked: true}}]}] as Claim[]
    const entity = {id: 'x', ref: 'x', type: 'place', name: {en: 'X'}, claims: ['c']} as ContentEntity
    const context = {claimsOf: () => claims}
    expect([...locatorFacet.entity!(entity, context as never) ?? []]).toEqual(['note', 'book'])
    expect([...checkedFacet.entity!(entity, context as never) ?? []]).toEqual(['yes'])
  })
})

describe('claim nature labels (open-worlds)', () => {
  test('one table beside the name tables, rewordable by a profile', () => {
    expect(Object.keys(CLAIM_NATURE_LABELS)).toEqual(['scientific', 'editorial', 'illustrative'])
    expect(claimNatureLabel('editorial', 'zh')).toBe('编辑设定')
    expect(claimNatureLabel('other')).toBe('other')
    const site: ContentProfile = {id: 'ow', label: {en: 'OW'}, relabel: {claimNatures: {scientific: {en: 'real-world data', zh: '现实数据'}, editorial: {en: 'from the setting'}}}}
    const reg = createRegistry([coreProfile, modelProfile, site])
    expect(claimNatureLabel('scientific', 'zh', reg)).toBe('现实数据')
    expect(claimNatureLabel('editorial', 'en', reg)).toBe('from the setting')
    expect(claimNatureLabel('editorial', 'zh', reg)).toBe('编辑设定')
    const claim = {id: 'c', subject: 'x', statement: {en: 'S'}, nature: 'scientific', confidence: 'high', links: []} as Claim
    expect(renderToStaticMarkup(h(ClaimBadge, {claim}))).toContain('Scientific · high')
    expect(renderToStaticMarkup(h(ClaimBadge, {claim, language: 'zh', registry: reg}))).toContain('现实数据 · high')
  })
})

describe('stricter names-only (sagan4)', () => {
  const base = (extra: Partial<ContentPack>) => pack({textPolicy: {mode: 'names-only'}, ...extra})
  test('events and lineage trees are reported unless allowed', () => {
    const p = base({events: [{id: 'e1', title: {en: 'Fall'}, kind: 'fall', time: {older: 1, younger: 1}, claims: []}] as never, trees: [{id: 't1', title: {en: 'Line'}, nodes: []}] as never})
    expect(textPolicyProblems(p).map(x => x.path)).toEqual(['events/e1', 'trees/t1'])
    expect(textPolicyProblems(p, {mode: 'names-only', allow: ['events', 'trees']})).toEqual([])
    expect(textPolicyProblems(p, {mode: 'names-only', allow: ['nonsense' as never, 'events', 'trees']}).map(x => x.message)).toEqual(['unknown allowance nonsense'])
  })
  test('names that read like sentences and attribute objects that are not texts by language', () => {
    const entities = [
      {id: 'a', ref: 'a', type: 'place', name: {en: 'Mt. Doom', zh: '末日火山'}, claims: []},
      {id: 'b', ref: 'b', type: 'place', name: {en: 'The city fell. It burned'}, claims: []},
      {id: 'c', ref: 'c', type: 'species', name: {en: 'Gliders', zh: '滑翔者。它们会飞'}, claims: [], attributes: {species: [{en: 'Glider'}, {note: 'They glide over the plains'}]}},
    ] as ContentEntity[]
    const problems = textPolicyProblems(base({entities}))
    expect(problems.map(x => [x.path, x.message])).toEqual([
      ['entities/b/name.en', 'reads like a sentence, not a name'],
      ['entities/c/name.zh', 'reads like a sentence, not a name'],
      ['entities/c/attributes/species/1/note', 'note is not a language: an attribute object of a names-only pack is a name by language'],
    ])
    expect(textPolicyProblems(base({entities}), {mode: 'names-only', allow: ['sentences', 'attribute-objects']})).toEqual([])
    // Claim statements are notes, not names: a sentence there is fine.
    expect(textPolicyProblems(base({claims: [{id: 'c', subject: 'a', statement: {en: 'Placed by the editors. See the about page.'}, nature: 'editorial', confidence: 'low', links: []}]}))).toEqual([])
  })
  test('readsLikeSentence', () => {
    for (const name of ['Mt. Doom', 'St. Ives', 'Acme Inc.', 'Minas Tirith', '蒙德', 'U.S.S. Enterprise', 'Yes!', 'What?', 'Lowland; descriptive name by the editors', '低地；编者描述性命名']) expect(readsLikeSentence(name)).toBe(false)
    for (const text of ['The city fell. It burned', '城破了。', 'Run! Now', 'They glide over the plains.']) expect(readsLikeSentence(text)).toBe(true)
  })
})

describe('typed JSON (warhammer, stellaris)', () => {
  test('JSON inference fits JsonOf<T>; a wrong shape does not compile; check runs at load time', () => {
    // As a JSON module would type it: string unions widened, tuples as arrays.
    const json = {format: 'orbcraft-content-pack/1', id: 'p', version: '1', producer: 'build', generatedAt: '2026-12-15', sources: [], claims: [{id: 'c', subject: 'x', statement: {en: 'S'}, nature: 'editorial', confidence: 'low', links: [{sourceId: 's', relation: 'supports', locator: 'p. 4'}]}],
      entities: [{id: 'a', ref: 'a', type: 'place', name: {en: 'A'}, claims: [], places: [{kind: 'place', frame: 'f', position: [1, 2]}]}]}
    const widened: {claims: {nature: string}[]; entities: {places: {position: number[]}[]}[]} = json
    expect(widened).toBe(json)
    const typed: ContentPack = fromJson<ContentPack>(json)
    expect(typed).toBe(json as unknown as ContentPack)
    const {version: _, ...noVersion} = json
    // @ts-expect-error a required field is missing
    fromJson<ContentPack>(noVersion)
    // @ts-expect-error a number where the pack has a string
    fromJson<ContentPack>({...json, id: 3})
    // @ts-expect-error entities must be a list
    fromJson<ContentPack>({...json, entities: {}})
    type Row = {id: string; kind: 'species' | 'empire'; at?: readonly [number, number]}
    const rows: JsonOf<Row[]> = [{id: 'x', kind: 'whatever', at: [1, 2]}]
    expect(fromJson<Row[]>(rows)).toHaveLength(1)
    expect(() => fromJson<Row[]>(rows, list => list.filter(r => r.kind !== 'species' && r.kind !== 'empire').map(r => `${r.id}: unknown kind ${r.kind}`), 'list-all.json')).toThrow(JsonShapeError)
    try {fromJson<Row[]>(rows, () => [{path: 'rows/0', message: 'bad'}])} catch (error) {expect((error as JsonShapeError).problems).toEqual(['rows/0: bad'])}
    expect(fromJson<Row[]>(rows, () => [])).toBe(rows as Row[])
  })
})

describe('frame links (dune, rune-world, westeros)', () => {
  const RAD = Math.PI / 180, round = (v: number) => Number(v.toFixed(6))
  // dune's src/world/frames.ts before the link: azimuthal equidistant about the north pole in degrees of arc.
  const chartToArrakis = ([x, y]: readonly [number, number]): [number, number] => {
    const r = Math.hypot(x, y)
    return r === 0 ? [0, 90] : [round(Math.atan2(x, -y) / RAD), round(90 - r)]
  }
  const arrakisToChart = ([lon, lat]: readonly [number, number]): [number, number] => {const r = 90 - lat; return [round(r * Math.sin(lon * RAD)), round(-r * Math.cos(lon * RAD))]}
  const frames: WorldFrame[] = [
    {id: 'arrakis', label: {en: 'Arrakis'}, shape: 'sphere', radiusStatus: 'unknown', nature: 'editorial'},
    {id: 'chart', label: {en: 'Chart'}, shape: 'plane', unit: 'degree of arc', nature: 'editorial', extent: [-180, -180, 180, 180],
      parent: {frame: 'arrakis', position: [0, 90], link: {kind: 'local-plane', projection: 'azimuthal-equidistant', center: [0, 90], unitsPerDegree: 1}}},
  ] as WorldFrame[]
  test('a local-plane link in degrees of arc needs no radius, and matches dune\'s polar chart to its rounding', () => {
    const report = compareFrameConversion(frames, 'chart', 'arrakis', p => Math.hypot(p[0], p[1]) <= 180 ? chartToArrakis(p) : null, {tolerance: 1e-5})
    expect(report.unit).toBe('deg')
    expect(report.path).toEqual(['chart', 'arrakis'])
    expect(report.count).toBeGreaterThan(300)
    expect(report.max).toBeLessThan(1e-6)
    expect(report.exceeding).toEqual([])
    // Beyond the rim the site has no position and the link has one: listed, not compared.
    expect(report.missing.legacy.length).toBeGreaterThan(0)
    expect(report.missing.link).toEqual([])
    const back = compareFrameConversion(frames, 'arrakis', 'chart', arrakisToChart)
    expect(back.unit).toBe('units')
    expect(back.max).toBeLessThan(1e-5)
    expect(frameConverter(frames, 'chart', 'arrakis')([0, 0])).toEqual([0, 90])
  })
  test('a deviation is found, in metres on a sphere with a radius', () => {
    const earthy = frames.map(f => f.id === 'arrakis' ? {...f, radiusStatus: undefined, radiusM: 6_371_000} : f) as WorldFrame[]
    const shifted = compareFrameConversion(earthy, 'chart', 'arrakis', p => {const q = chartToArrakis(p); return [q[0], q[1] - 0.001]}, {points: [[10, 10], [20, 5]], tolerance: 50})
    expect(shifted.unit).toBe('m')
    expect(shifted.max).toBeCloseTo(0.001 * RAD * 6_371_000, 0)
    expect(shifted.exceeding).toHaveLength(2)
    expect(shifted.median).toBeCloseTo(shifted.mean, 3)
  })
  test('a local-plane link takes one scale', () => {
    const both = frames.map(f => f.id === 'chart' ? {...f, parent: {...f.parent!, link: {...f.parent!.link!, metresPerUnit: 1000}}} : f) as WorldFrame[]
    expect(() => frameConverter(both, 'chart', 'arrakis')).toThrow('one of them')
    const metres = frames.map(f => f.id === 'chart' ? {...f, parent: {...f.parent!, link: {kind: 'local-plane', projection: 'azimuthal-equidistant', center: [0, 90], metresPerUnit: 1000}}} : f) as WorldFrame[]
    expect(() => frameConverter(metres, 'chart', 'arrakis')([1, 1])).toThrow('known radiusM')
  })
})

describe('section layout (glorantha, nirn)', () => {
  type Realm = {id: string; name: {en: string}; parent?: string; realm?: {relation: string}}
  const items: Realm[] = [
    {id: 'cosmos', name: {en: 'Cosmos'}},
    {id: 'middle', name: {en: 'Middle World'}, parent: 'cosmos'},
    {id: 'sky', name: {en: 'Sky'}, parent: 'middle', realm: {relation: 'above'}},
    {id: 'heaven', name: {en: 'Heaven'}, parent: 'middle', realm: {relation: 'beyond'}},
    {id: 'under', name: {en: 'Underworld'}, parent: 'middle', realm: {relation: 'below'}},
    {id: 'dragon-pass', name: {en: 'Dragon Pass'}, parent: 'middle', realm: {relation: 'inside'}},
  ]
  const roots = nestingTree(items, r => r.id, r => r.parent)
  test('sides put other relations above or below', () => {
    expect(sectionLayout(roots, {size: [640, 520]}).find(c => c.node.id === 'heaven')!.side).toBe('inside')
    const ordered = sectionLayout(roots, {size: [640, 520], sides: {above: ['above', 'beyond']}})
    const y = (id: string) => ordered.find(c => c.node.id === id)!
    expect(y('heaven').side).toBe('above')
    expect(y('heaven').y!).toBeLessThan(y('sky').y!)
    expect(y('sky').y!).toBeLessThan(y('middle').y!)
    expect(y('under').y!).toBeGreaterThan(y('middle').y!)
    expect(y('dragon-pass').side).toBe('inside')
    expect(() => sectionLayout(roots, {sides: {above: ['x'], below: ['x']}})).toThrow('both above and below')
  })
  test('NestingDiagram draws a section with domes and bowls', () => {
    const svg = renderToStaticMarkup(h(NestingDiagram<Realm>, {roots, layout: 'section', title: 'Cosmos', width: 640, height: 520, bandShape: 'dome'}))
    expect(svg).toContain('data-layout="section"')
    expect(svg).toContain('data-side="above"')
    expect(svg).toContain('data-side="below"')
    expect(count(svg, '<path')).toBe(2)
    expect(count(svg, '<rect')).toBe(4)
    const boxes = renderToStaticMarkup(h(NestingDiagram<Realm>, {roots, layout: 'section', title: 'Cosmos'}))
    expect(count(boxes, '<path')).toBe(0)
  })
})

describe('fixed strips and clashing datings (megacity)', () => {
  const system = fictionalTimeSystem('ad', {en: 'AD'}, {id: 'ad', label: {en: 'AD'}, era: {en: 'AD', zh: '公元'}, epochOffset: 2100})
  test('windowOfYears and calendarTicks count years as written', () => {
    const window = windowOfYears(system, 1990, 2080)
    expect(window).toEqual({older: 110, younger: 20})
    expect(calendarTicks(system, window, {step: 15, origin: 1990}).map(v => 2100 - v)).toEqual([1990, 2005, 2020, 2035, 2050, 2065, 2080])
    expect(calendarTicks(system, window, {step: 15}).map(v => 2100 - v)).toEqual([1995, 2010, 2025, 2040, 2055, 2070])
    expect(calendarTicks(system, window).map(v => 2100 - v)).toEqual([2000, 2020, 2040, 2060, 2080])
    expect(windowOfYears(undefined, 1990, 2080)).toEqual({older: -40, younger: -130})
    // No year 0 in CE/BCE: ticks are written years.
    const ce = calendarTicks(earthTimeSystem, windowOfYears(undefined, -200, 200), {step: 100, calendar: 'BCE/CE'})
    expect(ce.map(v => formatInCalendar(earthTimeSystem.calendars[4], v))).toEqual(['200 BCE', '100 BCE', '100 CE', '200 CE'])
    expect(() => windowOfYears(system, 1, 2, 'nope')).toThrow('no calendar nope')
  })
  test('years without digit groups', () => {
    const plain = fictionalTimeSystem('as', {en: 'AS'}, {id: 'as', label: {en: 'AS'}, era: {en: 'AS'}, epochOffset: 1000, grouping: false})
    expect(formatInCalendar(plain.calendars[0], -500)).toBe('1500 AS')
    expect(formatInCalendar(system.calendars[0], 0)).toBe('2,100 AD')
  })
  test('TimeAxis: a fixed strip with given ticks, stacked lanes, links and muted markers', () => {
    const window = windowOfYears(system, 1990, 2080)
    const markers = [
      {id: 'a', older: 100, younger: 100, href: '#a'}, {id: 'b', older: 100, younger: 99}, {id: 'c', older: 60, younger: 50, muted: true},
    ]
    const svg = renderToStaticMarkup(h(TimeAxis, {window, width: 600, fixed: true, axis: {kind: 'system', system}, ticks: calendarTicks(system, window, {step: 15, origin: 1990}), markers, stackMarkers: true}))
    expect(svg).toContain('role="img"')
    expect(svg).toContain('data-fixed="true"')
    expect(svg).not.toContain('tabindex')
    expect(svg).not.toContain('touch-action')
    expect(count(svg, '<text')).toBe(7)
    expect(svg).toContain('2,005 AD')
    expect(svg).toContain('<a href="#a">')
    expect(svg).toContain('data-muted="true"')
    expect(svg).toContain('data-row="1"')
    // Two rows of 14 px under no bands: ticks start at 28.
    expect(svg).toContain('y1="28.5"')
    const plain = renderToStaticMarkup(h(TimeAxis, {window, width: 600, markers}))
    expect(plain).toContain('role="slider"')
    expect(plain).not.toContain('data-row')
    expect(plain).toContain('y1="14.5"')
  })
  test('Datings marks disagreeing datings and can leave out the main time', () => {
    const datings: Dating[] = [
      {id: 'tt', label: {en: 'Tabletop'}, time: {older: 77, younger: 77, basis: 'fictional'}, claims: []},
      {id: 'vg', label: {en: 'Video game'}, time: {older: 76, younger: 76, basis: 'fictional'}, claims: []},
    ]
    expect(datingsDisagree(datings)).toBe(true)
    expect(datingsDisagree([datings[0], {...datings[0], id: 'x'}])).toBe(false)
    const html = renderToStaticMarkup(h(Datings, {time: {older: 77, younger: 76, basis: 'fictional'}, datings, system, showMain: false}))
    expect(html).not.toContain('<dt>')
    expect(count(html, 'data-clash="true"')).toBe(3)
    expect(count(html, 'oc-datings-clash')).toBe(2)
    expect(renderToStaticMarkup(h(Datings, {time: {older: 77, younger: 76, basis: 'fictional'}, datings, system, language: 'zh'}))).toContain('有出入')
    const old = renderToStaticMarkup(h(Datings, {time: {older: 77, younger: 76, basis: 'fictional'}, datings, system, markClash: false}))
    expect(old).not.toContain('clash')
    expect(old).toContain('<dt>')
  })
})
