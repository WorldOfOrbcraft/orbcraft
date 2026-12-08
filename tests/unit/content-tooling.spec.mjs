import {describe, expect, test} from 'bun:test'
import {contentPackDigest, layerAt, mergeContentPacks, regionHoldersAt, serializeContentPack, validateContentPack} from '../../src/content/index.ts'
import {auditContentPack} from '../../src/content/audit.ts'
import {SEARCH_INDEX_FORMAT, buildSearchIndex, searchContent, searchDocumentsOf} from '../../src/content/search.ts'
import {
  assignmentTimeIndex, createTimeIndex, entityTimeIndex, eventTimeIndex, holdersAt, layerTimeIndex, legTimeIndex, relationTimeIndex,
} from '../../src/content/timeindex.ts'
import {DEFAULT_CHUNK, PACK_MANIFEST_FORMAT, comparePackContents, contentPackManifest, splitContentPack} from '../../src/content/split.ts'
import {han, makePack, rng, sentence, word} from './content-tooling-fixture.mjs'

const clone = value => JSON.parse(JSON.stringify(value))

function tinyPack() {
  return {
    format: 'orbcraft.content/v1', id: 'tiny', version: '1', producer: 't', generatedAt: '2026-12-08T00:00:00Z',
    sources: [{id: 's1', title: 'One', locator: 'ch. 2'}, {id: 's2', title: 'Two'}, {id: 's3', title: 'Unused'}],
    claims: [
      {id: 'c1', subject: 't:entity:a', statement: {en: 'A', zh: '甲'}, nature: 'scientific', confidence: 'high', links: [{sourceId: 's1', relation: 'supports'}]},
      {id: 'c2', subject: 't:entity:b', statement: {en: 'B'}, nature: 'scientific', confidence: 'high', links: [{sourceId: 's2', relation: 'supports', pages: '4'}]},
      {id: 'c3', subject: 't:entity:a', statement: {en: 'Unused', zh: '   '}, nature: 'editorial', confidence: 'low', links: [{sourceId: 's2', relation: 'supports'}]},
    ],
    entities: [
      {id: 'a', ref: 't:entity:a', type: 'person', name: {en: 'Alda', zh: '阿尔达'}, summary: {en: 'Ruler', zh: '统治者'}, body: {en: 'Long text'}, claims: ['c1']},
      {id: 'b', ref: 't:entity:b', type: 'person', name: {en: 'Alda '}, claims: ['c2']},
      {id: 'c', ref: 't:entity:c', type: 'place', name: {en: 'Cor', zh: '科尔'}, summary: {en: ' '}, claims: []},
    ],
    relations: [{id: 'r1', type: 'knows', from: 't:entity:a', to: 't:entity:b', claims: ['c1']}, {id: 'r2', type: 'knows', from: 't:entity:a', to: 'x:entity:far', claims: []}],
    regionLayers: [{id: 'L', title: {en: 'Layer'}, claims: [], regions: [
      {id: 'p', name: {en: 'P'}, geometry: {type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]]}},
      {id: 'q', parent: 'missing', name: {en: 'Q', zh: '丘'}, geometry: {type: 'Polygon', coordinates: [[[1, 0], [2, 0], [2, 1], [1, 1], [1, 0]]]}},
    ]}],
    regionAssignments: [{id: 'h1', layer: 'L', region: 'p', holder: 't:entity:ghost', time: {older: 10, younger: 5, basis: 'fictional'}, claims: ['c2']}],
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
    const by = code => audit.issues.filter(i => i.code === code).map(i => i.path)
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

  test('limits listed issues per code, keeps counts, runs custom checks and languages', () => {
    const pack = makePack({entities: 300})
    const full = auditContentPack(pack, {maxIssuesPerCode: Infinity})
    const capped = auditContentPack(pack, {maxIssuesPerCode: 3})
    expect(capped.issueCounts).toEqual(full.issueCounts)
    for (const [code, n] of Object.entries(full.issueCounts)) {
      expect(full.issues.filter(i => i.code === code).length).toBe(n)
      expect(capped.issues.filter(i => i.code === code)).toEqual(full.issues.filter(i => i.code === code).slice(0, 3))
    }
    const custom = auditContentPack(pack, {languages: ['en'], checks: [p => [{code: 'custom', severity: 'error', message: `${p.id}`}]]})
    expect(custom.issues.at(-1)).toEqual({code: 'custom', severity: 'error', message: 'synthetic'})
    expect(custom.coverage.some(c => c.metric.endsWith('.zh'))).toBe(false)
    expect(custom.issueCounts['missing-translation'] ?? 0).toBe(0)
  })

  test('coverage matches a naive recount on a large pack', () => {
    const pack = makePack({entities: 2000, seed: 3})
    const audit = auditContentPack(pack)
    const cov = Object.fromEntries(audit.coverage.map(c => [c.metric, c]))
    const filled = v => typeof v === 'string' && v.trim() !== ''
    expect(cov['entities.name.zh'].have).toBe(pack.entities.filter(e => filled(e.name.zh)).length)
    expect(cov['entities.summary.en'].have).toBe(pack.entities.filter(e => filled(e.summary?.en)).length)
    expect(cov['claims.statement.zh'].have).toBe(pack.claims.filter(c => filled(c.statement.zh)).length)
    const cited = new Set(pack.claims.flatMap(c => c.links.map(l => l.sourceId)))
    expect(cov['sources.cited'].have).toBe(pack.sources.filter(s => cited.has(s.id)).length)
    const used = new Set(JSON.stringify({...pack, claims: [], sources: []}).match(/"c\d+"/g).map(s => s.slice(1, -1)))
    expect(audit.issueCounts['unused-claim']).toBe(pack.claims.filter(c => !used.has(c.id)).length)
    expect(audit.totals.entities).toBe(2000)
  })
})

// Naive search reference: independent tokenizer (Unicode script classes), per-field term counts.
function naiveSegments(text) {
  const out = []
  for (const m of text.matchAll(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+)|([\p{L}\p{N}\p{M}]+)/gu)) {
    if (m[1]) out.push({cjk: true, text: m[1]})
    else for (const w of m[2].normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u)) if (w) out.push({cjk: false, text: w})
  }
  return out
}
function naiveTerms(text) {
  const out = []
  for (const s of naiveSegments(text)) {
    if (!s.cjk) {out.push(s.text); continue}
    const c = [...s.text]
    c.forEach((ch, i) => {out.push(ch); if (i + 1 < c.length) out.push(ch + c[i + 1])})
  }
  return out
}
function naiveSearch(docs, query, weights = {name: 8, alias: 6, summary: 2, body: 1}, kinds) {
  const q = []
  for (const s of naiveSegments(query)) {
    if (!s.cjk) q.push({term: s.text, word: true})
    else {const c = [...s.text]; if (c.length === 1) q.push({term: c[0], word: false}); else for (let i = 0; i + 1 < c.length; i++) q.push({term: c[i] + c[i + 1], word: false})}
  }
  if (!q.length) return []
  const prefix = q.at(-1).word && !/[\s\p{P}]$/u.test(query)
  const folded = naiveSegments(query).map(s => s.text).join(' ')
  const hits = []
  docs.forEach((doc, d) => {
    if (kinds && !kinds.some(k => doc.kind === k || doc.kind?.startsWith(k + ':'))) return
    const tf = new Map() // term → {field: count}
    for (const [field, value] of Object.entries(doc.fields)) for (const v of value === undefined ? [] : [].concat(value)) for (const t of naiveTerms(v)) {
      const m = tf.get(t) ?? {}; m[field] = (m[field] ?? 0) + 1; tf.set(t, m)
    }
    const scoreOf = m => Object.entries(m).reduce((s, [f, n]) => s + (weights[f] ?? 1) * Math.min(n, 3), 0)
    let score = 0
    const fields = new Set()
    for (let i = 0; i < q.length; i++) {
      const matches = [...tf.keys()].filter(t => t === q[i].term || (i === q.length - 1 && prefix && t.startsWith(q[i].term)))
      if (!matches.length) return
      score += Math.max(...matches.map(t => scoreOf(tf.get(t))))
      for (const t of matches) for (const f of Object.keys(tf.get(t))) fields.add(f)
    }
    const labels = ['name', 'alias'].flatMap(f => doc.fields[f] === undefined ? [] : [].concat(doc.fields[f])).map(v => naiveSegments(v).map(s => s.text).join(' '))
    score += labels.includes(folded) ? 10000 : labels.some(l => l.startsWith(folded)) ? 1000 : 0
    hits.push({ref: doc.ref, d, score, fields: Object.keys(weights).concat(Object.keys(doc.fields)).filter((f, i, a) => a.indexOf(f) === i && fields.has(f))})
  })
  return hits.sort((a, b) => b.score - a.score || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : a.d - b.d))
}

describe('search index', () => {
  const docs = [
    {ref: 'x:entity:cafe', kind: 'entity:place', fields: {name: ['Café Ñandú', '咖啡馆'], summary: 'A café in the old town, 1888.'}},
    {ref: 'x:entity:black-death', kind: 'entity:event', fields: {name: ['Black Death', '黑死病'], alias: ['Great Mortality'], body: 'The plague of 1347–1351 killed many; 黑死病在欧洲流行。'}},
    {ref: 'x:event:black', kind: 'event', fields: {name: 'Black', summary: 'Black black black black'}},
    {ref: 'x:event:mortal', kind: 'event', fields: {name: 'Mortality rates', body: 'Death and mortality in towns.'}},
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
    expect(hit).toEqual({ref: 'x:entity:black-death', kind: 'entity:event', score: 10000 + 8 + 8, fields: ['name']})
  })

  test('matches a naive reference on random queries over a synthetic pack, also after JSON round trip', () => {
    const pack = makePack({entities: 400, seed: 11, bodyWords: 40})
    const documents = searchDocumentsOf(pack)
    const before = JSON.stringify(documents)
    const built = buildSearchIndex(documents)
    expect(JSON.stringify(documents)).toBe(before)
    expect(built.format).toBe(SEARCH_INDEX_FORMAT)
    expect(buildSearchIndex(documents)).toEqual(built)
    const parsed = JSON.parse(JSON.stringify(built))
    const r = rng(5)
    for (let i = 0; i < 300; i++) {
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
      expect(index.at(bp)).toEqual(valid.filter(x => bp <= x.span.older && bp >= x.span.younger))
      const younger = Math.floor(r() * 1200) - 150, older = younger + Math.floor(r() * 50)
      expect(index.overlapping(older, younger)).toEqual(valid.filter(x => x.span.older >= younger && older >= x.span.younger))
      expect(index.overlappingIndices(older, younger)).toEqual(index.overlapping(older, younger).map(x => x.i))
    }
    expect(index.overlapping(1, 5)).toEqual([])
    expect(index.at(NaN)).toEqual([])
    expect(index.at(Infinity).every(x => x.span.older === Infinity)).toBe(true)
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
  const chunkOf = item => item.kind === 'entity' ? item.value.type : item.kind === 'event' ? 'events' : item.kind === 'regionAssignment' ? 'holdings' : undefined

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
    expect(chunks.get('holdings').regionLayers.map(l => l.id)).toEqual(['L0', 'L1'])
    expect(chunks.get('person').entities.every(e => e.type === 'person')).toBe(true)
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
    expect(comparePackContents(pack, single.get(DEFAULT_CHUNK))).toEqual([])
  })

  test('comparePackContents reports missing and changed items', () => {
    const changed = clone(pack)
    changed.entities[0].name.en += '!'
    changed.claims.pop()
    changed.sources.push({id: 'new', title: 'New'})
    expect(comparePackContents(pack, changed)).toEqual([
      'sources/new: missing from the first pack', `claims/${pack.claims.at(-1).id}: missing from the second pack`, `entities/${pack.entities[0].ref}: differs`,
    ])
  })

  test('manifest digests, sizes and ref index', async () => {
    const chunks = splitContentPack(pack, {chunkOf})
    const manifest = await contentPackManifest(chunks, {index: true})
    expect(manifest.format).toBe(PACK_MANIFEST_FORMAT)
    expect(manifest.pack).toEqual({id: 'synthetic', version: '1.0.0', producer: 'syn', generatedAt: pack.generatedAt, timeAxis: pack.timeAxis})
    expect(manifest.chunks.map(c => c.id)).toEqual([...chunks.keys()])
    for (const entry of manifest.chunks) {
      const chunk = chunks.get(entry.id)
      expect(entry.sha256).toBe(await contentPackDigest(chunk))
      expect(entry.bytes).toBe(new TextEncoder().encode(serializeContentPack(chunk)).length)
      expect(entry.items).toBe(Object.values(entry.counts).reduce((a, b) => a + b, 0))
    }
    expect(manifest.index[pack.entities[0].ref]).toBe(pack.entities[0].type)
    expect(manifest.index[pack.events[0].ref]).toBe('events')
    expect(Object.keys(manifest.index)).toEqual(Object.keys(manifest.index).sort())
    expect(JSON.parse(JSON.stringify(manifest))).toEqual(manifest)
    expect(await contentPackManifest(chunks, {index: true})).toEqual(manifest)
    expect((await contentPackManifest(chunks)).index).toBeUndefined()
  })
})
