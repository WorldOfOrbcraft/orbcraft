// 0.23.0 lib-interact (docs/interact-0230.md, audit groups 13 and 19): the seeded random numbers of the tests, one of
// each kind. `mulberry32` is the library's own (content/kernel; it moves to core/random with the runtime line and
// content/kernel keeps re-exporting it). `lcg` is the Numerical Recipes generator (a = 1664525, c = 1013904223,
// mod 2^32), the sequence the tests and tools/perf have used: `Math.imul` and `seed * a + c >>> 0` give the same
// numbers, since seed * a stays below 2^53.
export {mulberry32} from '../../src/content/kernel'

/** Numbers in [0, 1) from a 32-bit linear congruential generator; the first is of the seed's successor. */
export function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296}
}
