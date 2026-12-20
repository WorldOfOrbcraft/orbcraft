import type {ContentPack, LocalizedText} from './types'
import {eachInSlices, runInSlices, runToEnd, type SliceOptions} from '../data/slices'

export const SEARCH_INDEX_FORMAT = 'orbcraft.search/v1'

/** One searchable item. Field values are plain text in any language; arrays hold several values. */
export interface SearchDocument {ref: string; kind?: string; fields: Record<string, string | readonly string[] | undefined>}
export interface SearchOptions {
  /** Field weights, e.g. `{name: 8, alias: 6, summary: 2, body: 1}` (the default); unlisted fields weigh 1. */
  weights?: Record<string, number>
  /** Fields whose whole value ranks an exact or prefix match first. Default `['name', 'alias']`. */
  labelFields?: readonly string[]
}
/**
 * A compact, JSON-safe full-text index. `terms` is sorted by UTF-16 code units; `counts[t]` is
 * the number of documents holding term `t`. A frequency word packs per-field term frequencies
 * (two bits per field, capped at 3; non-zero bits form the field mask); `codes` lists the
 * distinct words, most frequent first. `postings` holds, term after term, one number per
 * document: `delta * codes.length + code`, where `delta` is the document-index difference from
 * the previous posting of the term. `labels[d]` holds the folded labels of document `d`, one per line.
 */
export interface SearchIndex {
  format: typeof SEARCH_INDEX_FORMAT
  fields: string[]
  weights: number[]
  refs: string[]
  /** Distinct kinds; `kindOf[d]` indexes it, or is -1. */
  kinds: string[]
  kindOf: number[]
  labels: string[]
  terms: string[]
  counts: number[]
  codes: number[]
  postings: number[]
}
export interface SearchHit {ref: string; kind?: string; score: number; fields: string[]}
export interface SearchQueryOptions {
  /** Default 20. */
  limit?: number
  /** Kinds to keep; `entity` also matches `entity:person`. */
  kinds?: readonly string[]
  /**
   * 0.18.0: keeps a document only when this returns true, given its position (in the index, or in the list given to
   * `createScanSearch`) and ref. Filters that are not reader text (placement, verification: `facetFilter` of
   * `/content/search-facets`) go here instead of into the index. A scan search asks before it reads a document.
   */
  where?: (doc: number, ref: string) => boolean
}
export interface IndexQueryOptions extends SearchQueryOptions {
  /**
   * Every query word also matches inside longer words ("rhoud" finds "Irhoud"), at half the
   * score of a word that starts with it. Costs one pass over the term list per query word.
   */
  within?: boolean
}

const DEFAULT_WEIGHTS: Record<string, number> = {name: 8, alias: 6, summary: 2, body: 1}
const EXACT_BONUS = 10000, PREFIX_BONUS = 1000
const MAX_FIELDS = 15

/** Han, kana, Hangul and their extensions: indexed as single characters and adjacent pairs. */
function isCjk(c: number): boolean {
  return (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0x3040 && c <= 0x30ff) || (c >= 0xac00 && c <= 0xd7af)
    || (c >= 0xf900 && c <= 0xfaff) || (c >= 0x1100 && c <= 0x11ff) || (c >= 0x3130 && c <= 0x318f) || (c >= 0x31f0 && c <= 0x31ff)
    || (c >= 0x20000 && c <= 0x3134f)
}
const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u
const MARKS = /\p{M}/gu
const NON_WORD = /[^\p{L}\p{N}]+/u
function isWordChar(c: number, ch: string): boolean {
  if (c < 128) return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)
  return WORD_CHAR.test(ch)
}
function foldWord(raw: string, emit: (word: string) => void) {
  let ascii = true
  for (let i = 0; i < raw.length; i++) if (raw.charCodeAt(i) >= 128) {ascii = false; break}
  if (ascii) {emit(raw.toLowerCase()); return}
  const folded = raw.normalize('NFKD').replace(MARKS, '').toLowerCase()
  for (const part of folded.split(NON_WORD)) if (part) emit(part)
}

/**
 * Splits text into folded words and CJK runs. Words: NFKD, combining marks removed, lower
 * case, split at anything that is not a letter or digit. CJK runs are passed whole.
 */
function segment(text: string, word: (w: string) => void, cjk: (run: string) => void) {
  let start = -1, mode = 0 // 0 none, 1 word, 2 cjk
  const flush = (end: number) => {
    if (mode === 1) foldWord(text.slice(start, end), word)
    else if (mode === 2) cjk(text.slice(start, end))
    mode = 0
  }
  for (let i = 0; i < text.length;) {
    const c = text.codePointAt(i)!
    const size = c > 0xffff ? 2 : 1
    const m = isCjk(c) ? 2 : isWordChar(c, size === 1 ? text[i] : text.slice(i, i + 2)) ? 1 : 0
    if (m !== mode) {flush(i); if (m) {mode = m; start = i}}
    i += size
  }
  flush(text.length)
}
function cjkChars(run: string): string[] {return Array.from(run)}

/** Folded form used to compare a query with a label: words and CJK runs joined by spaces. */
function foldLabel(text: string): string {
  let out = ''
  const add = (s: string) => {out = out ? `${out} ${s}` : s}
  segment(text, add, add)
  return out
}

/** A number for each text of one or two UTF-16 code units (0.38): the unit, or 65536 + 65536 × first + second. */
function termKey(term: string): number {
  return term.length === 1 ? term.charCodeAt(0) : 65536 + term.charCodeAt(0) * 65536 + term.charCodeAt(1)
}

/** Query tokens: words (the last one is a prefix when `prefix`), CJK pairs, or a single CJK character. */
function queryTokens(text: string): {term: string; word: boolean}[] {
  const out: {term: string; word: boolean}[] = []
  segment(text, w => {out.push({term: w, word: true})}, run => {
    const chars = cjkChars(run)
    if (chars.length === 1) out.push({term: chars[0], word: false})
    else for (let i = 0; i + 1 < chars.length; i++) out.push({term: chars[i] + chars[i + 1], word: false})
  })
  return out
}

const valuesOf = (value: string | readonly string[] | undefined): readonly string[] => value === undefined ? [] : typeof value === 'string' ? [value] : value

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
        : isCjk(c) ? 2 : WORD_CHAR.test(size === 1 ? text[i] : text.slice(i, i + 2)) ? 1 : 0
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
    if (logged + 2 * touched.length > log.length) {
      const grown = new Int32Array(Math.max(log.length * 2, logged + 2 * touched.length)); grown.set(log.subarray(0, logged)); log = grown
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

interface Prepared {
  starts: Int32Array
  /** Score and field mask of each code. */
  codeScore: Float64Array
  codeMask: Int32Array
  /**
   * 0.43: every label of every document in UTF-16 code unit order and the document of each, so the labels that equal
   * a query or start with it are one range found by binary search (0.42 compared each candidate's labels in turn).
   */
  labelText: string[]
  labelDoc: Int32Array
  /** The bonus of a document for the query numbered `stamp`, valid where `bonusStamp` holds that number. */
  bonusStamp: Int32Array
  bonus: Float64Array
  stamp: number
  /** 0.43: each document's place in the order of refs, then of documents: the tie break without comparing strings. */
  rank: Int32Array
  /**
   * 0.43: the postings of a term decoded on its first search (document and code; two and one bytes each where the
   * index has at most 65,536 documents and 256 codes), so later searches read them without a division.
   */
  docOf: Uint16Array | Int32Array
  codeOf: Uint8Array | Uint16Array | Int32Array
  decoded: Uint8Array
  hits: Int32Array
  score: Float64Array
  tokenScore: Float64Array
  mask: Int32Array
  candidates: Int32Array
}
const prepared = new WeakMap<SearchIndex, Prepared>()
function prepare(index: SearchIndex): Prepared {
  let p = prepared.get(index)
  if (p) return p
  if (index.format !== SEARCH_INDEX_FORMAT) throw new TypeError(`Expected ${SEARCH_INDEX_FORMAT}`)
  const starts = new Int32Array(index.terms.length + 1)
  for (let t = 0; t < index.terms.length; t++) starts[t + 1] = starts[t] + index.counts[t]
  const n = index.refs.length, F = index.fields.length
  const codeScore = new Float64Array(index.codes.length), codeMask = new Int32Array(index.codes.length)
  index.codes.forEach((word, i) => {codeScore[i] = packedScore(word, index.weights); codeMask[i] = packedMask(word, F)})
  const labelPairs: [string, number][] = []
  for (let d = 0; d < n; d++) if (index.labels[d]) for (const label of index.labels[d].split('\n')) labelPairs.push([label, d])
  labelPairs.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1])
  const refs = index.refs, byRef = Array.from({length: n}, (_, d) => d).sort((a, b) => refs[a] < refs[b] ? -1 : refs[a] > refs[b] ? 1 : a - b)
  const rank = new Int32Array(n)
  for (let r = 0; r < n; r++) rank[byRef[r]] = r
  const P = index.postings.length, K = index.codes.length
  p = {
    starts, codeScore, codeMask, labelText: labelPairs.map(l => l[0]), labelDoc: Int32Array.from(labelPairs, l => l[1]),
    bonusStamp: new Int32Array(n), bonus: new Float64Array(n), stamp: 0, rank,
    docOf: n <= 65536 ? new Uint16Array(P) : new Int32Array(P), codeOf: K <= 256 ? new Uint8Array(P) : K <= 65536 ? new Uint16Array(P) : new Int32Array(P),
    decoded: new Uint8Array(index.terms.length),
    hits: new Int32Array(n), score: new Float64Array(n), tokenScore: new Float64Array(n), mask: new Int32Array(n), candidates: new Int32Array(n),
  }
  prepared.set(index, p)
  return p
}
function packedScore(packed: number, weights: readonly number[]): number {
  let s = 0
  for (let f = 0; f < weights.length; f++) s += weights[f] * ((packed >>> (2 * f)) & 3)
  return s
}
function packedMask(packed: number, fields: number): number {
  let m = 0
  for (let f = 0; f < fields; f++) if ((packed >>> (2 * f)) & 3) m |= 1 << f
  return m
}
function lowerBound(terms: readonly string[], term: string): number {
  let lo = 0, hi = terms.length
  while (lo < hi) {const mid = (lo + hi) >>> 1; if (terms[mid] < term) lo = mid + 1; else hi = mid}
  return lo
}

/**
 * The first `k` items of `items` under `order`, a total order (no two items compare equal), sorted: the first `k` of
 * `items.sort(order)`. Past 4k items a bounded heap picks them, O(n log k) instead of the whole sort. May reorder
 * `items`.
 */
function firstInOrder(items: number[], k: number, order: (a: number, b: number) => number): number[] {
  if (!(k < items.length / 4)) return items.sort(order)
  if (k <= 0) return []
  // Max-heap under `order`: the last of the kept items on top.
  const heap = items.slice(0, k)
  const down = (i: number) => {
    for (;;) {
      const l = 2 * i + 1, r = l + 1
      let m = i
      if (l < k && order(heap[l], heap[m]) > 0) m = l
      if (r < k && order(heap[r], heap[m]) > 0) m = r
      if (m === i) return
      const t = heap[i]; heap[i] = heap[m]; heap[m] = t; i = m
    }
  }
  for (let i = (k >> 1) - 1; i >= 0; i--) down(i)
  for (let j = k; j < items.length; j++) if (order(items[j], heap[0]) < 0) {heap[0] = items[j]; down(0)}
  return heap.sort(order)
}

/**
 * Searches an index (also one read back from JSON). Every query word must match ("and"); the
 * last word also matches as a prefix of longer terms, and with `within` every word matches
 * anywhere inside a term. Score: field weight times term frequency (capped at 3) per field,
 * plus a large bonus when a label (name, alias) equals the query or starts with it. Ties break
 * by `ref`, then document order. Runs synchronously; scratch arrays are reused between calls.
 */
export function searchContent(index: SearchIndex, query: string, options: IndexQueryOptions = {}): SearchHit[] {
  const tokens = queryTokens(query)
  if (!tokens.length) return []
  const p = prepare(index)
  const {terms, postings} = index, F = index.fields.length, K = index.codes.length
  const prefixLast = tokens[tokens.length - 1].word && !/[\s\p{P}]$/u.test(query)
  // Terms per token, as a range of the sorted list or as a list; a token without terms ends the search.
  const ranges: {lo: number; hi: number; size: number; inside?: number[]}[] = []
  for (let i = 0; i < tokens.length; i++) {
    const term = tokens[i].term
    if (options.within && tokens[i].word) {
      // Terms that start with the word come first in the list and score in full.
      const lo = lowerBound(terms, term)
      let hi = lo
      while (hi < terms.length && terms[hi].startsWith(term)) hi++
      const inside: number[] = []
      for (let t = 0; t < terms.length; t++) if ((t < lo || t >= hi) && terms[t].length > term.length && terms[t].includes(term)) inside.push(t)
      if (hi === lo && !inside.length) return []
      ranges.push({lo, hi, size: Infinity, inside})
      continue
    }
    const lo = lowerBound(terms, term)
    let hi = lo
    if (i === tokens.length - 1 && prefixLast) {while (hi < terms.length && terms[hi].startsWith(term)) hi++}
    else if (lo < terms.length && terms[lo] === term) hi = lo + 1
    if (hi === lo) return []
    ranges.push({lo, hi, size: i === tokens.length - 1 && prefixLast ? Infinity : p.starts[hi] - p.starts[lo]})
  }
  // Rarest exact tokens first, the prefix and inside tokens last.
  ranges.sort((a, b) => a.size === b.size ? 0 : a.size < b.size ? -1 : 1)
  const {hits, score, tokenScore, mask, candidates, codeScore, codeMask, starts, docOf, codeOf, decoded} = p
  let candidateCount = 0
  for (let i = 0; i < ranges.length; i++) {
    let advanced = 0
    const {lo, hi, inside} = ranges[i], total = hi - lo + (inside ? inside.length : 0)
    for (let k = 0; k < total; k++) {
      const t = k < hi - lo ? lo + k : inside![k - (hi - lo)], factor = k < hi - lo ? 1 : 0.5
      const end = starts[t + 1]
      if (!decoded[t]) {
        let doc = 0
        for (let q = starts[t]; q < end; q++) {const v = postings[q], code = v % K; doc += (v - code) / K; docOf[q] = doc; codeOf[q] = code}
        decoded[t] = 1
      }
      for (let q = starts[t]; q < end; q++) {
        const doc = docOf[q], code = codeOf[q]
        const h = hits[doc]
        if (h === i) {
          const s = codeScore[code] * factor
          hits[doc] = i + 1; tokenScore[doc] = s; advanced++
          if (i === 0) {score[doc] = s; mask[doc] = codeMask[code]; candidates[candidateCount++] = doc}
          else {score[doc] += s; mask[doc] |= codeMask[code]}
        } else if (h === i + 1) {
          const s = codeScore[code] * factor
          if (s > tokenScore[doc]) {score[doc] += s - tokenScore[doc]; tokenScore[doc] = s}
          mask[doc] |= codeMask[code]
        }
      }
    }
    if (!advanced) break
  }
  const n = ranges.length
  const keep = options.kinds
  const folded = foldLabel(query)
  // The bonus of every document with a label equal to the query or starting with it.
  const {labelText, labelDoc, bonusStamp, bonus} = p
  if (++p.stamp === 0x7fffffff) {bonusStamp.fill(0); p.stamp = 1}
  const stamp = p.stamp
  for (let j = lowerBound(labelText, folded); j < labelText.length && labelText[j].startsWith(folded); j++) {
    const doc = labelDoc[j], b = labelText[j].length === folded.length ? EXACT_BONUS : PREFIX_BONUS
    if (bonusStamp[doc] !== stamp) {bonusStamp[doc] = stamp; bonus[doc] = b}
    else if (b > bonus[doc]) bonus[doc] = b
  }
  const found: number[] = []
  for (let c = 0; c < candidateCount; c++) {
    const doc = candidates[c]
    if (hits[doc] === n) {
      hits[doc] = 0
      if (keep) {
        const k = index.kindOf[doc]
        if (k < 0) continue
        const kind = index.kinds[k]
        let ok = false
        for (const want of keep) if (kind === want || (kind.length > want.length && kind.startsWith(want) && kind.charCodeAt(want.length) === 58)) {ok = true; break}
        if (!ok) continue
      }
      if (options.where && !options.where(doc, index.refs[doc])) continue
      score[doc] += bonusStamp[doc] === stamp ? bonus[doc] : 0
      found.push(doc)
    } else hits[doc] = 0
  }
  const refs = index.refs
  const limit = options.limit ?? 20
  // 0.38: only the first `limit` are read, and the order is total, so they are picked before they are sorted.
  const rank = p.rank
  const top = firstInOrder(found, limit > 0 ? Math.ceil(limit) : 0, (a, b) => score[b] - score[a] || rank[a] - rank[b])
  const out: SearchHit[] = []
  for (let i = 0; i < top.length && i < limit; i++) {
    const doc = top[i], fields: string[] = []
    for (let f = 0; f < F; f++) if (mask[doc] & (1 << f)) fields.push(index.fields[f])
    const k = index.kindOf[doc]
    out.push(k < 0 ? {ref: refs[doc], score: score[doc], fields} : {ref: refs[doc], kind: index.kinds[k], score: score[doc], fields})
  }
  return out
}

export interface ScanSearchOptions extends SearchOptions {
  /**
   * Folds a text before it is compared: every field value, every word of the query (the query
   * is split at white space first) and the whole query. Default: NFKD, combining marks
   * removed, lower case.
   */
  fold?: (text: string) => string
}
export interface ScanHit extends SearchHit {
  /** Position of the document in the list given to `createScanSearch`. */
  index: number
}
export interface ScanQueryOptions extends SearchQueryOptions {
  /**
   * Looks for the query as one text instead of for each of its words: "old town" then finds
   * only a value that has the two words together in that order. The query is trimmed and
   * folded as a whole; white space inside it has to stand in the value as the fold leaves it
   * (the default fold makes a no-break and an ideographic space an ordinary one). It is scored
   * as one word.
   */
  phrase?: boolean
}
export interface ScanSearch {
  /**
   * Documents that hold every word of the query somewhere in their text, best first. An empty
   * query gives nothing. `limit` defaults to 20; pass `Infinity` for every match.
   */
  search(query: string, options?: ScanQueryOptions): ScanHit[]
  /** Folds the documents before the first search, in time slices, so that search does not have to. */
  warm(options?: SliceOptions): Promise<void>
}

function foldText(text: string): string {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) >= 128) return text.normalize('NFKD').replace(MARKS, '').toLowerCase()
  return text.toLowerCase()
}
/** Whether a match at `at` begins a word: nothing, or no letter or digit, stands before it, or it begins with a CJK character. */
function startsWord(text: string, at: number): boolean {
  if (at === 0) return true
  const before = text.charCodeAt(at - 1)
  if (!isWordChar(before, text[at - 1])) return true
  return isCjk(text.codePointAt(at)!)
}

/**
 * Whether a text has a character beyond Latin-1, which makes an engine store all of it in two bytes a character.
 * An engine answers this for a text it stores in one byte a character without reading it; a loop reads all of it.
 */
const WIDE = /[^\x00-\xff]/
function isWide(text: string): boolean {
  return WIDE.test(text)
}
/** Folded values one after another in one string, so that a word is looked for once in all of them. */
interface ScanPart {
  /** Whether the values have characters beyond Latin-1: a word without one is looked for in every part, a word with one only in these. */
  wide: boolean
  /** The values, each followed by a line feed. */
  text: string
  /** Where each value begins; one more entry holds the length of `text`. */
  start: Uint32Array
  /** The document and the field of each value. */
  doc: Uint32Array
  field: Uint8Array
  /** The first value of each document; one more entry holds the number of values. */
  first: Uint32Array
}
/** Characters of a part before another is begun, far below the longest string an engine holds. */
const PART_LIMIT = 1 << 27
/** The value that holds position `at`: the first from `from` on that ends after it. */
function valueAt(start: Uint32Array, at: number, from: number): number {
  const last = start.length - 2
  let low = from, high = from, step = 1
  while (high < last && start[high + 1] <= at) {low = high + 1; high = Math.min(last, high + step); step *= 2}
  while (low < high) {
    const mid = (low + high) >> 1
    if (start[mid + 1] <= at) low = mid + 1
    else high = mid
  }
  return low
}

/**
 * Search without an index, for a catalogue of up to a few thousand items: every word of the
 * query must occur in a document as a substring, anywhere in a word ("rhoud" finds "Irhoud"),
 * in any field and any language. Nothing is built or shipped; a document's text is folded once,
 * on the first search or by `warm`, and a query looks for each of its words once in all of the
 * text: a few tens of microseconds for a word that few documents hold, in a catalogue of a
 * quarter of a million characters, and about a millisecond per megabyte for a letter that
 * nearly all of them hold.
 *
 * Score: for every query word the best of its matches, field weight times 4 when the value is
 * the word, 3 when the value starts with it, 2 when a word in the value starts with it and 1
 * when it lies inside a word; plus the bonus of `searchContent` when a label (name, alias) is
 * the whole query or starts with it. Ties keep the order of the documents. Documents are read
 * when they are folded: do not change them afterwards. At most 30 distinct field names.
 */
export function createScanSearch(documents: readonly SearchDocument[], options: ScanSearchOptions = {}): ScanSearch {
  const weightsBy = options.weights ?? DEFAULT_WEIGHTS
  const labelFields = new Set(options.labelFields ?? ['name', 'alias'])
  const fold = options.fold ?? foldText
  const fields: string[] = [], fieldIndex = new Map<string, number>()
  for (const doc of documents) for (const key in doc.fields) if (!fieldIndex.has(key)) {
    if (fields.length === 30) throw new RangeError('A scan search holds at most 30 fields')
    fieldIndex.set(key, fields.length); fields.push(key)
  }
  const weights = fields.map(f => weightsBy[f] ?? 1), isLabel = fields.map(f => labelFields.has(f))
  // The folded values end to end, those an engine stores in one byte a character apart from the others. Looking for
  // a word in each value takes a call for every value, and most hold nothing of a query; in one string a call finds
  // the next value that holds the word, wherever it is.
  const made: ScanPart[] = []
  const open = [false, true].map(wide => ({wide, strings: [] as string[], doc: [] as number[], field: [] as number[], size: 0}))
  const close = (builder: typeof open[number]) => {
    const count = builder.strings.length
    if (!count) return
    const start = new Uint32Array(count + 1), first = new Uint32Array(documents.length + 1)
    let at = 0
    for (let v = 0; v < count; v++) {start[v] = at; at += builder.strings[v].length + 1; first[builder.doc[v] + 1]++}
    start[count] = at
    for (let d = 0; d < documents.length; d++) first[d + 1] += first[d]
    builder.strings.push('')
    made.push({wide: builder.wide, text: builder.strings.join('\n'), start, doc: new Uint32Array(builder.doc), field: new Uint8Array(builder.field), first})
    builder.strings = []; builder.doc = []; builder.field = []; builder.size = 0
  }
  // Documents are folded in their order, so the values of a document follow one another in a part.
  let folded = 0
  const foldDocument = (d: number) => {
    const doc = documents[d]
    for (const key in doc.fields) {
      const f = fieldIndex.get(key)!
      for (const value of valuesOf(doc.fields[key])) {
        const text = fold(value)
        if (!text) continue
        const builder = open[isWide(text) ? 1 : 0]
        if (builder.size + text.length >= PART_LIMIT) close(builder)
        builder.strings.push(text); builder.doc.push(d); builder.field.push(f); builder.size += text.length + 1
      }
    }
  }
  let parts: ScanPart[] | null = null
  const pack = (): ScanPart[] => {
    if (parts) return parts
    for (; folded < documents.length; folded++) foldDocument(folded)
    for (const builder of open) close(builder)
    return parts = made
  }
  const keeps = (kind: string | undefined, keep: readonly string[]) => {
    if (kind === undefined) return false
    for (const want of keep) if (kind === want || (kind.length > want.length && kind.startsWith(want) && kind.charCodeAt(want.length) === 58)) return true
    return false
  }
  return {
    async warm(slices = {}) {
      // One document at a time, so a search in between finds a consistent prefix.
      await eachInSlices(documents, (_, d) => {if (d === folded) {foldDocument(d); folded = d + 1}}, slices)
      pack()
    },
    search(query, queryOptions = {}) {
      const whole = fold(query.trim())
      // The query is split before it is folded, so a fold that removes spaces keeps its words apart.
      const words = queryOptions.phrase ? (whole ? [whole] : []) : [...new Set(query.split(/\s+/).map(fold).filter(Boolean))]
      if (!words.length) return []
      const all = pack(), count = documents.length
      const keep = queryOptions.kinds
      // state[d]: the number of words found in document d so far, in order; -1 for a document that is not looked at.
      const state = new Int32Array(count), scores = new Float64Array(count), masks = new Int32Array(count), best = new Float64Array(count)
      if (keep) for (let d = 0; d < count; d++) if (!keeps(documents[d].kind, keep)) state[d] = -1
      const where = queryOptions.where
      if (where) for (let d = 0; d < count; d++) if (state[d] === 0 && !where(d, documents[d].ref)) state[d] = -1
      for (let w = 0; w < words.length; w++) {
        const word = words[w], length = word.length, wideWord = isWide(word)
        best.fill(-1)
        for (const part of all) {
          if (wideWord && !part.wide) continue
          const {text, start, doc, field, first} = part
          let v = 0
          for (let at = text.indexOf(word); at >= 0;) {
            if (start[v + 1] <= at) v = valueAt(start, at, v + 1)
            const end = start[v + 1] - 1
            // Across the end of a value (a fold may put a line feed in a word): not a match.
            if (at + length > end) {at = text.indexOf(word, at + 1); continue}
            const d = doc[v]
            // A document that lacks an earlier word, or is not looked at: on to the next one.
            if (state[d] !== w) {at = text.indexOf(word, start[first[d + 1]]); continue}
            let quality = 1, next = -2
            if (at === start[v]) quality = end - at === length ? 4 : 3
            else for (;;) {
              if (startsWord(text, at)) {quality = 2; break}
              at = text.indexOf(word, at + 1)
              // The next one lies past this value: it is where the search goes on.
              if (at < 0 || at + length > end) {next = at; break}
            }
            const s = weights[field[v]] * quality
            if (s > best[d]) best[d] = s
            masks[d] |= 1 << field[v]
            at = next !== -2 ? next : text.indexOf(word, end + 1)
          }
        }
        let any = false
        for (let d = 0; d < count; d++) if (state[d] === w && !(best[d] < 0)) {state[d] = w + 1; scores[d] += best[d]; any = true}
        if (!any) return []
      }
      const found: number[] = []
      for (let d = 0; d < count; d++) if (state[d] === words.length) {
        let bonus = 0
        for (const part of all) {
          const {text, start, field, first} = part
          for (let v = first[d]; v < first[d + 1] && bonus < EXACT_BONUS; v++) if (isLabel[field[v]]) {
            const size = start[v + 1] - 1 - start[v]
            if (size >= whole.length && text.startsWith(whole, start[v])) bonus = size === whole.length ? EXACT_BONUS : PREFIX_BONUS
          }
        }
        scores[d] += bonus
        found.push(d)
      }
      const limit = queryOptions.limit ?? 20
      const top = firstInOrder(found, limit > 0 ? Math.ceil(limit) : 0, (a, b) => scores[b] - scores[a] || a - b)
      const out: ScanHit[] = []
      for (let i = 0; i < top.length && i < limit; i++) {
        const d = top[i], doc = documents[d], matchedFields: string[] = []
        for (let f = 0; f < fields.length; f++) if (masks[d] & (1 << f)) matchedFields.push(fields[f])
        out.push(doc.kind === undefined ? {ref: doc.ref, score: scores[d], fields: matchedFields, index: d} : {ref: doc.ref, kind: doc.kind, score: scores[d], fields: matchedFields, index: d})
      }
      return out
    },
  }
}

const texts = (...values: (LocalizedText | undefined)[]): string[] => {
  const out: string[] = []
  for (const value of values) if (value) for (const key in value) {
    const v = (value as unknown as Record<string, string | undefined>)[key]
    if (v) out.push(v)
  }
  return out
}

/**
 * Searchable documents of a pack, in pack order: entities (`entity:<type>`), events,
 * dispersals, lineage trees and nodes, region layers and regions. Fields hold every language:
 * `name`, `alias` (aliases and the names of every name record), `summary`, `body`. A document's `ref` is the item's ContentRef, or its pack
 * path (`trees/<tree>/<node>`, `regionLayers/<layer>`, `regionLayers/<layer>/<region>`) when it has none
 * (a layer's `ref` since 0.16.0).
 * `fields` keeps only some fields (e.g. without `body` for a small first-load index).
 */
export function searchDocumentsOf(pack: ContentPack, options: {fields?: readonly ('name' | 'alias' | 'summary' | 'body')[]} = {}): SearchDocument[] {
  const docs: SearchDocument[] = []
  const keep: readonly string[] | undefined = options.fields
  const push = (doc: SearchDocument) => {
    if (keep) for (const key of Object.keys(doc.fields)) if (!keep.includes(key)) delete doc.fields[key]
    docs.push(doc)
  }
  for (const e of pack.entities ?? []) push({ref: e.ref, kind: `entity:${e.type}`, fields: {name: texts(e.name), alias: e.names ? [...texts(...(e.aliases ?? [])), ...e.names.map(n => n.text)] : texts(...(e.aliases ?? [])), summary: texts(e.summary), body: texts(e.body)}})
  for (const e of pack.events ?? []) push({ref: e.ref, kind: 'event', fields: {name: texts(e.title), alias: texts(...(e.phases ?? []).map(p => p.label)), summary: texts(e.summary)}})
  for (const d of pack.dispersals ?? []) push({ref: d.ref, kind: 'dispersal', fields: {name: texts(d.title)}})
  for (const t of pack.trees ?? []) {
    push({ref: t.ref, kind: 'tree', fields: {name: texts(t.title)}})
    for (const n of t.nodes) push({ref: n.ref ?? `trees/${t.id}/${n.id}`, kind: 'lineage-node', fields: {name: texts(n.name), alias: [n.label]}})
  }
  for (const l of pack.regionLayers ?? []) {
    push({ref: l.ref ?? `regionLayers/${l.id}`, kind: 'region-layer', fields: {name: texts(l.title)}})
    for (const r of l.regions) push({ref: r.ref ?? `regionLayers/${l.id}/${r.id}`, kind: 'region', fields: {name: texts(r.name)}})
  }
  return docs
}
