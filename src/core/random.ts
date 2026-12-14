// Seeded pseudo-random generators: the one implementation of each algorithm in the library.
// Tools, tests and fixtures import from here instead of carrying their own copies (audit group 13).
// `tools/check-duplicates.ts` fails `bun run check` when another module defines these constants again.
// Hot loops that cannot afford a closure call may inline `mulberry32Next` (see `content/kernel` split()).

/** Next mulberry32 state from `state`: the generator's output is `mulberry32Value(next)`. */
export function mulberry32Next(state: number): number {return (state + 0x6d2b79f5) >>> 0}
/** mulberry32 output in [0, 1) for a state returned by `mulberry32Next`. */
export function mulberry32Value(state: number): number {
  let t = state
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** mulberry32 seeded by the low 32 bits of `seed`; returns floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Numerical Recipes linear congruential generator (a = 1664525, c = 1013904223, m = 2^32); returns floats in [0, 1).
 * The first value is the state after one step, matching `native/compute/raster.rs` and every LCG copy this replaced.
 */
export function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}
