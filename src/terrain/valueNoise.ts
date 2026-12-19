import type {ElevationGrid} from '../core/elevationGrid'
import type {TerrainGenerator} from './procedural'
/** Recipe of the 'value-noise' generator: the planetary production surface. */
export interface ValueNoiseRecipe {seed: number; segments: number}

// 0.41: the noise of native/compute/production.rs (`generate`), ported to TypeScript operation for operation, so that
// this entry no longer inlines the production kernel (about 14 kB of gzip). Integer steps are the kernel's u32
// arithmetic in int32 bit patterns (Math.imul for wrapping_mul, >>> for the logical shift), every float operation is a
// double in the kernel's order, and WebAssembly fuses none, so the heights are the kernel's to the bit
// (tests/unit/value-noise-0410.spec.ts compares them, and the production surface still runs the kernel itself).
/** The kernel's lattice hash of one corner, as a value in [−1, 1). */
function corner(h: number) {
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return (h ^ (h >>> 16)) / 2147483648
}
// One octave: per axis the hash of floor(t) times the axis factor (`base as i32`, exact as |t| stays below 200 here)
// and floor(t) + 1, and the smoothstep weights 1 − w and w; the eight corners in the kernel's order i = 0 … 7
// (x by bit 0, y by bit 1, z by bit 2), each term ((q · u) · v) · w.
function noise(x: number, y: number, z: number, seed: number) {
  let base = Math.floor(x), t = x - base
  const u1 = t * t * (3 - 2 * t), u0 = 1 - u1, a0 = Math.imul(base | 0, 73856093), a1 = (a0 + 73856093) | 0
  base = Math.floor(y); t = y - base
  const v1 = t * t * (3 - 2 * t), v0 = 1 - v1, b0 = Math.imul(base | 0, 19349663), b1 = (b0 + 19349663) | 0
  base = Math.floor(z); t = z - base
  const w1 = t * t * (3 - 2 * t), w0 = 1 - w1, c0 = Math.imul(base | 0, 83492791), c1 = (c0 + 83492791) | 0
  let sum = 0
  sum += corner(seed ^ a0 ^ b0 ^ c0) * u0 * v0 * w0
  sum += corner(seed ^ a1 ^ b0 ^ c0) * u1 * v0 * w0
  sum += corner(seed ^ a0 ^ b1 ^ c0) * u0 * v1 * w0
  sum += corner(seed ^ a1 ^ b1 ^ c0) * u1 * v1 * w0
  sum += corner(seed ^ a0 ^ b0 ^ c1) * u0 * v0 * w1
  sum += corner(seed ^ a1 ^ b0 ^ c1) * u1 * v0 * w1
  sum += corner(seed ^ a0 ^ b1 ^ c1) * u0 * v1 * w1
  sum += corner(seed ^ a1 ^ b1 ^ c1) * u1 * v1 * w1
  return sum
}
/** The height (metres) of the production surface at the unit vector (x, y, z) for `seed` (a u32 or its int32 bit
 * pattern): seven octaves, as the kernel's `generate` sums them (0.41). */
export function valueNoiseHeight(x: number, y: number, z: number, seed: number): number {
  let h = -200, f = 2.35, amp = 5200
  for (let j = 0; j < 7; j++) {
    h += noise(x * f, y * f, z * f, (seed + j) | 0) * amp
    f *= 2.09
    amp *= .54
  }
  return h
}

/** The 7-octave value noise of planetary production (native/compute/production.rs),
 * the same heights `buildPlanet` meshes, as a global grid: `segments` longitudes
 * plus the repeated seam column, `segments / 2 + 1` latitudes from north to south.
 * Illustrative, not measured terrain. 0.41: TypeScript, the kernel's heights to the bit; no WebAssembly needed. */
export function valueNoiseTerrain(recipe: ValueNoiseRecipe): ElevationGrid {
  const n = recipe.segments
  if (!Number.isInteger(n) || n < 12 || n > 768 || n % 2) throw RangeError('segments must be an even integer from 12 to 768')
  const rows = n / 2 + 1, width = n + 1, values = new Float32Array(width * rows), seed = recipe.seed | 0
  // The production kernel's sin/cos layout (src/production/kernel.ts): one per longitude, one per latitude.
  const sinLon = new Float64Array(n), cosLon = new Float64Array(n)
  for (let i = 0; i < n; i++) {const a = (i * 360 / n - 180) * Math.PI / 180; sinLon[i] = Math.sin(a); cosLon[i] = Math.cos(a)}
  for (let j = 0; j < rows; j++) {
    const a = (90 - j * 180 / (n / 2)) * Math.PI / 180, y = Math.sin(a), r = Math.cos(a), row = j * width
    // One vertex at each pole (longitude index 0), n per interior ring, and the seam column repeats the first.
    if (j === 0 || j === rows - 1) { values.fill(valueNoiseHeight(r * sinLon[0], y, r * cosLon[0], seed), row, row + width); continue }
    for (let i = 0; i < n; i++) values[row + i] = valueNoiseHeight(r * sinLon[i], y, r * cosLon[i], seed)
    values[row + n] = values[row]
  }
  return {width, height: rows, values, bounds: [-180, -90, 180, 90]}
}

/** Register with `registerTerrainGenerator(valueNoiseGenerator)`. */
export const valueNoiseGenerator: TerrainGenerator<ValueNoiseRecipe> = {id: 'value-noise', illustrative: true, generate: valueNoiseTerrain}
