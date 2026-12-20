import {describe, expect, test} from 'bun:test'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {CONTENT_PACK_FORMAT, mergeContentPacks, serializeContentPack, validateContentPack} from '../../src/content/index.ts'
import {auditContentPack} from '../../src/content/audit.ts'
import {LANGUAGE_TAG, NAME_STANDINGS, displayNameStanding, editorialNames, languageMatches, namesIn} from '../../src/content/names.ts'
import {fillContentOutline, outlineContentPack} from '../../src/content/outline.ts'
import {searchContent, searchDocumentsOf} from '../../src/content/search.ts'
import {buildSearchIndex} from '../../src/content/searchIndex.ts'
import {comparePackContents, splitContentPack} from '../../src/content/split.ts'
import {NameList} from '../../src/react/content/Names.tsx'

const claim = (id: string, subject: string, sourceId: string) => ({id, subject, statement: {en: `Name attested (${id})`}, nature: 'editorial' as const, confidence: 'high' as const, links: [{sourceId, relation: 'supports' as const, pages: '12'}]})
const city = {
  id: 'minas-tirith', ref: 'arda:entity:minas-tirith', type: 'place' as const, name: {en: 'Minas Tirith', zh: '米那斯提力斯'}, claims: ['c-city'],
  names: [
    {text: '米那斯提力斯', language: 'zh-Hans', standing: 'published' as const, edition: {en: 'Shanghai edition, 2013', zh: '上海版（2013）'}, claims: ['c-name-hans']},
    {text: 'Minas Tirith', language: 'en', standing: 'original' as const, claims: ['c-name-en']},
    {text: '米那斯提力斯', language: 'zh-Hant', standing: 'published' as const, edition: {en: 'Taipei edition', zh: '台北版'}, note: {en: 'Same spelling in both scripts.'}, claims: ['c-name-hant']},
    {text: '守卫之塔', language: 'zh-Hans', standing: 'customary' as const, claims: []},
    {text: 'Minas Anor', language: 'sjn', standing: 'original' as const, claims: ['c-name-en']},
  ],
}
const ford = {
  id: 'roaring-ford', ref: 'arda:entity:roaring-ford', type: 'place' as const, name: {en: 'Roaring Ford', zh: '吼牛渡'}, claims: ['c-ford'],
  names: [{text: '吼牛渡', language: 'zh-Hans', standing: 'editorial' as const, claims: []}],
}
const plain: import('../../src/content/types').ContentEntity = {id: 'shire', ref: 'arda:entity:shire', type: 'place', name: {en: 'The Shire', zh: '夏尔'}, claims: ['c-city']}
const pack = (): import('../../src/content/types').ContentPack & {entities: import('../../src/content/types').ContentEntity[]} => ({
  format: CONTENT_PACK_FORMAT as typeof CONTENT_PACK_FORMAT, id: 'arda', version: '1', producer: 'test', generatedAt: '2026-12-08T00:00:00Z',
  sources: [{id: 's-book', title: 'The book'}, {id: 's-hans', title: 'Shanghai edition'}, {id: 's-hant', title: 'Taipei edition'}],
  claims: [claim('c-city', city.ref, 's-book'), claim('c-ford', ford.ref, 's-book'), claim('c-name-en', city.ref, 's-book'), claim('c-name-hans', city.ref, 's-hans'), claim('c-name-hant', city.ref, 's-hant')],
  entities: [structuredClone(city), structuredClone(ford), structuredClone(plain)],
})

describe('name records', () => {
  test('a pack with name records validates; each broken record is reported', () => {
    expect(validateContentPack(pack())).toEqual([])
    const broken = pack()
    Reflect.set(broken.entities[0], 'names', [
      {text: '  ', language: 'zh-Hans', standing: 'customary' as const, claims: []},
      {text: 'A', language: 'not a tag', standing: 'customary' as const, claims: []},
      {text: 'B', language: 'en', standing: 'rumoured' as const, claims: []},
      {text: 'C', language: 'en', standing: 'official' as const, claims: []},
      {text: 'D', language: 'en', standing: 'published' as const, claims: ['c-missing']},
      {text: 'E', language: 'en', standing: 'editorial' as const},
    ])
    const problems = validateContentPack(broken).map(p => `${p.path}: ${p.message}`)
    expect(problems).toEqual([
      'entities/arda:entity:minas-tirith/names/0: name text is required',
      'entities/arda:entity:minas-tirith/names/1: language not a tag is not a language tag',
      'entities/arda:entity:minas-tirith/names/2: unknown name standing rumoured',
      'entities/arda:entity:minas-tirith/names/3: official name needs a claim that attests it',
      'entities/arda:entity:minas-tirith/names/4: unknown claim c-missing',
      'entities/arda:entity:minas-tirith/names/5: claims is required',
    ])
  })

  test('language tags by shape, and a tag matches itself and its narrower forms', () => {
    for (const tag of ['en', 'zh-Hans', 'zh-Hant-TW', 'qya', 'x-fan', 'de-1996']) expect(LANGUAGE_TAG.test(tag)).toBe(true)
    for (const tag of ['', 'zh_Hans', 'zh-', '-zh', 'zh Hans', '中文']) expect(LANGUAGE_TAG.test(tag)).toBe(false)
    expect(languageMatches('zh-Hans', 'zh')).toBe(true)
    expect(languageMatches('ZH-hans', 'zh')).toBe(true)
    expect(languageMatches('zh', 'zh')).toBe(true)
    expect(languageMatches('zh', 'zh-Hans')).toBe(false)
    expect(languageMatches('zhx', 'zh')).toBe(false)
    expect(NAME_STANDINGS).toEqual(['original', 'official', 'published', 'customary', 'editorial'])
  })

  test('names of a language come best attested first; the display name tells its standing', () => {
    expect(namesIn(city, 'zh').map(n => [n.text, n.language, n.standing])).toEqual([
      ['米那斯提力斯', 'zh-Hans', 'published'], ['米那斯提力斯', 'zh-Hant', 'published'], ['守卫之塔', 'zh-Hans', 'customary']])
    expect(namesIn(city, 'zh-Hant').map(n => n.language)).toEqual(['zh-Hant'])
    expect(namesIn(city, 'zh', {standing: ['customary', 'editorial']}).map(n => n.text)).toEqual(['守卫之塔'])
    expect(namesIn(plain, 'zh')).toEqual([])
    expect(displayNameStanding(city, 'zh')).toBe('published')
    expect(displayNameStanding(city, 'en')).toBe('original')
    expect(displayNameStanding(ford, 'zh')).toBe('editorial')
    // No record of that language spells it, or no records at all.
    expect(displayNameStanding(ford, 'en')).toBe(undefined)
    expect(displayNameStanding(plain, 'zh')).toBe(undefined)
    // Compared as a reader sees them: composed or decomposed, with stray spaces.
    const accented = {name: {en: 'Lúthien  Tinúviel '}, names: [{text: 'Lúthien Tinúviel', language: 'en', standing: 'original' as const, claims: []}]}
    expect(displayNameStanding(accented, 'en')).toBe('original')
    // The best standing wins when several records spell the name.
    const twice = {name: {en: 'X', zh: '某'}, names: [{text: '某', language: 'zh-Hans', standing: 'editorial' as const, claims: []}, {text: '某', language: 'zh-Hant', standing: 'official' as const, claims: []}]}
    expect(displayNameStanding(twice, 'zh')).toBe('official')
    expect(editorialNames(pack().entities, 'zh').map(e => e.id)).toEqual(['roaring-ford'])
    expect(editorialNames(pack().entities, 'en')).toEqual([])
  })

  test('the audit lists coined names and display names that no record spells, and counts recorded names', () => {
    const audited = auditContentPack(pack())
    expect(audited.issues.filter(i => i.code === 'editorial-name').map(i => [i.severity, i.ref, i.message])).toEqual([['info', ford.ref, '"吼牛渡" (zh-Hans) was coined by the editors']])
    expect(audited.issueCounts['name-unrecorded']).toBe(undefined!)
    // Claims cited only by a name record are used claims.
    expect(audited.issueCounts['unused-claim']).toBe(undefined!)
    const metric = (name: string) => audited.coverage.find(c => c.metric === name)
    expect(metric('entities.names')).toEqual({metric: 'entities.names', have: 2, of: 3})
    expect(metric('entities.name.zh.recorded')).toEqual({metric: 'entities.name.zh.recorded', have: 2, of: 3})
    expect(metric('entities.name.en.recorded')).toEqual({metric: 'entities.name.en.recorded', have: 1, of: 3})

    // The display name was changed and the records were not: an undeclared coinage.
    const drifted = pack()
    drifted.entities[0].name.zh = '米那斯提力斯城'
    const issue = auditContentPack(drifted).issues.find(i => i.code === 'name-unrecorded')
    expect(issue).toEqual({code: 'name-unrecorded', severity: 'warning', ref: city.ref, path: `entities/${city.ref}/name`, message: 'name.zh "米那斯提力斯城" is none of the recorded zh names'})
    // A language without any record is not judged: the ford has no English record.
    expect(auditContentPack(drifted).issueCounts['name-unrecorded']).toBe(1)

    // Blank texts in a record are reported like any blank text.
    const blank = pack()
    blank.entities[1].names!.push({text: 'x', language: 'en', standing: 'editorial', edition: {en: ' '}, claims: []})
    expect(auditContentPack(blank).issues.filter(i => i.code === 'empty-text').map(i => i.path)).toEqual([`entities/${ford.ref}/names/1/edition`])

    // A pack without name records has no name metrics and none of these issues.
    const bare = pack()
    for (const entity of bare.entities) delete entity.names
    bare.claims = bare.claims.filter(c => !c.id.startsWith('c-name'))
    bare.sources = bare.sources.slice(0, 1)
    const plainAudit = auditContentPack(bare)
    expect(plainAudit.coverage.some(c => c.metric.includes('names') || c.metric.endsWith('.recorded'))).toBe(false)
    expect(plainAudit.issueCounts['editorial-name']).toBe(undefined!)
  })

  test('search finds an entity by any recorded name', () => {
    const index = buildSearchIndex(searchDocumentsOf(pack()))
    expect(searchContent(index, '守卫之塔').map(hit => hit.ref)).toEqual([city.ref])
    expect(searchContent(index, 'Minas Anor').map(hit => [hit.ref, hit.fields])).toEqual([[city.ref, ['name', 'alias']]])
    expect(searchContent(index, '吼牛').map(hit => hit.ref)).toEqual([ford.ref])
    // Without records the alias field is what it was.
    const documents = searchDocumentsOf(pack())
    expect(documents[2].fields.alias).toEqual([])
    expect(documents[0].fields.alias).toEqual(['米那斯提力斯', 'Minas Tirith', '米那斯提力斯', '守卫之塔', 'Minas Anor'])
  })

  test('the outline keeps names without their evidence and notes; chunks carry the claims; filling gives the pack back', () => {
    const full = pack()
    const outline = outlineContentPack(full)
    expect(outline.entities![0].names).toEqual([
      {text: '米那斯提力斯', language: 'zh-Hans', standing: 'published', edition: {en: 'Shanghai edition, 2013', zh: '上海版（2013）'}, claims: []},
      {text: 'Minas Tirith', language: 'en', standing: 'original', claims: []},
      {text: '米那斯提力斯', language: 'zh-Hant', standing: 'published', edition: {en: 'Taipei edition', zh: '台北版'}, claims: []},
      {text: '守卫之塔', language: 'zh-Hans', standing: 'customary', claims: []},
      {text: 'Minas Anor', language: 'sjn', standing: 'original', claims: []},
    ])
    // Published names without claims are legal only in an outline.
    expect(validateContentPack(outline)).toEqual([])
    expect(validateContentPack({...outline, outline: undefined}).map(p => p.message)).toContain('published name needs a claim that attests it')
    expect(displayNameStanding(outline.entities![1], 'zh')).toBe('editorial')
    // The pack is untouched.
    expect(full).toEqual(pack())

    // Each entity in its own chunk; claims and sources travel with what cites them.
    const chunks = splitContentPack(full, {chunkOf: ({kind, id}) => kind === 'entity' ? id : null})
    const cityChunk = chunks.get('minas-tirith')
    expect(cityChunk!.claims.map(c => c.id).sort()).toEqual(['c-city', 'c-name-en', 'c-name-hans', 'c-name-hant'])
    expect(cityChunk!.sources.map(s => s.id).sort()).toEqual(['s-book', 's-hans', 's-hant'])
    expect(chunks.get('roaring-ford')!.claims.map(c => c.id)).toEqual(['c-ford'])
    for (const chunk of chunks.values()) expect(validateContentPack(chunk)).toEqual([])
    const merged = mergeContentPacks('arda', [...chunks.values()], full.generatedAt)
    expect(merged.conflicts).toEqual([])
    expect(comparePackContents(full, merged.pack)).toEqual([])

    const filled = fillContentOutline(outline, [...chunks.values()])
    expect(filled.outlined).toBe(0)
    expect(comparePackContents(full, filled.pack)).toEqual([])
    const partly = fillContentOutline(outline, [cityChunk!])
    expect(partly.pack.entities![0].names).toEqual(city.names)
    expect(partly.pack.entities![1].names).toEqual([{text: '吼牛渡', language: 'zh-Hans', standing: 'editorial', claims: []}])
  })

  test('serialization keeps name records and is stable', () => {
    const text = serializeContentPack(pack())
    expect(JSON.parse(text).entities[0].names).toEqual(city.names)
    expect(serializeContentPack(JSON.parse(text))).toBe(text)
  })

  test('NameList shows each name in its language, best attested first, with standing and edition', () => {
    const markup = renderToStaticMarkup(h(NameList, {names: city.names, language: 'zh', current: '米那斯提力斯', renderClaim: id => h('sup', null, id)}))
    const items = markup.split('<li ').slice(1)
    expect(items.map(item => /data-standing="([a-z]+)"/.exec(item)![1])).toEqual(['original', 'original', 'published', 'published', 'customary'])
    expect(items.map(item => /lang="([^"]+)"/.exec(item)![1])).toEqual(['en', 'sjn', 'zh-Hans', 'zh-Hant', 'zh-Hans'])
    expect(items[0]).toContain('原名')
    expect(items[2]).toContain('出版译名 · 上海版（2013）')
    expect(items[2]).toContain('aria-current="true"')
    expect(items[0]).not.toContain('aria-current')
    expect(items[2]).toContain('<sup>c-name-hans</sup>')
    // The note falls back to English; labels can be replaced.
    expect(items[3]).toContain('Same spelling in both scripts.')
    const english = renderToStaticMarkup(h(NameList, {names: ford.names, labels: {editorial: {en: 'Our transliteration'}}}))
    expect(english).toContain('Our transliteration')
    expect(english).toContain('<ul class="oc-names">')
    expect(renderToStaticMarkup(h(NameList, {names: ford.names, language: 'zh'}))).toContain('本站自拟')
  })
})
