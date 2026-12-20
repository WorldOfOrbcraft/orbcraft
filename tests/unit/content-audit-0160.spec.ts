import {expect, test} from 'bun:test'
import {existsSync, readFileSync} from 'node:fs'
import {auditContentPack} from '../../src/content/audit.ts'
import {regionLayerRef} from '../../src/content/evidence.ts'
import {searchDocumentsOf} from '../../src/content/search.ts'
import {buildSearchIndex} from '../../src/content/searchIndex.ts'
import {validateContentPack} from '../../src/content/pack.ts'

// #92/#99 (verbatim quotations, site objects, orphans) and #86 (a claim about a whole region layer); docs/data-0160.md.
const square = (id: string, x: number) => ({id, name: {en: id, zh: id}, geometry: {type: 'Polygon' as const, coordinates: [[[x, 0], [x + 1, 0], [x + 1, 1], [x, 1], [x, 0]]]}})
function pack(extra = {}) {
  return {
    format: 'orbcraft.content/v1' as const, id: 'p', version: '1' as const, producer: 'p', generatedAt: '2026-12-11T00:00:00Z', license: 'test' as const, title: {en: 'p', zh: 'p'},
    sources: [{id: 's', title: 'Source'}],
    claims: [
      {id: 'quote', subject: 'p:place:arkham', statement: {en: '“a witch-haunted old town”'}, nature: 'editorial' as const, confidence: 'high' as const, links: [{sourceId: 's', relation: 'supports' as const}]},
      {id: 'drawn', subject: 'map', statement: {en: 'Drawn by the editors', zh: '编者绘制'}, nature: 'illustrative' as const, confidence: 'low' as const, links: [{sourceId: 's', relation: 'contextualizes' as const}]},
      {id: 'turf', subject: 'turf', statement: {en: 'Turf is an overlay', zh: '地盘是叠加层'}, nature: 'illustrative' as const, confidence: 'low' as const, links: [{sourceId: 's', relation: 'contextualizes' as const}]},
      {id: 'layer', subject: 'regionLayers/realms', statement: {en: 'The realms are drawn', zh: '诸国为绘制'}, nature: 'illustrative' as const, confidence: 'low' as const, links: [{sourceId: 's', relation: 'contextualizes' as const}]},
      {id: 'named', subject: 'p:layer:realms', statement: {en: 'The realms', zh: '诸国'}, nature: 'illustrative' as const, confidence: 'low' as const, links: [{sourceId: 's', relation: 'contextualizes' as const}]},
    ],
    entities: [
      {id: 'arkham', ref: 'p:place:arkham', type: 'place' as const, name: {en: 'Arkham', zh: '阿卡姆'}, claims: ['quote']},
      {id: 'story', ref: 'p:work:story', type: 'work' as const, name: {en: 'The Story', zh: '故事'}, body: {en: 'Ph’nglui mglw’nafh'}, claims: ['quote']},
    ],
    regionLayers: [{id: 'realms', title: {en: 'Realms', zh: '诸国'}, regions: [square('a', 0), square('b', 1)], claims: ['layer', 'named', 'drawn', 'turf']}],
    ...extra,
  }
}

test('defaults: quotes want a translation, site objects dangle, every unlinked entity is an orphan', () => {
  const audit = auditContentPack(pack())
  expect(audit.issues.filter(i => i.code === 'missing-translation').map(i => i.path)).toEqual(['claims/quote/statement', 'entities/p:work:story/body'])
  expect(audit.issues.filter(i => i.code === 'dangling-ref').map(i => i.ref)).toEqual(['map', 'turf', 'p:layer:realms'])
  expect(audit.issues.filter(i => i.code === 'orphan-entity').map(i => i.ref)).toEqual(['p:place:arkham', 'p:work:story'])
  expect('verbatimTexts' in audit.totals).toBe(false)
  expect('nonEntityRefs' in audit.totals).toBe(false)
})

test('verbatim claims and texts, declared site objects, a layer ref, chosen orphans', () => {
  const p: import('../../src/content/types').ContentPack = pack()
  p.claims[0] = {...p.claims[0], verbatim: true}
  p.regionLayers![0] = {...p.regionLayers![0], ref: 'p:layer:realms'}
  const frozen = JSON.stringify(p)
  const audit = auditContentPack(p, {
    verbatim: (text, path, field) => path === 'entities/p:work:story' && field === 'body',
    nonEntityRefs: ['map', 'turf'],
    orphans: entity => entity.type === 'place',
  })
  expect(JSON.stringify(p)).toBe(frozen)
  expect(audit.issueCounts['missing-translation']).toBeUndefined()
  expect(audit.issueCounts['dangling-ref']).toBeUndefined()
  expect(audit.issues.filter(i => i.code === 'orphan-entity').map(i => i.ref)).toEqual(['p:place:arkham'])
  expect(audit.totals.verbatimTexts).toBe(2)
  expect(audit.totals.nonEntityRefs).toBe(2)
  expect(auditContentPack(p, {orphans: false}).issueCounts['orphan-entity']).toBeUndefined()
  expect(auditContentPack(p, {nonEntityRefs: ref => ref === 'map'}).issues.filter(i => i.code === 'dangling-ref').map(i => i.ref)).toEqual(['turf'])
  // A claim flagged verbatim counts without the option; the option alone covers other texts.
  expect(auditContentPack(p).totals.verbatimTexts).toBe(1)
  expect(validateContentPack(p)).toEqual([])
})

test('regionLayerRef, and the layer ref in search documents', () => {
  expect(regionLayerRef({id: 'realms'})).toBe('regionLayers/realms')
  expect(regionLayerRef({id: 'realms', ref: 'p:layer:realms'})).toBe('p:layer:realms')
  const p: import('../../src/content/types').ContentPack = pack()
  expect(searchDocumentsOf(p).find(d => d.kind === 'region-layer')!.ref).toBe('regionLayers/realms')
  p.regionLayers![0] = {...p.regionLayers![0], ref: 'p:layer:realms'}
  expect(searchDocumentsOf(p).find(d => d.kind === 'region-layer')!.ref).toBe('p:layer:realms')
  expect(buildSearchIndex(searchDocumentsOf(p))).toBeTruthy()
})

// Site packs as published (only where those checkouts exist): with no new option the audit is what it was, and the
// options do what the sites asked for.
const LOVECRAFT = 'D:/repo/lovecraft-atlas/public/data/lovecraft-atlas.pack.json'
test.skipIf(!existsSync(LOVECRAFT))('lovecraft-atlas: quotations and works', () => {
  // The site marks its quotations verbatim itself since it took 0.17.0: take the marks off to audit the pack as it was.
  const read: import('../../src/content/types').ContentPack = JSON.parse(readFileSync(LOVECRAFT, 'utf8'))
  const p = {...read, claims: read.claims.map(({verbatim, ...c}) => c)}
  const before = auditContentPack(p)
  expect(before.issueCounts['missing-translation']).toBeGreaterThan(0)
  const quoted = {...p, claims: p.claims.map(c => /^“/.test(c.statement.en) && !c.statement.zh ? {...c, verbatim: true} : c)}
  const after = auditContentPack(quoted, {orphans: e => e.type === 'place'})
  expect(after.issueCounts['missing-translation']).toBeUndefined()
  expect(after.totals.verbatimTexts).toBe(before.issueCounts['missing-translation'])
  expect(after.issueCounts['orphan-entity']).toBeLessThan(before.issueCounts['orphan-entity'])
})
