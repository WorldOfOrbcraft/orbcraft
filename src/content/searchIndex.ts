// The search index builder (0.46: moved out of search.ts). A page that only queries an index it fetched imports
// `searchContent` and never loads this module; `/content` exports both.
import {runInSlices, runToEnd, type SliceOptions} from '../data/slices'
import {SEARCH_INDEX_FORMAT, type SearchDocument, type SearchIndex, type SearchOptions} from './search'
import {DEFAULT_WEIGHTS, foldLabel, foldWord, isCjk, valuesOf, WORD_CHAR} from './searchText'

const MAX_FIELDS = 15

/** A number for each text of one or two UTF-16 code units (0.38): the unit, or 65536 + 65536 × first + second. */
function termKey(term: string): number {
  return term.length === 1 ? term.charCodeAt(0) : 65536 + term.charCodeAt(0) * 65536 + term.charCodeAt(1)
}

/** Up to this many fields the frequency words index a table of 4^fields entries (256 KiB at 8). */
const WORD_TABLE_FIELDS = 8
/** Terms handled between two pauses of a sliced build. */
const TERM_RUN = 2048

/** The build as steps: it yields after every document and after every run of terms. */
function* buildSteps(documents: readonly SearchDocument[], options: SearchOptions): Generator<undefined, SearchIndex, undefined> {
  const weightsBy = options.weights ?? DEFAULT_WEIGHTS
  const labelFields = new Set(options.labelFields ?? ['name', 'alias'])
  const fields: string[] = [], fieldIndex = new Map<string, number>()
  for (const doc of documents) for (const key in doc.fields) if (!fieldIndex.has(key)) {
    if (fields.length === MAX_FIELDS) throw new RangeError(`A search index holds at most ${MAX_FIELDS} fields`)
    fieldIndex.set(key, fields.length); fields.push(key)
  }
  const termText: string[] = []
  // 0.40: what each document holds, term id and frequency word, in one log in document order (`ends[d]` closes document
  // d); a counting sort turns it into each term's postings below. It replaces an array per term grown by push.
  let log = new Int32Array(1 << 16), logged = 0
  const ends = new Int32Array(documents.length)
  let packedOf = new Int32Array(1024) // per term, for the current document
  const touched: number[] = []
  const refs: string[] = [], kinds: string[] = [], kindIndex = new Map<string, number>(), kindOf: number[] = [], labels: string[] = []
  // 0.38: terms of one or two code units are found by number (termKey), others by text; ids count up in order of
  // first use either way. The index does not depend on the ids: terms are written in text order, codes by use.
  // Single code units by table, pairs (first << 16 | second) by open addressing; both hold id + 1, 0 for none.
  const unitIds = new Int32Array(65536)
  let pairKeys = new Int32Array(1024), pairIds = new Int32Array(1024), pairShift = 22, pairs = 0, slot = 0
  const findPair = (k: number) => {
    const mask = pairKeys.length - 1
    let h = Math.imul(k, 0x9e3779b1) >>> pairShift
    while (pairIds[h] && pairKeys[h] !== k) h = (h + 1) & mask
    return h
  }
  /** The id of a key of `termKey`, or -1; for a pair, leaves its slot in `slot`. */
  const idOfKey = (key: number): number => {
    if (key < 65536) return unitIds[key] - 1
    slot = findPair((key - 65536) | 0)
    return pairIds[slot] - 1
  }
  const newTerm = (term: string, key: number): number => {
    const id = termText.length
    if (key >= 65536) {
      const k = (key - 65536) | 0
      pairKeys[slot] = k; pairIds[slot] = id + 1
      if (++pairs * 2 > pairKeys.length) {
        const keys = pairKeys, ids = pairIds
        pairKeys = new Int32Array(keys.length * 2); pairIds = new Int32Array(keys.length * 2); pairShift--
        for (let h = 0; h < keys.length; h++) if (ids[h]) {const at = findPair(keys[h]); pairKeys[at] = keys[h]; pairIds[at] = ids[h]}
      }
    } else if (key >= 0) unitIds[key] = id + 1
    termText.push(term)
    if (id >= packedOf.length) {const grown = new Int32Array(packedOf.length * 2); grown.set(packedOf); packedOf = grown}
    return id
  }
  const bump = (id: number, shift: number) => {
    const packed = packedOf[id]
    if (packed === 0) touched.push(id)
    if (((packed >>> shift) & 3) < 3) packedOf[id] = packed + (1 << shift)
  }
  // 0.45: words of more than two code units by open addressing on a hash of their lower-cased code units (it replaces
  // a Map by text), so an ASCII word already seen is found in the text itself, with no string made for it. Slots hold
  // id + 1, 0 for none.
  let wordIds = new Int32Array(4096), wordHashes = new Int32Array(4096), wordShift = 20, words = 0
  const wordId = (text: string, from: number, to: number, lower: boolean, term: string | undefined): number => {
    let h = -2128831035
    for (let i = from; i < to; i++) {let c = text.charCodeAt(i); if (lower && c >= 65 && c <= 90) c += 32; h = Math.imul(h ^ c, 16777619)}
    const mask = wordIds.length - 1, n = to - from
    let at = Math.imul(h, 0x9e3779b1) >>> wordShift
    for (let id; (id = wordIds[at]); at = (at + 1) & mask) {
      if (wordHashes[at] !== h) continue
      const known = termText[id - 1]
      if (known.length !== n) continue
      let i = 0
      if (lower) for (; i < n; i++) {let c = text.charCodeAt(from + i); if (c >= 65 && c <= 90) c += 32; if (c !== known.charCodeAt(i)) break}
      else for (; i < n; i++) if (text.charCodeAt(from + i) !== known.charCodeAt(i)) break
      if (i === n) return id - 1
    }
    const id = newTerm(term ?? text.slice(from, to).toLowerCase(), -1)
    wordIds[at] = id + 1; wordHashes[at] = h
    if (++words * 2 > wordIds.length) {
      const ids = wordIds, hashes = wordHashes
      wordIds = new Int32Array(ids.length * 2); wordHashes = new Int32Array(ids.length * 2); wordShift--
      const grown = wordIds.length - 1
      for (let k = 0; k < ids.length; k++) if (ids[k]) {
        let to = Math.imul(hashes[k], 0x9e3779b1) >>> wordShift
        while (wordIds[to]) to = (to + 1) & grown
        wordIds[to] = ids[k]; wordHashes[to] = hashes[k]
      }
    }
    return id
  }
  // 0.48: what WORD_CHAR says of each code unit outside ASCII and the CJK ranges, asked once per build (0 not yet, 1
  // no, 2 yes), in place of the regular expression per character.
  const unitClass = new Uint8Array(65536)
  const wordUnit = (c: number) => {
    let k = unitClass[c]
    if (!k) unitClass[c] = k = WORD_CHAR.test(String.fromCharCode(c)) ? 2 : 1
    return k - 1
  }
  /** A pair of code units as one term (`termKey`), found or added. */
  const pairTerm = (a: number, b: number, shift: number) => {
    const k = (a * 65536 + b) | 0, mask = pairKeys.length - 1
    let h = Math.imul(k, 0x9e3779b1) >>> pairShift
    while (pairIds[h] && pairKeys[h] !== k) h = (h + 1) & mask
    const id = pairIds[h] - 1
    if (id >= 0) {bump(id, shift); return}
    slot = h
    bump(newTerm(String.fromCharCode(a, b), 65536 + a * 65536 + b), shift)
  }
  /**
   * The index tokens of a text, counted for the field at `shift`: folded words, CJK characters and adjacent CJK pairs.
   * A character or pair of one or two UTF-16 code units is found by number (0.38) and an ASCII word in the text (0.45),
   * so no string is made for a term already seen. The CJK tokens are taken while the text is segmented (0.42), each
   * character and then its pair with the one before. The tokens are those of 0.37, and in the order of 0.42 and 0.44,
   * so terms get the same ids; the index does not depend on them anyway (terms are written by text, codes by use).
   */
  const tokens = (text: string, shift: number) => {
    const word = (term: string) => {
      if (term.length > 2) {bump(wordId(term, 0, term.length, false, term), shift); return}
      const key = termKey(term), id = idOfKey(key)
      bump(id < 0 ? newTerm(term, key) : id, shift)
    }
    // A word of ASCII letters and digits: foldWord would lower-case it and emit it whole.
    const asciiWord = (from: number, to: number) => {
      const n = to - from
      if (n > 2) {bump(wordId(text, from, to, true, undefined), shift); return}
      let a = text.charCodeAt(from)
      if (a >= 65 && a <= 90) a += 32
      if (n === 1) {const id = unitIds[a] - 1; bump(id < 0 ? newTerm(String.fromCharCode(a), a) : id, shift); return}
      let b = text.charCodeAt(from + 1)
      if (b >= 65 && b <= 90) b += 32
      pairTerm(a, b, shift)
    }
    let start = -1, mode = 0, before = -1, beforeSize = 0, ascii = true // mode: 0 none, 1 word, 2 cjk
    for (let i = 0; i < text.length;) {
      const c = text.codePointAt(i)!
      const size = c > 0xffff ? 2 : 1
      const m = c < 128 ? ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) ? 1 : 0)
        : isCjk(c) ? 2 : size === 1 ? wordUnit(c) : WORD_CHAR.test(text.slice(i, i + 2)) ? 1 : 0
      if (m !== mode) {
        if (mode === 1) ascii ? asciiWord(start, i) : foldWord(text.slice(start, i), word)
        mode = m; start = i; beforeSize = 0; ascii = true
      }
      if (c >= 128) ascii = false
      if (m === 2) {
        if (size === 1) {const id = unitIds[c] - 1; bump(id < 0 ? newTerm(String.fromCharCode(c), c) : id, shift)}
        else pairTerm(text.charCodeAt(i), text.charCodeAt(i + 1), shift)
        if (beforeSize) {
          if (beforeSize + size === 2) pairTerm(text.charCodeAt(before), c, shift)
          else word(text.slice(before, i + size))
        }
        before = i; beforeSize = size
      }
      i += size
    }
    if (mode === 1) ascii ? asciiWord(start, text.length) : foldWord(text.slice(start), word)
  }
  // The work stays in plain functions; the generator only says where a build may pause.
  const add = (d: number) => {
    const doc = documents[d]
    refs.push(doc.ref)
    if (doc.kind === undefined) kindOf.push(-1)
    else {
      let k = kindIndex.get(doc.kind)
      if (k === undefined) {k = kinds.length; kindIndex.set(doc.kind, k); kinds.push(doc.kind)}
      kindOf.push(k)
    }
    const docLabels: string[] = []
    for (const key in doc.fields) {
      const shift = fieldIndex.get(key)! * 2
      for (const value of valuesOf(doc.fields[key])) {
        if (labelFields.has(key)) {const l = foldLabel(value); if (l && !docLabels.includes(l)) docLabels.push(l)}
        tokens(value, shift)
      }
    }
    const need = logged + 2 * touched.length
    if (need > log.length) {
      // 0.48: grown to what the documents so far say all of them need (at least twice, at most four times the length),
      // which for the 1300 bilingual documents of the perf row takes three copies where doubling took six, and ends 5%
      // over the 2.67 million entries rather than 57%.
      const projected = Math.ceil(need / (d + 1) * documents.length * 1.05)
      const grown = new Int32Array(Math.max(need, log.length * 2, Math.min(projected, log.length * 4))); grown.set(log.subarray(0, logged)); log = grown
    }
    for (let i = 0; i < touched.length; i++) {const id = touched[i]; log[logged++] = id; log[logged++] = packedOf[id]; packedOf[id] = 0}
    ends[d] = logged
    touched.length = 0
    labels.push(docLabels.join('\n'))
  }
  for (let d = 0; d < documents.length; d++) {add(d); yield}
  // Terms in UTF-16 code unit order. They are grouped by their first unit and each group is
  // sorted on its own, which gives the order of one sort in steps a build can pause between.
  const groups = new Map<number, number[]>()
  const group = (from: number, to: number) => {
    for (let id = from; id < to; id++) {
      const first = termText[id].length ? termText[id].charCodeAt(0) : -1
      const members = groups.get(first)
      if (members) members.push(id)
      else groups.set(first, [id])
    }
  }
  for (let id = 0; id < termText.length; id += TERM_RUN * 8) {group(id, Math.min(termText.length, id + TERM_RUN * 8)); yield}
  const order: number[] = []
  let sorted = 0
  for (const first of [...groups.keys()].sort((a, b) => a - b)) {
    const members = groups.get(first)!
    members.sort((a, b) => termText[a] < termText[b] ? -1 : termText[a] > termText[b] ? 1 : 0)
    for (let i = 0; i < members.length; i++) order.push(members[i])
    if ((sorted += members.length) >= TERM_RUN) {sorted = 0; yield}
  }
  yield
  // Each term's postings (document, frequency word) in document order: counted, placed, and the words' uses counted.
  const T = termText.length, start = new Int32Array(T + 1)
  for (let i = 0; i < logged; i += 2) start[log[i] + 1]++
  for (let t = 0; t < T; t++) start[t + 1] += start[t]
  const cursor = start.slice(0, T), docOf = new Int32Array(logged >> 1), wordOf = new Int32Array(logged >> 1)
  // Frequency words by use, most used first (ties by value), so common words get small codes. 0.40: with at most
  // WORD_TABLE_FIELDS fields a word is below 4^fields and the uses and codes are kept in tables indexed by the word
  // (the Map's lookups per posting were a fifth of a build); the order, and so the index, is the same.
  const table = fields.length <= WORD_TABLE_FIELDS ? new Int32Array(1 << 2 * fields.length) : undefined
  const uses = new Map<number, number>()
  const place = (from: number, to: number) => {
    for (let d = from, i = from ? ends[from - 1] : 0; d < to; d++) for (const end = ends[d]; i < end; i += 2) {
      const at = cursor[log[i]]++, word = log[i + 1]
      docOf[at] = d; wordOf[at] = word
      if (table) table[word]++
      else uses.set(word, (uses.get(word) ?? 0) + 1)
    }
  }
  for (let d = 0; d < documents.length; d += TERM_RUN) {place(d, Math.min(documents.length, d + TERM_RUN)); yield}
  if (table) for (let word = 0; word < table.length; word++) if (table[word]) uses.set(word, table[word])
  const codes = [...uses.keys()].sort((a, b) => uses.get(b)! - uses.get(a)! || a - b)
  const codeOf = new Map(codes.map((word, i) => [word, i]))
  if (table) for (let i = 0; i < codes.length; i++) table[codes[i]] = i
  const K = codes.length
  // 0.42: the arrays are made at their final lengths and filled in place of growing by push.
  const terms: string[] = new Array(T), counts: number[] = new Array(T), postings: number[] = new Array(logged >> 1)
  let written = 0
  const write = (from: number, to: number) => {
    for (let o = from; o < to; o++) {
      const id = order[o], first = start[id], end = start[id + 1]
      terms[o] = termText[id]
      counts[o] = end - first
      let last = 0
      if (table) for (let i = first; i < end; i++) {postings[written++] = (docOf[i] - last) * K + table[wordOf[i]]; last = docOf[i]}
      else for (let i = first; i < end; i++) {postings[written++] = (docOf[i] - last) * K + codeOf.get(wordOf[i])!; last = docOf[i]}
    }
  }
  for (let o = 0; o < order.length; o += TERM_RUN) {write(o, Math.min(order.length, o + TERM_RUN)); yield}
  return {format: SEARCH_INDEX_FORMAT, fields, weights: fields.map(f => weightsBy[f] ?? 1), refs, kinds, kindOf, labels, terms, counts, codes, postings}
}

/**
 * Builds a full-text index. Documents keep their order (ties in results break by `ref`, then
 * order); the input is not modified. At most 15 distinct field names.
 */
export function buildSearchIndex(documents: readonly SearchDocument[], options: SearchOptions = {}): SearchIndex {
  return runToEnd(buildSteps(documents, options))
}

/**
 * `buildSearchIndex` in slices: the same index, built without holding the thread for more
 * than about `budgetMs` at a time (default 8), so a page keeps answering input while a large
 * index is built. A single document is never split. Rejects with the signal's reason when
 * aborted. Do not change `documents` before the promise settles.
 */
export function buildSearchIndexAsync(documents: readonly SearchDocument[], options: SearchOptions & SliceOptions = {}): Promise<SearchIndex> {
  return runInSlices(buildSteps(documents, options), options)
}
