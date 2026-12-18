import {mix} from './canvasSample'
// Pure CPU noise shared by the Canvas disc fallback (./canvas) and the generated bed (./generatedBed). No DOM, no
// WebGL. Two lattices exist on purpose and give different worlds for the same seed:
//  - `lattice`/`noise`/`fbm`: the Canvas fallback's integer hash (exact on every engine).
//  - `gpuHash`/`gpuNoise`: the GLSL `hash`/`noise` of ./shaders (discNoise), evaluated with float32 rounding at each
//    step so it reproduces what WebGL2 draws for the natural and default disc programs.

/**
 * The shader's seed: uState.x, a float in [0, 8192). Same 32-bit mix the WebGL and Canvas paths apply to
 * PlanetDisc.seed (non-integers truncate through `>>> 0`). Rounded to float32 as the uniform upload does.
 */
export function discNoiseSeed(seed: number): number {
  const integer = seed >>> 0
  const hash = Math.imul(integer ^ (integer >>> 16), 0x45d9f3b) >>> 0
  return Math.fround(hash / 4294967296 * 8192)
}

/** Noise-space offset of a disc: the shaders' `vec3(uState.x) * vec3(.021,.031,.017)`. */
export function discNoiseOffset(noiseSeed: number): [number, number, number] {
  return [noiseSeed * .021, noiseSeed * .031, noiseSeed * .017]
}

// ---- Canvas lattice: integer-hashed value noise and fractal sums. ----

export function lattice(x: number, y: number, z: number) {
  let h = (Math.imul(x, 0x8da6b343) + Math.imul(y, 0xd8163841) + Math.imul(z, 0xcb1ab31f)) | 0
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995)
  return ((h ^ (h >>> 15)) >>> 0) * 2.3283064365386963e-10
}

export function noise(x: number, y: number, z: number) {
  const fx0 = Math.floor(x), fy0 = Math.floor(y), fz0 = Math.floor(z)
  const ix = fx0 | 0, iy = fy0 | 0, iz = fz0 | 0
  let u = x - fx0, v = y - fy0, w = z - fz0
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w)
  const a = mix(lattice(ix, iy, iz), lattice(ix + 1, iy, iz), u)
  const b = mix(lattice(ix, iy + 1, iz), lattice(ix + 1, iy + 1, iz), u)
  const c = mix(lattice(ix, iy, iz + 1), lattice(ix + 1, iy, iz + 1), u)
  const d = mix(lattice(ix, iy + 1, iz + 1), lattice(ix + 1, iy + 1, iz + 1), u)
  return mix(mix(a, b, v), mix(c, d, v), w)
}

/** Normalised fractal value noise; each octave turns by the GPU noise's `warp` matrix. */
export function fbm(x: number, y: number, z: number, octaves: number) {
  let sum = 0, amplitude = .5, total = 0
  for (let i = 0; i < octaves; i++) {
    sum += amplitude * noise(x, y, z)
    total += amplitude
    const nx = 2.03 * (-.8 * y - .6 * z) + 5.1
    const ny = 2.03 * (.8 * x + .36 * y - .48 * z) + 5.1
    const nz = 2.03 * (.6 * x - .48 * y + .64 * z) + 5.1
    x = nx; y = ny; z = nz
    amplitude *= .5
  }
  return sum / total
}

/**
 * Terrain level of the ocean and forest worlds at noise point p, before the sea-level threshold: p warped by three
 * offset noises, then summed. The Canvas fallback and the bed's `lattice: 'canvas'` mode share this one formula.
 */
export function terranLevel(px: number, py: number, pz: number, octaves: number) {
  const wx = px + .55 * noise(px * .8 + 3.1, py * .8 + 3.1, pz * .8 + 3.1) - .27
  const wy = py + .55 * noise(px * .8 - 7.7, py * .8 - 7.7, pz * .8 - 7.7) - .27
  const wz = pz + .55 * noise(px * .8 + 12.9, py * .8 + 12.9, pz * .8 + 12.9) - .27
  return fbm(wx, wy, wz, octaves)
}

/** Sea level on the terrain level of an ocean (biome 0) or forest (biome 3) world; natural.ts and canvas agree. */
export const TERRAN_SEA_LEVEL = {ocean: .535, forest: .455} as const

// ---- GPU lattice: the GLSL hash of ./shaders in float32. ----

const f32 = Math.fround
const H1 = f32(.1031), H2 = f32(33.33)

/**
 * GLSL `hash(vec3 p)` (discNoise) for integer lattice points, rounding each operation to float32 as a GPU does.
 * Drivers may fuse multiply-adds or reorder the dot product; the result then differs by about one float32 ulp of
 * (p.x + p.y) * p.z, at most ~2e-3 in the returned fraction. Bit-identical on ANGLE/SwiftShader (docs/disc-bed.md).
 */
export function gpuHash(x: number, y: number, z: number) {
  let px = f32(x * H1), py = f32(y * H1), pz = f32(z * H1)
  px = f32(px - Math.floor(px)); py = f32(py - Math.floor(py)); pz = f32(pz - Math.floor(pz))
  const d = f32(f32(f32(px * f32(py + H2)) + f32(py * f32(pz + H2))) + f32(pz * f32(px + H2)))
  px = f32(px + d); py = f32(py + d); pz = f32(pz + d)
  const v = f32(f32(px + py) * pz)
  return f32(v - Math.floor(v))
}

// Neighbouring samples share lattice corners, so a direct-mapped cache of gpuHash by integer corner saves most of
// the float32 work. It only memoises a pure function: results are identical with or without it.
const CACHE_BITS = 14, CACHE_MASK = (1 << CACHE_BITS) - 1
const cacheKey = new Int32Array(3 << CACHE_BITS).fill(0x7fffffff)
const cacheValue = new Float64Array(1 << CACHE_BITS)

function cachedHash(x: number, y: number, z: number) {
  const slot = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & CACHE_MASK, k = slot * 3
  if (cacheKey[k] === x && cacheKey[k + 1] === y && cacheKey[k + 2] === z) return cacheValue[slot]
  const value = gpuHash(x, y, z)
  cacheKey[k] = x; cacheKey[k + 1] = y; cacheKey[k + 2] = z; cacheValue[slot] = value
  return value
}

/** GLSL `noise(vec3 p)` of discNoise: trilinear value noise on gpuHash with a smoothstep fade. */
export function gpuNoise(x: number, y: number, z: number) {
  const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z)
  // Corners stay exact integers in int32 for any |p| < 2^31; beyond that fall back to the uncached hash.
  const big = !(Math.abs(fx) < 2147483646 && Math.abs(fy) < 2147483646 && Math.abs(fz) < 2147483646)
  const hash = big ? gpuHash : cachedHash
  const ix = big ? fx : fx | 0, iy = big ? fy : fy | 0, iz = big ? fz : fz | 0
  let u = x - fx, v = y - fy, w = z - fz
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w)
  const a = mix(hash(ix, iy, iz), hash(ix + 1, iy, iz), u)
  const b = mix(hash(ix, iy + 1, iz), hash(ix + 1, iy + 1, iz), u)
  const c = mix(hash(ix, iy, iz + 1), hash(ix + 1, iy, iz + 1), u)
  const d = mix(hash(ix, iy + 1, iz + 1), hash(ix + 1, iy + 1, iz + 1), u)
  return mix(mix(a, b, v), mix(c, d, v), w)
}

/** naturalDetail's ndBand: the share of an octave kept when its lattice cells span `cells` of a sample. */
export const ndBand = (cells: number) => {
  const t = Math.min(Math.max((cells - .5) / .5, 0), 1)
  return 1 - t * t * (3 - 2 * t)
}

const ND_OCTAVES = 10, ND_FINE_GAIN = .6

/**
 * The value part of naturalDetail's `ndFbmD` on gpuNoise: band-limited fractal value noise around .5, `unit` noise
 * units per sample. Octave k runs at 2.03^k and fades as its cells near a sample, normalised by .984375.
 */
export function gpuFbm(x: number, y: number, z: number, unit: number) {
  let sum = 0, amplitude = .5
  for (let i = 0; i < ND_OCTAVES; i++) {
    const w = ndBand(unit)
    if (w <= 0) break
    sum += amplitude * w * (gpuNoise(x, y, z) - .5)
    const nx = 2.03 * (-.8 * y - .6 * z) + 5.1
    const ny = 2.03 * (.8 * x + .36 * y - .48 * z) + 5.1
    const nz = 2.03 * (.6 * x - .48 * y + .64 * z) + 5.1
    x = nx; y = ny; z = nz
    unit *= 2.03
    amplitude *= i < 4 ? .5 : ND_FINE_GAIN
  }
  return .5 + sum / .984375
}

/** natural.ts's terrain level for ocean and forest worlds (`h.x`), on the GPU lattice. */
export function gpuTerranLevel(px: number, py: number, pz: number, unit: number) {
  const qx = px + .55 * gpuNoise(px * .8 + 3.1, py * .8 + 3.1, pz * .8 + 3.1) - .27
  const qy = py + .55 * gpuNoise(px * .8 - 7.7, py * .8 - 7.7, pz * .8 - 7.7) - .27
  const qz = pz + .55 * gpuNoise(px * .8 + 12.9, py * .8 + 12.9, pz * .8 + 12.9) - .27
  return gpuFbm(qx, qy, qz, unit)
}
