import {expect, test} from 'bun:test'
import {createHash} from 'node:crypto'
import {buildSearchIndex, buildSearchIndexAsync} from '../../src/content/searchIndex'
import {han, rng, sentence, word} from './content-tooling-fixture'

// 0.40: buildSearchIndex gathers postings in one log sorted by term at the end, and counts frequency words in a table
// (up to 8 fields; a Map beyond). The hashes are of 0.39.0's indexes of the same corpora (`git archive 6451bef src`).
const corpus = (fields: number, n: number, seed: number) => {
  const r = rng(seed)
  return Array.from({length: n}, (_, i) => ({ref: `d${i}`, kind: i % 4 ? 'entity:place' : undefined,
    fields: Object.fromEntries(Array.from({length: fields}, (_, f) => [`f${f}`, f % 3 === 0 ? [sentence(r, 6), han(r, 12)] : f % 3 === 1 ? word(r) : (i + f) % 5 ? sentence(r, 20) : undefined]))}))
}
const of039: Record<number, string> = {
  1: 'fb2c4a2266acaacf26e06956a925267a00002e401d8dab4d300a98a0d04641f5',
  4: '201ec887c9149ec89adb9e55bc700fc6fa22c56b0b48f816040f7da21356f7ad',
  8: 'd9890d06cbc9526b01c6b6fc9fed2f9e44f9cbb73518587b2f34d998efa48a69',
  9: '2ef0cb69b338cacb0b00ef97bc4a65b6a7d09d4ca064681f70bcd5ee8edc73a5',
  15: '609bf0aa61b35df66062bc7f9168dd2afc6f9aa1c6bf560ef0cef4ba6d61b70f',
}
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

test('the index of 0.39.0, with a table of frequency words and without', async () => {
  for (const [fields, expected] of Object.entries(of039)) {
    const documents = corpus(+fields, 400, +fields * 7 + 1), index = buildSearchIndex(documents)
    expect(hash(index)).toBe(expected)
    expect(await buildSearchIndexAsync(documents, {budgetMs: 0})).toEqual(index)
  }
  expect(buildSearchIndex([])).toEqual({format: 'orbcraft.search/v1', fields: [], weights: [], refs: [], kinds: [], kindOf: [], labels: [], terms: [], counts: [], codes: [], postings: []})
})
