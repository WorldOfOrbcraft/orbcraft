import {testContext} from './canvas-fixture'
import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {
  coreProfile, createRegistry, decodeRegionLayers, encodeRegionLayers, extendRegistry, localized, localizedOptional,
  NAME_STANDING_LABELS, NAME_VERIFICATION_LABELS, nameStandingLabel, nameVerificationLabel, sameRegionGeometry, sameRegionLayers, sameRing,
  type ContentPack, type RegionLayer,
} from '../../src/content/index.ts'
import {
  formatLocator, formatPlacement, modelProfile, placementAlong, placementBasis, placementLabel, placementPrecisions, placePlacements,
  precisionLabel, modelProblems,
} from '../../src/content/model.ts'
import {expandWhere, placeDescribed} from '../../src/content/placing.ts'
import {placementFacet} from '../../src/content/searchFacets.ts'
import {nudgeOffsets, offsetLabelCandidates, regionLabelAnchors, regionLabelCandidates, visibleRegionLabelCandidates} from '../../src/labels/index.ts'
import {createRegionPainter, planeFrameProjection} from '../../src/overlays/index.ts'
import {NameList} from '../../src/react/content/Names.tsx'
import {NameCard, placementBases, PlacementBadge, verificationLabels, VerificationMark} from '../../src/react/model/index.ts'

// 0.24.0 lib-content (docs/content-0240.md): cycle-aware region equality, partial texts, verification labels, profile
// wording, the `where` shorthand, line places with several placements and more candidates for region labels.

const square = (x: number, y: number, s: number) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]
/** Two regions sharing an edge, each ring starting in the middle of an edge, not at a junction. */
const layer = (): RegionLayer => ({
  id: 'l', title: {en: 'L'}, claims: [], regions: [
    {id: 'a', name: {en: 'A'}, geometry: {type: 'Polygon', coordinates: [[[0, 0.5], [0, 0], [1, 0], [1, 1], [0, 1], [0, 0.5]]]}},
    {id: 'b', name: {en: 'B'}, geometry: {type: 'Polygon', coordinates: [[[2, 0.5], [2, 1], [1, 1], [1, 0], [2, 0], [2, 0.5]]]}},
  ],
})

describe('round trips with rings as cycles (arda)', () => {
  test('the default encoding gives the same figures from other starts; sameRegionLayers says so', () => {
    const source = layer()
    const back = decodeRegionLayers(encodeRegionLayers(source))
    expect(JSON.stringify(back[0].regions.map(r => r.geometry))).not.toBe(JSON.stringify(source.regions.map(r => r.geometry)))
    expect(sameRegionLayers(back, source)).toBe(true)
    expect(sameRegionLayers(back, [source])).toBe(true)
    // ringStarts: true keeps the starts, so a plain equality holds too.
    const exact = decodeRegionLayers(encodeRegionLayers(source, {ringStarts: true}))
    expect(JSON.stringify(exact[0].regions.map(r => r.geometry))).toBe(JSON.stringify(source.regions.map(r => r.geometry)))
    expect(sameRegionLayers(exact, source)).toBe(true)
  })
  test('a different vertex, direction, field or order is not the same', () => {
    const ring = square(0, 0, 1)
    expect(sameRing(ring, [[1, 0], [1, 1], [0, 1], [0, 0], [1, 0]])).toBe(true)
    expect(sameRing(ring, [[1, 0], [1, 1], [0, 1], [0, 0]])).toBe(true)
    expect(sameRing(ring, [...ring].reverse())).toBe(false)
    expect(sameRing(ring, square(0, 0, 2))).toBe(false)
    expect(sameRegionGeometry({type: 'Polygon', coordinates: [ring]}, {type: 'MultiPolygon', coordinates: [[ring]]})).toBe(false)
    const a = layer(), b = layer()
    b.regions[1] = {...b.regions[1], name: {en: 'Other'}}
    expect(sameRegionLayers(a, b)).toBe(false)
    expect(sameRegionLayers(a, {...layer(), regions: [...layer().regions].reverse()})).toBe(false)
    // An undefined field counts as absent.
    expect(sameRegionLayers(a, {...layer(), regions: layer().regions.map(r => ({...r, parent: undefined}))})).toBe(true)
  })
  test('rings with a repeated vertex find the right turn', () => {
    const ring = [[0, 0], [1, 0], [0, 0], [0, 1], [0, 0]]
    expect(sameRing(ring, [[0, 0], [0, 1], [0, 0], [1, 0], [0, 0]])).toBe(true)
    expect(sameRing(ring, [[1, 0], [0, 0], [0, 1], [0, 0], [1, 0]])).toBe(true)
  })
  test('the input is not changed', () => {
    const source = layer(), before = JSON.stringify(source)
    sameRegionLayers(decodeRegionLayers(encodeRegionLayers(source)), source)
    expect(JSON.stringify(source)).toBe(before)
  })
})

describe('partial texts (glorantha, dune, teyvat, rune-world)', () => {
  test('localized reads a text without English as the sites\' pick does', () => {
    const pick = (text: Partial<{en: string; zh: string}> | undefined, lang: 'en' | 'zh') => text?.[lang] ?? text?.[lang === 'zh' ? 'en' : 'zh'] ?? ''
    for (const text of [{zh: '中'}, {en: 'E'}, {en: 'E', zh: '中'}, {en: '', zh: '中'}, {}, undefined]) for (const lang of ['en', 'zh'] as const) {
      expect(localized(text, lang)).toBe(pick(text, lang))
    }
    expect(localizedOptional({zh: '中'})).toBe('中')
  })
})

describe('verification labels and profile wording (teyvat, westeros, scp)', () => {
  test('NAME_VERIFICATION_LABELS is the table the components show', () => {
    expect(verificationLabels).toBe(NAME_VERIFICATION_LABELS)
    expect(nameVerificationLabel('unverified', 'zh')).toBe('待核')
    expect(nameVerificationLabel('odd')).toBe('odd')
    expect(renderToStaticMarkup(h(VerificationMark, {verification: 'verified', language: 'zh'}))).toContain('已核')
  })
  test('a profile rewords built-in labels in the languages it gives, everywhere the registry goes', () => {
    const site = {id: 'scp', label: {en: 'SCP'}, relabel: {
      placementPrecisions: {region: {en: 'state, province or region'}, sea: {en: 'sea or coast', zh: '海域/近岸'}},
      placementBases: {inferred: {en: 'Placed by the editors'}},
      locatorKinds: {book: {en: 'Volume'}},
      nameStandings: {editorial: {en: 'Editors’ label', zh: '编者所拟'}},
      nameVerifications: {unverified: {en: 'to be checked'}},
    }}
    const registry = createRegistry([coreProfile, modelProfile, site])
    expect(precisionLabel('region', 'en', registry)).toBe('state, province or region')
    expect(precisionLabel('region', 'zh', registry)).toBe('地区级')
    expect(precisionLabel('sea', 'zh', registry)).toBe('海域/近岸')
    expect(precisionLabel('city', 'en', registry)).toBe('City')
    expect(formatPlacement({basis: 'inferred', precision: 'region'}, {registry})).toBe('Placed by the editors, state, province or region')
    expect(placementLabel('inferred', 'zh', registry)).toBe('推定')
    expect(placementBasis('inferred', registry)!.rank).toBe(2)
    expect(placementPrecisions(registry).find(p => p.id === 'sea')!.label.en).toBe('sea or coast')
    expect(placementBases(registry).find(b => b.id === 'inferred')!.label.en).toBe('Placed by the editors')
    expect(formatLocator({kind: 'book', chapter: '3'}, {registry})).toContain('3')
    expect(nameStandingLabel('editorial', 'en', registry)).toBe('Editors’ label')
    expect(nameStandingLabel('official', 'zh', registry)).toBe(NAME_STANDING_LABELS.official.zh!)
    expect(nameVerificationLabel('unverified', 'en', registry)).toBe('to be checked')
    expect(nameVerificationLabel('unverified', 'zh', registry)).toBe('待核')
    expect(renderToStaticMarkup(h(PlacementBadge, {basis: 'inferred', registry}))).toContain('Placed by the editors')
    // The built-in tables are not changed, and a registry without relabel has none.
    expect(precisionLabel('region')).toBe('Region')
    expect('relabel' in createRegistry([coreProfile, modelProfile])).toBe(false)
    // Kept when a profile is added later.
    expect(precisionLabel('region', 'en', extendRegistry(registry, {id: 'more', label: {en: 'More'}}))).toBe('state, province or region')
    // A later profile wins.
    const later = createRegistry([site, {id: 'later', label: {en: 'Later'}, relabel: {placementPrecisions: {region: {en: 'province'}}}}])
    expect(precisionLabel('region', 'en', later)).toBe('province')
  })
  test('NameList shows each name\'s verification (westeros #5) and reads the registry\'s words', () => {
    const names = [
      {text: 'Winterfell', language: 'en', standing: 'original' as const, claims: [], verification: 'verified' as const},
      {text: '临冬城', language: 'zh', standing: 'editorial' as const, claims: [], verification: 'unverified' as const},
    ]
    const html = renderToStaticMarkup(h(NameList, {names, language: 'zh'}))
    expect(html).toContain('data-verification="unverified"')
    expect(html).toContain('待核')
    expect(html).toContain('已核')
    expect(renderToStaticMarkup(h(NameList, {names, showVerification: false}))).not.toContain('oc-verification')
    const registry = createRegistry([{id: 'w', label: {en: 'W'}, relabel: {nameStandings: {editorial: {zh: '编者所拟'}}, nameVerifications: {unverified: {zh: '名称待核'}}}}])
    const own = renderToStaticMarkup(h(NameList, {names, language: 'zh', registry}))
    expect(own).toContain('编者所拟')
    expect(own).toContain('名称待核')
    const card = renderToStaticMarkup(h(NameCard, {entity: {ref: 'w:place:wf', type: 'place', name: {en: 'Winterfell'}, names}, language: 'zh', registry}))
    expect(card).toContain('编者所拟')
    expect(card).toContain('名称待核')
  })
})

describe('the where shorthand (rune-world)', () => {
  const regions = [{id: 'r', name: {en: 'R'}, geometry: {type: 'Polygon' as const, coordinates: [square(0, 0, 100)]}}]
  const options = {regions, frame: {shape: 'plane' as const, unitM: 5000}}
  test('each short form stands for its description', () => {
    expect(expandWhere('centre')).toEqual({kind: 'centre'})
    expect(expandWhere({across: 2, up: 3})).toEqual({kind: 'tenths', across: 2, up: 3})
    expect(expandWhere({beside: 'a', side: 'ne', km: 40})).toEqual({kind: 'beside', of: 'a', bearing: 'ne', distanceM: 40000})
    expect(expandWhere({beside: 'a', side: 90, m: 500})).toEqual({kind: 'beside', of: 'a', bearing: 90, distanceM: 500})
    expect(expandWhere({stacked: 'a'})).toEqual({kind: 'stacked', on: 'a'})
    expect(expandWhere({between: ['a', 'b'], t: 0.25})).toEqual({kind: 'between', a: 'a', b: 'b', t: 0.25})
    expect(expandWhere({at: [1, 2]})).toEqual({kind: 'at', position: [1, 2]})
    expect(expandWhere({toward: 'a', side: 'n'})).toEqual({kind: 'toward', of: 'a', bearing: 'n'})
    expect(expandWhere({kind: 'coast', side: 'w'})).toEqual({kind: 'coast', side: 'w'})
    expect(() => expandWhere({nowhere: 1} as never)).toThrow(RangeError)
  })
  test('placeDescribed takes short forms and gives the same points as the descriptions', () => {
    const short = placeDescribed([
      {id: 'a', region: 'r', where: 'centre'}, {id: 'b', region: 'r', where: {beside: 'a', side: 'ne', km: 40}},
      {id: 'c', region: 'r', where: {across: 1, up: 9}}, {id: 'd', where: {stacked: 'a'}},
    ], {...options, round: 2})
    const long = placeDescribed([
      {id: 'a', region: 'r', where: {kind: 'centre'}}, {id: 'b', region: 'r', where: {kind: 'beside', of: 'a', bearing: 'ne', distanceM: 40000}},
      {id: 'c', region: 'r', where: {kind: 'tenths', across: 1, up: 9}}, {id: 'd', where: {kind: 'stacked', on: 'a'}},
    ], {...options, round: 2})
    expect(short.problems).toEqual([])
    expect([...short.places.values()]).toEqual([...long.places.values()])
    expect(short.places.get('b')!.where).toEqual({kind: 'beside', of: 'a', bearing: 'ne', distanceM: 40000})
    // roundAnchors: false gives the points of rounding the result afterwards (rune-world's build).
    const items = [{id: 'a', region: 'r', where: {across: 3.333, up: 3.333}}, {id: 'b', region: 'r', where: {beside: 'a', side: 'e' as const, km: 0.7}}]
    const exact = placeDescribed(items, options), late = placeDescribed(items, {...options, round: 1, roundAnchors: false})
    for (const [id, p] of exact.places) expect(late.places.get(id)!.position).toEqual(p.position.map(v => Number(v.toFixed(1))) as [number, number])
    const early = placeDescribed(items, {...options, round: 1})
    expect(early.places.get('b')!.position).not.toEqual(late.places.get('b')!.position)
    const bad = placeDescribed([{id: 'x', region: 'r', where: {nowhere: 1} as never}], options)
    expect(bad.problems[0].id).toBe('x')
  })
})

describe('a line place with several placements (snaiad)', () => {
  const pack = (sections: unknown): ContentPack => ({
    format: 'orbcraft.content/v1', id: 'p', version: '1', producer: 'p', generatedAt: '2026-12-15T00:00:00Z', title: {en: 'P'},
    claims: [{id: 'c', subject: 'p:river:r', statement: {en: 'drawn'}, nature: 'editorial', confidence: 'medium', links: []}],
    entities: [{id: 'r', ref: 'p:river:r', type: 'river', name: {en: 'River'}, claims: [], places: [{
      kind: 'place', position: [1, 0.5], placement: {basis: 'inferred', claims: ['c']},
      geometry: {type: 'LineString', coordinates: [[0, 0], [1, 0], [1, 1], [2, 1]]}, sections,
    }]}],
  } as unknown as ContentPack)
  test('sections are checked, looked up along the line and counted by the facets', () => {
    const ok = pack([{from: 0, to: 1, placement: {basis: 'stated', claims: ['c']}}])
    expect(modelProblems(ok)).toEqual([])
    const place = ok.entities![0].places![0]
    expect(placementAlong(place, 0)!.basis).toBe('stated')
    expect(placementAlong(place, 1)!.basis).toBe('stated')
    expect(placementAlong(place, 2)!.basis).toBe('inferred')
    expect(placePlacements(place).map(p => p.basis)).toEqual(['inferred', 'stated'])
    expect([...placementFacet.entity!(ok.entities![0], {} as never) ?? []].sort()).toEqual(['inferred', 'stated'])
    const messages = (sections: unknown) => modelProblems(pack(sections)).map(p => p.message)
    expect(messages([{from: 2, to: 9, placement: {basis: 'stated'}}])[0]).toContain('not a stretch')
    expect(messages([{part: 1, placement: {basis: 'stated'}}])[0]).toContain('not a part')
    expect(messages([{placement: {basis: 'nowhere'}}])[0]).toContain('unknown placement basis')
    expect(messages([{placement: {basis: 'stated', claims: ['missing']}}])[0]).toContain('unknown claim')
  })
})

describe('more places for region labels (toril, megacity, open-worlds)', () => {
  test('offsets add shifted copies after the candidates, as toril\'s nudged did', () => {
    const base = Float64Array.of(10, 20, 0, 30, 40, 1)
    const out = offsetLabelCandidates(base, nudgeOffsets(60, 13))
    expect(out.length).toBe(base.length * 7)
    expect(Array.from(out.slice(0, 6))).toEqual(Array.from(base))
    expect(Array.from(out.slice(6, 12))).toEqual([10, 7, 0.4, 30, 27, 1.4])
    expect(Array.from(out.slice(18, 21))).toEqual([-10, 20, 0.6])
    const anchors = regionLabelAnchors({type: 'Polygon', coordinates: [square(0, 0, 10)]})
    const project = (p: readonly [number, number]): [number, number] => [p[0] * 10, p[1] * 10]
    const plain = regionLabelCandidates(anchors, project, 40, 12)
    expect(Array.from(regionLabelCandidates(anchors, project, 40, 12, {offsets: nudgeOffsets(40, 12)}))).toEqual(Array.from(offsetLabelCandidates(plain, nudgeOffsets(40, 12))))
    const visible = visibleRegionLabelCandidates({type: 'Polygon', coordinates: [square(0, 0, 10)]}, project, [100, 100], 40, 12, {offsets: [[0, 5, 1]]})
    expect(visible.length).toBe(6)
  })
})

class Path {moveTo() {} lineTo() {} closePath() {} rect() {} arc() {} addPath() {}}
let before: typeof Path2D
beforeAll(() => {before = globalThis.Path2D; Object.assign(globalThis, {Path2D: Path})})
afterAll(() => {globalThis.Path2D = before})
const context = () => {
  const texts: [string, number, number][] = []
  const m = {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}
  return {
    texts, canvas: {width: 800, height: 600}, lineJoin: 'round', miterLimit: 10, globalCompositeOperation: 'source-over', font: '',
    save() {}, restore() {}, getTransform: () => m, transform() {}, beginPath() {}, rect() {}, clip() {}, setTransform() {},
    fill() {}, stroke() {}, fillText(text: string, x: number, y: number) {texts.push([text, x, y])}, measureText: (text: string) => ({width: text.length * 6}),
  }
}
describe('the region painter takes candidates from the anchors it keeps', () => {
  const grid = () => {
    const regions = []
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) regions.push({id: `r${i}-${j}`, name: {en: `Region ${i}${j}`}, geometry: {type: 'Polygon' as const, coordinates: [square(i * 25, j * 25, 25)]}})
    return {id: 'g', title: {en: 'G'}, frame: 'plane' as const, claims: [], regions}
  }
  const frame = {extent: [0, 0, 100, 75] as [number, number, number, number]}
  test('a name steps off a marker on its label point; without candidates it is left out', () => {
    const painter = createRegionPainter(grid()), projection = planeFrameProjection(frame, [800, 600])
    const label = (r: {name: {en: string}}) => r.name.en
    // A marker over every label point.
    const first = context()
    painter.draw(testContext(first), projection, {label})
    const markers = first.texts.map(([, x, y]) => [x - 8, y - 8, x + 8, y + 8] as const)
    expect(markers.length).toBe(12)
    const blocked = context()
    expect(painter.draw(testContext(blocked), projection, {label, labelKeepOut: markers}).labels).toBe(0)
    const stepped = context()
    const result = painter.draw(testContext(stepped), projection, {label, labelKeepOut: markers,
      labelCandidates: (r, {width, height}, project) => regionLabelCandidates(painter.labelAnchors(r.id, regionLabelAnchors), project, width, height, {offsets: nudgeOffsets(width, height)})})
    expect(result.labels).toBe(12)
    for (const [, x, y] of stepped.texts) expect(markers.some(([l, t, r, b]) => x > l && x < r && y > t && y < b)).toBe(false)
    // The same candidates reach a page's layout in each request.
    let sizes: number[] = []
    painter.draw(testContext(context()), projection, {label, labelCandidates: (r, {width, height}, project) => regionLabelCandidates(painter.labelAnchors(r.id, regionLabelAnchors), project, width, height, {offsets: nudgeOffsets(width, height)}),
      labelLayout: requests => {sizes = requests.map(r => r.candidates.length); return []}})
    expect(sizes.length).toBe(12)
    for (const n of sizes) expect(n).toBeGreaterThanOrEqual(21)
  })
})
