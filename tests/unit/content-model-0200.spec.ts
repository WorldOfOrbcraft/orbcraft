import {describe, expect, test} from 'bun:test'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {CONTENT_PACK_FORMAT, auditContentPack, coreProfile, createRegistry, extendRegistry, validateContentPack} from '../../src/content/index.ts'
import {fictionalTimeSystem} from '../../src/content/calendar.ts'
import {createDayCalendar, yearSlots} from '../../src/content/days.ts'
import {frameMetric, frameToParent} from '../../src/content/frames.ts'
import {
  PLACEMENT_PRECISIONS, comparePrecisions, formatPlacement, formatRelativeSpan, formatRelativeTime, modelProblems, modelProfile, placementPrecision,
  placementPrecisions, placementRadiusM, precisionLabel, relativeBounds, relativeInterval, resolveRelativeTimes,
} from '../../src/content/model.ts'
import {placeDescribed} from '../../src/content/placing.ts'
import {searchContent, searchDocumentsOf} from '../../src/content/search.ts'
import {buildSearchIndex} from '../../src/content/searchIndex.ts'
import {PROVENANCE_FACETS, citesFacet, facetRefs, precisionFacet, searchFacetsOf, sourceFacet} from '../../src/content/searchFacets.ts'
import {createEvidenceLoader, splitEvidence} from '../../src/content/evidenceChunks.ts'
import {serializeContentPack} from '../../src/content/pack.ts'
import {PlacementBadge, TimeText} from '../../src/react/model/index.ts'

// 0.20.0 lib-model (docs/model-0200.md): frames with directions and no distances (#158), open far ends of
// approximate relative times (#159), placement precision (#173), pointer and source facets, shared evidence sources,
// TimeText of two-ended spans, the slots of a year.
const html = (element: React.ReactNode) => renderToStaticMarkup(element)
const square = (x: number, y: number, s = 1) => ({type: 'Polygon' as const, coordinates: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]]})
const base = (extra = {}) => ({
  format: CONTENT_PACK_FORMAT as typeof CONTENT_PACK_FORMAT, id: 'w', version: '1' as const, producer: 'w', generatedAt: '2026-12-11T00:00:00Z',
  sources: [{id: 'tale', title: 'The Dream-Quest'}, {id: 'map', title: 'Dreamlands map'}],
  claims: [{id: 'c1', subject: 'w:place:ulthar', statement: {en: 'Ulthar lies beyond the Skai.'}, nature: 'editorial' as const, confidence: 'medium' as const, links: [{sourceId: 'tale', relation: 'supports' as const, locator: {kind: 'book' as const, page: '3'}}]}],
  entities: [],
  ...extra,
})
const dreamlands = {id: 'dreamlands', label: {en: 'Dreamlands'}, shape: 'plane' as const, extent: [0, 0, 100, 100] as [number, number, number, number], unit: 'site unit' as const, nature: 'editorial' as const, metric: false}

describe('#159 approximate relative times with an open far end', () => {
  const young = {anchor: {value: 0}, direction: 'before' as const, amount: 11_500, approx: 'about' as const, tolerance: 500, openFar: true}
  test('about with openFar gives the stored interval, the older end open', () => {
    expect(relativeInterval(young, {older: 0, younger: 0})).toEqual({older: 12_000, younger: 11_000, openOlder: true})
    expect(relativeInterval({...young, direction: 'after'}, {older: 0, younger: 0})).toEqual({older: -11_000, younger: -12_000, openYounger: true})
    expect(relativeInterval({...young, approx: 'exact'}, {older: 10, younger: 5})).toEqual({older: 11_510, younger: 11_505, openOlder: true})
    expect(relativeInterval({...young, approx: 'more-than', upTo: 13_000}, {older: 0, younger: 0})).toEqual({older: 13_000, younger: 11_500, openOlder: true})
    // Without openFar nothing changes.
    expect(relativeInterval({...young, openFar: undefined}, {older: 0, younger: 0})).toEqual({older: 12_000, younger: 11_000})
    expect(relativeInterval({...young, openFar: false}, {older: 0, younger: 0})).toEqual({older: 12_000, younger: 11_000})
  })
  test('less-than and non-boolean openFar are malformed', () => {
    expect(relativeInterval({...young, approx: 'less-than'}, {older: 0, younger: 0})).toBeNull()
    expect(Reflect.apply(relativeInterval, undefined, [{...young, openFar: 'yes'}, {older: 0, younger: 0}])).toBeNull()
  })
  test('the lovecraft case validates and resolves; a stale flag is reported', () => {
    const time = {older: 12_000, younger: 11_000, openOlder: true, basis: 'fictional' as const, relative: young}
    const pack = base({events: [{id: 'young', ref: 'w:event:young', kind: 'origin' as const, title: {en: 'When the world was young'}, time, claims: []}]})
    expect(modelProblems(pack)).toEqual([])
    const stale = base({events: [{id: 'young', ref: 'w:event:young', kind: 'origin' as const, title: {en: 'x'}, time: {...time, openOlder: undefined}, claims: []}]})
    expect(modelProblems(stale).map(p => p.message)).toEqual(['the bounds differ from those of the relative statement: resolve them again (resolveRelativeTimes)'])
    const resolved = resolveRelativeTimes(stale)
    expect(resolved.pack.events![0].time).toMatchObject({older: 12_000, younger: 11_000, openOlder: true})
    expect(resolved.changed).toEqual(['events/young/time'])
  })
  test('two-ended spans carry an open far end of one end', () => {
    const time = {older: 0, younger: 0, basis: 'fictional' as const, relativeOlder: young, relativeYounger: {anchor: {value: 0}, direction: 'before' as const, amount: 100, approx: 'exact' as const}}
    expect(relativeBounds(time, r => typeof r.anchor === 'string' ? undefined : {older: r.anchor.value, younger: r.anchor.value})).toEqual({older: 12_000, younger: 100, openOlder: true})
  })
  test('reader text says the far end is open', () => {
    expect(formatRelativeTime(young, {anchor: 'the Dream-Quest'})).toBe('about 11,500 years or more before the Dream-Quest')
    expect(formatRelativeTime(young, {language: 'zh', anchor: '梦寻'})).toBe('梦寻之前约11,500年以上')
    expect(formatRelativeTime(young)).toBe('about 11,500 years or more ago')
    // more-than is open already: no "or more".
    expect(formatRelativeTime({...young, approx: 'more-than'})).toBe('more than 11,500 years ago')
  })
})

describe('#173 placement precision', () => {
  const placed = (placement: import('../../src/content/types').Placement, extra = {}) => base({
    frames: [{id: 'earth', label: {en: 'Earth'}, shape: 'sphere' as const, radiusM: 6_371_000, nature: 'measured' as const}],
    entities: [{id: 'arkham', ref: 'w:place:arkham', type: 'place' as const, name: {en: 'Arkham'}, claims: [], places: [{kind: 'place' as const, position: [-70.9, 42.5] as [number, number], frame: 'earth' as const, placement}]}],
    ...extra,
  })
  test('known precisions pass, unknown ones and bad radii are reported', () => {
    expect(modelProblems(placed({basis: 'inferred', precision: 'city'}))).toEqual([])
    expect(modelProblems(placed({basis: 'inferred', precision: 'parish'})).map(p => p.message)).toEqual(['unknown placement precision parish'])
    expect(modelProblems(placed({basis: 'inferred', precision: 'city', radiusM: -1})).map(p => p.message)).toEqual(['radiusM must be a positive number of metres'])
    expect(modelProblems(Reflect.apply(placed, undefined, [{basis: 'inferred', precision: 42}])).map(p => p.message)).toEqual(['unknown placement precision 42'])
  })
  test('profiles add precisions; an open registry accepts any', () => {
    const registry = createRegistry([coreProfile, modelProfile, {id: 'uk', label: {en: 'UK'}, placementPrecisions: [{id: 'parish', label: {en: 'Parish', zh: '教区级'}, rank: 1.5, radiusM: 3000}]}])
    expect(modelProblems(placed({basis: 'inferred', precision: 'parish'}), {registry})).toEqual([])
    expect(modelProblems(placed({basis: 'inferred', precision: 'hamlet'}), {registry: createRegistry([coreProfile], {open: true})})).toEqual([])
    expect(placementPrecisions(registry).map(p => p.id)).toEqual(['site', 'city', 'parish', 'county', 'region', 'country', 'sea', 'continent'])
    expect(precisionLabel('parish', 'zh', registry)).toBe('教区级')
    expect(placementRadiusM({precision: 'parish'}, registry)).toBe(3000)
    const extended = extendRegistry(registry, {id: 'more', label: {en: 'more'}})
    expect(extended.placementPrecisions!.get('parish')!.radiusM).toBe(3000)
    expect(validateContentPack(placed({basis: 'inferred', precision: 'parish'}), {registry}).filter(p => /precision/.test(p.message))).toEqual([])
  })
  test('radius, order and reader text', () => {
    expect(placementRadiusM({precision: 'city'})).toBe(10_000)
    expect(placementRadiusM({precision: 'city', radiusM: 4000})).toBe(4000)
    expect(placementRadiusM({})).toBeUndefined()
    expect(placementRadiusM(undefined)).toBeUndefined()
    expect(comparePrecisions({precision: 'site'}, {precision: 'country'})).toBe(-1)
    expect(comparePrecisions({precision: 'country'}, {precision: 'sea'})).toBe(0)
    expect(comparePrecisions({}, {precision: 'continent'})).toBe(1)
    expect(formatPlacement({basis: 'inferred', precision: 'city'})).toBe('Inferred, city')
    expect(formatPlacement({basis: 'inferred', precision: 'city'}, {language: 'zh'})).toBe('推定，城市级')
    expect(formatPlacement({basis: 'stated'})).toBe('Stated in the work')
    expect(placementPrecision('sea')!.rank).toBe(4)
    expect(PLACEMENT_PRECISIONS.map(p => p.rank)).toEqual([...PLACEMENT_PRECISIONS.map(p => p.rank)].sort((a, b) => a - b))
  })
  test('the audit counts precisions beside bases', () => {
    const registry = createRegistry([coreProfile, modelProfile])
    const report = auditContentPack(placed({basis: 'inferred', precision: 'city'}), {registry})
    expect(report.totals['precision:city']).toBe(1)
    expect(report.totals['placement:inferred']).toBe(1)
    expect(auditContentPack(placed({basis: 'inferred'}), {registry}).totals['precision:city']).toBeUndefined()
  })
  test('PlacementBadge carries the precision and shows it on request', () => {
    const placement = {basis: 'inferred' as const, precision: 'city' as const}
    expect(html(h(PlacementBadge, {placement}))).toContain('data-precision="city"')
    expect(html(h(PlacementBadge, {placement}))).not.toContain('oc-placement-precision')
    const shown = html(h(PlacementBadge, {placement, language: 'zh', renderPrecision: p => precisionLabel(p, 'zh')}))
    expect(shown).toContain('<span class="oc-placement-precision">，城市级</span>')
    expect(html(h(PlacementBadge, {placement: {basis: 'inferred'}}))).not.toContain('data-precision')
  })
})

describe('#158 frames with directions and no distances', () => {
  const place = (frame: import('../../src/content/types').WorldFrame, basis: string) => base({frames: [frame], entities: [{id: 'ulthar', ref: 'w:place:ulthar', type: 'place' as const, name: {en: 'Ulthar'}, claims: ['c1'], places: [{kind: 'place' as const, position: [40, 60] as [number, number], frame: frame.id, placement: {basis, claims: ['c1']}}]}]})
  test('a relative frame takes stated, inferred and schematic placements, not measured ones', () => {
    for (const basis of ['stated', 'inferred', 'schematic', 'unverified']) expect(modelProblems(place(dreamlands, basis)), basis).toEqual([])
    expect(modelProblems(place(dreamlands, 'measured')).map(p => p.message)).toEqual(['a measured placement needs a measured frame; dreamlands is editorial'])
    // A schematic frame still takes schematic placements only.
    const schematic = {...dreamlands, shape: 'schematic' as const, nature: 'illustrative' as const, metric: undefined}
    expect(modelProblems(place(schematic, 'stated')).map(p => p.message)).toEqual(['positions in schematic frame dreamlands are schematic'])
  })
  test('what a relative frame cannot be', () => {
    const messages = (frame: import('../../src/content/types').WorldFrame) => modelProblems(base({frames: [frame]})).map(p => p.message)
    expect(messages({...dreamlands, nature: 'measured'})).toEqual(['a frame without distances cannot be measured'])
    expect(messages({...dreamlands, shape: 'schematic'})).toEqual(['metric: false is for plane and sphere frames, not schematic'])
    expect(Reflect.apply(messages, undefined, [{...dreamlands, metric: 'no'}])).toEqual(['metric must be true or false'])
    expect(messages({...dreamlands, parent: {frame: 'earth', position: [0, 0] as [number, number], link: {kind: 'local-plane', projection: 'orthographic', center: [0, 0] as [number, number], metresPerUnit: 10}}}))
      .toEqual(['a frame without distances has no local-plane link to its parent: use affine or none'])
    expect(messages({...dreamlands, parent: {frame: 'earth', position: [0, 0] as [number, number], link: {kind: 'affine', origin: [0, 0] as [number, number], scale: 1}}})).toEqual([])
    expect(messages({...dreamlands, metric: true})).toEqual([])
    const parent = {id: 'dreamworld', label: {en: 'Dream world'}, shape: 'sphere' as const, radiusM: 1e6, nature: 'editorial' as const, metric: false}
    const child = {id: 'sheet', label: {en: 'Sheet'}, shape: 'plane' as const, nature: 'editorial' as const, parent: {frame: 'dreamworld' as const, position: [0, 0] as [number, number], link: {kind: 'local-plane' as const, projection: 'orthographic' as const, center: [0, 0] as [number, number], metresPerUnit: 1}}}
    expect(modelProblems(base({frames: [parent, child]})).map(p => p.message)).toEqual(['a local-plane link needs distances, and parent dreamworld has none (metric: false)'])
    expect(() => frameToParent(child, parent, [1, 1])).toThrow(/known radiusM/)
  })
  test('frameMetric says what can be measured', () => {
    expect(frameMetric(dreamlands)).toBe('directions')
    expect(frameMetric({shape: 'plane'})).toBe('distances')
    expect(frameMetric({shape: 'sphere', radiusM: 6e6})).toBe('distances')
    expect(frameMetric({shape: 'sphere', radiusStatus: 'unknown', radiusM: 6e6})).toBe('directions')
    expect(frameMetric({shape: 'sphere'})).toBe('directions')
    expect(frameMetric({shape: 'schematic'})).toBe('arrangement')
    expect(frameMetric({shape: 'inertial'})).toBe('distances')
  })
  test('placing in a relative frame goes toward a direction, and refuses distances', () => {
    const regions = [{id: 'skai', name: {en: 'Skai valley', zh: '斯凯河谷'}, geometry: square(0, 0, 100)}]
    const items = [
      {id: 'ulthar', region: 'skai', where: {kind: 'at' as const, position: [40, 60] as [number, number]}},
      {id: 'nir', where: {kind: 'toward' as const, of: 'ulthar', bearing: 'n'}},
      {id: 'hatheg', where: {kind: 'toward' as const, of: 'ulthar', bearing: 90, steps: 2}},
      {id: 'mid', where: {kind: 'between' as const, a: 'nir', b: 'hatheg'}},
      {id: 'far', where: {kind: 'beside' as const, of: 'ulthar', bearing: 'e', distanceM: 1000}},
    ]
    const {places, problems} = placeDescribed(items, {regions, frame: {shape: 'relative', step: 5}})
    expect(places.get('nir')!.position).toEqual([40, 65])
    expect(places.get('hatheg')!.position).toEqual([50, 60])
    expect(places.get('mid')!.position).toEqual([45, 62.5])
    expect(places.get('nir')!.placement).toEqual({basis: 'inferred', note: {en: 'north of ulthar', zh: 'ulthar北方'}})
    expect(problems).toEqual([{id: 'far', message: 'a relative frame has no distances: describe the place with toward'}])
    expect(() => placeDescribed(items, {regions, frame: {shape: 'relative'}, minSeparationM: 10})).toThrow(/frame units/)
    const close = placeDescribed([{id: 'a', where: {kind: 'at', position: [1, 1] as [number, number]}}, {id: 'b', where: {kind: 'at', position: [1.5, 1] as [number, number]}}], {regions, frame: {shape: 'relative'}, minSeparation: 1})
    expect(close.problems).toEqual([{id: 'b', message: 'a and b fall on one spot; describe one beside the other'}])
  })
  test('toward in a frame with distances needs the metres of a step', () => {
    const regions = [{id: 'r', name: {en: 'R'}, geometry: square(0, 0, 100)}]
    const items = [{id: 'a', where: {kind: 'at' as const, position: [10, 10] as [number, number]}}, {id: 'b', where: {kind: 'toward' as const, of: 'a', bearing: 'e'}}]
    expect(placeDescribed(items, {regions, frame: {shape: 'plane', unitM: 1000}}).problems).toEqual([{id: 'b', message: 'toward needs stepM (metres of a step) in a frame with distances'}])
    expect(placeDescribed(items, {regions, frame: {shape: 'plane', unitM: 1000}, stepM: 5000}).places.get('b')!.position).toEqual([15, 10])
    const sphere = placeDescribed([{id: 'a', where: {kind: 'at', position: [0, 0] as [number, number]}}, {id: 'b', where: {kind: 'toward', of: 'a', bearing: 'n'}}], {regions: [], frame: {shape: 'sphere', radiusM: 6_371_000}, stepM: 111_195})
    expect(sphere.places.get('b')!.position[1]).toBeCloseTo(1, 3)
    expect(() => placeDescribed(items, {regions, frame: {shape: 'plane', unitM: 1}, stepM: 0})).toThrow(/stepM/)
  })
})

describe('search: pointers and sources as facets, not reader text', () => {
  const pack = base({
    sources: [{id: 'tale', title: 'The Dream-Quest'}, {id: 'map', title: 'Dreamlands map'}],
    entities: [
      {id: 'ulthar', ref: 'w:place:ulthar', type: 'place' as const, name: {en: 'Ulthar'}, claims: ['c1'], cites: [{source: 'map', locator: {kind: 'map' as const, sheet: 'Zanzibar'}}],
        places: [{kind: 'place' as const, position: [1, 1] as [number, number], placement: {basis: 'inferred' as const, precision: 'city' as const}}]},
      {id: 'nir', ref: 'w:place:nir', type: 'place' as const, name: {en: 'Nir'}, claims: [], names: [{text: 'Nir', language: 'en', standing: 'original' as const, claims: [], cites: [{source: 'tale'}]}]},
      {id: 'kadath', ref: 'w:place:kadath', type: 'place' as const, name: {en: 'Kadath'}, claims: []},
    ],
  })
  test('cites, source and precision facets', () => {
    const facets = searchFacetsOf(pack, [citesFacet, sourceFacet, precisionFacet])
    expect(facetRefs(facets, 'cites', 'map')).toEqual(['w:place:ulthar'])
    expect(facetRefs(facets, 'cites', 'tale')).toEqual(['w:place:nir'])
    expect(facetRefs(facets, 'source', 'tale')).toEqual(['w:place:ulthar', 'w:place:nir'])
    expect(facetRefs(facets, 'source', 'map')).toEqual(['w:place:ulthar'])
    expect(facetRefs(facets, 'precision', 'city')).toEqual(['w:place:ulthar'])
    expect(facets.refs).not.toContain('w:place:kadath')
  })
  test('the default facets and the full text are unchanged', () => {
    expect(PROVENANCE_FACETS.map(f => f.name)).toEqual(['placement', 'verification', 'locator', 'checked', 'nature', 'realm'])
    expect(Object.keys(searchFacetsOf(pack).facets)).not.toContain('cites')
    const index = buildSearchIndex(searchDocumentsOf(pack))
    expect(searchContent(index, 'Zanzibar')).toEqual([])
    expect(searchContent(index, 'Dreamlands')).toEqual([])
  })
})

describe('evidence chunks with shared sources', () => {
  const big = () => {
    const sources = Array.from({length: 40}, (_, i) => ({id: `s${i}`, title: `Source ${i} with a long enough title to matter`, publisher: 'Publisher', year: 1900 + i}))
    const claims = Array.from({length: 3000}, (_, i) => ({id: `c${i}`, subject: `w:place:${i % 300}`, statement: {en: `Claim ${i}.`}, nature: 'editorial', confidence: 'medium',
      links: [{sourceId: `s${i % 40}`, relation: 'supports'}, {sourceId: `s${(i * 7) % 40}`, relation: 'supports'}]}))
    return base({sources, claims})
  }
  test('sources are written once; the chunks together are no larger than one evidence file', async () => {
    const pack = big()
    const inline = await splitEvidence(pack, {targetClaims: 300})
    const shared = await splitEvidence(pack, {targetClaims: 300, sources: 'shared', subjects: true})
    const total = (m: import('../../src/content/evidenceChunks').EvidenceManifest) => m.chunks.reduce((n: number, c) => n + c.bytes, 0) + (m.sources?.bytes ?? 0)
    const file = new TextEncoder().encode(serializeContentPack({...pack, entities: []})).length
    expect(total(inline.manifest)).toBeGreaterThan(file)
    expect(total(shared.manifest)).toBeLessThan(file * 1.05)
    expect(shared.manifest.sources).toMatchObject({id: 'sources', claims: 0, sources: 40})
    for (const chunk of shared.chunks.values()) if (chunk.id !== 'w#evidence-sources') expect(chunk.sources).toEqual([])
    expect(inline.manifest.sources).toBeUndefined()
    // Same claims in the same chunks.
    expect(shared.manifest.chunks.map(c => [c.id, c.claims])).toEqual(inline.manifest.chunks.map(c => [c.id, c.claims]))
    let fetched = 0
    const loader = createEvidenceLoader(shared.manifest, async entry => {fetched++; return shared.chunks.get(entry.id)!})
    const one = await loader.claims(['c7'])
    expect(one.claims.map(c => c.id)).toEqual(['c7'])
    expect(one.sources.map(s => s.id)).toEqual(['s7', 's9'])
    expect(fetched).toBe(2)
    const about = await loader.about('w:place:7')
    expect(about.claims.length).toBe(10)
    expect(about.sources.length).toBeGreaterThan(0)
    expect(fetched).toBeLessThanOrEqual(2 + shared.manifest.chunks.length)
    expect(await (await createEvidenceLoader(shared.manifest, async e => shared.chunks.get(e.id)!)).claims(['nope'])).toEqual({claims: [], sources: [], missing: ['nope']})
  })
  test('the id of the sources chunk is kept', async () => {
    await expect(splitEvidence(big(), {chunkOf: () => 'sources', sources: 'shared'})).rejects.toThrow(/kept for the shared sources/)
  })
})

describe('TimeText of two-ended spans', () => {
  const system = fictionalTimeSystem('d', {en: 'Dream years'}, {id: 'dy', label: {en: 'DY'}, era: {en: 'DY'}, epochOffset: 0})
  test('both ends relative', () => {
    const time = {older: 500, younger: 100, basis: 'fictional' as const,
      relativeOlder: {anchor: 'w:event:fall', direction: 'after' as const, amount: 500, approx: 'exact' as const}, relativeYounger: {anchor: 'w:event:quest', direction: 'before' as const, amount: 100, approx: 'about' as const}}
    const out = html(h(TimeText, {time, system, anchorName: ref => ({'w:event:fall': 'the Fall', 'w:event:quest': 'the Quest'})[ref]}))
    expect(out).toContain('data-relative="span"')
    expect(out).toContain('500 years after the Fall – about 100 years before the Quest')
    expect(html(h(TimeText, {time, system, relative: 'hide'}))).not.toContain('after the Fall')
  })
  test('an end without a statement shows its bound in the calendar', () => {
    const time = {older: 500, younger: 100, basis: 'fictional' as const, relativeOlder: {anchor: {value: 0}, direction: 'before' as const, amount: 500, approx: 'exact' as const}}
    const fallback = formatRelativeSpan(time, {fallback: end => `[${end}]`})
    expect(fallback).toBe('500 years ago – [younger]')
    const out = html(h(TimeText, {time, system, relative: 'replace', language: 'zh'}))
    expect(out).toContain('500年前至')
    expect(out).not.toContain('?')
  })
})

describe('the slots of a year', () => {
  const harptos = createDayCalendar({
    id: 'harptos', leap: [{every: 4, leap: true}], week: {length: 10, reset: 'slot'},
    slots: [{id: 'hammer', days: 30}, {id: 'midwinter', days: 1, intercalary: true}, {id: 'alturiak', days: 30}, {id: 'shieldmeet', days: 0, leapDays: 1, intercalary: true}, {id: 'ches', days: 30}],
  })
  test('first day, length and day of year of each slot', () => {
    const common = yearSlots(harptos, 1491)
    expect(common.map(s => s.id)).toEqual(['hammer', 'midwinter', 'alturiak', 'ches'])
    expect(common.map(s => s.dayOfYear)).toEqual([1, 31, 32, 62])
    for (const slot of common) expect(harptos.date(slot.first)).toMatchObject({year: 1491, slotId: slot.id, day: 1})
    const leap = yearSlots(harptos, 1492)
    expect(leap.map(s => [s.id, s.days, s.intercalary])).toEqual([['hammer', 30, false], ['midwinter', 1, true], ['alturiak', 30, false], ['shieldmeet', 1, true], ['ches', 30, false]])
    expect(leap[4].first - leap[0].first).toBe(62)
    expect(yearSlots(harptos, 1491, {empty: true}).map(s => s.days)).toEqual([30, 1, 30, 0, 30])
    expect(() => yearSlots(harptos, 1.5)).toThrow(RangeError)
  })
})

test('the checks know every built-in precision', () => {
  for (const {id} of PLACEMENT_PRECISIONS) expect(modelProblems(base({entities: [{id: 'x', ref: 'w:place:x', type: 'place' as const, name: {en: 'X'}, claims: [], places: [{kind: 'place' as const, position: [0, 0] as [number, number], placement: {basis: 'inferred' as const, precision: id}}]}]}))).toEqual([])
})
