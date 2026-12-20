import {expect, test} from 'bun:test'
import {mulberry32} from '../fixtures/random'
import {createScanSearch, searchContent} from '../../src/content/search'
import {buildSearchIndex, buildSearchIndexAsync} from '../../src/content/searchIndex'

// 0.38 (docs/releases.md 0.38.0): the index build finds terms of one or two UTF-16 code units by number instead of by
// string, and a search picks the first `limit` hits before sorting them. Both give the 0.37 results;
// tools/perf/library.ts checks the hashes of its two search rows, and the release notes list the comparison with the
// 0.37 source.

// Han (BMP and the astral extension B), kana, Hangul, a lone high surrogate (a lone low one could pair with it) and spaces: CJK runs only, so the terms are each
// character and each adjacent pair of a run, split as Array.from splits a string.
const POOL = ['中', '文', '字', '山', '水', 'か', 'な', '한', '𠀀', '𠀁', '\u{2f800}', ' ', '\ud800']
const isRun = (ch: string) => ch.length === 2 ? ch.codePointAt(0)! >= 0x20000 : !/[ \ud800-\udfff]/.test(ch)

function texts(seed: number, count: number, length: number) {
  const random = mulberry32(seed)
  return Array.from({length: count}, () => Array.from({length}, () => POOL[Math.floor(random() * POOL.length)]).join(''))
}

/** Terms of a CJK text, as 0.37 found them: each run split into code points, singles and adjacent pairs. */
function reference(text: string): Set<string> {
  const out = new Set<string>()
  let run: string[] = []
  const flush = () => {run.forEach((c, i) => {out.add(c); if (i + 1 < run.length) out.add(c + run[i + 1])}); run = []}
  for (const ch of Array.from(text)) if (isRun(ch)) run.push(ch); else flush()
  flush()
  return out
}

test('the index holds the terms of the code-point split, with their document counts', async () => {
  const bodies = texts(5, 300, 60)
  const documents = bodies.map((body, i) => ({ref: `d${i}`, fields: {body}}))
  const index = buildSearchIndex(documents), expected = new Map<string, number>()
  for (const body of bodies) for (const term of reference(body)) expected.set(term, (expected.get(term) ?? 0) + 1)
  const terms = [...expected.keys()].sort((a, b) => a < b ? -1 : a > b ? 1 : 0)
  expect(index.terms).toEqual(terms)
  expect(index.counts).toEqual(terms.map(t => expected.get(t)!))
  // Pairs across the planes (BMP then astral, astral then BMP) are found.
  expect(terms).toContain('中𠀀')
  expect(terms).toContain('𠀁中')
  expect(await buildSearchIndexAsync(documents)).toEqual(index)
})

test('words of one or two letters and CJK terms of the same text share one term', () => {
  // ㊀ (a number, so a word character) folds to 一 under NFKD, the same text as the CJK character.
  const index = buildSearchIndex([{ref: 'a', fields: {name: '㊀ ab é'}}, {ref: 'b', fields: {body: '一一 ab'}}])
  expect(index.terms.filter(t => t === '一')).toEqual(['一'])
  expect(index.counts[index.terms.indexOf('一')]).toBe(2)
  expect(index.counts[index.terms.indexOf('ab')]).toBe(2)
  expect(searchContent(index, '一').map(h => h.ref)).toEqual(['a', 'b'])
})

test('a limited search returns the first hits of the whole order', () => {
  const random = mulberry32(8), words = ['alpha', 'alpine', 'beta', 'al', 'gamma']
  // Few distinct refs and scores, so ties break by ref and then by position.
  const documents = Array.from({length: 600}, (_, i) => ({ref: `r${i % 37}`, kind: i % 2 ? 'entity:person' : 'event', fields: {
    name: words[Math.floor(random() * 5)], body: Array.from({length: 6}, () => words[Math.floor(random() * 5)]).join(' ') + ' 中文'}}))
  const index = buildSearchIndex(documents), scan = createScanSearch(documents)
  for (const query of ['al', 'alpha', 'a', 'beta al', '中', '中文', 'gamma be'])
    for (const within of [false, true]) {
      const all = searchContent(index, query, {limit: Infinity, within}), scanAll = scan.search(query, {limit: Infinity})
      expect(all.length).toBeGreaterThan(30)
      for (const limit of [0, 1, 2.5, 7, 20, 150, all.length + 3, -1]) {
        const k = limit > 0 ? Math.ceil(limit) : 0
        expect(searchContent(index, query, {limit, within})).toEqual(all.slice(0, k))
        expect(scan.search(query, {limit})).toEqual(scanAll.slice(0, k))
      }
    }
})
