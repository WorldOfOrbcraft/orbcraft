import {describe, expect, test} from 'bun:test'
import {buildSearchIndex, createScanSearch, searchContent} from '../../src/content/index.ts'

const documents = [
  {ref: 'e:jebel-irhoud', kind: 'entity:site' as const, fields: {name: ['Jebel Irhoud', '杰贝尔依罗'], alias: ['Irhoud 1'], summary: 'Early Homo sapiens remains from Morocco.'}},
  {ref: 'e:zlaty-kun', kind: 'entity:site' as const, fields: {name: ['Zlatý kůň', '兹拉季库恩'], summary: 'A skull from the Koněprusy caves.'}},
  {ref: 'e:han', kind: 'entity:polity' as const, fields: {name: ['Han', '汉朝'], alias: ['Han dynasty'], summary: 'A dynasty of China.'}},
  {ref: 'e:tang', kind: 'entity:polity' as const, fields: {name: ['Tang', '唐朝'], summary: 'After the Sui; rivals of the later Han in name only.'}},
  {ref: 'e:chandragupta', kind: 'entity:person' as const, fields: {name: ['Chandragupta Maurya', '旃陀罗笈多'], summary: 'Founder of the Maurya empire.'}},
  {ref: 'e:shan', kind: 'entity:polity' as const, fields: {name: ['Shan states'], summary: 'Principalities of the hills.'}},
  {ref: 'ev:an-lushan', kind: 'event' as const, fields: {name: ['An Lushan rebellion', '安史之乱'], summary: 'A revolt against the Tang.'}},
  {ref: 'plain', fields: {name: 'Hanover', note: 'a note about nothing', empty: undefined}},
]
const refs = (hits: readonly {ref: string}[]) => hits.map(hit => hit.ref)

function rng(seed: number) {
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
function corpus(count: number, seed = 11) {
  const random = rng(seed), pick = (list: string[]) => list[Math.floor(random() * list.length)]
  const syllables = ['ka', 'ran', 'do', 'ël', 'mir', 'tha', 'Ost', 'un', 'gar', 'Ény', 'lo', 'sse', 'bar', 'ad', 'ûr', 'in', 'is', 'el']
  const han = ['山', '河', '城', '王', '国', '北', '南', '海', '林', '关', '道', '州']
  const word = () => Array.from({length: 1 + Math.floor(random() * 3)}, () => pick(syllables)).join('')
  const cjk = () => Array.from({length: 2 + Math.floor(random() * 3)}, () => pick(han)).join('')
  return Array.from({length: count}, (_, i) => ({
    ref: `d:${i}`, kind: i % 3 ? 'entity:place' : 'event',
    fields: {name: [`${word()} ${word()}`, cjk()], alias: i % 4 ? undefined : [`${word()}-${word()}`], summary: `${word()} ${word()}, ${word()}'s ${word()}. ${cjk()}，${cjk()}。`},
  }))
}
const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

const isCjk = (c: number) => (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0x3040 && c <= 0x30ff) || (c >= 0xac00 && c <= 0xd7af)
  || (c >= 0xf900 && c <= 0xfaff) || (c >= 0x1100 && c <= 0x11ff) || (c >= 0x3130 && c <= 0x318f) || (c >= 0x31f0 && c <= 0x31ff) || (c >= 0x20000 && c <= 0x3134f)
/** The search as its documentation states it, looking in the values one at a time. */
import type {SearchDocument, ScanSearchOptions, ScanQueryOptions, ScanHit} from '../../src/content/search'
function plainScan(documents: SearchDocument[], options: ScanSearchOptions = {}) {
  const folding = options.fold ?? fold, weights = options.weights ?? {name: 8, alias: 6, summary: 2, body: 1}, labels = new Set(options.labelFields ?? ['name', 'alias'])
  const names: string[] = []
  for (const doc of documents) for (const key in doc.fields) if (!names.includes(key)) names.push(key)
  const folded = documents.map(doc => Object.entries(doc.fields)
    .flatMap(([key, value]) => (value === undefined ? [] : typeof value === 'string' ? [value] : value).map((text: string) => ({key, text: folding(text)}))).filter(value => value.text))
  const startsWord = (text: string, at: number) => at === 0 || !/[\p{L}\p{N}\p{M}]/u.test(text[at - 1]) || isCjk(text.codePointAt(at)!)
  return (query: string, {limit = 20, kinds, phrase}: ScanQueryOptions = {}) => {
    const whole = folding(query.trim()), hits: ScanHit[] = []
    const words = phrase ? [whole].filter(Boolean) : [...new Set(query.split(/\s+/).map(folding).filter(Boolean))]
    if (!words.length) return []
    folded.forEach((values, index: number) => {
      const doc = documents[index]
      if (kinds && !(doc.kind !== undefined && kinds.some(want => doc.kind === want || doc.kind?.startsWith(want + ':')))) return
      let score = 0
      const found = new Set()
      for (const word of words) {
        let best = -1
        for (const {key, text} of values) {
          if (!text.includes(word)) continue
          let quality = 1
          if (text === word) quality = 4
          else if (text.startsWith(word)) quality = 3
          else for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) if (startsWord(text, at)) {quality = 2; break}
          const s = (weights[key] ?? 1) * quality
          if (s > best) best = s
          found.add(key)
        }
        if (best < 0) return
        score += best
      }
      let bonus = 0
      for (const {key, text} of values) if (labels.has(key)) {
        if (text === whole) {bonus = 10000; break}
        if (text.startsWith(whole)) bonus = 1000
      }
      hits.push({ref: doc.ref, ...(doc.kind === undefined ? {} : {kind: doc.kind}), score: score + bonus, fields: names.filter(name => found.has(name)), index})
    })
    return hits.sort((a, b) => b.score - a.score || a.index - b.index).slice(0, limit)
  }
}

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
    const loose = createScanSearch(documents, {fold: (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[\s'’\-_.]/g, '')})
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
      const expected: number[] = []
      folded.forEach((values, d) => {if (needles.every(needle => values.some((text: string) => text.includes(needle)))) expected.push(d)})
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

  test('every hit, its score and its fields are those of looking in each value by itself', () => {
    // The values are looked through as one string. Texts made to tell the two apart: line feeds in values and, by the
    // fold, in words; values that end where the next begins with the same letters; characters of two code units.
    const pieces = ['a', 'b', 'ab', 'ba', 'ran', 'do', 'El', 'MIR', 'é', 'É', 'ñ', 'ö', 'ß', 'İ', 'Σ', 'ς', 'ǆ', 'ﬁ', '山', '河', '山河', 'カ', 'ガ', '한', '𠀀', '😀', 'e\u0301', '\u0301', ' ', '  ', '\n', '\t', '-', "'", '.', '，', '。', '　', '\u00a0', '¨', '1', '23', 'x', 'X', 'xx']
    const folds = [undefined, (text: string) => text, (text: string) => text.toLowerCase(), (text: string) => text.normalize('NFKC').toLowerCase(), (text: string) => text.toLowerCase().replace(/\s+/g, ''), (text: string) => text.toLowerCase().replace(/x/g, '\n'), (text: string) => text.replace(/a/gi, ''), (text: string) => text.toLowerCase().slice(0, 3)]
    const fieldNames = ['name', 'alias', 'summary', 'body', 'note', 'tag']
    let compared = 0, withHits = 0, several = 0
    for (let round = 0; round < 64; round++) {
      const random = rng(4000 + round), pick = (list: string[]) => list[Math.floor(random() * list.length)]
      const text = (max: number) => Array.from({length: Math.floor(random() * max)}, () => pick(pieces)).join('')
      const docs = Array.from({length: round % 13 === 0 ? 0 : 1 + Math.floor(random() * (round % 7 === 0 ? 250 : 40))}, (_, i) => {
        const fields: SearchDocument['fields'] = {}
        for (const name of fieldNames) {
          const roll = random()
          if (roll < 0.3) continue
          fields[name] = roll < 0.35 ? undefined : roll < 0.7 ? text(1 + Math.floor(random() * 8)) : Array.from({length: Math.floor(random() * 4)}, () => text(1 + Math.floor(random() * 6)))
        }
        return {ref: `d:${i}`, ...(random() < 0.8 ? {kind: pick(['entity', 'entity:place', 'entity:person', 'event', 'entity:placebo', 'e'])} : {}), fields}
      })
      const options: ScanSearchOptions = {
        ...(folds[round % folds.length] ? {fold: folds[round % folds.length]} : {}),
        ...(round % 5 === 0 ? {weights: {name: 3, alias: 0, summary: -2, body: 0.5, note: NaN}} : round % 5 === 1 ? {} : {weights: {name: 8, alias: 6, summary: 2, body: 1}}),
        ...(round % 4 === 0 ? {labelFields: ['note', 'summary']} : {}),
      }
      const search = createScanSearch(docs, options), plain = plainScan(docs, options)
      const queries = ['', ' ', 'a', 'ab', 'x', '山', '山河', 'ran do', 'a b', 'b a', 'a a', '\n', 'x x', 'é', 'e', 'ss', 'fi', '1', '23 1']
      for (let k = 0; k < 24; k++) queries.push(Array.from({length: 1 + Math.floor(random() * 3)}, () => text(1 + Math.floor(random() * 3))).join(pick([' ', '  ', '\t', '\n', ''])))
      // Whole values and parts of them, so that labels are met whole and from their start.
      for (const doc of docs.slice(0, 6)) for (const value of Object.values(doc.fields).flat()) if (value) queries.push(value, value.slice(0, Math.ceil(value.length / 2)), value.slice(1))
      for (const query of queries) for (const queryOptions of [{limit: Infinity}, {limit: 3}, {kinds: ['entity:place', 'event'], limit: Infinity}, {kinds: ['none']}, {phrase: true, limit: Infinity}, {phrase: true, kinds: ['entity'], limit: 5}]) {
        const hits = search.search(query, queryOptions)
        expect(hits).toEqual(plain(query, queryOptions))
        compared++
        if (hits.length) withHits++
        if (hits.length > 1) several++
      }
    }
    expect(compared).toBeGreaterThan(15000)
    expect(withHits).toBeGreaterThan(4000)
    expect(several).toBeGreaterThan(2500)
  })

  test('a phrase is the whole query in one value, white space and all', () => {
    const docs = [
      {ref: 'a', fields: {name: 'Old Town', summary: 'The town is old.'}},
      {ref: 'b', fields: {name: 'Town Hall', summary: 'An old hall in the old town of the north.'}},
      {ref: 'c', fields: {name: 'Old', alias: ['Town']}},
      {ref: 'd', fields: {name: 'Cold  Town', summary: 'old\u00a0town, with a no-break space; and old\ttown with a tab'}},
      {ref: 'e', fields: {name: '旧城 北门', summary: '旧城的北门'}},
    ]
    const search = createScanSearch(docs)
    const refs = (query: string, options?: ScanQueryOptions) => search.search(query, {limit: Infinity, ...options}).map(hit => hit.ref).sort()
    // Words anywhere: every document that has both.
    expect(refs('old town')).toEqual(['a', 'b', 'c', 'd'])
    // The phrase: the two words together, in that order, in one value. "Cold  Town" has two spaces, and c has the
    // words in two values; d has the phrase with a no-break space, which the fold makes an ordinary one.
    expect(refs('old town', {phrase: true})).toEqual(['a', 'b', 'd'])
    expect(refs('  Old Town ', {phrase: true})).toEqual(['a', 'b', 'd'])
    expect(refs('town old', {phrase: true})).toEqual([])
    expect(refs('old\ttown', {phrase: true})).toEqual(['d'])
    expect(refs('旧城 北门', {phrase: true})).toEqual(['e'])
    expect(refs('旧城 北门')).toEqual(['e'])
    expect(refs('北门 旧城', {phrase: true})).toEqual([])
    expect(refs('   ', {phrase: true})).toEqual([])
    // It is scored as one word: the name that is the phrase, then the value that starts with it, then the one that
    // has it at the start of a word.
    const hits = search.search('old town', {phrase: true})
    expect(hits.map(hit => hit.ref)).toEqual(['a', 'd', 'b'])
    expect(hits[0]).toMatchObject({ref: 'a', fields: ['name'], index: 0, score: 8 * 4 + 10000})
    expect(hits[1]).toMatchObject({ref: 'd', fields: ['summary'], score: 2 * 3})
    expect(hits[2]).toMatchObject({ref: 'b', fields: ['summary'], score: 2 * 2})
    // One word is the same either way.
    expect(search.search('town', {phrase: true})).toEqual(search.search('town'))
    // A phrase does not reach from the end of one value into the next.
    const two = createScanSearch([{ref: 'x', fields: {name: 'north', alias: ['gate']}}, {ref: 'y', fields: {name: 'north\ngate'}}], {fold: (text: string) => text.toLowerCase()})
    expect(two.search('north\ngate', {phrase: true}).map(hit => hit.ref)).toEqual(['y'])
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
    for (const hit of plain) expect(hits.find(other => other.ref === hit.ref)!.score).toBe(hit.score)
    expect(hits.find(hit => hit.ref === 'e:chandragupta')!.score).toBe(4)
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
