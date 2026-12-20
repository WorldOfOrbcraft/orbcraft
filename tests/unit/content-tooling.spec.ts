import {describe, expect, test} from 'bun:test'
import {contentPackDigest, layerAt, mergeContentPacks, regionHoldersAt, serializeContentPack, validateContentPack} from '../../src/content/index.ts'
import {auditContentPack} from '../../src/content/audit.ts'
import {SEARCH_INDEX_FORMAT, searchContent, searchDocumentsOf} from '../../src/content/search.ts'
import {buildSearchIndex, buildSearchIndexAsync} from '../../src/content/searchIndex.ts'
import {
  assignmentTimeIndex, createTimeIndex, entityTimeIndex, eventTimeIndex, holdersAt, layerTimeIndex, legTimeIndex, relationTimeIndex,
} from '../../src/content/timeindex.ts'
import {DEFAULT_CHUNK, PACK_MANIFEST_FORMAT, comparePackContents, contentPackManifest, splitContentPack} from '../../src/content/split.ts'
import {fillContentOutline, outlineContentPack} from '../../src/content/outline.ts'
import {han, makePack, rng, sentence, word} from './content-tooling-fixture.ts'

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))

function tinyPack() {
  return {
    format: 'orbcraft.content/v1' as const, id: 'tiny', version: '1' as const, producer: 't', generatedAt: '2026-12-08T00:00:00Z',
    sources: [{id: 's1', title: 'One', locator: 'ch. 2'}, {id: 's2', title: 'Two'}, {id: 's3', title: 'Unused'}],
    claims: [
      {id: 'c1', subject: 't:entity:a', statement: {en: 'A', zh: '甲'}, nature: 'scientific' as const, confidence: 'high' as const, links: [{sourceId: 's1', relation: 'supports' as const}]},
      {id: 'c2', subject: 't:entity:b', statement: {en: 'B'}, nature: 'scientific' as const, confidence: 'high' as const, links: [{sourceId: 's2', relation: 'supports' as const, pages: '4'}]},
      {id: 'c3', subject: 't:entity:a', statement: {en: 'Unused', zh: '   '}, nature: 'editorial' as const, confidence: 'low' as const, links: [{sourceId: 's2', relation: 'supports' as const}]},
    ],
    entities: [
      {id: 'a', ref: 't:entity:a', type: 'person' as const, name: {en: 'Alda', zh: '阿尔达'}, summary: {en: 'Ruler', zh: '统治者'}, body: {en: 'Long text'}, claims: ['c1']},
      {id: 'b', ref: 't:entity:b', type: 'person' as const, name: {en: 'Alda '}, claims: ['c2']},
      {id: 'c', ref: 't:entity:c', type: 'place' as const, name: {en: 'Cor', zh: '科尔'}, summary: {en: ' '}, claims: []},
    ],
    relations: [{id: 'r1', type: 'knows' as const, from: 't:entity:a', to: 't:entity:b', claims: ['c1']}, {id: 'r2', type: 'knows' as const, from: 't:entity:a', to: 'x:entity:far', claims: []}],
    regionLayers: [{id: 'L', title: {en: 'Layer'}, claims: [], regions: [
      {id: 'p', name: {en: 'P'}, geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]]}},
      {id: 'q', parent: 'missing', name: {en: 'Q', zh: '丘'}, geometry: {type: 'Polygon' as const, coordinates: [[[1, 0], [2, 0], [2, 1], [1, 1], [1, 0]]]}},
    ]}],
    regionAssignments: [{id: 'h1', layer: 'L', region: 'p', holder: 't:entity:ghost', time: {older: 10, younger: 5, basis: 'fictional' as const}, claims: ['c2']}],
  }
}

describe('auditContentPack', () => {
  test('counts, coverage and each issue code on a small pack', () => {
    const pack = tinyPack()
    const before = serializeContentPack(pack)
    const audit = auditContentPack(pack)
    expect(serializeContentPack(pack)).toBe(before)
    expect(audit.totals).toMatchObject({sources: 3, claims: 3, claimLinks: 3, entities: 3, 'entities:person': 2, 'entities:place': 1, relations: 2, regions: 2, regionAssignments: 1})
    const cov = Object.fromEntries(audit.coverage.map(c => [c.metric, [c.have, c.of]]))
    expect(cov['entities.name.zh']).toEqual([2, 3])
    expect(cov['entities.summary.en']).toEqual([1, 3])
    expect(cov['entities.body']).toEqual([1, 3])
    expect(cov['entities.claims']).toEqual([2, 3])
    expect(cov['claims.located']).toEqual([2, 3]) // c1 through the source locator, c2 through pages
    expect(cov['sources.cited']).toEqual([2, 3])
    expect(cov['claims.used']).toEqual([2, 3])
    const by = (code: string) => audit.issues.filter(i => i.code === code).map(i => i.path)
    expect(by('unused-source')).toEqual(['sources/s3'])
    expect(by('unused-claim')).toEqual(['claims/c3'])
    expect(by('duplicate-name')).toEqual(['entities/t:entity:b/name'])
    expect(by('empty-text')).toEqual(['claims/c3/statement', 'entities/t:entity:c/summary'])
    expect(by('no-claims')).toEqual(['entities/t:entity:c', 'relations/r2', 'regionLayers/L'])
    expect(by('orphan-entity')).toEqual(['entities/t:entity:c'])
    expect(audit.issues.filter(i => i.code === 'dangling-ref').map(i => [i.ref, i.severity])).toEqual([['x:entity:far', 'info'], [undefined, 'warning'], ['t:entity:ghost', 'warning']])
    expect(by('missing-translation')).toEqual(['claims/c2/statement', 'entities/t:entity:a/body', 'entities/t:entity:b/name', 'regionLayers/L/title', 'regionLayers/L/p/name'])
    expect(audit.issueCounts['missing-translation']).toBe(5)
    // Deterministic.
    expect(auditContentPack(pack)).toEqual(audit)
  })

  test('references defined elsewhere on purpose are counted, not reported', () => {
    const pack = tinyPack()
    const plain = auditContentPack(pack)
    expect(plain.totals.externalRefs).toBeUndefined()
    expect(plain.issueCounts['dangling-ref']).toBe(3)
    const other = new Set(['x:entity:far', 't:entity:ghost', 't:entity:a'])
    const asked: string[] = []
    const audit = auditContentPack(pack, {external: ref => {asked.push(ref); return other.has(ref)}})
    // Asked only about what the pack does not define; the parent of a region is not a reference to an item.
    expect(asked).toEqual(['x:entity:far', 't:entity:ghost'])
    expect(audit.totals.externalRefs).toBe(2)
    expect(audit.issues.filter(i => i.code === 'dangling-ref').map(i => i.path)).toEqual(['regionLayers/L/q'])
    expect(audit.issueCounts['dangling-ref']).toBe(1)
    // Everything else is as without the option.
    const rest = (report: import('../../src/content/audit').ContentAudit) => ({...report, totals: {...report.totals, externalRefs: undefined}, issues: report.issues.filter(i => i.code !== 'dangling-ref'), issueCounts: {...report.issueCounts, 'dangling-ref': 0}})
    expect(rest(audit)).toEqual(rest(plain))
    expect(auditContentPack(pack, {external: () => false}).totals.externalRefs).toBe(0)
    expect(auditContentPack(pack, {external: () => false}).issues).toEqual(plain.issues)
  })

  test('limits listed issues per code, keeps counts, runs custom checks and languages', () => {
    const pack = makePack({entities: 300})
    const full = auditContentPack(pack, {maxIssuesPerCode: Infinity})
    const capped = auditContentPack(pack, {maxIssuesPerCode: 3})
    expect(capped.issueCounts).toEqual(full.issueCounts)
    for (const [code, n] of Object.entries(full.issueCounts)) {
      expect(full.issues.filter(i => i.code === code).length).toBe(n)
      expect(capped.issues.filter(i => i.code === code)).toEqual(full.issues.filter(i => i.code === code).slice(0, 3))
    }
    const custom = auditContentPack(pack, {languages: ['en'], checks: [p => [{code: 'custom', severity: 'error' as const, message: `${p.id}`}]]})
    expect(custom.issues.at(-1)).toEqual({code: 'custom', severity: 'error' as const, message: 'synthetic'})
    expect(custom.coverage.some(c => c.metric.endsWith('.zh'))).toBe(false)
    expect(custom.issueCounts['missing-translation'] ?? 0).toBe(0)
  })

  test('coverage matches a naive recount on a large pack', () => {
    const pack = makePack({entities: 2000, seed: 3})
    const audit = auditContentPack(pack)
    const cov = Object.fromEntries(audit.coverage.map(c => [c.metric, c]))
    const filled = (v?: string) => typeof v === 'string' && v.trim() !== ''
    expect(cov['entities.name.zh'].have).toBe(pack.entities.filter(e => filled(e.name.zh)).length)
    expect(cov['entities.summary.en'].have).toBe(pack.entities.filter(e => filled(e.summary?.en)).length)
    expect(cov['claims.statement.zh'].have).toBe(pack.claims.filter(c => filled(c.statement.zh)).length)
    const cited = new Set(pack.claims.flatMap(c => c.links.map(l => l.sourceId)))
    expect(cov['sources.cited'].have).toBe(pack.sources.filter(s => cited.has(s.id)).length)
    const used = new Set(JSON.stringify({...pack, claims: [], sources: []}).match(/"c\d+"/g)!.map(s => s.slice(1, -1)))
    expect(audit.issueCounts['unused-claim']).toBe(pack.claims.filter(c => !used.has(c.id)).length)
    expect(audit.totals.entities).toBe(2000)
  })
})

// Naive search reference: independent tokenizer (Unicode script classes), per-field term counts.
function naiveSegments(text: string) {
  const out = []
  for (const m of text.matchAll(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+)|([\p{L}\p{N}\p{M}]+)/gu)) {
    if (m[1]) out.push({cjk: true, text: m[1]})
    else for (const w of m[2].normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u)) if (w) out.push({cjk: false, text: w})
  }
  return out
}
function naiveTerms(text: string) {
  const out = []
  for (const s of naiveSegments(text)) {
    if (!s.cjk) {out.push(s.text); continue}
    const c = [...s.text]
    c.forEach((ch, i) => {out.push(ch); if (i + 1 < c.length) out.push(ch + c[i + 1])})
  }
  return out
}
function naiveSearch(docs: import('../../src/content/search').SearchDocument[], query: string, weights = {name: 8, alias: 6, summary: 2, body: 1}, kinds?: string[]) {
  const q: { term: string; word: boolean; }[] = []
  for (const s of naiveSegments(query)) {
    if (!s.cjk) q.push({term: s.text, word: true})
    else {const c = [...s.text]; if (c.length === 1) q.push({term: c[0], word: false}); else for (let i = 0; i + 1 < c.length; i++) q.push({term: c[i] + c[i + 1], word: false})}
  }
  if (!q.length) return []
  const prefix = q.at(-1)!.word && !/[\s\p{P}]$/u.test(query)
  const folded = naiveSegments(query).map(s => s.text).join(' ')
  const hits: { ref: string; d: number; score: number; fields: string[]; }[] = []
  docs.forEach((doc, d: number) => {
    if (kinds && !kinds.some(k => doc.kind === k || doc.kind?.startsWith(k + ':')!)) return
    const tf = new Map() // term → {field: count}
    for (const [field, value] of Object.entries(doc.fields)) for (const v of value === undefined ? [] : typeof value === "string" ? [value] : value) for (const t of naiveTerms(v)) {
      const m = tf.get(t) ?? {}; m[field] = (m[field] ?? 0) + 1; tf.set(t, m)
    }
    const scoreOf = (m: Record<string, number>) => Object.entries(m).reduce((s, [f, n]) => s + (weights[f as keyof typeof weights] ?? 1) * Math.min(n, 3), 0)
    let score = 0
    const fields = new Set()
    for (let i = 0; i < q.length; i++) {
      const matches = [...tf.keys()].filter(t => t === q[i].term || (i === q.length - 1 && prefix && t.startsWith(q[i].term)))
      if (!matches.length) return
      score += Math.max(...matches.map(t => scoreOf(tf.get(t))))
      for (const t of matches) for (const f of Object.keys(tf.get(t))) fields.add(f)
    }
    const labels = ['name', 'alias'].flatMap(f => doc.fields[f] === undefined ? [] : [doc.fields[f]].flat()).map(v => naiveSegments(v).map(s => s.text).join(' '))
    score += labels.includes(folded) ? 10000 : labels.some(l => l.startsWith(folded)) ? 1000 : 0
    hits.push({ref: doc.ref, d, score, fields: Object.keys(weights).concat(Object.keys(doc.fields)).filter((f, i, a) => a.indexOf(f) === i && fields.has(f))})
  })
  return hits.sort((a, b) => b.score - a.score || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : a.d - b.d))
}

describe('search index', () => {
  const docs = [
    {ref: 'x:entity:cafe', kind: 'entity:place' as const, fields: {name: ['Café Ñandú', '咖啡馆'], summary: 'A café in the old town, 1888.'}},
    {ref: 'x:entity:black-death', kind: 'entity:event' as const, fields: {name: ['Black Death', '黑死病'], alias: ['Great Mortality'], body: 'The plague of 1347–1351 killed many; 黑死病在欧洲流行。'}},
    {ref: 'x:event:black', kind: 'event' as const, fields: {name: 'Black', summary: 'Black black black black'}},
    {ref: 'x:event:mortal', kind: 'event' as const, fields: {name: 'Mortality rates', body: 'Death and mortality in towns.'}},
    {ref: 'a:no-kind', fields: {name: 'Blackwater'}},
  ]
  const index = buildSearchIndex(docs)

  test('folds accents and case, indexes CJK characters and pairs, keeps numbers', () => {
    expect(searchContent(index, 'cafe nandu').map(h => h.ref)).toEqual(['x:entity:cafe'])
    expect(searchContent(index, 'CAFÉ').map(h => h.ref)).toEqual(['x:entity:cafe'])
    expect(searchContent(index, '死病').map(h => h.ref)).toEqual(['x:entity:black-death'])
    expect(searchContent(index, '咖').map(h => h.ref)).toEqual(['x:entity:cafe'])
    expect(searchContent(index, '1888').map(h => h.ref)).toEqual(['x:entity:cafe'])
    expect(searchContent(index, '1347').map(h => h.fields)).toEqual([['body']])
    expect(searchContent(index, '')).toEqual([])
    expect(searchContent(index, '  ,, ')).toEqual([])
    expect(searchContent(index, 'zzz')).toEqual([])
  })

  test('words are "and"; the last word is a prefix; exact and prefix labels rank first', () => {
    expect(searchContent(index, 'black').map(h => h.ref)).toEqual(['x:event:black', 'a:no-kind', 'x:entity:black-death']) // equal prefix scores tie by ref
    expect(searchContent(index, 'black ').map(h => h.ref)).toEqual(['x:event:black', 'x:entity:black-death'])
    expect(searchContent(index, 'death mort').map(h => h.ref)).toEqual(['x:entity:black-death', 'x:event:mortal'])
    expect(searchContent(index, 'mortality').map(h => h.ref)).toEqual(['x:event:mortal', 'x:entity:black-death'])
    expect(searchContent(index, 'black', {kinds: ['entity']}).map(h => h.ref)).toEqual(['x:entity:black-death'])
    expect(searchContent(index, 'black', {kinds: ['event', 'entity:event']}).map(h => h.ref)).toEqual(['x:event:black', 'x:entity:black-death'])
    expect(searchContent(index, 'black', {limit: 1}).length).toBe(1)
    const hit = searchContent(index, 'black death')[0]
    expect(hit).toEqual({ref: 'x:entity:black-death', kind: 'entity:event' as const, score: 10000 + 8 + 8, fields: ['name']})
  })

  test('matches a naive reference on random queries over a synthetic pack, also after JSON round trip', () => {
    const pack = makePack({entities: 200, seed: 11, bodyWords: 40})
    const documents = searchDocumentsOf(pack)
    const before = JSON.stringify(documents)
    const built = buildSearchIndex(documents)
    expect(JSON.stringify(documents)).toBe(before)
    expect(built.format).toBe(SEARCH_INDEX_FORMAT)
    expect(buildSearchIndex(documents)).toEqual(built)
    const parsed = JSON.parse(JSON.stringify(built))
    const r = rng(5)
    for (let i = 0; i < 150; i++) {
      const roll = r()
      let query = roll < .4 ? word(r).slice(0, 1 + Math.floor(r() * 4)) : roll < .6 ? `${word(r)} ${word(r).slice(0, 2)}` : roll < .8 ? han(r, 1 + Math.floor(r() * 3)) : sentence(r, 1)
      if (r() < .1) query += ' '
      const kinds = r() < .2 ? ['entity'] : undefined
      const expected = naiveSearch(documents, query, undefined, kinds).map(({ref, score, fields}) => ({ref, score, fields}))
      const got = searchContent(built, query, {limit: Infinity, kinds}).map(({ref, score, fields}) => ({ref, score, fields}))
      expect(got).toEqual(expected)
      expect(searchContent(parsed, query, {limit: 10, kinds})).toEqual(searchContent(built, query, {limit: 10, kinds}))
    }
  })

  test('pack documents cover entities, events, dispersals, trees, nodes, layers and regions', () => {
    const pack = makePack({entities: 20})
    const kinds = new Set(searchDocumentsOf(pack).map(d => d.kind))
    expect([...kinds].sort()).toEqual(['dispersal', 'entity:artifact', 'entity:faction', 'entity:person', 'entity:place', 'event', 'lineage-node', 'region', 'region-layer', 'tree'])
    const index = buildSearchIndex(searchDocumentsOf(pack))
    const target = pack.entities[3]
    expect(searchContent(index, target.name.en).map(h => h.ref)[0]).toBe(target.ref)
    const small = searchDocumentsOf(pack, {fields: ['name', 'alias']})
    expect(small.every(d => Object.keys(d.fields).every(k => k === 'name' || k === 'alias'))).toBe(true)
    expect(small.map(d => d.ref)).toEqual(searchDocumentsOf(pack).map(d => d.ref))
  })

  test('rejects more than 15 fields', () => {
    const fields = Object.fromEntries(Array.from({length: 16}, (_, i) => [`f${i}`, 'x']))
    expect(() => buildSearchIndex([{ref: 'a', fields}])).toThrow(RangeError)
  })

  test('the sliced build gives the same index whatever the budget, and stops when aborted', async () => {
    const documents = searchDocumentsOf(makePack({entities: 120, seed: 3, bodyWords: 30}))
    const before = JSON.stringify(documents)
    const built = buildSearchIndex(documents)
    expect(await buildSearchIndexAsync(documents)).toEqual(built)
    expect(JSON.stringify(documents)).toBe(before)
    // A pause after every document and every run of terms.
    const few = documents.slice(0, 50)
    expect(await buildSearchIndexAsync(few, {budgetMs: 0})).toEqual(buildSearchIndex(few))
    const options = {weights: {name: 3, body: 2}, labelFields: ['name']}
    expect(await buildSearchIndexAsync(documents, {...options, budgetMs: 1})).toEqual(buildSearchIndex(documents, options))
    expect(await buildSearchIndexAsync([])).toEqual(buildSearchIndex([]))

    const controller = new AbortController()
    const pending = buildSearchIndexAsync(documents, {budgetMs: 0, signal: controller.signal})
    controller.abort(new Error('closed'))
    await expect(pending).rejects.toThrow('closed')
    const fields = Object.fromEntries(Array.from({length: 16}, (_, i) => [`f${i}`, 'x']))
    await expect(buildSearchIndexAsync([{ref: 'a', fields}])).rejects.toThrow(RangeError)
  })
})

describe('time index', () => {
  test('matches a linear scan for random intervals, in input order', () => {
    const r = rng(9)
    const items = Array.from({length: 3000}, (_, i) => {
      const roll = r()
      if (roll < .02) return {i, span: null}
      if (roll < .03) return {i, span: {older: 1, younger: 2}}
      if (roll < .04) return {i, span: {older: NaN, younger: 0}}
      if (roll < .05) return {i, span: {older: Infinity, younger: Math.floor(r() * 100)}}
      const younger = Math.floor(r() * 1000) - 100
      return {i, span: {older: younger + (r() < .1 ? 0 : Math.floor(r() * 80)), younger}}
    })
    const before = JSON.stringify(items)
    const index = createTimeIndex(items, x => x.span)
    expect(JSON.stringify(items)).toBe(before)
    const valid = items.filter(x => x.span && x.span.older >= x.span.younger)
    expect(index.size).toBe(valid.length)
    for (let q = 0; q < 500; q++) {
      const bp = Math.floor(r() * 1200) - 150
      expect(index.at(bp)).toEqual(valid.filter(x => bp <= x.span!.older && bp >= x.span!.younger))
      const younger = Math.floor(r() * 1200) - 150, older = younger + Math.floor(r() * 50)
      expect(index.overlapping(older, younger)).toEqual(valid.filter(x => x.span!.older >= younger && older >= x.span!.younger))
      expect(index.overlappingIndices(older, younger)).toEqual(index.overlapping(older, younger).map(x => x.i))
    }
    expect(index.overlapping(1, 5)).toEqual([])
    expect(index.at(NaN)).toEqual([])
    expect(index.at(Infinity).every(x => x.span!.older === Infinity)).toBe(true)
    expect(createTimeIndex([], () => null).at(0)).toEqual([])
  })

  test('pack helpers agree with regionHoldersAt, layerAt and interval checks', () => {
    const pack = makePack({entities: 300, layers: 3})
    const assignments = assignmentTimeIndex(pack)
    for (const bp of [5000, 4990, 4500, 4000, 3500, 3000, 2001, 100]) {
      expect(holdersAt(assignments, bp)).toEqual(regionHoldersAt(pack.regionAssignments, bp))
      expect(holdersAt(assignmentTimeIndex(pack, 'L1'), bp)).toEqual(regionHoldersAt(pack.regionAssignments, bp, 'L1'))
      const chosen = layerAt(pack.regionLayers, bp)
      const live = layerTimeIndex(pack).at(bp)
      if (chosen) expect(live).toContain(chosen); else expect(live).toEqual([])
      expect(eventTimeIndex(pack).at(bp)).toEqual(pack.events.filter(e => bp <= e.time.older && bp >= e.time.younger))
      expect(entityTimeIndex(pack).at(bp)).toEqual(pack.entities.filter(e => e.time && bp <= e.time.older && bp >= e.time.younger))
      expect(relationTimeIndex(pack).at(bp)).toEqual(pack.relations.filter(e => e.time && bp <= e.time.older && bp >= e.time.younger))
      expect(legTimeIndex(pack).at(bp).map(l => `${l.dispersal.id}/${l.leg.id}`)).toEqual(pack.dispersals.flatMap(d => d.legs.filter(l => bp <= l.time.older && bp >= l.time.younger).map(l => `${d.id}/${l.id}`)))
    }
  })
})

describe('split and manifest', () => {
  const pack = makePack({entities: 500, layers: 2, seed: 21})
  type Item = Parameters<import('../../src/content/split').SplitOptions['chunkOf']>[0]
  const chunkOf = (item: Item) => item.kind === 'entity' ? (item.value as import('../../src/content/types').ContentEntity).type : item.kind === 'event' ? 'events' : item.kind === 'regionAssignment' ? 'holdings' : undefined

  test('every chunk validates on its own and merging gives the pack back', () => {
    expect(validateContentPack(pack)).toEqual([])
    const before = serializeContentPack(pack)
    const chunks = splitContentPack(pack, {chunkOf})
    expect(serializeContentPack(pack)).toBe(before)
    expect([...chunks.keys()]).toEqual(['artifact', DEFAULT_CHUNK, 'events', 'faction', 'holdings', 'person', 'place'])
    for (const [id, chunk] of chunks) {
      expect(chunk.id).toBe(`synthetic#${id}`)
      expect(validateContentPack(chunk)).toEqual([])
    }
    // Assignments carry their layers; entities carry their claims and sources.
    expect(chunks.get('holdings')!.regionLayers!.map(l => l.id)).toEqual(['L0', 'L1'])
    expect(chunks.get('person')!.entities!.every(e => e.type === 'person')).toBe(true)
    const merged = mergeContentPacks('m', [...chunks.values()], 'now')
    expect(merged.conflicts).toEqual([])
    expect(comparePackContents(pack, merged.pack)).toEqual([])
    // Home items appear exactly once across chunks.
    const entityCount = [...chunks.values()].reduce((n, c) => n + (c.entities?.length ?? 0), 0)
    expect(entityCount).toBe(pack.entities.length)
    // Deterministic.
    expect([...splitContentPack(pack, {chunkOf})].map(([k, c]) => [k, serializeContentPack(c)])).toEqual([...chunks].map(([k, c]) => [k, serializeContentPack(c)]))
  })

  test('random assignment of every item still round trips and validates', () => {
    const r = rng(4)
    const memo = new Map()
    const chunks = splitContentPack(pack, {chunkOf: item => {
      const key = `${item.kind}/${item.id}`
      if (!memo.has(key)) memo.set(key, r() < .1 ? undefined : `k${Math.floor(r() * 9)}`)
      return memo.get(key)
    }})
    for (const chunk of chunks.values()) expect(validateContentPack(chunk)).toEqual([])
    expect(comparePackContents(pack, mergeContentPacks('m', [...chunks.values()], 'now').pack)).toEqual([])
    const single = splitContentPack(pack, {chunkOf: () => undefined})
    expect([...single.keys()]).toEqual([DEFAULT_CHUNK])
    expect(comparePackContents(pack, single.get(DEFAULT_CHUNK)!)).toEqual([])
  })

  test('items without a chunk travel with what references them; the rest goes to the default chunk', () => {
    const before = serializeContentPack(pack)
    const travelling = (item: Item) => item.kind === 'source' || item.kind === 'claim' ? null : chunkOf(item)
    const homed = splitContentPack(pack, {chunkOf}), chunks = splitContentPack(pack, {chunkOf: travelling})
    expect(serializeContentPack(pack)).toBe(before)
    expect([...chunks.keys()]).toEqual([...homed.keys()])
    for (const chunk of chunks.values()) expect(validateContentPack(chunk)).toEqual([])
    expect(comparePackContents(pack, mergeContentPacks('m', [...chunks.values()], 'now').pack)).toEqual([])
    // With homes, every claim and source gathers in the default chunk besides following its items.
    expect(homed.get(DEFAULT_CHUNK)!.claims.length).toBe(pack.claims.length)
    expect(homed.get(DEFAULT_CHUNK)!.sources.length).toBe(pack.sources.length)
    // Without, the other chunks are unchanged and the default chunk holds what its own items cite, plus what nothing cites.
    for (const [id, chunk] of chunks) if (id !== DEFAULT_CHUNK) expect(serializeContentPack(chunk)).toBe(serializeContentPack(homed.get(id)!))
    const elsewhere = new Set([...chunks].filter(([id]) => id !== DEFAULT_CHUNK).flatMap(([, chunk]) => chunk.claims.map(c => c.id)))
    const own = splitContentPack({...pack, sources: [], claims: []}, {chunkOf}).get(DEFAULT_CHUNK)
    const cited = new Set()
    const collect = (value: import('../../src/content/types').ContentPack | undefined) => {
      if (Array.isArray(value)) value.forEach(collect)
      else if (value && typeof value === 'object') for (const [key, v] of Object.entries(value)) {
        if ((key === 'claims' || key === 'claimId') && (typeof v === 'string' || (Array.isArray(v) && v.every(x => typeof x === 'string')))) for (const id of [v].flat()) cited.add(id)
        else collect(v)
      }
    }
    collect(own)
    const expected = pack.claims.filter(c => cited.has(c.id) || !elsewhere.has(c.id)).map(c => c.id)
    expect(chunks.get(DEFAULT_CHUNK)!.claims.map(c => c.id)).toEqual(expected)
    expect(expected.length).toBeLessThan(pack.claims.length)
    expect(expected.length).toBeGreaterThan(cited.size - 1)

    // A source and a claim that nothing references still arrive, in a default chunk made for them.
    const lonely = {...pack, regionLayers: undefined, regionAssignments: undefined,
      sources: [...pack.sources, {id: 'lonely-source', title: 'Lonely'}],
      claims: [...pack.claims, {id: 'lonely-claim', subject: 'x:entity:none', statement: {en: 'Nobody cites this'}, nature: 'editorial' as const, confidence: 'low' as const, links: [{sourceId: 'lonely-source', relation: 'supports' as const}]}]}
    const named = splitContentPack(lonely, {chunkOf: item => item.kind === 'source' || item.kind === 'claim' ? null : `k${item.id.length % 3}`})
    expect([...named.keys()]).toEqual([DEFAULT_CHUNK, 'k0', 'k1', 'k2'].filter(id => id === DEFAULT_CHUNK || named.has(id)))
    const rest = named.get(DEFAULT_CHUNK)
    expect(rest!.claims.map(c => c.id)).toContain('lonely-claim')
    expect(rest!.sources.map(s => s.id)).toContain('lonely-source')
    expect(rest!.entities).toBeUndefined()
    const carried = new Set([...named].filter(([id]) => id !== DEFAULT_CHUNK).flatMap(([, chunk]) => chunk.claims.map(c => c.id)))
    expect(rest!.claims.every(c => !carried.has(c.id))).toBe(true)
    for (const chunk of named.values()) expect(validateContentPack(chunk)).toEqual([])
    expect(comparePackContents(lonely, mergeContentPacks('m', [...named.values()], 'now').pack)).toEqual([])

    // Nothing has a chunk: one default chunk with the whole pack.
    const none = splitContentPack(pack, {chunkOf: () => null})
    expect([...none.keys()]).toEqual([DEFAULT_CHUNK])
    expect(comparePackContents(pack, none.get(DEFAULT_CHUNK)!)).toEqual([])

    // Any mix of chunks, default and none loses nothing.
    const r = rng(8)
    const memo = new Map()
    const mixed = splitContentPack(pack, {chunkOf: item => {
      const key = `${item.kind}/${item.id}`
      if (!memo.has(key)) memo.set(key, r() < .35 ? null : r() < .1 ? undefined : `k${Math.floor(r() * 7)}`)
      return memo.get(key)
    }})
    for (const chunk of mixed.values()) expect(validateContentPack(chunk)).toEqual([])
    expect(comparePackContents(pack, mergeContentPacks('m', [...mixed.values()], 'now').pack)).toEqual([])
  })

  test('comparePackContents reports missing and changed items', () => {
    const changed = clone(pack)
    changed.entities[0].name.en += '!'
    changed.claims.pop()
    changed.sources.push({id: 'new', title: 'New'})
    expect(comparePackContents(pack, changed)).toEqual([
      'sources/new: missing from the first pack', `claims/${pack.claims.at(-1)!.id}: missing from the second pack`, `entities/${pack.entities[0].ref}: differs`,
    ])
  })

  test('manifest digests, sizes and ref index', async () => {
    const chunks = splitContentPack(pack, {chunkOf})
    const manifest = await contentPackManifest(chunks, {index: true})
    expect(manifest.format).toBe(PACK_MANIFEST_FORMAT)
    expect(manifest.pack).toEqual({id: 'synthetic', version: '1.0.0' as const, producer: 'syn', generatedAt: pack.generatedAt, timeAxis: pack.timeAxis})
    expect(manifest.chunks.map(c => c.id)).toEqual([...chunks.keys()])
    for (const entry of manifest.chunks) {
      const chunk = chunks.get(entry.id)
      expect(entry.sha256).toBe(await contentPackDigest(chunk!))
      expect(entry.bytes).toBe(new TextEncoder().encode(serializeContentPack(chunk!)).length)
      expect(entry.items).toBe(Object.values(entry.counts).reduce((a, b) => a + b, 0))
    }
    expect(manifest.index![pack.entities[0].ref]).toBe(pack.entities[0].type)
    expect(manifest.index![pack.events[0].ref]).toBe('events')
    expect(Object.keys(manifest.index!)).toEqual(Object.keys(manifest.index!).sort())
    expect(JSON.parse(JSON.stringify(manifest))).toEqual(manifest)
    expect(await contentPackManifest(chunks, {index: true})).toEqual(manifest)
    expect((await contentPackManifest(chunks)).index).toBeUndefined()
  })
})

describe('outline and fill', () => {
  const square = (x: number, y: number) => ({type: 'Polygon' as const, coordinates: [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]]})
  const time = (older: number, younger: number) => ({older, younger, basis: 'fictional' as const})
  function fullPack() {
    return {
      format: 'orbcraft.content/v1' as const, id: 'world', version: '3' as const, producer: 'w', generatedAt: '2026-12-08T00:00:00Z', license: 'CC-BY-4.0' as const, title: {en: 'World'},
      timeAxis: {kind: 'fictional' as const, id: 'w', label: {en: 'W'}, era: {en: 'WE'}}, world: 'w',
      sources: [{id: 's1', title: 'Book'}],
      claims: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9'].map(id => ({id, subject: 'w:entity:a', statement: {en: `Statement ${id}`}, nature: 'editorial' as const, confidence: 'medium' as const, links: [{sourceId: 's1', relation: 'supports' as const}]})),
      frames: [{id: 'map', label: {en: 'Map'}, shape: 'plane' as const, extent: [0, 0, 10, 10] as [number, number, number, number], unit: 'league' as const, nature: 'editorial' as const, claims: ['c1']}, {id: 'sky', label: {en: 'Sky'}, shape: 'inertial' as const, axes: 'ICRF', center: 'w:entity:a', nature: 'editorial' as const}],
      scales: [{id: 'ages', version: '1' as const, title: {en: 'Ages'}, nature: 'fictional' as const, source: 's1', units: [{id: 'first', parent: null, rank: 'era' as const, name: {en: 'First Age'}, older: 1000, younger: 0}]}],
      ephemerides: [{id: 'orbit', kind: 'spk' as const, target: '499', center: '10', frame: 'sky' as const, file: 'mars.bsp', coverage: {start: '2000-01-01T00:00:00Z', end: '2030-01-01T00:00:00Z', scale: 'TDB' as const}, claims: ['c2']}],
      entities: [
        {
          id: 'a', ref: 'w:entity:a', type: 'place' as const, name: {en: 'Alda', zh: '阿尔达'}, aliases: [{en: 'The Old City'}], summary: {en: 'A city.'}, body: {en: 'A long text about the city.'},
          time: time(900, 100), datings: [{id: 'alt', label: {en: 'Second edition'}, time: time(950, 100), claims: ['c3']}],
          places: [{kind: 'place' as const, position: [2, 3] as [number, number], frame: 'map' as const, claims: ['c4']}, {kind: 'place' as const, position: [4, 5] as [number, number], frame: 'map' as const}],
          regions: ['p'], attributes: {population: 1200}, sameAs: {wikidata: 'Q1'}, claims: ['c1', 'c3'],
        },
        {id: 'b', ref: 'w:entity:b', type: 'person' as const, name: {en: 'Bera'}, claims: []},
      ],
      relations: [{id: 'r1', type: 'located-in' as const, from: 'w:entity:b', to: 'w:entity:a', explanation: {en: 'Bera lived there for a decade.'}, time: time(500, 490), attributes: {note: 'x'}, claims: ['c5']}],
      events: [{
        id: 'v1', ref: 'w:event:v1', kind: 'battle' as const, title: {en: 'Siege of Alda'}, summary: {en: 'The city fell.'}, time: time(400, 399),
        datings: [{id: 'd2', label: {en: 'Other'}, time: time(401, 400), claims: ['c6']}],
        phases: [{id: 'p1', label: {en: 'Assault'}, time: time(400, 399.5), measures: [{metric: 'casualties', scope: {en: 'defenders'}, value: 300, unit: 'people' as const, claimId: 'c6'}]}, {id: 'p2', label: {en: 'Sack'}, time: time(399.5, 399)}],
        frame: 'map' as const, regions: ['p'], footprint: square(2, 2),
        participants: [{ref: 'w:entity:b', role: 'commander' as const, side: 'north', claims: ['c6']}, {ref: 'w:entity:a', role: 'defender' as const}],
        outcome: {label: {en: 'City taken'}, victor: 'north', claims: ['c6']},
        measures: [{metric: 'casualties', scope: {en: 'all'}, value: 900, unit: 'people' as const, claimId: 'c6'}], recovery: [{metric: 'duration', scope: {en: 'rebuilding'}, value: 20, unit: 'a' as const, claimId: 'c6'}],
        causes: [{id: 'h1', label: {en: 'Succession'}, status: 'leading' as const, claims: [{sourceId: 's1', relation: 'supports' as const}]}],
        claims: ['c6'], sameAs: {wikidata: 'Q2'},
      }],
      dispersals: [{id: 'd1', ref: 'w:dispersal:d1', title: {en: 'Flight north'}, subject: 'w:entity:b', subjectKind: 'person' as const, claims: ['c7'], legs: [
        {id: 'l1', from: {kind: 'place' as const, position: [2, 3] as [number, number]}, to: {kind: 'place' as const, position: [6, 7] as [number, number]}, time: time(399, 398), routeStatus: 'inferred' as const, mode: 'overland' as const, frame: {world: 'map'}, claims: ['c7']},
      ]}],
      trees: [{id: 't1', ref: 'w:tree:t1', kind: 'dynasty' as const, title: {en: 'House'}, nodes: [{id: 'n1', parent: null, label: 'N1', claims: ['c8']}, {id: 'n2', parent: 'n1', label: 'N2', ref: 'w:entity:b', claims: []}], alternatives: [{id: 'x', edges: [['n1', 'n2'] as [string, string]], claims: ['c8']}]}],
      regionLayers: [{id: 'L', title: {en: 'Realms'}, frame: 'map' as const, claims: ['c9'], regions: [{id: 'p', ref: 'w:region:p', name: {en: 'P'}, geometry: square(0, 0), claims: ['c9']}, {id: 'q', name: {en: 'Q'}, geometry: square(1, 0)}]}],
      regionAssignments: [{id: 'h1', layer: 'L', region: 'p', holder: 'w:entity:b', time: time(500, 400), claims: ['c9']}],
    }
  }

  test('keeps what lists, maps and time axes read and leaves out evidence and long text', () => {
    const pack = fullPack()
    expect(validateContentPack(pack)).toEqual([])
    const before = serializeContentPack(pack)
    const outline = outlineContentPack(pack)
    expect(serializeContentPack(pack)).toBe(before)
    expect(outline).toEqual({
      format: 'orbcraft.content/v1' as const, id: 'world#outline', version: '3' as const, producer: 'w', generatedAt: pack.generatedAt, license: 'CC-BY-4.0' as const, title: {en: 'World'},
      timeAxis: pack.timeAxis, world: 'w', outline: {of: 'world'},
      sources: [], claims: [],
      frames: [{id: 'map', label: {en: 'Map'}, shape: 'plane' as const, extent: [0, 0, 10, 10] as [number, number, number, number], unit: 'league' as const, nature: 'editorial' as const}, pack.frames[1]],
      scales: pack.scales,
      ephemerides: [{...pack.ephemerides[0], claims: []}],
      entities: [
        {
          id: 'a', ref: 'w:entity:a', type: 'place' as const, name: {en: 'Alda', zh: '阿尔达'}, aliases: [{en: 'The Old City'}], summary: {en: 'A city.'}, time: time(900, 100),
          places: [{kind: 'place' as const, position: [2, 3] as [number, number], frame: 'map' as const}, {kind: 'place' as const, position: [4, 5] as [number, number], frame: 'map' as const}],
          regions: ['p'], attributes: {population: 1200}, sameAs: {wikidata: 'Q1'}, claims: [],
        },
        pack.entities[1],
      ],
      relations: [{id: 'r1', type: 'located-in' as const, from: 'w:entity:b', to: 'w:entity:a', time: time(500, 490), attributes: {note: 'x'}, claims: []}],
      events: [{
        id: 'v1', ref: 'w:event:v1', kind: 'battle' as const, title: {en: 'Siege of Alda'}, summary: {en: 'The city fell.'}, time: time(400, 399),
        phases: [{id: 'p1', label: {en: 'Assault'}, time: time(400, 399.5)}, {id: 'p2', label: {en: 'Sack'}, time: time(399.5, 399)}],
        frame: 'map' as const, regions: ['p'], footprint: square(2, 2),
        participants: [{ref: 'w:entity:b', role: 'commander' as const, side: 'north'}, {ref: 'w:entity:a', role: 'defender' as const}],
        outcome: {label: {en: 'City taken'}, victor: 'north'}, claims: [], sameAs: {wikidata: 'Q2'},
      }],
      dispersals: [{...pack.dispersals[0], claims: [], legs: [{...pack.dispersals[0].legs[0], claims: []}]}],
      trees: [{...pack.trees[0], nodes: [{id: 'n1', parent: null, label: 'N1', claims: []}, pack.trees[0].nodes[1]], alternatives: [{id: 'x', edges: [['n1', 'n2'] as [string, string]], claims: []}]}],
      regionLayers: [{id: 'L', title: {en: 'Realms'}, frame: 'map' as const, claims: [], regions: [{id: 'p', ref: 'w:region:p', name: {en: 'P'}, geometry: square(0, 0)}, pack.regionLayers[0].regions[1]]}],
      regionAssignments: [{...pack.regionAssignments[0], claims: []}],
    })
    // Kept values are shared, so a painter keeps its cached paths.
    expect(outline.regionLayers![0].regions[0].geometry).toBe(pack.regionLayers[0].regions[0].geometry)
    expect(outline.entities![0].name).toBe(pack.entities[0].name)
    // Field order follows the item.
    expect(Object.keys(outline.entities![0])).toEqual(Object.keys(pack.entities[0]).filter(key => key !== 'body' && key !== 'datings'))
    // An outline of an outline is the same outline, and it survives JSON.
    expect(serializeContentPack(outlineContentPack(outline))).toBe(serializeContentPack(outline))
    expect(validateContentPack(JSON.parse(serializeContentPack(outline)))).toEqual([])
  })

  test('summaries and regions can be left out', () => {
    const pack = fullPack()
    const outline = outlineContentPack(pack, {summaries: false, regions: false})
    expect(outline.entities![0].summary).toBeUndefined()
    expect(outline.events![0].summary).toBeUndefined()
    expect(outline.entities![0].name).toEqual({en: 'Alda', zh: '阿尔达'})
    expect(outline.regionLayers).toBeUndefined()
    expect(outline.regionAssignments).toBeUndefined()
    expect(validateContentPack(outline)).toEqual([])
    expect(outlineContentPack(pack, {summaries: true, regions: true})).toEqual(outlineContentPack(pack))
    // A pack with only the required collections.
    const bare = {format: 'orbcraft.content/v1' as const, id: 'bare', version: '1' as const, producer: 'w', generatedAt: 'now', sources: pack.sources, claims: pack.claims}
    expect(outlineContentPack(bare)).toEqual({format: 'orbcraft.content/v1' as const, id: 'bare#outline', version: '1' as const, producer: 'w', generatedAt: 'now', outline: {of: 'bare'}, sources: [], claims: []})
  })

  test('the places of entities and the relations can be left out, and come back with the full items', () => {
    const pack = fullPack()
    const before = serializeContentPack(pack)
    const plain = outlineContentPack(pack)
    const outline = outlineContentPack(pack, {places: false, relations: false})
    expect(serializeContentPack(pack)).toBe(before)
    expect(pack.entities[0].places!.length).toBe(2)
    expect('places' in outline.entities![0]).toBe(false)
    expect(Object.keys(outline.entities![0])).toEqual(Object.keys(pack.entities[0]).filter(key => key !== 'body' && key !== 'datings' && key !== 'places'))
    expect('relations' in outline).toBe(false)
    // Nothing else changes.
    expect(Object.keys(outline)).toEqual(Object.keys(plain).filter(key => key !== 'relations'))
    for (const key of Object.keys(outline)) if (key !== 'entities') expect(outline[key as keyof typeof outline]).toEqual(plain[key as keyof typeof plain])
    expect(outline.entities!.map(entity => ({...entity, places: 0}))).toEqual(plain.entities!.map(entity => ({...entity, places: 0})))
    expect(validateContentPack(outline)).toEqual([])
    expect(outlineContentPack(pack, {places: true, relations: true})).toEqual(plain)
    // Each on its own.
    expect(outlineContentPack(pack, {places: false}).relations).toEqual(plain.relations)
    expect(outlineContentPack(pack, {relations: false}).entities).toEqual(plain.entities)

    // A larger pack, with everything left out that can be: the chunks make it whole again.
    const large = makePack({entities: 300, layers: 2, seed: 5})
    expect(large.relations.length).toBeGreaterThan(100)
    expect(large.entities.filter(entity => entity.places?.length).length).toBeGreaterThan(50)
    const slim = outlineContentPack(large, {summaries: false, regions: false, places: false, relations: false})
    expect(validateContentPack(slim)).toEqual([])
    expect(serializeContentPack(slim).length).toBeLessThan(serializeContentPack(outlineContentPack(large, {summaries: false, regions: false})).length * 0.8)
    const chunks = splitContentPack(large, {chunkOf: item => item.kind === 'entity' ? (item.value as import('../../src/content/types').ContentEntity).type : item.kind === 'claim' || item.kind === 'source' ? null : item.kind})
    const all = fillContentOutline(slim, [...chunks.values()])
    expect(all.outlined).toBe(0)
    expect(all.conflicts).toEqual([])
    expect(all.pack.outline).toBeUndefined()
    expect(comparePackContents(large, all.pack)).toEqual([])
    expect(validateContentPack(all.pack)).toEqual([])
    // One chunk brings its relations and the places of its entities; the other entities stay without places.
    const persons = large.entities.filter(entity => entity.type === 'person')
    const some = fillContentOutline(slim, [chunks.get('person')!, chunks.get('relation')!])
    expect(some.pack.relations!.map(relation => relation.id).sort()).toEqual(large.relations.map(relation => relation.id).sort())
    expect(some.pack.entities!.filter(entity => 'places' in entity).map(entity => entity.ref)).toEqual(persons.filter(entity => 'places' in entity).map(entity => entity.ref))
    expect(some.outlined).toBeGreaterThan(0)
  })

  test('an outline validates when its pack does; only the marker waives the rules that demand evidence', () => {
    const pack = fullPack()
    const outline = outlineContentPack(pack)
    expect(validateContentPack(outline)).toEqual([])
    const unmarked = {...outline}
    delete unmarked.outline
    expect(validateContentPack(unmarked)).toEqual([{path: 'dispersals/d1/legs/l1', message: 'l1: inferred leg has no claims'}])
    expect(validateContentPack({...outline, outline: {of: ''}})).toEqual([{path: 'outline', message: 'of must name the outlined pack'}])
    expect(Reflect.apply(validateContentPack, undefined, [{...outline, outline: true}])).toEqual([{path: 'outline', message: 'of must name the outlined pack'}])
    // Every other rule still applies to an outline.
    const broken = {...outline, entities: [{...outline.entities![0], name: {en: ''}}, {...outline.entities![1], time: time(1, 2)}]}
    expect(validateContentPack(broken).map(p => p.message)).toEqual(['name.en is required', 'older bound is younger than younger bound'])
    // A larger pack with every kind of item.
    const large = makePack({entities: 300, layers: 2, seed: 5})
    expect(validateContentPack(large)).toEqual([])
    expect(validateContentPack(outlineContentPack(large))).toEqual([])
    expect(validateContentPack(outlineContentPack(large, {regions: false}))).toEqual([])
  })

  test('filling puts full items in place, in outline order, until nothing is in outline form', () => {
    const pack = makePack({entities: 400, layers: 2, seed: 33})
    type Item = Parameters<import('../../src/content/split').SplitOptions['chunkOf']>[0]
  const chunkOf = (item: Item) => item.kind === 'entity' ? (item.value as import('../../src/content/types').ContentEntity).type : item.kind
    const chunks = splitContentPack(pack, {chunkOf})
    const outline = outlineContentPack(pack)
    const before = serializeContentPack(outline)
    const items = pack.events.length + pack.dispersals.length + pack.trees.length + pack.entities.length + pack.relations.length + pack.frames.length + pack.regionLayers.length + pack.regionAssignments.length

    const none = fillContentOutline(outline, [])
    expect(none.outlined).toBe(items)
    expect(none.conflicts).toEqual([])
    expect(none.pack.outline).toEqual({of: 'synthetic'})
    expect(none.pack.id).toBe('synthetic')
    expect(comparePackContents(none.pack, outline)).toEqual([])

    const people = fillContentOutline(outline, [chunks.get('person')!])
    expect(serializeContentPack(outline)).toBe(before)
    const persons = pack.entities.filter(e => e.type === 'person')
    // The chunk brings its entities and the frames their places name.
    const chunkFrames = chunks.get('person')!.frames?.length ?? 0
    expect(people.outlined).toBe(items - persons.length - chunkFrames)
    expect(people.pack.outline).toEqual({of: 'synthetic'})
    expect(people.pack.entities!.map(e => e.ref)).toEqual(pack.entities.map(e => e.ref))
    for (const [i, entity] of pack.entities.entries()) {
      if (entity.type === 'person') expect(people.pack.entities![i]).toBe(entity)
      else expect(people.pack.entities![i]).toBe(outline.entities![i])
    }
    // Their claims and sources came along, so the filled pack still validates and shows evidence for them.
    const claimIds = new Set(people.pack.claims.map(c => c.id))
    expect(persons.flatMap(e => e.claims).every(id => claimIds.has(id))).toBe(true)
    expect(validateContentPack(people.pack)).toEqual([])

    const all = fillContentOutline(outline, [...chunks.values()])
    expect(all.outlined).toBe(0)
    expect(all.conflicts).toEqual([])
    expect(all.pack.outline).toBeUndefined()
    expect(comparePackContents(pack, all.pack)).toEqual([])
    expect({id: all.pack.id, version: all.pack.version, producer: all.pack.producer, generatedAt: all.pack.generatedAt, timeAxis: all.pack.timeAxis}).toEqual({id: pack.id, version: pack.version, producer: pack.producer, generatedAt: pack.generatedAt, timeAxis: pack.timeAxis})
    for (const name of ['events', 'dispersals', 'trees', 'entities', 'relations', 'frames', 'regionLayers', 'regionAssignments'] as const) expect(all.pack[name]!.map(item => 'ref' in item ? item.ref ?? item.id : item.id)).toEqual(pack[name]!.map(item => 'ref' in item ? item.ref ?? item.id : item.id))
    expect(validateContentPack(all.pack)).toEqual([])
    // The whole pack fills an outline too, in any order of chunks, and the same input gives the same result.
    expect(comparePackContents(pack, fillContentOutline(outline, [pack]).pack)).toEqual([])
    expect(comparePackContents(pack, fillContentOutline(outline, [...chunks.values()].reverse()).pack)).toEqual([])
    expect(serializeContentPack(fillContentOutline(outline, [chunks.get('person')!]).pack)).toBe(serializeContentPack(people.pack))

    // An outline without regions gets them from the chunks.
    const bare = outlineContentPack(pack, {regions: false})
    const withLayers = fillContentOutline(bare, [chunks.get('regionLayer')!])
    expect(withLayers.pack.regionLayers!.map(l => l.id)).toEqual(pack.regionLayers.map(l => l.id))
    expect(withLayers.pack.regionLayers![0]).toBe(pack.regionLayers[0])
    expect(comparePackContents(pack, fillContentOutline(bare, [...chunks.values()]).pack)).toEqual([])
  })

  test('filling reports chunks of another version and chunks that disagree', () => {
    const pack = makePack({entities: 60, seed: 3})
    const chunks = splitContentPack(pack, {chunkOf: item => item.kind === 'entity' ? (item.value as import('../../src/content/types').ContentEntity).type : item.kind})
    const outline = outlineContentPack(pack)
    const stale = {...chunks.get('person')!, version: '0.9.0' as const}
    expect(fillContentOutline(outline, [stale]).conflicts).toEqual(['version: synthetic#person is 0.9.0, the outline is 1.0.0'])
    // A pack of another producer is not held to the outline's version.
    const foreign = {format: 'orbcraft.content/v1' as const, id: 'other', version: '7' as const, producer: 'o', generatedAt: 'now', timeAxis: pack.timeAxis, sources: [], claims: [], entities: [{id: 'z', ref: 'o:entity:z', type: 'place' as const, name: {en: 'Zed'}, claims: []}]}
    const mixed = fillContentOutline(outline, [foreign])
    expect(mixed.conflicts).toEqual([])
    expect(mixed.pack.entities!.at(-1)).toBe(foreign.entities[0])
    expect(mixed.pack.entities!.length).toBe(pack.entities.length + 1)
    // Two chunks with different content for one item: the first wins, as in a merge.
    const person = chunks.get('person')!
    const changed = {...person, id: 'synthetic#again', entities: [{...person!.entities![0], name: {en: 'Someone else'}}]}
    const clash = fillContentOutline(outline, [person!, changed])
    expect(clash.conflicts).toEqual([`entities/${person!.entities![0].ref}: synthetic#again differs from an earlier pack`])
    expect(clash.pack.entities!.find(e => e.ref === person!.entities![0].ref)).toBe(person!.entities![0])
    // Another time system than the outline's.
    expect(fillContentOutline(outline, [{...person, timeAxis: {kind: 'earth-bp' as const}}]).conflicts).toEqual(['timeAxis: packs use different time systems'])
  })

  test('merging, splitting and auditing know an outline', async () => {
    const pack = makePack({entities: 80, seed: 9})
    const outline = outlineContentPack(pack)
    // Chunks of an outline are outlines, and the merge of outlines is one.
    const parts = splitContentPack(outline, {chunkOf: item => item.kind === 'entity' ? (item.value as import('../../src/content/types').ContentEntity).type : 'rest'})
    for (const part of parts.values()) {
      expect(part.outline).toEqual({of: 'synthetic'})
      expect(validateContentPack(part)).toEqual([])
    }
    const merged = mergeContentPacks('m', [...parts.values()], 'now')
    expect(merged.conflicts).toEqual([])
    expect(merged.pack.outline).toEqual({of: 'synthetic'})
    expect(comparePackContents(outline, merged.pack)).toEqual([])
    expect(mergeContentPacks('m', [pack], 'now').pack.outline).toBeUndefined()
    // A plain merge treats an outline item and its full item as two versions of one item.
    expect(mergeContentPacks('m', [outline, pack], 'now').conflicts.length).toBeGreaterThan(0)
    // Their manifest describes the outline, not the pack it was made from.
    expect((await contentPackManifest(parts)).pack.id).toBe('synthetic#outline')
    // The audit says once that evidence is not carried, and does not list every item for it.
    const audit = auditContentPack(outline)
    expect(audit.issueCounts.outline).toBe(1)
    expect(audit.issueCounts['no-claims']).toBeUndefined()
    expect(audit.issues.find(issue => issue.code === 'outline')).toEqual({code: 'outline', severity: 'info' as const, path: 'outline', message: 'the pack is an outline of synthetic: evidence and long text are not carried, audit the full pack'})
    expect(auditContentPack(pack).issueCounts.outline).toBeUndefined()
    expect(auditContentPack(pack).issueCounts['no-claims']).toBeGreaterThan(0)
  })
})
