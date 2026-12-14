import {describe, expect, test} from 'bun:test'
import {readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {
  CONTENT_PACK_FORMAT, alongLine, buildLedger, bpToCalendarYear, calendarYearToBP, checkChronoScale, checkLeg, checkLineage,
  claimFromSources, contentPackDigest, densifyGreatCircle, dispersalFeatures, dispersalFrames, finestChronoUnit, formatAge,
  formatAxisValue, fromCalendar, fromFictional, fromKa, fromMa, indexChronoScale, indexClaims, indexLineage, ledgerComparisons,
  legProgress, lineageAt, lineageDescendants, lineageGraphScene, lineagePath, makeRef, mergeContentPacks, panWindow, parseContentPack,
  parseRef, resolveChronoUnits, serializeContentPack, summarizeCauses, tallyLinks, timeToUnit, unitToTime, validateContentPack,
  visibleChronoBands, zoomWindow,
} from '../../src/content/index.ts'

const scale = {
  id: 'mini-ics', version: 't' as const, title: {en: 'Mini'}, nature: 'chronostratigraphic' as const, source: 'test',
  units: [
    {id: 'phan', parent: null, rank: 'eon' as const, name: {en: 'Phanerozoic'}, older: 538.8e6, younger: 0},
    {id: 'meso', parent: 'phan', rank: 'era' as const, name: {en: 'Mesozoic'}, older: 251.902e6, younger: 66e6},
    {id: 'ceno', parent: 'phan', rank: 'era' as const, name: {en: 'Cenozoic'}, older: 66e6, younger: 0},
    {id: 'cret', parent: 'meso', rank: 'period' as const, name: {en: 'Cretaceous'}, older: 143.1e6, younger: 66e6},
    {id: 'maas', parent: 'cret', rank: 'age' as const, name: {en: 'Maastrichtian', zh: '马斯特里赫特阶'}, older: 72.2e6, younger: 66e6},
    {id: 'dan', parent: 'ceno', rank: 'age' as const, name: {en: 'Danian'}, older: 66e6, younger: 61.6e6},
  ],
}

describe('time', () => {
  test('units convert to years BP without rewriting sources', () => {
    const input = fromMa(66.043, 66.043, 'radiometric', {olderUncertainty: 43000})
    expect(input.older).toBe(66043000)
    expect(formatAge(input)).toBe('66.043 ± 0.043 Ma')
    expect(fromKa(74).older).toBe(74000)
    expect(formatAge(fromKa(126, 10))).toBe('126–10 ka')
  })
  test('calendar years have no year zero', () => {
    expect(calendarYearToBP(1950)).toBe(0)
    expect(calendarYearToBP(1)).toBe(1949)
    expect(calendarYearToBP(-1)).toBe(1950)
    expect(bpToCalendarYear(1950)).toBe(-1)
    expect(bpToCalendarYear(calendarYearToBP(-2500))).toBe(-2500)
    expect(() => calendarYearToBP(0)).toThrow()
    expect(formatAge(fromCalendar(1346, 1353))).toBe('1,346 CE–1,353 CE')
    expect(formatAge(fromCalendar(-2200), 'zh')).toBe('公元前 2,200 年')
  })
  test('zoom keeps the anchor in place on linear and log axes', () => {
    const window = {older: 7e6, younger: -100}
    for (const mapping of [{}, {mode: 'log' as const, knee: 1000, origin: -100}]) {
      const anchor = 50000
      const before = timeToUnit(anchor, window, mapping)
      const zoomed = zoomWindow(window, anchor, 4, mapping)
      expect(timeToUnit(anchor, zoomed, mapping)).toBeCloseTo(before, 9)
      expect(zoomed.older - zoomed.younger).toBeLessThan(window.older - window.younger)
      expect(unitToTime(timeToUnit(12345, window, mapping), window, mapping)).toBeCloseTo(12345, 6)
    }
  })
  test('pan respects limits', () => {
    const limits = {older: 100, younger: 0}
    const moved = panWindow({older: 100, younger: 50}, -0.5, {}, limits)
    expect(moved).toEqual({older: 100, younger: 50})
    expect(panWindow({older: 100, younger: 50}, 0.5, {}, limits)).toEqual({older: 75, younger: 25})
  })
  test('fictional calendars keep larger-is-older storage and never map to Earth', () => {
    const ic = {kind: 'fictional' as const, id: 'imperial', label: {en: 'Imperial Calendar'}, era: {en: 'IC', zh: '帝国历'}}
    const interval = fromFictional(ic, 2302, 2304)
    expect(interval.older).toBeGreaterThan(interval.younger)
    expect(interval.basis).toBe('fictional')
    expect(formatAxisValue(ic, interval.older)).toBe('2,302 IC')
    expect(formatAxisValue(ic, interval.older, 'zh')).toBe('帝国历 2,302 年')
    const ages = {kind: 'fictional' as const, id: 'ages', label: {en: 'Ages'}, era: {en: 'TA'}, eraBefore: {en: 'BTA'}}
    expect(formatAxisValue(ages, fromFictional(ages, -10).older)).toBe('10 BTA')
  })
})

describe('chrono scale', () => {
  const index = indexChronoScale(scale)
  test('is well formed and resolves every rank at an age', () => {
    expect(checkChronoScale(scale)).toEqual([])
    const hit = resolveChronoUnits(index, 68e6)
    expect([hit.eon?.id, hit.era?.id, hit.period?.id, hit.age?.id]).toEqual(['phan', 'meso', 'cret', 'maas'])
    expect(finestChronoUnit(index, 68e6)!.id).toBe('maas')
    expect(finestChronoUnit(index, 63e6)!.id).toBe('dan')
  })
  test('reports broken scales', () => {
    const broken = {...scale, units: [...scale.units, {id: 'x', parent: 'maas', rank: 'period' as const, name: {en: 'X'}, older: 80e6, younger: 70e6}, {id: 'y', parent: 'nope', rank: 'age' as const, name: {en: 'Y'}, older: 1, younger: 2}]}
    const problems = checkChronoScale(broken).join('\n')
    expect(problems).toContain('x: rank period is not finer')
    expect(problems).toContain('x: extends outside maas')
    expect(problems).toContain('y: unknown parent')
    expect(problems).toContain('y: older bound is younger')
  })
  test('zooming reveals finer ranks', () => {
    const wide = visibleChronoBands(index, {older: 538.8e6, younger: 0}, 600, {minPixels: 20})
    const narrow = visibleChronoBands(index, {older: 75e6, younger: 60e6}, 600, {minPixels: 20})
    expect(wide.ranks.length).toBeLessThan(narrow.ranks.length)
    expect(narrow.ranks).toContain('age')
    for (const band of narrow.bands) expect(band.start).toBeLessThanOrEqual(band.end)
  })
})

const sources = [{id: 's1', title: 'Paper one', doi: '10.1/x'}, {id: 's2', title: 'Paper two'}]
const claims = [
  {id: 'c1', subject: 'evo:event:a', statement: {en: 'A'}, nature: 'scientific' as const, confidence: 'high' as const, links: [{sourceId: 's1', relation: 'supports' as const, pages: '3'}]},
  {id: 'c2', subject: 'evo:event:b', statement: {en: 'B'}, nature: 'scientific' as const, confidence: 'medium' as const, links: [{sourceId: 's2', relation: 'supports' as const}, {sourceId: 's1', relation: 'contradicts' as const}]},
]
const marine = {en: 'Marine genera, compendium X'}
const events = [
  {id: 'a', ref: 'evo:event:a', kind: 'extinction' as const, title: {en: 'A'}, time: fromMa(252, 251.9), claims: ['c1'],
    measures: [{metric: 'genus-loss', scope: marine, value: 56, low: 50, high: 60, unit: '%' as const, claimId: 'c1'}],
    causes: [{id: 'h1', label: {en: 'Volcanism'}, status: 'leading' as const, claims: [{sourceId: 's1', relation: 'supports' as const}, {sourceId: 's2', relation: 'supports' as const}]}, {id: 'h2', label: {en: 'Impact'}, status: 'rejected' as const, claims: [{sourceId: 's2', relation: 'contradicts' as const}]}]},
  {id: 'b', ref: 'evo:event:b', kind: 'extinction' as const, title: {en: 'B'}, time: fromMa(66.1, 65.9), claims: ['c2'],
    measures: [{metric: 'genus-loss', scope: marine, value: 40, unit: '%' as const, claimId: 'c2'}, {metric: 'species-loss', scope: {en: 'All species, model Y'}, value: 76, unit: '%' as const, claimId: 'c2'}]},
  {id: 'c', ref: 'evo:event:c', kind: 'extinction' as const, title: {en: 'C'}, time: fromMa(445, 443), claims: ['c1'],
    measures: [{metric: 'genus-loss', scope: {en: 'All genera, other dataset'}, value: 85, unit: '%' as const, claimId: 'c1'}]},
  {id: 'd', ref: 'evo:event:d', kind: 'climate' as const, title: {en: 'D'}, time: fromMa(56, 55.8), claims: []},
]

describe('ledger', () => {
  test('ranks severity only within one metric, unit and scope', () => {
    const comparisons = ledgerComparisons(events)
    expect(comparisons[0]).toMatchObject({metric: 'genus-loss', count: 2})
    const rows = buildLedger(events, {kinds: ['extinction'], comparison: comparisons[0].key, sort: 'severity'})
    expect(rows.map(r => [r.event.id, r.rank])).toEqual([['a', 1], ['b', 2], ['c', undefined]])
  })
  test('sorts by age and filters by window', () => {
    expect(buildLedger(events).map(r => r.event.id)).toEqual(['c', 'a', 'b', 'd'])
    expect(buildLedger(events, {window: {older: 100e6, younger: 0}}).map(r => r.event.id)).toEqual(['b', 'd'])
  })
  test('summarizes cause evidence', () => {
    const causes = summarizeCauses(events[0])
    expect(causes.map(c => [c.hypothesis.id, c.supports, c.contradicts])).toEqual([['h1', 2, 0], ['h2', 0, 1]])
  })
})

describe('evidence', () => {
  test('refs, tallies and wrapping older source lists', () => {
    expect(parseRef(makeRef('homo', 'entity', 'out:of:africa'))).toEqual({producer: 'homo', type: 'entity', id: 'out:of:africa'})
    expect(parseRef('bad')).toBeNull()
    expect(tallyLinks(claims[1].links)).toEqual({supports: 1, contradicts: 1, contextualizes: 0, sources: 2})
    const claim = claimFromSources('homo:entity:x', {en: 'X'}, ['s1', 's2'], {locators: {s1: '12–14'}})
    expect(claim.links).toEqual([{sourceId: 's1', relation: 'supports', pages: '12–14'}, {sourceId: 's2', relation: 'supports'}])
    expect(indexClaims(claims, sources).bySubject.get('evo:event:b')![0].id).toBe('c2')
  })
})

const leg = (extra = {}) => ({id: 'l1', from: {kind: 'place' as const, position: [36, 0] as [number, number]}, to: {kind: 'place' as const, position: [100, 10] as [number, number]}, time: fromKa(70, 50), routeStatus: 'schematic' as const, frame: 'present-day' as const, claims: [], ...extra})
describe('dispersal', () => {
  test('great-circle densification keeps endpoints and bounds step length', () => {
    const line = densifyGreatCircle([[0, 0], [90, 0]], 10)
    expect(line[0]).toEqual([0, 0])
    expect(line.at(-1)).toEqual([90, 0])
    expect(line.length).toBe(10)
    const across = densifyGreatCircle([[170, 0], [-170, 0]], 5)
    for (const [lon] of across) expect(Math.abs(lon)).toBeGreaterThanOrEqual(170 - 1e-9)
  })
  test('progress follows the age cursor and the travelled path ends at the head', () => {
    expect(legProgress(leg(), 80000)).toBe(0)
    expect(legProgress(leg(), 60000)).toBeCloseTo(0.5)
    expect(legProgress(leg(), 40000)).toBe(1)
    const {position} = alongLine([[0, 0], [90, 0]], 0.5)
    expect(position[0]).toBeCloseTo(45)
    const frames = dispersalFrames([{id: 'd', ref: 'homo:dispersal:d', title: {en: 'D'}, subject: 'homo:entity:s', subjectKind: 'population', legs: [leg()], claims: []}], 60000)
    expect(frames).toHaveLength(1)
    expect(frames[0].travelled.at(-1)).toEqual(frames[0].head)
    expect(dispersalFeatures([{id: 'd', ref: 'r', title: {en: 'D'}, subject: 's', subjectKind: 'population', legs: [leg()], claims: []}])[0].properties!.status).toBe('schematic')
  })
  test('legs cannot claim more than their evidence', () => {
    expect(checkLeg(leg())).toEqual([])
    expect(checkLeg(leg({routeStatus: 'evidenced-waypoints' as const, claims: ['c1']})).join()).toContain('needs via places')
    expect(checkLeg(leg({routeStatus: 'inferred' as const})).join()).toContain('has no claims')
    expect(checkLeg(leg({frame: {model: 'CAO2024' as const, ageMa: -1}})).join()).toContain('non-negative ageMa')
  })
})

const tree: import('../../src/content/types').LineageTree = {id: 'y', ref: 'homo:tree:y', kind: 'y-haplogroup', title: {en: 'Y'}, nodes: [
  {id: 'A', parent: null, label: 'A', claims: [], age: fromKa(300, 200)},
  {id: 'BT', parent: 'A', label: 'BT', claims: []},
  {id: 'CT', parent: 'BT', label: 'CT', claims: [], age: fromKa(90, 60)},
  {id: 'B', parent: 'BT', label: 'B', claims: []},
], alternatives: [{id: 'alt', edges: [['A', 'CT']], claims: []}]}
describe('lineage', () => {
  test('indexes paths, descendants and ages', () => {
    const index = indexLineage(tree)
    expect(checkLineage(tree)).toEqual([])
    expect(lineagePath(index, 'CT').map(n => n.id)).toEqual(['A', 'BT', 'CT'])
    expect(lineageDescendants(index, 'BT').map(n => n.id).sort()).toEqual(['B', 'CT'])
    expect(lineageAt(index, 70000).map(n => n.id)).toEqual(['CT'])
  })
  test('detects cycles and builds a graph scene with alternative edges', () => {
    const cyclic = {...tree, nodes: [{id: 'p', parent: 'q', label: 'p', claims: []}, {id: 'q', parent: 'p', label: 'q', claims: []}]}
    expect(checkLineage(cyclic).join()).toContain('cycle')
    const {scene, ids} = lineageGraphScene(tree)
    expect(scene.nodes[2]).toMatchObject({id: 2, parent: 1, label: 'CT'})
    expect(scene.edges).toEqual([[0, 2, 1]])
    expect(ids[2]).toBe('CT')
  })
})

const pack = () => ({format: CONTENT_PACK_FORMAT as typeof CONTENT_PACK_FORMAT, id: 'test', version: '1' as const, producer: 'evo', generatedAt: '2026-12-07', sources, claims, events, trees: [tree], scales: [scale],
  dispersals: [{id: 'd', ref: 'homo:dispersal:d', title: {en: 'D'}, subject: 'homo:entity:s', subjectKind: 'population' as const, legs: [leg()], claims: ['c1']}]})
describe('content pack', () => {
  test('a consistent pack validates and serializes stably', async () => {
    expect(validateContentPack(pack())).toEqual([])
    const reordered = JSON.parse(JSON.stringify(pack()), (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v)
    expect(serializeContentPack(reordered)).toBe(serializeContentPack(pack()))
    expect(await contentPackDigest(reordered)).toBe(await contentPackDigest(pack()))
    expect(parseContentPack(serializeContentPack(pack())).id).toBe('test')
  })
  test('rejects measures without claims, claims without sources and missing scope', () => {
    const bad: import('../../src/content/types').ContentPack = pack()
    bad.claims = [...claims, {id: 'c3', subject: 'x', statement: {en: 'x'}, nature: 'scientific', confidence: 'low', links: [{sourceId: 'missing', relation: 'supports'}]}]
    bad.events = [{...events[0], measures: [{metric: 'genus-loss', scope: {en: ''}, unit: '%', claimId: 'nope'}]}]
    const messages = validateContentPack(bad).map(p => `${p.path}: ${p.message}`).join('\n')
    expect(messages).toContain('unknown source missing')
    expect(messages).toContain('unknown claim nope')
    expect(messages).toContain('scope (口径) is required')
    expect(messages).toContain('measure has no value')
    expect(() => parseContentPack(bad)).toThrow('Invalid content pack')
  })
  test('merging reports conflicting ids and differing time axes', () => {
    const other = {...pack(), id: 'other', producer: 'homo', sources: [{id: 's1', title: 'Different'}], timeAxis: {kind: 'fictional' as const, id: 'f', label: {en: 'F'}, era: {en: 'F'}}}
    const {pack: merged, conflicts} = mergeContentPacks('both', [pack(), other])
    expect(merged.sources.find(s => s.id === 's1')!.title).toBe('Paper one')
    expect(conflicts.join()).toContain('sources/s1')
    expect(conflicts.join()).toContain('timeAxis')
  })
})

test('content stays independent of React, databases and the renderer', () => {
  const dir = join(import.meta.dir, '../../src/content')
  for (const name of readdirSync(dir)) {
    const text = readFileSync(join(dir, name), 'utf8')
    for (const [, path] of text.matchAll(/from '([^']+)'/g)) expect(path).not.toMatch(/^(react|three|pg|@neondatabase)|\.\.\/(react|three|render|server)\//)
  }
})
