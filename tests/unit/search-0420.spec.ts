import {createHash} from 'node:crypto'
import {describe, expect, test} from 'bun:test'
import {buildSearchIndex} from '../../src/content/searchIndex'

// 0.42 segments a text and takes its CJK characters and pairs in one pass. The index must stay the one 0.41 built:
// the hash below is 0.41's index of these texts (surrogates, lone surrogates, ligatures, CJK of one and two units).
describe('search index build (0.42)', () => {
  test('tricky texts index as in 0.41', () => {
    let seed = 7
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
    const pieces = ['山', '河', '𠀀', '𠀁', '𪚥', 'あ', 'カ', '한', '글', 'Ünïcödé', 'café', 'ﬁne', 'x', 'ab', 'abc', ' ', '，', '\ud800', '\udc00', '1', '9z', 'Ǆ', '𝔄𝔅', '·', '-']
    const text = (n: number) => Array.from({length: n}, () => pieces[Math.floor(random() * pieces.length)]).join('')
    const docs = Array.from({length: 300}, (_, i) => ({ref: `r${i}`, kind: i % 2 ? 'a' : undefined, fields: {name: [text(4)], alias: i % 3 ? [text(3)] : undefined, body: [text(80), text(30)]}}))
    const hash = createHash('sha256').update(JSON.stringify(buildSearchIndex(docs as never))).digest('hex')
    expect(hash).toBe('54fb5804b75c113682e6ac862d794e56eb60511687126056e931d9086b529824')
  })
})
