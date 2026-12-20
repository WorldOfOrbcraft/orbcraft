// A procedural disc galaxy (0.51, docs/guides/universe.md#银河). ILLUSTRATIVE: the shape uses Milky Way scale
// lengths, but arms, particle colours and every sampled star are invented by a seeded generator. Two uses:
//
//   far view     `sampleGalaxy`: N particles, each standing for an equal share of the galaxy's light, for a view
//                from kiloparsecs to megaparsecs.
//   local field  `sampleStarfield`: individual stars in cells around a point, at the model's density, each with a
//                system seed that `generateStarSystem` expands into the same star and its planets.
//
// Shape (galactocentric parsecs): thin disc h_R = 2.6 kpc, h_z = 300 pc and thick disc h_R = 2.0 kpc, h_z = 900 pc
// (Bland-Hawthorn & Gerhard 2016, ARA&A 54, 529, §5); a flattened Hernquist (1990, ApJ 356, 359) bulge of scale
// 700 pc, axis ratio 0.5 (illustrative); four logarithmic arms of pitch 12° (Vallée 2017, Astrophys. Space Sci. 362,
// 79: mean pitch ≈ 12–13°, four arms). Stars per pc³ are scaled to 0.1 at the Sun (Reid, Gizis & Hawley 2002, AJ
// 124, 2721: about 0.1 main-sequence stars pc⁻³ within 20 pc). Outputs are in heliocentric ICRS parsecs, the frame
// of a host catalogue (`catalog.ts`), so a real catalogue and the procedural field share one frame.
import {emptyCatalog, STAR_COLOUR_KNOWN, STAR_DISTANCE_KNOWN, type StarCatalog} from './catalog'
import {galacticToGalactocentric, galacticToIcrs, galactocentricToGalactic, icrsToGalactic, SUN_GALACTOCENTRIC_PC} from './frames'
import {seededRandom, generateStarSystem, type Random} from './systems'
import {apparentMagnitude} from './photometry'
import {PARSEC_M} from './units'

export interface GalaxyModel {
  readonly thinScaleLengthPc: number
  readonly thinScaleHeightPc: number
  readonly thickScaleLengthPc: number
  readonly thickScaleHeightPc: number
  /** Thick-disc density relative to the thin disc in the plane at the Sun. */
  readonly thickLocalRatio: number
  readonly bulgeScalePc: number
  readonly bulgeAxisRatio: number
  /** Light shares of the components (thin, thick, bulge), summing to 1. */
  readonly lightShares: readonly [number, number, number]
  readonly armCount: number
  readonly armPitchDeg: number
  /** Gaussian half-width of an arm across it, pc. */
  readonly armWidthPc: number
  /** Arm density contrast: the thin disc is (1 + contrast) times denser on an arm's ridge. */
  readonly armContrast: number
  /** Arm phase: the angle of the first arm at the Sun's radius, radians. */
  readonly armPhase: number
  /** Disc truncation radius, pc. */
  readonly radiusPc: number
  /** Stars per pc³ at the Sun. */
  readonly localDensity: number
  /** Total absolute V magnitude (illustrative; Milky Way estimates span about −20.5 to −21.5). */
  readonly absoluteMagnitudeV: number
}

/** The illustrative Milky-Way-like model (see the module notes for each source). */
export const MILKY_WAY_LIKE: GalaxyModel = /* @__PURE__ */ Object.freeze({
  thinScaleLengthPc: 2600, thinScaleHeightPc: 300, thickScaleLengthPc: 2000, thickScaleHeightPc: 900, thickLocalRatio: .04,
  bulgeScalePc: 700, bulgeAxisRatio: .5, lightShares: [.7, .08, .22] as const,
  armCount: 4, armPitchDeg: 12, armWidthPc: 400, armContrast: 1.5, armPhase: .3, radiusPc: 25_000,
  localDensity: .1, absoluteMagnitudeV: -21,
})

/** Arm ridge proximity in [0, 1] at galactocentric (x, y): 1 on a ridge. */
export function armStrength(model: GalaxyModel, x: number, y: number): number {
  const R = Math.hypot(x, y)
  if (R < 1) return 0
  const tanP = Math.tan(model.armPitchDeg * Math.PI / 180), sinP = Math.sin(model.armPitchDeg * Math.PI / 180)
  const theta = Math.atan2(y, x)
  const R0 = -SUN_GALACTOCENTRIC_PC[0]
  // Arm i: θ = phase + 2πi/n + ln(R/R₀)/tan p. Distance across the arm ≈ R·Δθ·sin p.
  const spacing = 2 * Math.PI / model.armCount
  let d = theta - model.armPhase - Math.log(R / R0) / tanP
  d = ((d % spacing) + spacing) % spacing
  if (d > spacing / 2) d -= spacing
  const across = R * d * sinP
  return Math.exp(-.5 * (across / model.armWidthPc) ** 2)
}

function rawDensity(model: GalaxyModel, x: number, y: number, z: number) {
  const R = Math.hypot(x, y)
  if (R > model.radiusPc) return 0
  const thin = Math.exp(-R / model.thinScaleLengthPc - Math.abs(z) / model.thinScaleHeightPc) * (1 + model.armContrast * armStrength(model, x, y))
  const R0 = -SUN_GALACTOCENTRIC_PC[0]
  const thick = model.thickLocalRatio * Math.exp(R0 / model.thinScaleLengthPc - R0 / model.thickScaleLengthPc)
    * Math.exp(-R / model.thickScaleLengthPc - Math.abs(z) / model.thickScaleHeightPc)
  const a = model.bulgeScalePc, m = Math.hypot(R, z / model.bulgeAxisRatio)
  // Hernquist ρ ∝ 1/((m/a)(1 + m/a)³), normalised to its light share against the thin disc's.
  const bulge = bulgeNorm(model) / (Math.max(m, 1) / a * (1 + m / a) ** 3)
  return thin + thick + bulge
}

const norms = new WeakMap<GalaxyModel, {bulge: number; local: number}>()
function bulgeNorm(model: GalaxyModel) {return normsOf(model).bulge}
function normsOf(model: GalaxyModel) {
  let n = norms.get(model)
  if (n) return n
  // Thin-disc light (no arms): 2π·2h_R²·2h_z·ρ₀ with ρ₀ = 1. Hernquist mass for ρ₀ = 1: 2π a³ q.
  const thinMass = 2 * Math.PI * model.thinScaleLengthPc ** 2 * 2 * model.thinScaleHeightPc
  const bulgeUnit = 2 * Math.PI * model.bulgeScalePc ** 3 * model.bulgeAxisRatio
  const [thinShare, , bulgeShare] = model.lightShares
  n = {bulge: bulgeShare / thinShare * thinMass / bulgeUnit, local: 1}
  norms.set(model, n)
  const sun = SUN_GALACTOCENTRIC_PC
  n.local = model.localDensity / rawDensity(model, sun[0], sun[1], sun[2])
  return n
}

/** Stars per pc³ at a galactocentric point (pc). */
export function galaxyDensity(model: GalaxyModel, x: number, y: number, z: number): number {
  return rawDensity(model, x, y, z) * normsOf(model).local
}

/** A gamma(2, h) radius (an exponential disc's surface density times R) and a Laplace height. */
function sampleDisc(random: Random, scaleLength: number, scaleHeight: number, limit: number) {
  for (;;) {
    const R = -scaleLength * Math.log((1 - random()) * (1 - random()))
    if (R > limit) continue
    const theta = 2 * Math.PI * random()
    const z = scaleHeight * Math.log(1 - random()) * (random() < .5 ? -1 : 1)
    return [R * Math.cos(theta), R * Math.sin(theta), z]
  }
}

export interface GalaxyParticles {
  readonly illustrative: true
  readonly count: number
  /** Heliocentric ICRS parsecs, interleaved xyz (float64). */
  readonly positionsPc: Float64Array
  /** Absolute V magnitude of each particle's share of the light. */
  readonly absoluteMagnitude: Float32Array
  /** B−V of each particle (old populations red, arm populations blue; illustrative). */
  readonly bv: Float32Array
  /** Component: 0 thin disc, 1 thick disc, 2 bulge. */
  readonly component: Uint8Array
}

/** `count` particles of the galaxy's light (far view), from `seed`. */
export function sampleGalaxy(model: GalaxyModel, seed: number, count: number): GalaxyParticles {
  const random = seededRandom(seed, 0x6a1a)
  const positionsPc = new Float64Array(count * 3), absoluteMagnitude = new Float32Array(count), bv = new Float32Array(count), component = new Uint8Array(count)
  const share = model.absoluteMagnitudeV + 2.5 * Math.log10(count)
  const [thin, thick] = model.lightShares
  const p = new Float64Array(3), g = new Float64Array(3)
  for (let i = 0; i < count; i++) {
    const u = random()
    let c: number, x: number, y: number, z: number
    if (u < thin) {
      c = 0
      // Arms by rejection against the ridge contrast.
      for (;;) {
        [x, y, z] = sampleDisc(random, model.thinScaleLengthPc, model.thinScaleHeightPc, model.radiusPc)
        if (random() * (1 + model.armContrast) <= 1 + model.armContrast * armStrength(model, x, y)) break
      }
    } else if (u < thin + thick) {
      c = 1;
      [x, y, z] = sampleDisc(random, model.thickScaleLengthPc, model.thickScaleHeightPc, model.radiusPc)
    } else {
      c = 2
      // Hernquist: M(<m) ∝ m²/(m + a)², inverted.
      const s = Math.sqrt(random()), m = Math.min(model.radiusPc, model.bulgeScalePc * s / (1 - s))
      const cz = 2 * random() - 1, phi = 2 * Math.PI * random(), sz = Math.sqrt(1 - cz * cz)
      x = m * sz * Math.cos(phi); y = m * sz * Math.sin(phi); z = m * cz * model.bulgeAxisRatio
    }
    p[0] = x; p[1] = y; p[2] = z
    galacticToIcrs(galactocentricToGalactic(p, g), g)
    positionsPc[i * 3] = g[0]; positionsPc[i * 3 + 1] = g[1]; positionsPc[i * 3 + 2] = g[2]
    const young = c === 0 ? armStrength(model, x, y) : 0
    bv[i] = c === 2 ? .95 + .1 * random() : c === 1 ? .8 + .1 * random() : .75 - .6 * young + .1 * random()
    // Young arm light is brighter per particle: spread ±0.75 mag, keeping the mean light (illustrative).
    absoluteMagnitude[i] = share + (c === 0 ? .4 - 1.2 * young : 0) + .2 * (random() - .5)
    component[i] = c
  }
  return {illustrative: true, count, positionsPc, absoluteMagnitude, bv, component}
}

export interface StarfieldOptions {
  /** Cell edge, pc (default 10). */
  readonly cellPc?: number
  /** Radius around the centre to fill, pc. */
  readonly radiusPc: number
  /** Skip stars nearer than this to the Sun, pc, where a real catalogue is complete (default 0). */
  readonly excludeWithinPc?: number
  /** Keep only stars brighter than this apparent magnitude seen from `observer` (default all). */
  readonly magnitudeLimit?: number
  /** Observer for `magnitudeLimit`, heliocentric ICRS pc (default the centre). */
  readonly observer?: ArrayLike<number>
  /** Stop after this many stars (default 1 000 000). */
  readonly maxStars?: number
}

export interface StarfieldStar {
  /** Heliocentric ICRS parsecs. */
  readonly position: Float64Array
  /** Seed of `generateStarSystem` for this star's system. */
  readonly systemSeed: number
}

/** The integer cell of a galactocentric position (pc). */
const cellOf = (v: number, size: number) => Math.floor(v / size)

/**
 * Procedural stars in cubic cells around `centre` (heliocentric ICRS pc). Each cell's stars depend only on the seed
 * and the cell index, so a camera that comes back sees the same stars. Returns a `StarCatalog` of kind
 * 'procedural' (ids are the system seeds) for the star renderer.
 */
export function sampleStarfield(model: GalaxyModel, seed: number, centre: ArrayLike<number>, options: StarfieldOptions): StarCatalog {
  const cell = options.cellPc ?? 10, radius = options.radiusPc, max = options.maxStars ?? 1_000_000
  const observer = options.observer ?? centre, exclude = options.excludeWithinPc ?? 0
  // Cells are laid in the galactocentric frame (fixed to the galaxy, not to the observer).
  const gc = galactocentricOfIcrs(centre)
  const lo = [0, 1, 2].map(k => cellOf(gc[k] - radius, cell)), hi = [0, 1, 2].map(k => cellOf(gc[k] + radius, cell))
  type S = {x: number; y: number; z: number; M: number; bv: number; seed: number; v: number}
  const out: S[] = []
  const local = new Float64Array(3), helio = new Float64Array(3)
  outer: for (let ix = lo[0]; ix <= hi[0]; ix++) for (let iy = lo[1]; iy <= hi[1]; iy++) for (let iz = lo[2]; iz <= hi[2]; iz++) {
    const cx = (ix + .5) * cell, cy = (iy + .5) * cell, cz = (iz + .5) * cell
    if (Math.hypot(cx - gc[0], cy - gc[1], cz - gc[2]) > radius + cell * .87) continue
    const random = seededRandom(seed, ix, iy, iz)
    const expected = galaxyDensity(model, cx, cy, cz) * cell ** 3
    // Poisson count by inversion (means up to a few hundred; the product method underflows past ~700).
    let n = 0, p = Math.exp(-Math.min(expected, 700)), sum = p
    const u = random()
    while (u > sum && n < 10 * expected + 50) {n++; p *= expected / n; sum += p}
    for (let k = 0; k < n; k++) {
      local[0] = (ix + random()) * cell; local[1] = (iy + random()) * cell; local[2] = (iz + random()) * cell
      const systemSeed = (random() * 4294967296) >>> 0
      if (Math.hypot(local[0] - gc[0], local[1] - gc[1], local[2] - gc[2]) > radius) continue
      galacticToIcrs(galactocentricToGalactic(local, helio), helio)
      const distanceSun = Math.hypot(helio[0], helio[1], helio[2])
      if (distanceSun < exclude) continue
      const star = generateStarSystem(systemSeed, {noPlanets: true}).stars[0]
      const d = Math.hypot(helio[0] - observer[0], helio[1] - observer[1], helio[2] - observer[2])
      const v = apparentMagnitude(star.absoluteMagnitudeV, d * PARSEC_M)
      if (options.magnitudeLimit !== undefined && v > options.magnitudeLimit) continue
      out.push({x: helio[0], y: helio[1], z: helio[2], M: star.absoluteMagnitudeV, bv: star.bv, seed: systemSeed, v})
      if (out.length >= max) break outer
    }
  }
  out.sort((a, b) => a.v - b.v)
  const catalog = emptyCatalog(out.length, 'procedural', 'orbcraft procedural starfield (illustrative)')
  out.forEach((s, i) => {
    catalog.ids[i] = BigInt(s.seed)
    catalog.positionsPc[i * 3] = s.x; catalog.positionsPc[i * 3 + 1] = s.y; catalog.positionsPc[i * 3 + 2] = s.z
    catalog.absoluteMagnitude[i] = s.M
    catalog.magnitude[i] = apparentMagnitude(s.M, Math.max(Math.hypot(s.x, s.y, s.z), 1e-6) * PARSEC_M)
    catalog.bv[i] = s.bv
    catalog.flags[i] = STAR_DISTANCE_KNOWN | STAR_COLOUR_KNOWN
  })
  return catalog
}

/** Heliocentric ICRS pc → galactocentric pc. */
export function galactocentricOfIcrs(icrs: ArrayLike<number>, out = new Float64Array(3)) {
  return galacticToGalactocentric(icrsToGalactic(icrs, out), out)
}
