// Procedural star systems (0.51, docs/guides/universe.md#恒星系). ILLUSTRATIVE: the distributions follow published
// statistics, but every system is invented by a seeded generator and describes no real star. Results carry
// `illustrative: true` and the list of models used, so a site can label them.
//
// Models:
//   masses        Kroupa 2001 (MNRAS 322, 231) broken power law, α = 0.3 / 1.3 / 2.3 at 0.01–0.08–0.5–150 M☉
//   multiplicity  Duchêne & Kraus 2013 (ARA&A 51, 269, Table 1): 22 % below 0.1 M☉, 26 % M, 44 % FGK, ≥50 % A,
//                 ≥60 % B, ≥80 % O; mass ratios flat in 0.1–1 and log-normal periods, log P(d) = 5.03 ± 2.28
//                 (Raghavan et al. 2010, ApJS 190, 1)
//   main sequence L(M): 0.23M^2.3, M^4, 1.4M^3.5, 32 000M (Duric 2004, "Advanced Astrophysics", eq. 1.3–1.6);
//                 R(M): 1.06M^0.945 below 1.66 M☉, 1.33M^0.555 above (Demircan & Kahraman 1991, Ap&SS 181, 313);
//                 T from L and R (Stefan–Boltzmann, nominal Sun); bolometric correction BC_V(T) of Torres 2010
//                 (AJ 140, 1158, Table 1)
//   planets       SAG13 (Kopparapu et al. 2018, ApJ 856, 122, §2): d²N/dlnR dlnP = Γ R^α P^β, P in years,
//                 Γ = 0.38, α = −0.19, β = 0.26 below 3.4 R⊕, Γ = 0.73, α = −1.18, β = 0.59 above, over
//                 10–640 d and 0.5–16 R⊕; long-period giants (640 d – 10 yr, 0.3–10 M_J) from Cumming et al. 2008
//                 (PASP 120, 531): dN ∝ M^−0.31 P^0.26 dlnM dlnP, 10.5 % over 2–2000 d; giant rate ∝ M★ (Johnson
//                 et al. 2010, PASP 122, 905); planet masses from radii by Chen & Kipping 2017 (ApJ 834, 17)
import {mulberry32} from '../core/random'
import {fnv1aWords} from '../core/hash'
import {temperatureBv} from './photometry'
import {AU_M, EARTH_RADIUS_M, JUPITER_EARTH_MASSES, JULIAN_YEAR_S, SUN_ABSOLUTE_BOLOMETRIC, SUN_GM, SUN_RADIUS_M, SUN_TEMPERATURE_K} from './units'

export type Random = () => number

/** A generator seeded by a list of integers (a galaxy seed and a cell index, say). */
export function seededRandom(...words: number[]): Random {return mulberry32(fnv1aWords(words.map(w => w | 0)))}

/** Kroupa 2001 segments: [lower mass, upper mass, α] in M☉. */
export const KROUPA_2001 = /* @__PURE__ */ Object.freeze([[.01, .08, .3], [.08, .5, 1.3], [.5, 150, 2.3]] as const)

interface Segment {lo: number; hi: number; alpha: number; k: number; weight: number}
function imfSegments(minMass: number, maxMass: number): Segment[] {
  const out: Segment[] = []
  let k = 1
  // Continuity: k_i·m^−α_i = k_{i+1}·m^−α_{i+1} at each break.
  for (let i = 0; i < KROUPA_2001.length; i++) {
    const [lo, hi, alpha] = KROUPA_2001[i]
    if (i > 0) {const [, , previous] = KROUPA_2001[i - 1]; k *= lo ** (alpha - previous)}
    const a = Math.max(lo, minMass), b = Math.min(hi, maxMass)
    if (b <= a) continue
    const p = 1 - alpha
    const weight = k * (Math.abs(p) < 1e-12 ? Math.log(b / a) : (b ** p - a ** p) / p)
    out.push({lo: a, hi: b, alpha, k, weight})
  }
  return out
}

/** A sampler of stellar masses (M☉) from the Kroupa IMF between `minMass` and `maxMass` (default 0.08–150: stars only). */
export function kroupaSampler(minMass = .08, maxMass = 150): (random: Random) => number {
  const segments = imfSegments(minMass, maxMass)
  const total = segments.reduce((s, x) => s + x.weight, 0)
  return random => {
    let u = random() * total
    for (const s of segments) {
      if (u > s.weight && s !== segments[segments.length - 1]) {u -= s.weight; continue}
      const v = Math.min(1, u / s.weight), p = 1 - s.alpha
      return Math.abs(p) < 1e-12 ? s.lo * (s.hi / s.lo) ** v : (s.lo ** p + v * (s.hi ** p - s.lo ** p)) ** (1 / p)
    }
    return segments[segments.length - 1].hi
  }
}

/** Mean stellar mass of the IMF between the limits (M☉), by integration of each segment. */
export function imfMeanMass(minMass = .08, maxMass = 150): number {
  const segments = imfSegments(minMass, maxMass)
  let count = 0, mass = 0
  for (const s of segments) {
    count += s.weight
    const q = 2 - s.alpha
    mass += s.k * (Math.abs(q) < 1e-12 ? Math.log(s.hi / s.lo) : (s.hi ** q - s.lo ** q) / q)
  }
  return mass / count
}

/**
 * Bolometric correction BC_V of an effective temperature (Torres 2010, Table 1, a fit to Flower 1996 with its
 * zero point; defined with M_bol,⊙ = 4.73).
 */
export function bolometricCorrection(temperatureK: number): number {
  const x = Math.log10(temperatureK)
  const c = x < 3.7 ? [-.190537291496456e5, .155144866764412e5, -.421278819301717e4, .381476328422343e3]
    : x < 3.9 ? [-.370510203809015e5, .385672629965804e5, -.150651486316025e5, .261724637119416e4, -.170623810323864e3]
      : [-.118115450538963e6, .137145973583929e6, -.636233812100225e5, .147412923562646e5, -.170587278406872e4, .788731721804990e2]
  let bc = 0
  for (let i = c.length - 1; i >= 0; i--) bc = bc * x + c[i]
  return bc
}

export interface MainSequenceStar {
  readonly massSun: number
  readonly luminositySun: number
  readonly radiusSun: number
  readonly temperatureK: number
  /** B−V from the temperature (inverse of Ballesteros 2012). */
  readonly bv: number
  readonly absoluteMagnitudeV: number
  /** Main-sequence lifetime, years: 10¹⁰·M/L (the Sun's burning time scaled by fuel over rate). */
  readonly lifetimeYr: number
}

/** Zero-age-like main-sequence properties of a star of `massSun` (illustrative relations, see the module notes). */
export function mainSequence(massSun: number): MainSequenceStar {
  const m = massSun
  const luminositySun = m < .43 ? .23 * m ** 2.3 : m < 2 ? m ** 4 : m < 55 ? 1.4 * m ** 3.5 : 32_000 * m
  const radiusSun = m < 1.66 ? 1.06 * m ** .945 : 1.33 * m ** .555
  const temperatureK = SUN_TEMPERATURE_K * (luminositySun / (radiusSun * radiusSun)) ** .25
  const mbol = SUN_ABSOLUTE_BOLOMETRIC - 2.5 * Math.log10(luminositySun)
  return {massSun, luminositySun, radiusSun, temperatureK, bv: temperatureBv(temperatureK),
    absoluteMagnitudeV: mbol - bolometricCorrection(temperatureK), lifetimeYr: 1e10 * m / luminositySun}
}

/** Multiplicity frequency at a primary mass (Duchêne & Kraus 2013, interpolated in log mass between their bins). */
export function multiplicityFraction(massSun: number): number {
  const points: [number, number][] = [[.05, .22], [.3, .26], [1, .44], [3, .5], [12, .6], [30, .8]]
  const x = Math.log(massSun)
  if (massSun <= points[0][0]) return points[0][1]
  for (let i = 1; i < points.length; i++) if (massSun <= points[i][0]) {
    const [m0, f0] = points[i - 1], [m1, f1] = points[i]
    return f0 + (f1 - f0) * (x - Math.log(m0)) / (Math.log(m1) - Math.log(m0))
  }
  return points[points.length - 1][1]
}

export type PlanetClass = 'rocky' | 'super-earth' | 'sub-neptune' | 'neptune' | 'giant'

export interface ProceduralPlanet {
  readonly periodDays: number
  readonly semiMajorAxisAu: number
  readonly radiusEarth: number
  readonly massEarth: number
  readonly class: PlanetClass
  /** Equilibrium temperature with Bond albedo 0.3 and full redistribution, K. */
  readonly equilibriumK: number
  /** Eccentricity: Rayleigh with σ = 0.02 for compact systems (illustrative). */
  readonly eccentricity: number
}

export interface ProceduralStar extends MainSequenceStar {
  /** For a companion: orbital period around the primary, days. */
  readonly periodDays?: number
}

export interface ProceduralSystem {
  readonly illustrative: true
  readonly models: readonly string[]
  readonly seed: number
  readonly stars: readonly ProceduralStar[]
  /** Planets of the primary, by period. */
  readonly planets: readonly ProceduralPlanet[]
}

export const SYSTEM_MODELS = /* @__PURE__ */ Object.freeze(['Kroupa 2001 IMF', 'Duchêne & Kraus 2013 multiplicity', 'Raghavan et al. 2010 companion periods',
  'Duric 2004 L(M)', 'Demircan & Kahraman 1991 R(M)', 'Torres 2010 BC_V', 'SAG13 (Kopparapu et al. 2018) occurrence',
  'Cumming et al. 2008 long-period giants', 'Johnson et al. 2010 giant rate ∝ M★', 'Chen & Kipping 2017 mass–radius'])

/** Chen & Kipping 2017 mean relation: planet mass (M⊕) of a radius (R⊕); radii above the Neptunian branch get none (undefined). */
export function planetMassFromRadius(radiusEarth: number): number | undefined {
  if (radiusEarth <= 1.008 * 2.04 ** .279) return (radiusEarth / 1.008) ** (1 / .279)
  const m = (radiusEarth / .808) ** (1 / .589)
  return m <= .414 * JUPITER_EARTH_MASSES ? m : undefined
}

/** Radius (R⊕) of a planet mass (M⊕) by the same relation, Jovian branch R ∝ M^−0.044 from 0.414 M_J. */
export function planetRadiusFromMass(massEarth: number): number {
  if (massEarth <= 2.04) return 1.008 * massEarth ** .279
  const top = .414 * JUPITER_EARTH_MASSES
  if (massEarth <= top) return .808 * massEarth ** .589
  return .808 * top ** .589 * (massEarth / top) ** -.044
}

const SAG13 = [{rLo: .5, rHi: 3.4, gamma: .38, alpha: -.19, beta: .26}, {rLo: 3.4, rHi: 16, gamma: .73, alpha: -1.18, beta: .59}] as const
const SAG13_P = [10 / 365.25, 640 / 365.25] as const
const powerIntegral = (lo: number, hi: number, k: number) => Math.abs(k) < 1e-12 ? Math.log(hi / lo) : (hi ** k - lo ** k) / k
/** Sample x in [lo, hi] with density ∝ x^k d ln x. */
const powerSample = (lo: number, hi: number, k: number, u: number) => Math.abs(k) < 1e-12 ? lo * (hi / lo) ** u : (lo ** k + u * (hi ** k - lo ** k)) ** (1 / k)

/** Expected SAG13 planets per star over the fit range: [small (< 3.4 R⊕), large]. */
export function sag13ExpectedPlanets(): [number, number] {
  return SAG13.map(s => s.gamma * powerIntegral(s.rLo, s.rHi, s.alpha) * powerIntegral(SAG13_P[0], SAG13_P[1], s.beta)) as [number, number]
}

// Cumming 2008: 10.5 % of FGK stars have a 0.3–10 M_J planet at 2–2000 d; dN = C M^−0.31 P^0.26 dlnM dlnP.
const CUMMING_C = .105 / (powerIntegral(.3, 10, -.31) * powerIntegral(2, 2000, .26))
/** Expected Cumming 2008 giants per FGK star between `fromDays` and `toDays` (0.3–10 M_J). */
export function cummingExpectedGiants(fromDays: number, toDays: number): number {
  return CUMMING_C * powerIntegral(.3, 10, -.31) * powerIntegral(fromDays, toDays, .26)
}

function poisson(mean: number, random: Random): number {
  // Knuth's product method; the means here are small (< 10).
  const limit = Math.exp(-mean)
  let k = 0, p = random()
  while (p > limit) {k++; p *= random()}
  return k
}

const classOf = (r: number, m: number): PlanetClass => m > 50 || r > 8 ? 'giant' : r > 4 ? 'neptune' : r > 1.75 ? 'sub-neptune' : r > 1.25 ? 'super-earth' : 'rocky'

/** Planets of one star of `star` (main-sequence), illustrative. Stars above 3 M☉ get none (no occurrence data used here). */
export function samplePlanets(star: MainSequenceStar, random: Random): ProceduralPlanet[] {
  if (star.massSun > 3 || star.massSun < .08) return []
  const giantScale = Math.min(2, star.massSun) // Johnson et al. 2010: rate ∝ M★ (solar metallicity)
  const drafts: {periodDays: number; radiusEarth: number; massEarth: number}[] = []
  SAG13.forEach((s, i) => {
    const mean = s.gamma * powerIntegral(s.rLo, s.rHi, s.alpha) * powerIntegral(SAG13_P[0], SAG13_P[1], s.beta) * (i ? giantScale : 1)
    for (let n = poisson(mean, random); n > 0; n--) {
      const periodDays = powerSample(SAG13_P[0], SAG13_P[1], s.beta, random()) * 365.25
      const radiusEarth = powerSample(s.rLo, s.rHi, s.alpha, random())
      // Radii past the Neptunian branch: a giant of 0.3–10 M_J, log-uniform (illustrative).
      const massEarth = planetMassFromRadius(radiusEarth) ?? .3 * JUPITER_EARTH_MASSES * (10 / .3) ** random()
      drafts.push({periodDays, radiusEarth, massEarth})
    }
  })
  for (let n = poisson(cummingExpectedGiants(640, 3652.5) * giantScale, random); n > 0; n--) {
    const periodDays = powerSample(640, 3652.5, .26, random())
    const massEarth = powerSample(.3, 10, -.31, random()) * JUPITER_EARTH_MASSES
    drafts.push({periodDays, radiusEarth: planetRadiusFromMass(massEarth), massEarth})
  }
  drafts.sort((a, b) => a.periodDays - b.periodDays)
  // Fabrycky et al. 2014 (ApJ 790, 146): adjacent Kepler pairs rarely sit closer than a period ratio of 1.2.
  const kept: typeof drafts = []
  for (const p of drafts) if (!kept.length || p.periodDays / kept[kept.length - 1].periodDays >= 1.2) kept.push(p)
  const gm = SUN_GM * star.massSun
  return kept.map(p => {
    const t = p.periodDays * 86_400
    const a = Math.cbrt(gm * t * t / (4 * Math.PI * Math.PI))
    const equilibriumK = star.temperatureK * Math.sqrt(star.radiusSun * SUN_RADIUS_M / (2 * a)) * .7 ** .25
    // Rayleigh eccentricity, σ = 0.02 (an illustrative choice for compact systems), capped below 0.5.
    const eccentricity = Math.min(.5, .02 * Math.sqrt(-2 * Math.log(1 - random())))
    return {periodDays: p.periodDays, semiMajorAxisAu: a / AU_M, radiusEarth: p.radiusEarth, massEarth: p.massEarth,
      class: classOf(p.radiusEarth, p.massEarth), equilibriumK, eccentricity}
  })
}

export interface SystemOptions {
  /** Primary mass, M☉ (default from the IMF). */
  readonly massSun?: number
  /** Skip planets (default false). */
  readonly noPlanets?: boolean
}

/** One star system from a seed: the same seed gives the same system on every platform. */
export function generateStarSystem(seed: number, options: SystemOptions = {}): ProceduralSystem {
  const random = mulberry32(seed)
  const sample = kroupaSampler()
  const primaryMass = options.massSun ?? sample(random)
  const stars: ProceduralStar[] = [mainSequence(primaryMass)]
  if (random() < multiplicityFraction(primaryMass)) {
    const q = .1 + .9 * random()
    // Box–Muller normal for log P.
    const g = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
    const periodDays = 10 ** (5.03 + 2.28 * g)
    stars.push({...mainSequence(Math.max(.08, q * primaryMass)), periodDays})
  }
  // A close companion (inside 10 au, where planets of the primary would not stay) removes them in this sketch.
  const companion = stars[1]
  const closeBinary = companion?.periodDays !== undefined && Math.cbrt(SUN_GM * (primaryMass + companion.massSun) * (companion.periodDays * 86_400) ** 2 / (4 * Math.PI ** 2)) < 10 * AU_M
  const planets = options.noPlanets || closeBinary ? [] : samplePlanets(stars[0], random)
  return {illustrative: true, models: SYSTEM_MODELS, seed, stars, planets}
}

/** Radius of a procedural planet in metres. */
export const planetRadiusM = (planet: ProceduralPlanet) => planet.radiusEarth * EARTH_RADIUS_M
/** Orbital period in seconds. */
export const planetPeriodS = (planet: ProceduralPlanet) => planet.periodDays * 86_400
/** Julian years of a period in days. */
export const daysToYears = (days: number) => days * 86_400 / JULIAN_YEAR_S
