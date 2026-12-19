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

// The octave factors and amplitudes as `valueNoiseHeight` steps them (the same products, so the same doubles).
const OCTAVES = 7, F = new Float64Array(OCTAVES), AMP = new Float64Array(OCTAVES)
for (let j = 0, f = 2.35, amp = 5200; j < OCTAVES; j++, f *= 2.09, amp *= .54) {F[j] = f; AMP[j] = amp}

/** The 7-octave value noise of planetary production (native/compute/production.rs),
 * the same heights `buildPlanet` meshes, as a global grid: `segments` longitudes
 * plus the repeated seam column, `segments / 2 + 1` latitudes from north to south.
 * Illustrative, not measured terrain. 0.41: TypeScript, the kernel's heights to the bit; no WebAssembly needed.
 * 0.42: the same operations on the same values, arranged by row: the y terms of each octave once per row, and the
 * eight corner hashes of an octave reused while consecutive points stay in the same lattice cell (most points of the
 * coarse octaves), as each corner is a function of the seed and the cell alone. */
export function valueNoiseTerrain(recipe: ValueNoiseRecipe): ElevationGrid {
  const n = recipe.segments
  if (!Number.isInteger(n) || n < 12 || n > 768 || n % 2) throw RangeError('segments must be an even integer from 12 to 768')
  const rows = n / 2 + 1, width = n + 1, values = new Float32Array(width * rows), seed = recipe.seed | 0
  // The production kernel's sin/cos layout (src/production/kernel.ts): one per longitude, one per latitude.
  const sinLon = new Float64Array(n), cosLon = new Float64Array(n)
  for (let i = 0; i < n; i++) {const a = (i * 360 / n - 180) * Math.PI / 180; sinLon[i] = Math.sin(a); cosLon[i] = Math.cos(a)}
  // Per octave: the y smoothstep weights, the seed with the two y hashes, the cached cell (x and z hashes) and its
  // eight corners in the kernel's order.
  const v0 = new Float64Array(OCTAVES), v1 = new Float64Array(OCTAVES), s0 = new Int32Array(OCTAVES), s1 = new Int32Array(OCTAVES)
  const cellA = new Int32Array(OCTAVES), cellC = new Int32Array(OCTAVES), cached = new Uint8Array(OCTAVES), q = new Float64Array(8 * OCTAVES)
  for (let j = 0; j < rows; j++) {
    const a = (90 - j * 180 / (n / 2)) * Math.PI / 180, y = Math.sin(a), r = Math.cos(a), row = j * width
    for (let k = 0; k < OCTAVES; k++) {
      const yf = y * F[k], base = Math.floor(yf), t = yf - base, w1 = t * t * (3 - 2 * t), b0 = Math.imul(base | 0, 19349663), sk = (seed + k) | 0
      v1[k] = w1; v0[k] = 1 - w1; s0[k] = sk ^ b0; s1[k] = sk ^ ((b0 + 19349663) | 0); cached[k] = 0
    }
    const height = (x: number, z: number) => {
      let h = -200
      for (let k = 0; k < OCTAVES; k++) {
        const f = F[k], xf = x * f, zf = z * f
        let base = Math.floor(xf), t = xf - base
        const u1 = t * t * (3 - 2 * t), u0 = 1 - u1, a0 = Math.imul(base | 0, 73856093)
        base = Math.floor(zf); t = zf - base
        const w1 = t * t * (3 - 2 * t), w0 = 1 - w1, c0 = Math.imul(base | 0, 83492791), o = 8 * k
        if (!cached[k] || cellA[k] !== a0 || cellC[k] !== c0) {
          const a1 = (a0 + 73856093) | 0, c1 = (c0 + 83492791) | 0, e0 = s0[k], e1 = s1[k]
          q[o] = corner(e0 ^ a0 ^ c0); q[o + 1] = corner(e0 ^ a1 ^ c0); q[o + 2] = corner(e1 ^ a0 ^ c0); q[o + 3] = corner(e1 ^ a1 ^ c0)
          q[o + 4] = corner(e0 ^ a0 ^ c1); q[o + 5] = corner(e0 ^ a1 ^ c1); q[o + 6] = corner(e1 ^ a0 ^ c1); q[o + 7] = corner(e1 ^ a1 ^ c1)
          cellA[k] = a0; cellC[k] = c0; cached[k] = 1
        }
        const y0 = v0[k], y1 = v1[k]
        let sum = 0
        sum += q[o] * u0 * y0 * w0
        sum += q[o + 1] * u1 * y0 * w0
        sum += q[o + 2] * u0 * y1 * w0
        sum += q[o + 3] * u1 * y1 * w0
        sum += q[o + 4] * u0 * y0 * w1
        sum += q[o + 5] * u1 * y0 * w1
        sum += q[o + 6] * u0 * y1 * w1
        sum += q[o + 7] * u1 * y1 * w1
        h += sum * AMP[k]
      }
      return h
    }
    // One vertex at each pole (longitude index 0), n per interior ring, and the seam column repeats the first.
    if (j === 0 || j === rows - 1) { values.fill(height(r * sinLon[0], r * cosLon[0]), row, row + width); continue }
    for (let i = 0; i < n; i++) values[row + i] = height(r * sinLon[i], r * cosLon[i])
    values[row + n] = values[row]
  }
  return {width, height: rows, values, bounds: [-180, -90, 180, 90]}
}

/** Register with `registerTerrainGenerator(valueNoiseGenerator)`. */
export const valueNoiseGenerator: TerrainGenerator<ValueNoiseRecipe> = {id: 'value-noise', illustrative: true, generate: valueNoiseTerrain}
