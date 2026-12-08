import {describe, expect, test} from 'bun:test'
import {buildSearchIndex, createScanSearch, searchContent} from '../../src/content/index.ts'

const documents = [
  {ref: 'e:jebel-irhoud', kind: 'entity:site', fields: {name: ['Jebel Irhoud', '杰贝尔依罗'], alias: ['Irhoud 1'], summary: 'Early Homo sapiens remains from Morocco.'}},
  {ref: 'e:zlaty-kun', kind: 'entity:site', fields: {name: ['Zlatý kůň', '兹拉季库恩'], summary: 'A skull from the Koněprusy caves.'}},
  {ref: 'e:han', kind: 'entity:polity', fields: {name: ['Han', '汉朝'], alias: ['Han dynasty'], summary: 'A dynasty of China.'}},
  {ref: 'e:tang', kind: 'entity:polity', fields: {name: ['Tang', '唐朝'], summary: 'After the Sui; rivals of the later Han in name only.'}},
  {ref: 'e:chandragupta', kind: 'entity:person', fields: {name: ['Chandragupta Maurya', '旃陀罗笈多'], summary: 'Founder of the Maurya empire.'}},
  {ref: 'e:shan', kind: 'entity:polity', fields: {name: ['Shan states'], summary: 'Principalities of the hills.'}},
  {ref: 'ev:an-lushan', kind: 'event', fields: {name: ['An Lushan rebellion', '安史之乱'], summary: 'A revolt against the Tang.'}},
  {ref: 'plain', fields: {name: 'Hanover', note: 'a note about nothing', empty: undefined}},
]
const refs = hits => hits.map(hit => hit.ref)

function rng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
/** Documents of made-up words in two scripts, with accents, capitals and punctuation. */
function corpus(count, seed = 11) {
  const random = rng(seed), pick = list => list[Math.floor(random() * list.length)]
  const syllables = ['ka', 'ran', 'do', 'ël', 'mir', 'tha', 'Ost', 'un', 'gar', 'Ény', 'lo', 'sse', 'bar', 'ad', 'ûr', 'in', 'is', 'el']
  const han = ['山', '河', '城', '王', '国', '北', '南', '海', '林', '关', '道', '州']
  const word = () => Array.from({length: 1 + Math.floor(random() * 3)}, () => pick(syllables)).join('')
  const cjk = () => Array.from({length: 2 + Math.floor(random() * 3)}, () => pick(han)).join('')
  return Array.from({length: count}, (_, i) => ({
    ref: `d:${i}`, kind: i % 3 ? 'entity:place' : 'event',
    fields: {name: [`${word()} ${word()}`, cjk()], alias: i % 4 ? undefined : [`${word()}-${word()}`], summary: `${word()} ${word()}, ${word()}'s ${word()}. ${cjk()}，${cjk()}。`},
  }))
}
const fold = text => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

describe('search without an index', () => {
  const scan = createScanSearch(documents)

  test('a word matches anywhere in a word, in any field and either script, whatever its accents and case', () => {
    expect(refs(scan.search('rhoud'))).toEqual(['e:jebel-irhoud'])
    expect(refs(scan.search('zlaty kun'))).toEqual(['e:zlaty-kun'])
    expect(refs(scan.search('KONEPRUSY'))).toEqual(['e:zlaty-kun'])
    expect(refs(scan.search('朝'))).toEqual(['e:han', 'e:tang'])
    expect(refs(scan.search('史之'))).toEqual(['ev:an-lushan'])
    expect(refs(scan.search('nothing'))).toEqual(['plain'])
    // Every word must match, in whichever field.
    expect(refs(scan.search('maurya founder'))).toEqual(['e:chandragupta'])
    expect(refs(scan.search('maurya tang'))).toEqual([])
    expect(refs(scan.search('tang 乱'))).toEqual(['ev:an-lushan'])
    expect(scan.search('')).toEqual([])
    expect(scan.search('  \n ')).toEqual([])
    expect(scan.search('xyzzy')).toEqual([])
  })

  test('the whole name first, then names that start with the query, then words, then the inside of words', () => {
    const hits = scan.search('han')
    expect(refs(hits)).toEqual(['e:han', 'plain', 'e:chandragupta', 'e:shan', 'ev:an-lushan', 'e:tang'])
    // Name is the word: 8 × 4, and the bonus of a label that is the query.
    expect(hits[0]).toEqual({ref: 'e:han', kind: 'entity:polity', score: 10032, fields: ['name', 'alias'], index: 2})
    // A name that starts with it: 8 × 3 and the smaller bonus. No kind: none in the hit.
    expect(hits[1]).toEqual({ref: 'plain', score: 1024, fields: ['name'], index: 7})
    // Inside a word of a name: 8. Three of them keep the order of the documents.
    expect(hits.slice(2, 5).map(hit => hit.score)).toEqual([8, 8, 8])
    // A word of the summary: 2 × 2.
    expect(hits[5]).toEqual({ref: 'e:tang', kind: 'entity:polity', score: 4, fields: ['summary'], index: 3})
    // Two words: each adds its best match; the label bonus is for the whole query.
    expect(scan.search('han dynasty')[0]).toMatchObject({ref: 'e:han', score: 10000 + 32 + 12})
    expect(refs(scan.search('dynasty han'))).toEqual(['e:han'])
    expect(scan.search('dynasty han')[0].score).toBe(32 + 12)
    // A repeated word counts once, and the repeated query is no longer the label.
    expect(scan.search('han han')[0]).toMatchObject({ref: 'e:han', score: 32})
  })

  test('kinds, limit and weights', () => {
    expect(refs(scan.search('han', {kinds: ['entity']}))).toEqual(['e:han', 'e:chandragupta', 'e:shan', 'e:tang'])
    expect(refs(scan.search('han', {kinds: ['entity:polity', 'event']}))).toEqual(['e:han', 'e:shan', 'ev:an-lushan', 'e:tang'])
    expect(refs(scan.search('han', {kinds: ['ent']}))).toEqual([])
    expect(refs(scan.search('han', {limit: 2}))).toEqual(['e:han', 'plain'])
    expect(scan.search('a', {limit: Infinity}).length).toBe(8)
    const many = createScanSearch(Array.from({length: 50}, (_, i) => ({ref: `r${i}`, fields: {name: `Item ${i}`}})))
    expect(many.search('item').length).toBe(20)
    expect(many.search('item', {limit: Infinity}).length).toBe(50)
    // A heavy summary outranks the inside of a name, and a field of no weight still matches.
    const weighted = createScanSearch(documents, {weights: {name: 8, summary: 50, note: 0}})
    expect(refs(weighted.search('han')).slice(0, 3)).toEqual(['e:han', 'plain', 'e:tang'])
    expect(weighted.search('nothing')).toEqual([{ref: 'plain', score: 0, fields: ['note'], index: 7}])
    // Unlisted fields weigh 1, and only labels earn the bonus: "a" is inside the name (8), the other words begin words of the note (2 each).
    expect(scan.search('a note about nothing')[0].score).toBe(8 + 2 + 2 + 2)
    expect(createScanSearch(documents, {labelFields: ['note']}).search('a note about nothing')[0].score).toBe(10000 + 14)
  })

  test('a fold of the caller decides what is the same text', () => {
    const loose = createScanSearch(documents, {fold: text => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[\s'’\-_.]/g, '')})
    expect(refs(loose.search('anlushan'))).toEqual(['ev:an-lushan'])
    expect(refs(scan.search('anlushan'))).toEqual([])
    // The words of the query stay apart, and the whole query is compared in its folded form.
    expect(refs(loose.search('lushan an'))).toEqual(['ev:an-lushan'])
    expect(loose.search('han dynasty')[0]).toMatchObject({ref: 'e:han', score: 10000 + 32 + 6})
    const exact = createScanSearch(documents, {fold: text => text})
    expect(refs(exact.search('Han'))).toEqual(['e:han', 'plain', 'e:tang'])
    expect(refs(exact.search('han'))).toEqual(['e:chandragupta', 'e:shan', 'ev:an-lushan'])
  })

  test('results are those of a plain substring test', () => {
    const docs = corpus(400), search = createScanSearch(docs)
    const folded = docs.map(doc => Object.values(doc.fields).flatMap(value => value === undefined ? [] : typeof value === 'string' ? [value] : value).map(fold))
    const random = rng(5)
    let checked = 0, nonEmpty = 0
    for (let q = 0; q < 300; q++) {
      const source = folded[Math.floor(random() * folded.length)], value = source[Math.floor(random() * source.length)]
      const start = Math.floor(random() * Math.max(1, value.length - 3))
      const one = value.slice(start, start + 1 + Math.floor(random() * 4)).trim()
      const query = q % 5 ? one : `${one} ${folded[q % folded.length][0].slice(0, 2)}`
      const needles = query.split(/\s+/).filter(Boolean)
      if (!needles.length) continue
      const expected = []
      folded.forEach((values, d) => {if (needles.every(needle => values.some(text => text.includes(needle)))) expected.push(d)})
      const hits = search.search(query, {limit: Infinity})
      expect(hits.map(hit => hit.index).sort((a, b) => a - b)).toEqual(expected)
      // Best first, and the order of the documents among equals.
      for (let i = 1; i < hits.length; i++) expect(hits[i - 1].score > hits[i].score || (hits[i - 1].score === hits[i].score && hits[i - 1].index < hits[i].index)).toBe(true)
      checked++
      if (expected.length) nonEmpty++
    }
    expect(checked).toBeGreaterThan(250)
    expect(nonEmpty).toBeGreaterThan(200)
  })

  test('documents can be folded ahead in slices, and a search in between is complete', async () => {
    const docs = corpus(600, 3), reference = createScanSearch(docs).search('ran', {limit: Infinity})
    expect(reference.length).toBeGreaterThan(20)
    const warmed = createScanSearch(docs)
    const warming = warmed.warm({budgetMs: 0})
    expect(warmed.search('ran', {limit: Infinity})).toEqual(reference)
    await warming
    expect(warmed.search('ran', {limit: Infinity})).toEqual(reference)
    await warmed.warm()
    const controller = new AbortController()
    controller.abort(new Error('closed'))
    const stopped = createScanSearch(docs)
    await expect(stopped.warm({signal: controller.signal})).rejects.toThrow('closed')
    expect(stopped.search('ran', {limit: Infinity})).toEqual(reference)
  })

  test('at most 30 fields, and nothing to search is nothing found', () => {
    const wide = {ref: 'wide', fields: Object.fromEntries(Array.from({length: 31}, (_, i) => [`f${i}`, 'x']))}
    expect(() => createScanSearch([wide])).toThrow(RangeError)
    const thirty = {ref: 'thirty', fields: Object.fromEntries(Array.from({length: 30}, (_, i) => [`f${i}`, i === 29 ? 'last' : 'x']))}
    expect(createScanSearch([thirty]).search('last')[0].fields).toEqual(['f29'])
    expect(createScanSearch([]).search('a')).toEqual([])
    expect(createScanSearch([{ref: 'empty', fields: {}}, {ref: 'blank', fields: {name: ''}}]).search('a')).toEqual([])
  })
})

describe('index search inside words', () => {
  const index = buildSearchIndex(documents)

  test('without the option a word matches whole words, and the last one their beginnings', () => {
    expect(refs(searchContent(index, 'rhoud'))).toEqual([])
    expect(refs(searchContent(index, 'han'))).toEqual(['e:han', 'plain', 'e:tang'])
    expect(refs(searchContent(index, 'irh jebel'))).toEqual([])
  })

  test('with it every word matches inside longer words, at half the score', () => {
    expect(refs(searchContent(index, 'rhoud', {within: true}))).toEqual(['e:jebel-irhoud'])
    expect(refs(searchContent(index, 'irh jebel', {within: true}))).toEqual(['e:jebel-irhoud'])
    expect(refs(searchContent(index, 'ebel rhoud', {within: true}))).toEqual(['e:jebel-irhoud'])
    const hits = searchContent(index, 'han', {within: true})
    expect(refs(hits)).toEqual(['e:han', 'plain', 'e:chandragupta', 'e:shan', 'ev:an-lushan', 'e:tang'])
    const plain = searchContent(index, 'han')
    // What matched before scores as before; a match inside a word of a name scores half its weight.
    for (const hit of plain) expect(hits.find(other => other.ref === hit.ref).score).toBe(hit.score)
    expect(hits.find(hit => hit.ref === 'e:chandragupta').score).toBe(4)
    expect(refs(searchContent(index, 'han', {within: true, kinds: ['event']}))).toEqual(['ev:an-lushan'])
    expect(refs(searchContent(index, 'han', {within: true, limit: 1}))).toEqual(['e:han'])
    // CJK pairs are matched as they were.
    expect(refs(searchContent(index, '史之', {within: true}))).toEqual(refs(searchContent(index, '史之')))
    expect(searchContent(index, 'xyzzy', {within: true})).toEqual([])
    expect(searchContent(index, 'han xyzzy', {within: true})).toEqual([])
    // The scratch arrays are clean for the next search.
    expect(refs(searchContent(index, 'han'))).toEqual(['e:han', 'plain', 'e:tang'])
  })

  test('nothing a substring test finds is missed', () => {
    const docs = corpus(300, 23), search = createScanSearch(docs), built = buildSearchIndex(docs)
    const random = rng(9)
    let compared = 0, hitCount = 0
    for (let q = 0; q < 200; q++) {
      const name = fold(docs[Math.floor(random() * docs.length)].fields.name[0]).split(' ')[q % 2]
      const start = Math.floor(random() * Math.max(1, name.length - 2))
      const query = name.slice(start, start + 2 + Math.floor(random() * 3))
      if (!/^[a-z]+$/.test(query)) continue
      const within = new Set(refs(searchContent(built, query, {within: true, limit: Infinity})))
      const scanned = refs(search.search(query, {limit: Infinity}))
      for (const ref of scanned) expect(within.has(ref)).toBe(true)
      expect(within.size).toBe(scanned.length)
      compared++; hitCount += scanned.length
    }
    expect(compared).toBeGreaterThan(150)
    expect(hitCount).toBeGreaterThan(compared)
  })
})
