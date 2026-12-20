// Text folding shared by the search index (./searchIndex), its queries (./search) and the scan search (0.46: split
// out of search.ts so that the index builder is a module of its own). Internal: not exported by /content.

export const DEFAULT_WEIGHTS: Record<string, number> = {name: 8, alias: 6, summary: 2, body: 1}

/** Han, kana, Hangul and their extensions: indexed as single characters and adjacent pairs. */
export function isCjk(c: number): boolean {
  return (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0x3040 && c <= 0x30ff) || (c >= 0xac00 && c <= 0xd7af)
    || (c >= 0xf900 && c <= 0xfaff) || (c >= 0x1100 && c <= 0x11ff) || (c >= 0x3130 && c <= 0x318f) || (c >= 0x31f0 && c <= 0x31ff)
    || (c >= 0x20000 && c <= 0x3134f)
}
export const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u
export const MARKS = /\p{M}/gu
export const NON_WORD = /[^\p{L}\p{N}]+/u
export function isWordChar(c: number, ch: string): boolean {
  if (c < 128) return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)
  return WORD_CHAR.test(ch)
}
/**
 * 0.48: the fold of each Latin-1 unit U+0080–U+00FF on its own (NFKD, marks removed, lower-cased), or null when it is
 * not one or more letters and digits (½ → 1⁄2). Made at the first word that needs it.
 */
let latin1Folds: (string | null)[] | undefined
function makeLatin1Folds(): (string | null)[] {
  const folds: (string | null)[] = []
  for (let c = 128; c < 256; c++) {
    const folded = String.fromCharCode(c).normalize('NFKD').replace(MARKS, '').toLowerCase()
    folds.push(folded && !NON_WORD.test(folded) ? folded : null)
  }
  return folds
}
/**
 * The search terms of a word: lower-cased, compatibility-decomposed, marks removed, split at what is not a letter or a
 * digit. 0.48: a word of Latin-1 units is folded unit by unit from a table. That is the same text: NFKD decomposes each
 * unit on its own and only reorders marks, which are removed; lower-casing has no context outside the final sigma, which
 * Latin-1 lacks; and a word with a unit whose fold is not all letters and digits, or with other ASCII than letters and
 * digits, takes the general path.
 */
export function foldWord(raw: string, emit: (word: string) => void) {
  let ascii = true, latin1 = true
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i)
    if (c >= 128) {ascii = false; if (c > 255) {latin1 = false; break}}
  }
  if (ascii) {emit(raw.toLowerCase()); return}
  if (latin1) {
    const folds = latin1Folds ??= makeLatin1Folds()
    let out = '', from = 0, i = 0
    for (; i < raw.length; i++) {
      const c = raw.charCodeAt(i)
      if (c < 128) {if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)) continue; break}
      const fold = folds[c - 128]
      if (fold === null) break
      out += raw.slice(from, i).toLowerCase() + fold
      from = i + 1
    }
    if (i === raw.length) {emit(out + raw.slice(from).toLowerCase()); return}
  }
  const folded = raw.normalize('NFKD').replace(MARKS, '').toLowerCase()
  for (const part of folded.split(NON_WORD)) if (part) emit(part)
}

/**
 * Splits text into folded words and CJK runs. Words: NFKD, combining marks removed, lower
 * case, split at anything that is not a letter or digit. CJK runs are passed whole.
 */
export function segment(text: string, word: (w: string) => void, cjk: (run: string) => void) {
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
export function cjkChars(run: string): string[] {return Array.from(run)}

/** Folded form used to compare a query with a label: words and CJK runs joined by spaces. */
export function foldLabel(text: string): string {
  let out = ''
  const add = (s: string) => {out = out ? `${out} ${s}` : s}
  segment(text, add, add)
  return out
}

export const valuesOf = (value: string | readonly string[] | undefined): readonly string[] => value === undefined ? [] : typeof value === 'string' ? [value] : value
