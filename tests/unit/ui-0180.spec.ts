import {describe, expect, test} from 'bun:test'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {fictionalTimeSystem} from '../../src/content/calendar.ts'
import {frameTree, nestingTree} from '../../src/content/frames.ts'
import {realmTree} from '../../src/content/model.ts'
import {createRegistry} from '../../src/content/registry.ts'
import {createScanSearch, searchContent, searchDocumentsOf} from '../../src/content/search.ts'
import {buildSearchIndex} from '../../src/content/searchIndex.ts'
import {facetCounts, facetFilter, facetRefs, mergeSearchFacets, PROVENANCE_FACETS, SEARCH_FACETS_FORMAT, searchFacetsOf} from '../../src/content/searchFacets.ts'
import {EraList, LocatorCite, NameCard, NestingDiagram, PlacementBadge, PlacementLegend, placementBases, TimeText, VerificationMark} from '../../src/react/model/index.ts'

// 0.18.0 lib-ui (docs/ui-0180.md): React components of the content model's provenance, time and nesting fields, and
// search facets that stay out of the reader's full text.
const html = (element: React.ReactNode) => renderToStaticMarkup(element)
const registry = createRegistry([{id: 'site', label: {en: 'Site'}, placementBases: [{id: 'traced', label: {en: 'Traced from the game map', zh: '游戏地图描摹'}, nature: 'editorial', rank: 1.5}],
  locatorKinds: [{id: 'episode', label: {en: 'Episode', zh: '集'}, required: ['extra'], format: (l, lang) => `${lang === 'zh' ? '第' : 'ep. '}${l.extra?.episode}${lang === 'zh' ? '集' : ''}`}]}])

const pack = {
  format: 'orbcraft.content/v1' as const, id: 'p', producer: 'demo', generatedAt: '2026-01-01T00:00:00Z', version: '1' as const, title: {en: 'P'}, sources: [{id: 's', title: 'The Book'}],
  claims: [
    {id: 'c1', subject: 'demo:place:city', statement: {en: 'x'}, nature: 'editorial' as const, confidence: 'medium' as const, links: [{sourceId: 's', relation: 'supports' as const, locator: {kind: 'book' as const, chapter: '7', page: '113', checked: true}}]},
    {id: 'c2', subject: 'demo:place:tower', statement: {en: 'y'}, nature: 'illustrative' as const, confidence: 'low' as const, links: [{sourceId: 's', relation: 'supports' as const, locator: {kind: 'game' as const, area: 'Mondstadt', checked: false}}]},
    {id: 'c3', subject: 'demo:event:fall', statement: {en: 'z'}, nature: 'editorial' as const, confidence: 'high' as const, links: [{sourceId: 's', relation: 'supports' as const, pages: '4-5'}]},
  ],
  entities: [
    {id: 'city', ref: 'demo:place:city', type: 'place' as const, name: {en: 'Old City', zh: '旧城'}, summary: {en: 'never shown on a names-only card'}, claims: ['c1'],
      names: [{text: '旧城', language: 'zh-Hans', standing: 'editorial' as const, claims: [], verification: 'unverified' as const}, {text: 'Old City', language: 'en', standing: 'original' as const, claims: ['c1'], verification: 'verified' as const}],
      places: [{kind: 'place' as const, position: [10, 20] as [number, number], label: {en: 'Gate'}, placement: {basis: 'stated' as const, claims: ['c1'], note: {en: 'ch. 7'}}},
        {kind: 'place' as const, position: [10, 20] as [number, number], label: {en: 'Undercity'}, level: {index: -1}, placement: {basis: 'traced' as const}}]},
    {id: 'tower', ref: 'demo:place:tower', type: 'place' as const, name: {en: 'Tower'}, claims: ['c2'], places: [{kind: 'place' as const, position: [1, 2] as [number, number], placement: {basis: 'unverified' as const}}]},
    {id: 'void', ref: 'demo:realm:void', type: 'realm' as const, name: {en: 'The Void'}, claims: [], realm: {within: 'demo:place:city', relation: 'below' as const}},
    {id: 'plain', ref: 'demo:place:plain', type: 'place' as const, name: {en: 'Plain Town'}, claims: []},
  ],
  events: [{id: 'fall', ref: 'demo:event:fall', kind: 'battle' as const, title: {en: 'Fall of the Tower'}, time: {older: 100, younger: 100, basis: 'fictional' as const}, claims: ['c3'], placement: {basis: 'inferred' as const}}],
}

describe('PlacementBadge and PlacementLegend', () => {
  test('glyph, label, data attributes; compact keeps the label for screen readers', () => {
    const full = html(h(PlacementBadge, {placement: {basis: 'stated', note: {en: 'ch. 7'}}}))
    expect(full).toContain('data-basis="stated"')
    expect(full).toContain('data-nature="editorial"')
    expect(full).toContain('title="Stated in the work: ch. 7"')
    expect(full).toContain('aria-hidden="true">◆</span>')
    const compact = html(h(PlacementBadge, {basis: 'unverified', compact: true, language: 'zh'}))
    expect(compact).toContain('待核')
    expect(compact).toContain('position:absolute')
    expect(html(h(PlacementBadge, {}))).toBe('')
  })
  test('a basis a profile adds: its label and rank, the glyph of its nature; unknown ids show as they are', () => {
    const traced = html(h(PlacementBadge, {basis: 'traced', registry, language: 'zh'}))
    expect(traced).toContain('游戏地图描摹')
    expect(traced).toContain('◇')
    expect(html(h(PlacementBadge, {basis: 'mystery'}))).toContain('mystery')
    expect(html(h(PlacementBadge, {basis: 'stated', glyphs: {stated: '★'}}))).toContain('★')
    expect(placementBases(registry).map(b => b.id)).toEqual(['measured', 'stated', 'traced', 'inferred', 'schematic', 'unverified'])
    const legend = html(h(PlacementLegend, {registry, counts: {stated: 3}}))
    expect(legend.match(/<li>/g)!.length).toBe(6)
    expect(legend).toContain('(3)')
  })
  test('claims behind a placement render once each', () => {
    const out = html(h(PlacementBadge, {placement: {basis: 'stated', claims: ['c1', 'c2']}, renderClaim: id => h('sup', null, id)}))
    expect(out).toContain('<sup>c1</sup><')
    expect(out).toContain('<sup>c2</sup>')
  })
})

describe('LocatorCite', () => {
  test('formats by kind, marks checking for screen readers, links only web addresses', () => {
    const book = html(h(LocatorCite, {locator: {kind: 'book', chapter: '7', page: '113', checked: true}, showKind: true}))
    expect(book).toContain('Book: ')
    expect(book).toContain('ch. 7, p. 113')
    expect(book).toContain('checked in the source')
    expect(book).toContain('data-checked="true"')
    const zh = html(h(LocatorCite, {locator: {kind: 'book', chapter: '7', checked: false}, language: 'zh'}))
    expect(zh).toContain('第7章')
    expect(zh).toContain('未对照原作')
    expect(html(h(LocatorCite, {locator: {kind: 'url', url: 'https://example.org/a'}}))).toContain('href="https://example.org/a"')
    expect(html(h(LocatorCite, {locator: {kind: 'url', url: 'javascript:alert(1)'}}))).not.toContain('href=')
  })
  test('injected formatters by kind, then the profile, then built-in; older links show pages', () => {
    const custom = html(h(LocatorCite, {locator: {kind: 'game', quest: 'Prologue'}, format: {game: l => h('b', null, `Q:${l.quest}`)}}))
    expect(custom).toContain('<b>Q:Prologue</b>')
    expect(html(h(LocatorCite, {locator: {kind: 'game', quest: 'Prologue'}, format: {game: () => undefined}}))).toContain('quest Prologue')
    expect(html(h(LocatorCite, {locator: {kind: 'episode', extra: {episode: '12'}}, registry, language: 'zh'}))).toContain('第12集')
    expect(html(h(LocatorCite, {link: {pages: '4-5'}}))).toContain('pp. 4-5')
    expect(html(h(LocatorCite, {link: {}}))).toBe('')
  })
})

describe('VerificationMark, NameCard', () => {
  test('待核 and 已核, nothing when unset', () => {
    expect(html(h(VerificationMark, {verification: 'unverified', language: 'zh'}))).toContain('待核')
    expect(html(h(VerificationMark, {verification: 'verified', language: 'zh'}))).toContain('已核')
    expect(html(h(VerificationMark, {}))).toBe('')
    expect(html(h(VerificationMark, {verification: 'disputed', labels: {disputed: {en: 'Disputed'}}}))).toContain('Disputed')
  })
  test('names-only card: names by standing with lang and verification, places with placement and level, never summary', () => {
    const card = html(h(NameCard, {entity: pack.entities[0], registry, href: '/e/city', headingLevel: 2}))
    expect(card).toMatch(/^<article[^>]*aria-labelledby="oc-card-demo_place_city"/)
    expect(card).toContain('<h2 id="oc-card-demo_place_city"')
    expect(card).toContain('href="/e/city"')
    expect(card.indexOf('Old City</span>')).toBeLessThan(card.indexOf('旧城</span>'))
    expect(card).toContain('lang="zh-Hans"')
    expect(card).toContain('data-verification="unverified"')
    expect(card).toContain('level -1')
    expect(card).toContain('Traced from the game map')
    expect(card).not.toContain('never shown')
    const realm = html(h(NameCard, {entity: pack.entities[2], renderRef: ref => h('a', {href: `#${ref}`}, 'Old City')}))
    expect(realm).toContain('below <a href="#demo:place:city">Old City</a>')
  })
})

describe('TimeText and EraList', () => {
  const system = {...fictionalTimeSystem('w', {en: 'W'}, {id: 'ar', label: {en: 'AR'}, era: {en: 'AR'}, epochOffset: 1000}),}
  const ordinal = {id: 'ages', kind: 'ordinal' as const, label: {en: 'Ages'}, eras: [{id: 'dawn', name: {en: 'Dawn'}, older: 3000, younger: 2000}, {id: 'storm', name: {en: 'Storm'}, older: 2000, younger: 1000}]}
  const both = {...system, calendars: [...system.calendars, ordinal]}
  test('a relative time beside, instead of, or without its interval', () => {
    const time = {older: 2100, younger: 2000, basis: 'fictional' as const, relative: {anchor: 'demo:event:fall', direction: 'before' as const, amount: 1000, approx: 'more-than' as const}}
    const beside = html(h(TimeText, {time, system, anchorName: () => 'the Fall'}))
    expect(beside).toContain('more than 1,000 years before the Fall')
    expect(beside).toContain('data-relative="more-than"')
    const replace = html(h(TimeText, {time, system, relative: 'replace', language: 'zh', anchorName: () => '陷落'}))
    expect(replace).toContain('陷落之前1,000多年')
    expect(replace).toContain('title=')
    expect(html(h(TimeText, {time, system, relative: 'hide'}))).not.toContain('before')
  })
  test('ordinal eras: names, the current ones marked, buttons with onSelect', () => {
    expect(html(h(TimeText, {time: {older: 2500, younger: 1500, basis: 'ordinal', display: 'ages'}, system: both}))).toContain('Dawn–Storm')
    const list = html(h(EraList, {calendar: both, current: 1500}))
    expect(list).toContain('aria-label="Ages"')
    expect(list).toMatch(/data-era="storm" aria-current="true"/)
    expect(list).not.toMatch(/data-era="dawn" aria-current/)
    expect(html(h(EraList, {calendar: ordinal, onSelect() {}}))).toContain('role="button" tabindex="0"')
    expect(html(h(EraList, {calendar: system}))).toBe('')
  })
})

describe('NestingDiagram', () => {
  const frames = [
    {id: 'space', label: {en: 'Realmspace'}, shape: 'inertial' as const, nature: 'illustrative' as const},
    {id: 'toril', label: {en: 'Toril'}, shape: 'sphere' as const, radiusM: 6e6, nature: 'illustrative' as const, parent: {frame: 'space' as const, position: [0, 0] as [number, number]}},
    {id: 'faerun', label: {en: 'Faerûn'}, shape: 'plane' as const, nature: 'illustrative' as const, parent: {frame: 'toril' as const, position: [0, 0] as [number, number]}},
    {id: 'moon', label: {en: 'Selûne'}, shape: 'sphere' as const, radiusM: 1e6, nature: 'illustrative' as const, parent: {frame: 'space' as const, position: [0, 0] as [number, number]}},
  ]
  test('boxes: a tree of treeitems, one tabbable, levels and selection for screen readers', () => {
    const svg = html(h(NestingDiagram, {roots: frameTree(frames), title: 'Frames', selected: 'faerun', describe: n => `${n.children.length} inside`}))
    expect(svg).toContain('role="tree" aria-label="Frames"')
    expect(svg.match(/role="treeitem"/g)!.length).toBe(4)
    expect(svg.match(/tabindex="0"/g)!.length).toBe(1)
    expect(svg).toMatch(/aria-label="Faerûn, 0 inside" aria-selected="true" tabindex="0"/)
    expect(svg).toContain('aria-level="3"')
    expect(svg).toContain('<title>Realmspace — 2 inside</title>')
    expect(svg).toContain('stroke-width="3"')
  })
  test('default fills keep the labels at WCAG AA contrast (4.5:1) at every depth', () => {
    const deep = nestingTree(Array.from({length: 7}, (_, i) => ({id: `d${i}`, parent: i ? `d${i - 1}` : undefined})), n => n.id, n => n.parent)
    const svg = html(h(NestingDiagram, {roots: deep, title: 'Deep'}))
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    // 0.27.0: a fill is `var(--oc-nesting-fill-N, #grey)`: the grey is what shows without styles/components.css (which
    // derives the tints from the tokens; tests/unit/styles-0270.spec.ts checks those).
    const fills = [...new Set([...svg.matchAll(/fill="var\(--oc-nesting-fill-\d, (#[0-9a-f]{6})\)"/g)].map(m => m[1]))]
    expect(fills.length).toBeGreaterThan(3)
    for (const fill of fills) expect((luminance(fill) + 0.05) / (luminance('#111111') + 0.05), fill).toBeGreaterThan(4.5)
  })
  test('rings: annulus sectors, a full root disc, labels where they fit', () => {
    const svg = html(h(NestingDiagram, {roots: realmTree(pack), layout: 'rings', title: 'Realms', width: 300, height: 300}))
    expect(svg).toContain('viewBox="0 0 300 300"')
    expect(svg).toContain('fill-rule="evenodd"')
    expect(svg.match(/<path /g)!.length).toBe(2)
    expect(svg).toContain('>Old City</text>')
    const many = nestingTree(Array.from({length: 40}, (_, i) => ({id: `n${i}`, parent: i ? 'n0' : undefined, name: 'A rather long realm name'})), n => n.id, n => n.parent)
    const crowded = html(h(NestingDiagram, {roots: many, layout: 'rings', title: 'Crowded', width: 200, height: 200}))
    expect(crowded.match(/<text/g)?.length ?? 0).toBeLessThan(5)
  })
})

describe('search facets: provenance filters beside the full text', () => {
  const facets = searchFacetsOf(pack)
  test('values per facet with refs in pack order; compact and JSON-safe', () => {
    expect(facets.format).toBe(SEARCH_FACETS_FORMAT)
    expect(facets.refs).toEqual(['demo:place:city', 'demo:place:tower', 'demo:realm:void', 'demo:event:fall'])
    const of = (name: string) => Object.fromEntries(Object.keys(facets.facets[name]).map(value => [value, facetRefs(facets, name, value)]))
    expect(of('placement')).toEqual({stated: ['demo:place:city'], traced: ['demo:place:city'], unverified: ['demo:place:tower'], inferred: ['demo:event:fall']})
    expect(facets.facets.placement).toEqual({stated: [0], traced: [0], unverified: [1], inferred: [3]})
    expect(of('verification')).toEqual({unverified: ['demo:place:city'], verified: ['demo:place:city']})
    expect(of('locator')).toEqual({book: ['demo:place:city'], game: ['demo:place:tower']})
    expect(of('checked')).toEqual({yes: ['demo:place:city'], no: ['demo:place:tower']})
    expect(of('nature')).toEqual({editorial: ['demo:place:city', 'demo:event:fall'], illustrative: ['demo:place:tower']})
    expect(of('realm')).toEqual({realm: ['demo:realm:void']})
    expect(JSON.parse(JSON.stringify(facets))).toEqual(facets)
  })
  test('filters both searches, and the reader text holds none of it', () => {
    const docs = searchDocumentsOf(pack)
    const index = buildSearchIndex(docs)
    expect(searchContent(index, 'unverified')).toEqual([])
    expect(searchContent(index, 'stated')).toEqual([])
    const where = facetFilter(facets, index.refs, {placement: ['stated', 'unverified'], nature: ['illustrative']})
    expect(searchContent(index, 'o', {where, limit: 99, within: true}).map(h => h.ref)).toEqual(['demo:place:tower'])
    expect(searchContent(index, 'o', {limit: 99, within: true}).length).toBeGreaterThan(1)
    const scan = createScanSearch(docs)
    const scanWhere = facetFilter(facets, docs.map(d => d.ref), {placement: ['stated', 'inferred']})
    expect(scan.search('o', {where: scanWhere, limit: 99}).map(h => h.ref).sort()).toEqual(['demo:event:fall', 'demo:place:city'])
    expect(facetFilter(facets, index.refs, {placement: []})).toBe(undefined)
    expect(searchContent(index, 'o', {where: facetFilter(facets, index.refs, {nonesuch: ['x']})})).toEqual([])
  })
  test('counts, merges and facets of your own', () => {
    expect(facetCounts(facets).placement).toEqual({stated: 1, traced: 1, unverified: 1, inferred: 1})
    expect(facetCounts(facets, ['demo:place:tower']).placement).toEqual({stated: 0, traced: 0, unverified: 1, inferred: 0})
    const type = {name: 'type', entity: (e: import('../../src/content/types').ContentEntity) => [e.type]}
    const own = searchFacetsOf(pack, [...PROVENANCE_FACETS, type])
    expect(facetRefs(own, 'type', 'realm')).toEqual(['demo:realm:void'])
    expect(facetRefs(own, 'type', 'place')).toEqual(['demo:place:city', 'demo:place:tower', 'demo:place:plain'])
    const merged = mergeSearchFacets(facets, {format: SEARCH_FACETS_FORMAT, refs: ['other:x', 'demo:place:city'], facets: {placement: {stated: [0, 1]}, custom: {a: [0]}}})
    expect(facetRefs(merged, 'placement', 'stated')).toEqual(['demo:place:city', 'other:x'])
    expect(facetRefs(merged, 'custom', 'a')).toEqual(['other:x'])
    expect(merged.refs.length).toBe(5)
    // A ref that is two documents (an index of several packs) passes for both.
    const twice = facetFilter(facets, ['demo:place:tower', 'x', 'demo:place:tower'], {placement: ['unverified']})
    expect([0, 1, 2].map(twice!)).toEqual([true, false, true])
  })
  test('the pack is not modified', () => {
    const before = JSON.stringify(pack)
    searchFacetsOf(pack)
    html(h(NameCard, {entity: pack.entities[0]}))
    expect(JSON.stringify(pack)).toBe(before)
  })
})
