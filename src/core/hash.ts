// FNV-1a, 32 bits: the one implementation in the library (0.35.0). content/kernel (refinement seeds),
// content/evidenceChunks (hash buckets) and solar/earthBedKey (cache keys of an elevation bed) each wrote the same
// loop; they import it from here. `tools/check-duplicates.ts` fails `bun run check` on another copy of the offset basis.

const OFFSET = 0x811c9dc5, PRIME = 0x01000193

/** FNV-1a of a string's UTF-16 code units, as an unsigned 32-bit integer. */
export function fnv1a(text: string): number {
  let h = OFFSET
  for (let i = 0; i < text.length; i++) {h ^= text.charCodeAt(i); h = Math.imul(h, PRIME)}
  return h >>> 0
}

/** FNV-1a over 32-bit words (one step per word, not per byte), as an unsigned 32-bit integer. */
export function fnv1aWords(words: ArrayLike<number>): number {
  let h = OFFSET
  for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words[i]!, PRIME)
  return h >>> 0
}
