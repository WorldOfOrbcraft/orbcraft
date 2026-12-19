// Per-pixel bake of one hard fragment (rock, ice, lava, metal, ocean crust) in its unit frame. Pure typed-array work,
// no DOM: the painter copies the RGBA results into sprites.
//
// `rockField` builds everything that turns with the rock and does not depend on the light, once per size step:
//   - silhouette coverage (analytic horizontal coverage, four sub-rows) and distance to the silhouette and to the skin
//   - a height field: the lower envelope of the fracture planes (so faces meet in convex ridges), softened into the
//     rounded falloff at the silhouette, plus band-limited roughness, bedding ledges, craters on the parent's surface,
//     vesicles in lava and the grooves of a few tapering cracks
//   - normals, cavity occlusion, linear albedo (strata, mottling, mineral grains, weathered skin, crust seam), gloss
//     and a temperature field that is hottest in cracks, seams and concavities of the fresh faces
// `litPixels` lights a field for one light direction, with soft self-shadow marched through the height field, and
// `heatPixels` writes one emissive layer (alpha carries intensity, for additive drawing). Noise is sampled from a
// prefiltered tile at the footprint of one sprite pixel, so neighbouring size steps show the same rock.
//
// The two per-pixel passes of the field also run in native/compute/impact_rock.rs (through src/native/impactRock.ts)
// with bit-identical results; the TypeScript passes below remain the reference and the fallback. The seeded inputs
// (RNG draws, noise layers, cracks, craters, strata bands) are always made here, and the job yields the same work in
// the same chunks on either backend. Coverage, chamfer distances, blur, lighting and heat stay in TypeScript: the
// kernel was not faster for them once copies were counted (docs/impact-rock-native.md).
import {mulberry32} from '../../core/random'
import type {ImpactRockFieldArrays, ImpactRockBackend} from '../../native/impactRock'
import {impactRockKernelFor} from './kernel'
import type {RGB} from '../impactArt/palette'
import type {RockLook} from './bake'
import type {RockShape} from './shape'
import {blurColumns, blurRows, chamferDown, chamferUp, coverageRows, coverageTable, blankSpans, fullSpans, outsideSeeds, type Spans} from './silhouette'

/** Sprite half-extent in collision radii: room for the rim and sub-pixel coverage. */
export const SPRITE_PAD = 1.26

export interface RockField {
  /** Sprite radius in pixels (one collision radius). */
  readonly R: number
  readonly side: number
  /** Sprite pixels per unit. */
  readonly k: number
  readonly cov: Float32Array
  readonly h: Float32Array
  /** Pixel indices with coverage, and per-index attributes below. */
  readonly idx: Int32Array
  readonly nx: Float32Array
  readonly ny: Float32Array
  readonly nz: Float32Array
  readonly ar: Float32Array
  readonly ag: Float32Array
  readonly ab: Float32Array
  readonly ao: Float32Array
  readonly gloss: Float32Array
  readonly heat: Float32Array
  readonly kind: RockLook['kind']
}

interface Params {
  macro: number, fine: number, ledge: number, strata: number, grain: number, crystals: number
  gloss: number, shine: number, wrap: number, diffuse: number, ambient: RGB, crackDepth: number, crackTone: number
  zScale: number, vesicles: number, albedo: number, skinSat: number
}
const PARAMS: Record<string, Params> = {
  rock: {macro: .05, fine: .02, ledge: .012, strata: .55, grain: .2, crystals: .5, gloss: .05, shine: 8, wrap: 0, diffuse: 1,
    ambient: [.075, .08, .095], crackDepth: .05, crackTone: .25, zScale: .78, vesicles: 0, albedo: 1, skinSat: .75},
  ocean: {macro: .045, fine: .018, ledge: .01, strata: .45, grain: .18, crystals: .4, gloss: .06, shine: 8, wrap: 0, diffuse: 1,
    ambient: [.075, .085, .1], crackDepth: .05, crackTone: .25, zScale: .78, vesicles: 0, albedo: 1, skinSat: .6},
  lava: {macro: .045, fine: .026, ledge: .006, strata: .25, grain: .22, crystals: .15, gloss: .12, shine: 32, wrap: 0, diffuse: 1,
    ambient: [.07, .07, .08], crackDepth: .06, crackTone: .2, zScale: .74, vesicles: 1, albedo: 1, skinSat: .8},
  metal: {macro: .02, fine: .007, ledge: .002, strata: .12, grain: .1, crystals: 0, gloss: .85, shine: 32, wrap: 0, diffuse: .45,
    ambient: [.07, .075, .085], crackDepth: .035, crackTone: .35, zScale: .7, vesicles: 0, albedo: 1, skinSat: .7},
  ice: {macro: .03, fine: .012, ledge: .006, strata: .3, grain: .08, crystals: .25, gloss: .5, shine: 64, wrap: .2, diffuse: 1,
    ambient: [.055, .07, .095], crackDepth: .03, crackTone: 1.6, zScale: .76, vesicles: 0, albedo: .62, skinSat: .8},
}

// ---- noise tile: tileable value-noise fbm with a box-filtered mip chain ----
const TILE = 256
let MIPS: Float32Array[] | null = null
function mips(): Float32Array[] {
  if (MIPS) return MIPS
  const rng = mulberry32(0x6a09e667)
  const base = new Float32Array(TILE * TILE)
  let amp = 1
  for (let period = 4; period <= 128; period *= 2, amp *= .56) {
    const lat = new Float32Array(period * period)
    for (let i = 0; i < lat.length; i++) lat[i] = rng() * 2 - 1
    const cell = TILE / period
    for (let y = 0; y < TILE; y++) {
      const fy = y / cell, y0 = fy | 0, ty0 = fy - y0, ty = ty0 * ty0 * (3 - 2 * ty0), r0 = y0 * period, r1 = ((y0 + 1) % period) * period
      for (let x = 0; x < TILE; x++) {
        const fx = x / cell, x0 = fx | 0, tx0 = fx - x0, tx = tx0 * tx0 * (3 - 2 * tx0), x1 = (x0 + 1) % period
        const a = lat[r0 + x0], b = lat[r0 + x1], c = lat[r1 + x0], d = lat[r1 + x1]
        base[y * TILE + x] += amp * (a + (b - a) * tx + (c - a + (a - b - c + d) * tx) * ty)
      }
    }
  }
  let m = 0
  for (let i = 0; i < base.length; i++) m = Math.max(m, Math.abs(base[i]))
  for (let i = 0; i < base.length; i++) base[i] /= m
  const out = [base]
  for (let s = TILE >> 1; s >= 4; s >>= 1) {
    const p = out[out.length - 1], q = new Float32Array(s * s), w = s * 2
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const i = y * 2 * w + x * 2
      q[y * s + x] = (p[i] + p[i + 1] + p[i + w] + p[i + w + 1]) * .25
    }
    out.push(q)
  }
  return MIPS = out
}

/** A seeded noise layer: unit coordinates map to tile pixels by a rotation, offset and `perUnit` scale. */
interface Layer {c: number, s: number, ox: number, oy: number, m0: Float32Array, s0: number, f0: number, m1: Float32Array, s1: number, f1: number, w: number, contrast: number, l0: number, l1: number}
function layer(rng: () => number, perUnit: number, k: number): Layer {
  const all = mips(), a = rng() * 2 * Math.PI
  // Footprint of one sprite pixel in base-tile pixels; pick the two mips around it.
  const lod = Math.max(0, Math.log2(perUnit / k * 1.15)), l0 = Math.min(all.length - 1, Math.floor(lod)), l1 = Math.min(all.length - 1, l0 + 1)
  const w = l0 === l1 ? 0 : lod - l0
  // Prefiltered octaves lose contrast; restore part of it so small sizes keep their tonal range.
  const contrast = 1 + .22 * Math.min(4, lod)
  return {c: Math.cos(a) * perUnit, s: Math.sin(a) * perUnit, ox: rng() * TILE, oy: rng() * TILE,
    m0: all[l0], s0: TILE >> l0, f0: 1 / (1 << l0), m1: all[l1], s1: TILE >> l1, f1: 1 / (1 << l1), w, contrast, l0, l1}
}
function bilinear(m: Float32Array, s: number, x: number, y: number) {
  const xf = Math.floor(x), yf = Math.floor(y), tx = x - xf, ty = y - yf, mask = s - 1
  const x0 = xf & mask, x1 = (xf + 1) & mask, y0 = (yf & mask) * s, y1 = ((yf + 1) & mask) * s
  const a = m[y0 + x0], b = m[y0 + x1], c = m[y1 + x0], d = m[y1 + x1]
  return a + (b - a) * tx + (c - a + (a - b - c + d) * tx) * ty
}
function sample(L: Layer, u: number, v: number) {
  const x = L.c * u - L.s * v + L.ox, y = L.s * u + L.c * v + L.oy
  const a = bilinear(L.m0, L.s0, x * L.f0 - .5, y * L.f0 - .5)
  const r = L.w ? a + (bilinear(L.m1, L.s1, x * L.f1 - .5, y * L.f1 - .5) - a) * L.w : a
  return r * L.contrast
}

// ---- colour ----
const LIN = new Float32Array(256)
for (let i = 0; i < 256; i++) LIN[i] = (i / 255) ** 2.2
const lin = (c: RGB): [number, number, number] => [LIN[c[0] | 0], LIN[c[1] | 0], LIN[c[2] | 0]]
const TONE_N = 2048, TONE_MAX = 4
const TONE = new Uint8Array(TONE_N + 1)
// Filmic shoulder: linear radiance to display sRGB, keeping deep shadows dark and highlights from clipping flat.
for (let i = 0; i <= TONE_N; i++) {
  const x = i / TONE_N * TONE_MAX, y = 1 - Math.exp(-x * 1.25)
  TONE[i] = Math.round(255 * y ** (1 / 2.2))
}
const tone = (x: number) => TONE[x <= 0 ? 0 : x >= TONE_MAX ? TONE_N : (x * (TONE_N / TONE_MAX)) | 0]

const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
const hash = (n: number) => { let h = Math.imul(n ^ 0x27d4eb2d, 0x9e3779b1); h ^= h >>> 15; h = Math.imul(h, 0x85ebca6b); return ((h ^ (h >>> 13)) >>> 0) / 4294967296 }

/** Jittered pits on a grid of `cell` units: 0 outside, up to 1 at a pit's centre; sub-pixel pits fade by area. */
function pits(u: number, v: number, cell: number, density: number, salt: number, k: number) {
  const gx = Math.floor(u / cell), gy = Math.floor(v / cell)
  let best = 0
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const cx = gx + dx, cy = gy + dy, hsh = hash(cx * 7919 + cy * 104729 + salt)
    if (hsh > density) continue
    const r = cell * (.18 + .32 * hash(cx * 31 + cy * 977 + salt + 1)), rp = r * k
    const px = (cx + .2 + .6 * hash(cx * 131 + cy * 17 + salt + 2)) * cell, py = (cy + .2 + .6 * hash(cx * 53 + cy * 389 + salt + 3)) * cell
    const q = ((u - px) ** 2 + (v - py) ** 2) / (r * r)
    if (q < 1) { const d = (1 - q) * Math.min(1, rp * rp / .64); if (d > best) best = d }
  }
  return best
}

// ---- rasterisation and distances: row-banded, in ./silhouette ----
// ---- cracks: a few tapering, wandering grooves stamped into a buffer ----
function cracks(shape: RockShape, rng: () => number, side: number, k: number, c0: number, strataAngle: number, big: boolean, extra: number): Float32Array {
  const buf = new Float32Array(side * side), out = shape.outline, n = out.length / 2
  const stamp = (u: number, v: number, w: number, depth: number) => {
    const px = u * k + c0, py = v * k + c0, wr = w * k, rp = Math.max(.8, wr), strength = depth * Math.min(1, wr / .8)
    const x0 = Math.max(0, Math.floor(px - rp)), x1 = Math.min(side - 1, Math.ceil(px + rp))
    const y0 = Math.max(0, Math.floor(py - rp)), y1 = Math.min(side - 1, Math.ceil(py + rp))
    // Exact pruning: a pixel is only written when val > buf >= 0. Skip it, without the costly hypot, when its distance
    // is surely at least rp (val <= 0) or when an upper bound of val from a slightly shrunk distance cannot beat buf.
    // The margins (1e-9 relative) dwarf the few-ulp spread between hypot and sqrt, so every write is unchanged.
    const far = rp * rp * (1 + 1e-9), shrink = (1 - 1e-9) / rp
    for (let y = y0; y <= y1; y++) {
      const dy = y + .5 - py, row = y * side
      for (let x = x0; x <= x1; x++) {
        const dx = x + .5 - px, d2 = dx * dx + dy * dy
        if (d2 >= far) continue
        const b = buf[row + x]
        if (b > 0 && strength * (1 - Math.sqrt(d2) * shrink) + 1e-12 <= b) continue
        const d = Math.hypot(x + .5 - px, y + .5 - py), val = strength * (1 - d / rp)
        if (val > b) buf[row + x] = val
      }
    }
  }
  const walk = (u: number, v: number, heading: number, w: number, length: number, depth: number, gen: number) => {
    let travelled = 0
    const stepPx = .5 / k, ph = rng() * 6.28, fq = 9 + rng() * 14
    while (travelled < length) {
      const seg = .03 + rng() * .05
      heading += (rng() - .5) * .55
      if (Math.hypot(u, v) > .97) heading = Math.atan2(-v, -u) + (rng() - .5)
      for (let t = 0; t < seg && travelled < length; t += stepPx, travelled += stepPx) {
        u += Math.cos(heading) * stepPx; v += Math.sin(heading) * stepPx
        const taper = 1 - travelled / length
        stamp(u, v, w * (.25 + .75 * taper) * (1 + .3 * Math.sin(ph + travelled * fq) * Math.sin(ph * 1.7 + travelled * fq * 2.3)), depth * (.5 + .5 * taper))
      }
      if (gen < 1 && rng() < .12) walk(u, v, heading + (rng() < .5 ? .8 : -.8), w * .55, (length - travelled) * .5, depth * .8, gen + 1)
    }
  }
  const count = 1 + Math.floor(rng() * 2.6) + (big ? 1 : 0) + extra
  for (let i = 0; i < count; i++) {
    // Start on a broken edge: cracks run in from fracture faces, not out of the parent's old surface.
    let v = Math.floor(rng() * n)
    for (let q = 0; q < n && shape.skin[v]; q++) v = (v + 1) % n
    const u0 = out[v * 2] * .97, v0 = out[v * 2 + 1] * .97
    // One crack in three follows the bedding (a parting plane); the others head inward.
    const along = rng() < .34
    const heading = along ? strataAngle + (Math.cos(strataAngle) * -u0 + Math.sin(strataAngle) * -v0 < 0 ? Math.PI : 0) : Math.atan2(-v0, -u0) + (rng() - .5) * 1.2
    walk(u0, v0, heading, .005 + rng() * .012, .25 + rng() * .6, .6 + .4 * rng(), 0)
  }
  return buf
}

/** Rows of work between yields of a job; each yield reports the pixels processed since the last one. */
const ROWS = 8
/** Pixels per band of the silhouette phases (coverage, distance sweeps): well under a millisecond each. */
const BAND_PIXELS = 1 << 14

/** Builds the light-independent field of a hard fragment at sprite radius `R` pixels, yielding work as it goes. */
export function* rockFieldJob(shape: RockShape, look: RockLook, seed: number, R: number, backend?: ImpactRockBackend): Generator<number, RockField> {
  const P = PARAMS[look.kind] ?? PARAMS.rock
  const side = Math.ceil(R * SPRITE_PAD * 2), k = side / (2 * SPRITE_PAD), c0 = side / 2, N = side * side
  const rng = mulberry32((seed ^ 0x51ed270b) >>> 0)
  // Silhouette coverage, then distances to the silhouette and, separately, to the parent's surface arc. Each phase
  // runs in bands of BAND rows and reports exactly N units over its bands, as the single steps it replaces did.
  const cov = new Float32Array(N), band = Math.max(1, Math.ceil(BAND_PIXELS / side))
  let done = 0, paid = 0
  const share = (rows: number, sweeps: number) => { done += rows; const owed = Math.round(N * done / (side * sweeps)) - paid; paid += owed; return owed }
  const table = coverageTable(shape.outline, side, k, c0)
  for (let y = 0; y < side; y += band) { coverageRows(table, cov, y, Math.min(side, y + band)); yield share(Math.min(band, side - y), 3) }
  // Outside pixels (coverage below one half) seed the silhouette distance; each band is seeded just before its sweep.
  const dAll = new Float32Array(N), spans = blankSpans(side)
  let count = 0
  for (let y = 0; y < side; y += band) {
    const y1 = Math.min(side, y + band)
    count += outsideSeeds(cov, side, dAll, spans, y, y1); chamferDown(dAll, side, spans, y, y1); yield share(y1 - y, 3)
  }
  for (let y = side; y > 0; y -= band) { chamferUp(dAll, side, spans, Math.max(0, y - band), y); yield share(Math.min(band, y), 3) }
  let dSkin: Float32Array | null = null
  const n = shape.outline.length / 2
  if (shape.skin.some(Boolean)) {
    // Skin flag per angle bin from the nearest outline vertex in bearing (two circular sweeps).
    const BINS = 720, bins = new Int16Array(BINS).fill(-1)
    for (let v = 0; v < n; v++) {
      const a = Math.atan2(shape.outline[v * 2 + 1], shape.outline[v * 2])
      bins[Math.min(BINS - 1, Math.floor((a + Math.PI) / (2 * Math.PI) * BINS))] = shape.skin[v]
    }
    let lastFlag = -1
    for (let pass = 0; pass < 2; pass++) for (let b = 0; b < BINS; b++) {
      if (bins[b] >= 0 && (pass === 0 || bins[b] !== 2)) lastFlag = bins[b] & 1
      else if (lastFlag >= 0 && bins[b] < 0) bins[b] = lastFlag | 2
    }
    // Only outside pixels touching the inside matter as seeds: the boundary separates every interior pixel. Seeds are
    // written straight into the distance buffer one band ahead of the forward sweep, which only reads rows above.
    const skin = dSkin = new Float32Array(N), all: Spans = fullSpans(side)
    const seedRows = (y0: number, y1: number) => { for (let y = y0; y < y1; y++) for (let x = 0; x < side; x++) {
      const i = y * side + x
      let seed = 0
      if (y > 0 && y < side - 1 && x > 0 && x < side - 1 && cov[i] < .5 &&
        !(cov[i - 1] < .5 && cov[i + 1] < .5 && cov[i - side] < .5 && cov[i + side] < .5)) {
        const a = Math.atan2(y + .5 - c0, x + .5 - c0)
        seed = bins[Math.min(BINS - 1, Math.floor((a + Math.PI) / (2 * Math.PI) * BINS))] & 1
      }
      skin[i] = seed ? 0 : 1e9
    } }
    done = 0; paid = 0
    for (let y = 0; y < side; y += band) {
      const y1 = Math.min(side, y + band)
      seedRows(y, y1); chamferDown(skin, side, all, y, y1); yield share(y1 - y, 2)
    }
    for (let y = side; y > 0; y -= band) { chamferUp(skin, side, all, Math.max(0, y - band), y); yield share(Math.min(band, y), 2) }
  }
  const crustDepth = .15 + .12 * rng()
  // Fracture planes as z = a·u + b·v + c; the lower envelope gives convex ridges between faces.
  const F = shape.facets, m = F.length
  const pa = new Float32Array(m), pb = new Float32Array(m), pc = new Float32Array(m)
  for (let i = 0; i < m; i++) {
    const nz = Math.max(.25, F[i].normal[2])
    pa[i] = -F[i].normal[0] / nz * P.zScale; pb[i] = -F[i].normal[1] / nz * P.zScale; pc[i] = F[i].offset / nz * P.zScale
  }
  const warp = layer(rng, 60, k), macro = layer(rng, 110, k), fine = layer(rng, 420, k), mottle = layer(rng, 170, k), grainL = layer(rng, 900, k), spots = layer(rng, 600, k)
  const strataAngle = rng() * Math.PI, sc = Math.cos(strataAngle), ss = Math.sin(strataAngle)
  const strataFreq = 7 + rng() * 6, strataOff = 20 + rng() * 60
  const bandHash = new Float32Array(Math.ceil(strataOff + strataFreq * 2) + 4)
  for (let i = 0; i < bandHash.length; i++) bandHash[i] = hash(i + seed * 131)
  const crk = cracks(shape, rng, side, k, c0, strataAngle, R > 60, P.vesicles ? 4 : 0)
  const salt = seed & 0xffff, pitCell = P.vesicles ? .03 : .05
  // Craters on the parent's surface.
  const craters: number[] = []
  if (dSkin) {
    const nc = 2 + Math.floor(rng() * 4)
    for (let i = 0; i < nc; i++) {
      let v = Math.floor(rng() * n)
      for (let q = 0; q < n && !shape.skin[v]; q++) v = (v + 1) % n
      const t = 1 - (.04 + rng() * crustDepth * .9)
      craters.push(shape.outline[v * 2] * t, shape.outline[v * 2 + 1] * t, .025 + rng() * .09, .4 + .6 * rng())
    }
  }
  const h = new Float32Array(N), idx = new Int32Array(count)
  const exposure = new Uint8Array(count), mineral = new Int8Array(count), crust = new Float32Array(count), strata = new Float32Array(count), pitBuf = new Float32Array(count)
  let j = 0
  const pass1 = (y0: number, y1: number) => { for (let y = y0; y < y1; y++) {
    for (let x = 0; x < side; x++) {
      const i = y * side + x
      if (cov[i] <= 0) continue
      idx[j] = i
      const u = (x + .5 - c0) / k, v = (y + .5 - c0) / k
      // Fracture crests wander: the planes are evaluated at a gently warped position.
      const d = dAll[i] / k, nm = sample(macro, u, v), nf = sample(fine, u, v)
      const wu = u + .115 * sample(warp, u, v) + .045 * nf
      const wv = v + .115 * sample(warp, v + 7.3, u - 2.1) + .065 * nm
      // Round ridges and carry roughness and mineral tone across the same
      // transition. Selecting a single winning face leaves straight colour
      // and specular discontinuities even where the relief is smooth.
      const blend = .046 + .019 * nm
      let env = Infinity, fresh = 0, tint = 0
      for (let p = 0; p < m; p++) {
        const z = pa[p] * wu + pb[p] * wv + pc[p]
        if (z >= env + blend) continue
        const cut = F[p].fracture ? 1 : 0
        if (z <= env - blend) {env = z; fresh = cut; tint = F[p].tone; continue}
        const w = .5 + .5 * (env - z) / blend
        env -= blend * w * w
        fresh += (cut - fresh) * w
        tint += (F[p].tone - tint) * w
      }
      env = env <= -.035 ? 0 : env >= .035 ? env : (env + .035) ** 2 / .14
      exposure[j] = Math.round(255 * fresh)
      mineral[j] = Math.round(127 * tint)
      // Rounded falloff toward the silhouette, chipped by fine noise; smooth-min softens the ridge crests.
      const cap = .015 + 1.7 * d * (1 + .35 * nf)
      const kk = .045, hh = Math.max(0, Math.min(1, .5 + .5 * (cap - env) / kk))
      let z = cap + (env - cap) * hh - kk * hh * (1 - hh)
      z += (P.macro * nm + P.fine * nf * (.62 + .38 * fresh)) * Math.min(1, d * 14)
      // Bedding: a band index along the strata axis, warped; each band erodes to its own level.
      const s = (u * sc + v * ss + .06 * nm) * strataFreq + strataOff, band = Math.max(0, Math.min(bandHash.length - 2, Math.floor(s))), f = s - band
      const bv = bandHash[band], bval = bv + (bandHash[band + 1] - bv) * smooth(.55, 1, f)
      strata[j] = bval
      // Ledges come and go along a bed instead of running as one continuous line.
      z += P.ledge * bval * (.55 + .45 * fresh) * smooth(-.3, .4, nm + .5 * nf)
      if (dSkin) crust[j] = 1 - smooth(crustDepth - .033, crustDepth + .033, dSkin[i] / k + .105 * nm + .045 * nf)
      for (let q = 0; q < craters.length; q += 4) {
        const r = Math.hypot(u - craters[q], v - craters[q + 1]) / craters[q + 2]
        if (r < 1) z -= craters[q + 2] * .35 * craters[q + 3] * (1 - r * r)
        else if (r < 1.45) z += craters[q + 2] * .1 * craters[q + 3] * (1 - Math.abs(r - 1.18) / .27)
      }
      // Vesicles in lava; sparse micro-pits on the old surface of everything else.
      const pit = P.vesicles ? pits(u, v, pitCell, .38, salt, k) : (dSkin && crust[j] > .5 ? pits(u, v, pitCell, .3, salt, k) : 0)
      if (pit) z -= pitCell * .35 * pit
      pitBuf[j] = pit
      z -= P.crackDepth * crk[i]
      h[i] = z * Math.min(1, cov[i] * 1.4)
      j++
    }
  } }
  const I = lin(look.interior), SL = lin(look.strataLight), SD = lin(look.strataDark)
  const S = lin(look.surface), A = lin(look.accent), SH = lin(look.shade)
  const ice = look.kind === 'ice', lava = look.kind === 'lava', metal = look.kind === 'metal'
  const etchOn = k > 30 ? 1 : 0
  const nx = new Float32Array(count), ny = new Float32Array(count), nz = new Float32Array(count)
  const ar = new Float32Array(count), ag = new Float32Array(count), ab = new Float32Array(count)
  const ao = new Float32Array(count), gloss = new Float32Array(count), heat = new Float32Array(count)
  // The kernel's view of this job: the same seeded numbers, packed once.
  let kernel: ImpactRockFieldArrays | undefined
  const native = impactRockKernelFor(side, backend)
  if (native) {
    const facets: number[] = []
    for (let p = 0; p < m; p++) facets.push(pa[p], pb[p], pc[p], F[p].fracture ? 1 : 0, F[p].tone)
    const L = (l: Layer) => [l.c, l.s, l.ox, l.oy, l.l0, l.l1, l.w, l.contrast]
    const params = native.impactRockFieldParams({side, k, c0, macro: P.macro, fine: P.fine, ledge: P.ledge, crackDepth: P.crackDepth,
      vesicles: !!P.vesicles, skin: !!dSkin, crustDepth, pitCell, salt, sc, ss, strataFreq, strataOff,
      layers: [warp, macro, fine, mottle, grainL, spots].map(L), strata: P.strata, grain: P.grain, crystals: P.crystals,
      albedo: P.albedo, skinSat: P.skinSat, crackTone: P.crackTone, gloss: P.gloss, ice, lava, metal, etch: !!etchOn,
      colours: [I, SL, SD, S, A, SH], facets, bands: bandHash, craters})
    kernel = {params, mips: mips(), cov, dAll, dSkin, crk, h, idx, exposure, mineral, crust, strata, pit: pitBuf,
      hb: dAll, hb2: dAll, out: [nx, ny, nz, ar, ag, ab, ao, gloss, heat]}
  }
  for (let y = 0; y < side; y += ROWS) {
    const y1 = Math.min(side, y + ROWS), next = kernel ? native!.impactRockPass1(kernel, y, y1, j) : -1
    if (next < 0) pass1(y, y1); else j = next
    yield side * ROWS
  }
  // Cavity occlusion from the height field's local means at two scales.
  // Two box blurs, each a row pass then a column pass, in bands that together report the former single step's N.
  const tmp = new Float32Array(N), hb = new Float32Array(N), hb2 = dAll
  done = 0; paid = 0
  for (const [r, out] of [[Math.max(1, Math.round(.045 * k)), hb], [Math.max(2, Math.round(.14 * k)), hb2]] as const) {
    for (let y = 0; y < side; y += band) { blurRows(h, side, r, tmp, y, Math.min(side, y + band)); yield share(Math.min(band, side - y), 4) }
    for (let x = 0; x < side; x += band) { blurColumns(tmp, side, r, out, x, Math.min(side, x + band)); yield share(Math.min(band, side - x), 4) }
  }
  if (kernel) { kernel.hb = hb; kernel.hb2 = hb2 }
  const pass2 = (j0: number, j1: number) => { for (let j = j0; j < j1; j++) {
    const i = idx[j], x = i % side, y = (i - x) / side
    const u = (x + .5 - c0) / k, v = (y + .5 - c0) / k
    const hl = x > 0 ? h[i - 1] : 0, hr = x < side - 1 ? h[i + 1] : 0, hu = y > 0 ? h[i - side] : 0, hd = y < side - 1 ? h[i + side] : 0
    let gx = -(hr - hl) * .5 * k, gy = -(hd - hu) * .5 * k
    const gl = Math.hypot(gx, gy)
    // Very steep rims would turn fully edge-on; keep a sliver of the face so the rim reads as rounded rock.
    if (gl > 4) { gx *= 4 / gl; gy *= 4 / gl }
    const il = 1 / Math.hypot(gx, gy, 1)
    nx[j] = gx * il; ny[j] = gy * il; nz[j] = il
    const cav = h[i] - hb[i], wide = h[i] - hb2[i], cr = crk[i]
    let occ = 1 + 7 * Math.min(0, cav) + 1.6 * Math.min(0, wide) + 2.5 * Math.max(0, cav)
    occ *= 1 - (ice ? .25 : .75) * cr
    ao[j] = Math.max(.18, Math.min(1.12, occ))
    const fr = exposure[j] / 255, nm = sample(mottle, u, v), ng = sample(grainL, u, v), sp = sample(spots, u, v)
    const cu = crust[j]
    // Fresh interior: strata, mottling, grains.
    const bval = strata[j], st = P.strata
    let r = I[0] * (1 - st) + (SD[0] + (SL[0] - SD[0]) * bval) * st
    let g = I[1] * (1 - st) + (SD[1] + (SL[1] - SD[1]) * bval) * st
    let b = I[2] * (1 - st) + (SD[2] + (SL[2] - SD[2]) * bval) * st
    let t = (1 + .32 * nm) * (1 + P.grain * ng) * (1 + .06 * mineral[j] / 127) * P.albedo
    if (P.crystals) {
      if (sp > .5) t *= 1 + P.crystals * smooth(.5, .7, sp)
      else if (sp < -.55) t *= 1 - .5 * P.crystals * smooth(-.55, -.75, sp)
    }
    if (pitBuf[j]) t *= 1 - .55 * pitBuf[j]
    r *= t; g *= t; b *= t
    if (cu > 0) {
      // The parent's weathered surface: its own colours in patches, darker regolith grain, a dark base seam.
      const patch = sample(mottle, u * 1.7 + 3, v * 1.7 - 2)
      let sr = S[0], sg = S[1], sb = S[2]
      if (patch > .2) { const w = smooth(.2, .5, patch) * .7; sr += (A[0] - sr) * w; sg += (A[1] - sg) * w; sb += (A[2] - sb) * w }
      else if (patch < -.2) { const w = smooth(-.2, -.5, patch) * .7; sr += (SH[0] - sr) * w; sg += (SH[1] - sg) * w; sb += (SH[2] - sb) * w }
      const wt = .74 * (1 + .14 * ng) * (1 + .1 * nm) * (P.albedo * .5 + .5), lum = .2126 * sr + .7152 * sg + .0722 * sb
      sr = lum + (sr - lum) * P.skinSat; sg = lum + (sg - lum) * P.skinSat; sb = lum + (sb - lum) * P.skinSat
      r += (sr * wt - r) * cu; g += (sg * wt - g) * cu; b += (sb * wt - b) * cu
      const seam = cu * (1 - cu) * 4
      r *= 1 - .55 * seam; g *= 1 - .55 * seam; b *= 1 - .55 * seam
    }
    if (ice) {
      // Internal fractures in ice scatter light: cracks read pale rather than dark.
      const lift = Math.min(1, cr * P.crackTone) * .6
      r += (.92 - r) * lift; g += (.96 - g) * lift; b += (1 - b) * lift
    } else {
      const darken = 1 - Math.min(.85, cr * P.crackTone * 2.4)
      r *= darken; g *= darken; b *= darken
    }
    if (metal && fr && etchOn) {
      // Etched lamellae on broken metal.
      const e1 = Math.abs(Math.sin((u * .8 + v * .6) * 70 + nm * 3)), e2 = Math.abs(Math.sin((u * -.5 + v * .87) * 64 + nm * 3))
      const etch = 1 - .12 * fr * smooth(.85, 1, Math.max(e1, e2))
      r *= etch; g *= etch; b *= etch
    }
    ar[j] = Math.min(1, r); ag[j] = Math.min(1, g); ab[j] = Math.min(1, b)
    // Gloss: fresh glassy faces shine, weathered skin and cracks do not.
    gloss[j] = P.gloss * (.35 + .65 * fr) * (1 - cu * .6) * (1 - Math.min(1, cr)) * (1 + .4 * ng)
    // Temperature: hottest in cracks, along the crust seam and in concavities of fresh faces.
    // Rubble cools unevenly. Break incandescent joints into pockets with
    // colder blocks between them instead of outlining every cut in orange.
    const patch = smooth(-.19,.28, nm + .66*ng + .39*sp + .27*(bval-.5))
    const vents = smooth(.04,.49, ng + .57*sp + .72*nm + .38*(bval-.5))
    let T = (.25 + .18*patch + .08*ng) * (1 - .86 * cu)
    T += (.09+.66*patch*patch)*cr
    // Short melt pockets in the broken rind. At cold joints a buried
    // temperature gradient alone cannot light the whole crust seam.
    if (cu > 0) T += (.02+.6*vents*vents)*cu*(1-cu)*4
    T += Math.max(0, -cav) * (3+5*patch)
    T += .13 * fr * smooth(.04, 0, (h[i] > 0 ? Math.min(.04, h[i]) : 0))
    // Lava stays hottest in its vesicles and cracks; its fresh faces start hotter than rock.
    if (lava) T += .12 + .08 * pitBuf[j]
    heat[j] = Math.max(0, Math.min(1, T))
  } }
  const chunk = Math.max(256, Math.ceil(count / side) * ROWS * 4)
  for (let j0 = 0; j0 < count; j0 += chunk) {
    const j1 = Math.min(count, j0 + chunk)
    if (!kernel || !native!.impactRockPass2(kernel, j0, j1)) pass2(j0, j1)
    yield chunk * 2
  }
  return {R, side, k, cov, h, idx, nx, ny, nz, ar, ag, ab, ao, gloss, heat, kind: look.kind}
}

/** Runs a job to completion. */
export function finish<T>(job: Generator<number, T>): T {
  for (;;) { const r = job.next(); if (r.done) return r.value }
}

export const rockField = (shape: RockShape, look: RockLook, seed: number, R: number, backend?: ImpactRockBackend) => finish(rockFieldJob(shape, look, seed, R, backend))

/** Lights the field from direction (lx, ly, lz) in the unit frame (normalised by the caller) into RGBA, yielding. */
export function* litJob(F: RockField, lx: number, ly: number, lz: number, out: Uint8ClampedArray = new Uint8ClampedArray(F.side * F.side * 4)): Generator<number, Uint8ClampedArray> {
  const P = PARAMS[F.kind] ?? PARAMS.rock
  const {side, k, h, idx, cov} = F
  const lh = Math.hypot(lx, ly), dx = lh > 1e-4 ? lx / lh : 0, dy = lh > 1e-4 ? ly / lh : 0
  // Height the light ray climbs per pixel travelled toward the light.
  const climb = lh > 1e-4 ? lz / lh / k : 0, march = lh > .06
  const hx = lx, hy = ly, hz = lz + 1, hn = 1 / Math.hypot(hx, hy, hz)
  const steps: number[] = []
  for (let t = 1.2; t < .75 * k && steps.length < 16; t *= 1.42) steps.push(t)
  const amb = P.ambient, sun = 1.9, wrap = P.wrap, metal = F.kind === 'metal'
  out.fill(0)
  const rows = (j0: number, j1: number) => { for (let j = j0; j < j1; j++) {
    const i = idx[j], x = i % side, y = (i - x) / side
    const nx = F.nx[j], ny = F.ny[j], nz = F.nz[j]
    const ndl = nx * lx + ny * ly + nz * lz
    let diff = wrap ? Math.max(0, (ndl + wrap) / (1 + wrap)) : Math.max(0, ndl)
    let sh = 1
    if (march && diff > 0) {
      const h0 = h[i] + .004
      let occ = 0
      for (let q = 0; q < steps.length; q++) {
        const t = steps[q], sx = (x + dx * t + .5) | 0, sy = (y + dy * t + .5) | 0
        if (sx < 0 || sy < 0 || sx >= side || sy >= side) break
        const above = h[sy * side + sx] - (h0 + climb * t)
        if (above > 0) { const o = above * k / (.6 + .18 * t); if (o > occ) occ = o }
      }
      sh = 1 - smooth(0, 1, occ)
      if (wrap) sh = .35 + .65 * sh
    }
    diff *= sh * P.diffuse
    let spec = 0
    const gl = F.gloss[j]
    if (gl > .002 && sh > 0) {
      let c = Math.max(0, (nx * hx + ny * hy + nz * hz) * hn)
      for (let s = P.shine; s > 1; s >>= 1) c *= c
      spec = gl * c * sh * sun * 2.2
    }
    const a = F.ao[j], skyN = .55 + .45 * nz
    const ar = F.ar[j], ag = F.ag[j], ab = F.ab[j]
    let r = ar * (amb[0] * a * skyN + sun * diff), g = ag * (amb[1] * a * skyN + sun * diff), b = ab * (amb[2] * a * skyN + sun * diff)
    if (metal) { r += spec * (.25 + ar); g += spec * (.25 + ag); b += spec * (.25 + ab) }
    else { r += spec; g += spec; b += spec * 1.03 }
    if (wrap) {
      // Ice: light scattered through thin edges tints the shadow side cold blue.
      const thin = Math.max(0, 1 - nz) * .5 + Math.max(0, -ndl) * .2
      r += ar * .03 * thin; g += ag * .07 * thin; b += ab * .12 * thin
    }
    const o = i * 4
    out[o] = tone(r); out[o + 1] = tone(g); out[o + 2] = tone(b); out[o + 3] = Math.round(cov[i] * 255)
  } }
  const chunk = Math.max(512, Math.ceil(idx.length / side) * ROWS * 4)
  for (let j0 = 0; j0 < idx.length; j0 += chunk) { rows(j0, Math.min(idx.length, j0 + chunk)); yield chunk * 2 }
  return out
}

export const litPixels = (F: RockField, lx: number, ly: number, lz: number, out?: Uint8ClampedArray) => finish(litJob(F, lx, ly, lz, out))

/** Emissive RGBA for additive drawing: colour by temperature, alpha = intensity · coverage. `level` 0 cool, 1 hot. */
export function heatPixels(F: RockField, colour: (t: number) => RGB, from: number, gain: number, out: Uint8ClampedArray = new Uint8ClampedArray(F.side * F.side * 4)) {
  const {idx, cov} = F
  out.fill(0)
  for (let j = 0; j < idx.length; j++) {
    const i = idx[j], T = F.heat[j]
    const w = smooth(from, 1, T)
    if (w <= .003) continue
    const c = colour(T), o = i * 4
    out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = Math.round(Math.min(1, w * gain) * cov[i] * 255)
  }
  return out
}
