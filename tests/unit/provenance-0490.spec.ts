import {describe, expect, test} from 'bun:test'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {makePack} from './content-tooling-fixture'
import {isProvenanceDate, provenanceFields, provenanceOf, provenanceProblems, provenanceRank, stampProvenance} from '../../src/content/fieldProvenance'
import {serializeContentPack, validateContentPack} from '../../src/content/pack'
import {indexEntities} from '../../src/content/entities'
import {Datings} from '../../src/react/content/Datings'
import {ProvenanceNote} from '../../src/react/content/Provenance'
import {RelationList} from '../../src/react/content/Relations'
import type {ContentEntity, ContentPack} from '../../src/content/types'

const entity: ContentEntity = {
  id: 'e', ref: 't:e', type: 'place', name: {en: 'Harbour', zh: '港'}, claims: [],
  time: {older: 300, younger: 200, basis: 'fictional'},
  datings: [{id: 'd1', label: {en: 'Second edition'}, time: {older: 310, younger: 210, basis: 'fictional'}, claims: []}],
  provenance: {source: 's1', date: '2026-12', confidence: 'medium', by: 'import', fields: {
    'name.zh': {source: 's2', confidence: 'high', date: '2026-12-20'},
    time: {confidence: 'low'},
    'datings.0': {source: 's2', date: '2025'},
  }},
}

describe('provenance of items and fields', () => {
  test('a field reads its longest listed path over the item', () => {
    expect(provenanceOf(entity)).toEqual({source: 's1', date: '2026-12', confidence: 'medium', by: 'import'})
    expect(provenanceOf(entity, 'name.zh')).toEqual({source: 's2', date: '2026-12-20', confidence: 'high', by: 'import'})
    expect(provenanceOf(entity, 'name.en')).toEqual({source: 's1', date: '2026-12', confidence: 'medium', by: 'import'})
    expect(provenanceOf(entity, 'time.older')).toEqual({source: 's1', date: '2026-12', confidence: 'low', by: 'import'})
    expect(provenanceOf({name: 'x'}, 'name')).toBeUndefined()
    expect(provenanceOf({provenance: {fields: {name: {by: 'x'}}}}, 'summary')).toBeUndefined()
    expect(provenanceFields(entity)).toEqual(['datings.0', 'name.zh', 'time'])
  })
  test('stamping replaces a field and drops its sub-fields; the item is not changed', () => {
    const before = JSON.stringify(entity)
    const stamped = stampProvenance(entity, {source: 's3', confidence: 'contested'}, ['name'])
    expect(JSON.stringify(entity)).toBe(before)
    expect(stamped.provenance!.fields!['name.zh']).toBeUndefined()
    expect(provenanceOf(stamped, 'name.zh')).toEqual({source: 's3', date: '2026-12', confidence: 'contested', by: 'import'})
    const whole = stampProvenance(entity, {source: 's3'})
    expect(whole.provenance).toEqual({source: 's3', fields: entity.provenance!.fields})
  })
  test('confidence ranks and dates', () => {
    expect(['contested', 'low', 'medium', 'high', undefined, 'other'].map(provenanceRank)).toEqual([0, 1, 2, 3, -1, -1])
    for (const ok of ['2026', '2026-12', '2026-12-20', '2024-02-29', '2026-12-20T10:15Z', '2026-12-20T10:15:30.5+08:00']) expect(isProvenanceDate(ok)).toBe(true)
    for (const bad of ['26', '2026-13', '2026-02-30', '2023-02-29', '2026-12-20 10:15', 'yesterday', 2026]) expect(isProvenanceDate(bad)).toBe(false)
  })
  test('validation reports unknown sources, bad dates and levels, and stamps of absent fields', () => {
    const pack = makePack({entities: 20, seed: 2}) as unknown as ContentPack
    const plain = validateContentPack(pack, {topology: false})
    const with_ = {...pack}
    with_.entities = [{...entity}, ...pack.entities!]
    expect(validateContentPack(with_, {topology: false})).toEqual(plain)
    with_.entities[0] = {...entity, provenance: {source: 'nope', date: '2026-13', confidence: 'sure' as never, fields: {summary: {}, provenance: {}}}}
    expect(provenanceProblems(with_).map(p => p.message)).toEqual([
      'unknown source nope', 'date 2026-13 is not an ISO 8601 date', 'unknown confidence sure', 'the item has no field summary', 'not a field of the item',
    ])
    expect(validateContentPack(with_, {topology: false}).length).toBe(plain.length + 5)
    // Regions and relations are checked too.
    const regions = structuredClone(pack)
    regions.regionLayers![0].regions[0].provenance = {source: 'missing'}
    regions.relations![0].provenance = {fields: {geometry: {}}}
    expect(provenanceProblems(regions).map(p => p.path)).toEqual([`relations/${pack.relations![0].id}/provenance/fields/geometry`, 'regionLayers/L0/regions/g0-0/provenance'])
  })
  test('a pack without provenance serializes as before (no field is added)', () => {
    const pack = makePack({entities: 50, seed: 4}) as unknown as ContentPack
    expect(serializeContentPack(pack)).not.toContain('provenance')
    expect(provenanceProblems(pack)).toEqual([])
  })
})

describe('provenance in content components', () => {
  const sources = [{id: 's1', title: 'The First Atlas', short: 'Atlas'}, {id: 's2', title: 'Second', short: {en: 'Second', zh: '第二'}}]
  test('ProvenanceNote shows source, date, confidence and who', () => {
    const html = renderToStaticMarkup(h(ProvenanceNote, {item: entity, field: 'name.zh', sources, language: 'zh'}))
    expect(html).toBe('<small class="oc-provenance" data-confidence="high"><span class="oc-provenance-source">第二</span><span class="oc-provenance-date"> · <time dateTime="2026-12-20">2026-12-20</time></span><span class="oc-provenance-confidence"> · 可信度高</span><span class="oc-provenance-by"> · import</span></small>')
    expect(renderToStaticMarkup(h(ProvenanceNote, {item: {}, sources}))).toBe('')
    expect(renderToStaticMarkup(h(ProvenanceNote, {stamp: {source: 'unknown-id'}, parts: ['source']}))).toContain('unknown-id')
  })
  test('Datings shows the time provenance only when asked; otherwise its markup is unchanged', () => {
    const plain = renderToStaticMarkup(h(Datings, {time: entity.time!, datings: entity.datings}))
    expect(plain).not.toContain('oc-provenance')
    const shown = renderToStaticMarkup(h(Datings, {time: entity.time!, datings: entity.datings, provenanceOf: entity, sources}))
    expect(shown.match(/oc-provenance"/g)!.length).toBe(2)
    expect(shown).toContain('low confidence')
    expect(shown.replace(/ <small class="oc-provenance"[\s\S]*?<\/small>/g, '')).toBe(plain)
  })
  test('RelationList shows relation provenance behind showProvenance', () => {
    const pack = {
      format: 'orbcraft.content/v1', id: 'p', version: '1', producer: 't', generatedAt: '2026', sources: [], claims: [],
      entities: [{...entity, provenance: undefined}, {id: 'f', ref: 't:f', type: 'place', name: {en: 'Fort'}, claims: []}],
      relations: [{id: 'r', type: 'near', from: 't:e', to: 't:f', claims: [], provenance: {source: 's1', confidence: 'low'}}],
    } as unknown as ContentPack
    const index = indexEntities(pack.entities!, pack.relations!)
    const plain = renderToStaticMarkup(h(RelationList, {index, entity: 't:e'}))
    expect(plain).not.toContain('oc-provenance')
    const shown = renderToStaticMarkup(h(RelationList, {index, entity: 't:e', showProvenance: true, sources}))
    expect(shown).toContain('<span class="oc-provenance-source">Atlas</span>')
    expect(shown.replace(/ <small class="oc-provenance"[\s\S]*?<\/small>/g, '')).toBe(plain)
  })
})
