// Orbit-averaged gravitational-wave radiation reaction of a massive binary on a Keplerian ellipse (Peters 1964),
// binary64, SI units. Point masses, leading (quadrupole) order, no spin, tides, third bodies or gas.
//
// References (primary):
//  - P. C. Peters & J. Mathews, Phys. Rev. 131, 435 (1963): orbit-averaged power P(a, e) and dL/dt.
//  - P. C. Peters, Phys. Rev. 136, B1224 (1964): da/dt, de/dt, the invariant a(e) (eq. 5.11), merger-time integral
//    (eq. 5.10) and its e -> 1 limit T ~ (768/425) T_c (1 - e^2)^(7/2) (eq. 5.14), circular T_c = 5 c^5 a^4 / (256 G^3 m1 m2 M).
//  - Cutler, Kennefick & Poisson, Phys. Rev. D 50, 3816 (1994): Schwarzschild test-mass separatrix p = (6 + 2e) GM/c^2,
//    used here as the default hard cutoff (conservative for comparable masses: see docs/relativity/binary.md).
//  - Blanchet, Living Rev. Relativ. 17, 2 (2014): PN corrections that the quadrupole formula leaves out (validity scale).
//
// Coordinates and units: metres, kilograms, seconds, joules; eccentricity dimensionless in [0, 1).
// Inputs are never mutated. Optimisations (precomputed constants, (1-e)(1+e), integer powers, FSAL) do not change the
// mathematics; they agree with a naive Math.pow evaluation to a few ulp (checked in tests/unit/relativity-binary.test.ts).

import {GRAVITATIONAL_CONSTANT as GRAVITATIONAL_CONSTANT_SI, SPEED_OF_LIGHT_MS as SPEED_OF_LIGHT_SI} from '../../core/physicalConstants'
export {GRAVITATIONAL_CONSTANT_SI, SPEED_OF_LIGHT_SI}

export interface BinaryConstants { readonly G?: number; readonly c?: number }
export interface BinaryMasses extends BinaryConstants { readonly m1Kg: number; readonly m2Kg: number }
export interface BinaryOrbit extends BinaryMasses { readonly semiMajorAxisM: number; readonly eccentricity: number }

export interface BinaryRates {
  /** Orbit-averaged da/dt, m/s (negative). */
  readonly dadt: number
  /** Orbit-averaged de/dt, 1/s (negative for e > 0). */
  readonly dedt: number
  /** Orbit-averaged radiated power, W (positive); equals -d(E_orbit)/dt. */
  readonly powerW: number
  /** Orbit-averaged dL/dt of the orbital angular momentum, kg m^2 s^-2 (negative). */
  readonly dLdt: number
}

export type BinaryValidityLevel = 'valid' | 'marginal' | 'invalid'
export type BinaryValidityReason = 'invalid-input' | 'beyond-separatrix' | 'contact' | 'post-newtonian' | 'non-adiabatic'

export interface BinaryValidityOptions extends BinaryConstants {
  /** Override of the semi-latus-rectum cutoff in GM/c^2; default the separatrix (6 + 2e). */
  readonly cutoffSemiLatusRectumGM?: number
  /** Physical radii of the two bodies, m; periapsis below their sum is contact. */
  readonly bodyRadiiM?: readonly [number, number]
  /** GM/(c^2 p) above which the quadrupole formula is only indicative; default 0.01. */
  readonly pnMarginal?: number
  /** Orbital period times |da/dt|/a above which orbit averaging is marginal (invalid at 1); default 0.1. */
  readonly adiabaticMarginal?: number
}

export interface BinaryValidity {
  readonly level: BinaryValidityLevel
  readonly reasons: readonly BinaryValidityReason[]
  /** GM/c^2, m. */
  readonly gravitationalRadiusM: number
  /** Semi-latus rectum a(1-e^2), m. */
  readonly semiLatusRectumM: number
  readonly periapsisM: number
  /** Cutoff semi-latus rectum, m. */
  readonly cutoffSemiLatusRectumM: number
  /** GM/(c^2 p): size of the neglected post-Newtonian corrections (order of magnitude, not a bound). */
  readonly pnParameter: number
  /** P_orb |da/dt| / a, the fractional shrink per orbit. */
  readonly adiabaticity: number
}

interface Ctx {
  G: number; c: number; m1: number; m2: number; M: number; mu: number; GM: number; rg: number
  beta: number; powerK: number; lK: number
}

function ctx(i: BinaryMasses): Ctx {
  const G = i.G ?? GRAVITATIONAL_CONSTANT_SI, c = i.c ?? SPEED_OF_LIGHT_SI, m1 = i.m1Kg, m2 = i.m2Kg
  if (!(m1 > 0) || !(m2 > 0) || !Number.isFinite(m1) || !Number.isFinite(m2)) throw new RangeError('binary: masses must be finite and positive (kg)')
  if (!(G > 0) || !(c > 0) || !Number.isFinite(G) || !Number.isFinite(c)) throw new RangeError('binary: G and c must be finite and positive')
  const M = m1 + m2, c5 = c * c * c * c * c
  const beta = 64 / 5 * G * G * G * m1 * m2 * M / c5
  return {
    G, c, m1, m2, M, mu: m1 * m2 / M, GM: G * M, rg: G * M / (c * c), beta,
    powerK: .5 * beta * G * m1 * m2,
    lK: 32 / 5 * Math.pow(G, 3.5) * m1 * m1 * m2 * m2 * Math.sqrt(M) / c5,
  }
}

function checkOrbit(a: number, e: number) {
  if (!(a > 0) || !Number.isFinite(a)) throw new RangeError('binary: semiMajorAxisM must be finite and positive')
  if (!(e >= 0 && e < 1)) throw new RangeError('binary: eccentricity must be in [0, 1) (bound orbit)')
}

function ratesCtx(k: Ctx, a: number, e: number, out: ArrayLike<number> & {[i: number]: number}) {
  const ia = 1 / a, ia2 = ia * ia, ia3 = ia2 * ia, ia4 = ia2 * ia2, e2 = e * e
  const w = (1 - e) * (1 + e), s = Math.sqrt(w), w2 = w * w, w3 = w2 * w // exact (1-e^2) even as e -> 1
  const inv72 = 1 / (w3 * s), inv52 = 1 / (w2 * s)
  const fa = 1 + e2 * (73 / 24 + e2 * 37 / 96), fe = 1 + e2 * 121 / 304, fl = 1 + e2 * 7 / 8
  out[0] = -k.beta * ia3 * fa * inv72
  out[1] = 0 - (19 / 12) * k.beta * e * ia4 * fe * inv52
  out[2] = k.powerK * ia4 * ia * fa * inv72
  out[3] = -k.lK * ia2 * ia * Math.sqrt(ia) * fl / w2
}

/** Peters orbit-averaged rates for (a, e). */
export function binaryRadiationRates(o: BinaryOrbit): BinaryRates {
  checkOrbit(o.semiMajorAxisM, o.eccentricity)
  const r = [0, 0, 0, 0]
  ratesCtx(ctx(o), o.semiMajorAxisM, o.eccentricity, r)
  return {dadt: r[0], dedt: r[1], powerW: r[2], dLdt: r[3]}
}

/** Keplerian orbital energy -G m1 m2 / (2a), J. */
export function binaryOrbitalEnergy(o: BinaryOrbit): number {
  checkOrbit(o.semiMajorAxisM, o.eccentricity)
  const k = ctx(o)
  return -k.G * k.m1 * k.m2 / (2 * o.semiMajorAxisM)
}

/** Orbital angular momentum mu sqrt(G M a (1-e^2)), kg m^2/s. */
export function binaryAngularMomentum(o: BinaryOrbit): number {
  checkOrbit(o.semiMajorAxisM, o.eccentricity)
  const k = ctx(o), e = o.eccentricity
  return k.mu * Math.sqrt(k.GM * o.semiMajorAxisM * (1 - e) * (1 + e))
}

/** Keplerian period 2 pi sqrt(a^3 / G M), s. */
export function binaryOrbitalPeriod(o: BinaryOrbit): number {
  checkOrbit(o.semiMajorAxisM, o.eccentricity)
  return 2 * Math.PI * Math.sqrt(o.semiMajorAxisM ** 3 / ctx(o).GM)
}

/** Peters (1964) eq. 5.10 for e = 0: T_c = 5 c^5 a^4 / (256 G^3 m1 m2 M) = (a^4 / 4 beta), s. */
export function binaryCircularMergerTime(m: BinaryMasses & {readonly semiMajorAxisM: number}): number {
  checkOrbit(m.semiMajorAxisM, 0)
  return m.semiMajorAxisM ** 4 / (4 * ctx(m).beta)
}

// ---- Peters invariant a(e) and the merger-time integral --------------------------------------------------------

const P_ECC = 12 / 19, P_COEF = 121 / 304, P_POW_A = 870 / 2299, P_POW_T = 1181 / 2299, P_POW_E = 29 / 19

/** Semi-latus rectum along the decay track, a(e)(1-e^2) = c0 e^(12/19) (1 + 121/304 e^2)^(870/2299), m. */
function trackP(c0: number, e: number) { return c0 * Math.pow(e, P_ECC) * Math.pow(1 + P_COEF * e * e, P_POW_A) }
function trackC0(a: number, e: number) { return a * (1 - e) * (1 + e) / (Math.pow(e, P_ECC) * Math.pow(1 + P_COEF * e * e, P_POW_A)) }
function timeIntegrand(e: number) { const w = (1 - e) * (1 + e); return Math.pow(e, P_POW_E) * Math.pow(1 + P_COEF * e * e, P_POW_T) / (w * Math.sqrt(w)) }

/** Semi-major axis on the track through (a0, e0) at eccentricity e (Peters 1964 eq. 5.11), m. */
export function binaryTrackSemiMajorAxis(o: BinaryOrbit, e: number): number {
  checkOrbit(o.semiMajorAxisM, o.eccentricity)
  if (!(e >= 0 && e < 1)) throw new RangeError('binary: eccentricity must be in [0, 1)')
  if (o.eccentricity === 0) return e === 0 ? o.semiMajorAxisM : NaN // a circular orbit stays circular; the track is a point
  return trackP(trackC0(o.semiMajorAxisM, o.eccentricity), e) / ((1 - e) * (1 + e))
}

// 15-point Gauss-Kronrod (7-point Gauss), QUADPACK nodes and weights.
const XGK = [.991455371120812639206854697526329, .949107912342758524526189684047851, .864864423359769072789712788640926, .741531185599394439863864773280788, .586087235467691130294144838258730, .405845151377397166906606412076961, .207784955007898467600689403773245, 0]
const WGK = [.022935322010529224963732008058970, .063092092629978553290700663189204, .104790010322250183839876322541518, .140653259715525918745189590510238, .169004726639267902826583426598550, .190350578064785409913256402421014, .204432940075298892414161999234649, .209482141084727828012999174891714]
const WG = [.129484966168869693270611432679082, .279705391489276667901467771423780, .381830050505118944950369775488975, .417959183673469387755102040816327]

function gk15(f: (x: number) => number, lo: number, hi: number): [number, number] {
  const c = .5 * (lo + hi), h = .5 * (hi - lo), fc = f(c)
  let rk = fc * WGK[7], rg = fc * WG[3]
  for (let j = 0; j < 7; j++) {
    const d = h * XGK[j], f1 = f(c - d), f2 = f(c + d), s = f1 + f2
    rk += WGK[j] * s
    if (j % 2 === 1) rg += WG[(j - 1) / 2] * s
  }
  return [rk * h, Math.abs((rk - rg) * h)]
}

/** Adaptive bisection of GK15: converged when the summed Kronrod-Gauss error <= rtol |I|. */
function integrate(f: (x: number) => number, lo: number, hi: number, rtol: number): number {
  if (hi <= lo) return 0
  const segs: [number, number, number, number][] = []
  const push = (a: number, b: number) => { const [v, er] = gk15(f, a, b); segs.push([a, b, v, er]) }
  push(lo, hi)
  for (let it = 0; it < 4000; it++) {
    let total = 0, err = 0, worst = 0
    for (let i = 0; i < segs.length; i++) { total += segs[i][2]; err += segs[i][3]; if (segs[i][3] > segs[worst][3]) worst = i }
    if (err <= rtol * Math.abs(total) || segs[worst][1] - segs[worst][0] < 1e-15 * Math.max(1, hi)) return total
    const [a, b] = segs[worst], m = .5 * (a + b)
    segs.splice(worst, 1)
    push(a, m); push(m, b)
  }
  let total = 0
  for (const s of segs) total += s[2]
  return total
}

function cutoffP(k: Ctx, e: number, fixedGM?: number) { return (fixedGM ?? 6 + 2 * e) * k.rg }

/** Time to evolve along the track between eccentricities eHi >= eLo, s: (12/19)(c0^4/beta) int e^(29/19)(...)/(1-e^2)^(3/2) de. */
function trackTime(k: Ctx, c0: number, eHi: number, eLo: number, rtol: number) {
  return 12 / 19 * (c0 * c0 * c0 * c0 / k.beta) * integrate(timeIntegrand, eLo, eHi, rtol)
}

export interface BinaryTimeOptions {
  /** Cutoff semi-latus rectum in GM/c^2; default the separatrix 6 + 2e. */
  readonly cutoffSemiLatusRectumGM?: number
  /** Relative tolerance of the adaptive quadrature; default 1e-13. */
  readonly rtol?: number
}

export interface BinaryTimeResult {
  /** Time from (a0, e0) to the end of the track, s. */
  readonly timeS: number
  /** T_c(a0): circular merger time at the same semi-major axis, s (Peters eq. 5.10). */
  readonly circularReferenceS: number
  /** timeS / circularReferenceS. */
  readonly ratio: number
  /** State at the end of the track (a = 0 for the idealised merger). */
  readonly finalSemiMajorAxisM: number
  readonly finalEccentricity: number
  /** 'initial-beyond-cutoff' when the start already violates the cutoff (timeS = 0). */
  readonly reason: 'merger' | 'cutoff' | 'initial-beyond-cutoff'
}

/** Idealised Peters merger time (a -> 0, quadrupole formula extended to the singularity), s. Not a physical merger time. */
export function binaryPetersMergerTime(o: BinaryOrbit, options: {readonly rtol?: number} = {}): BinaryTimeResult {
  checkOrbit(o.semiMajorAxisM, o.eccentricity)
  const k = ctx(o), tc = o.semiMajorAxisM ** 4 / (4 * k.beta), e0 = o.eccentricity
  const t = e0 === 0 ? tc : trackTime(k, trackC0(o.semiMajorAxisM, e0), e0, 0, options.rtol ?? 1e-13)
  return {timeS: t, circularReferenceS: tc, ratio: t / tc, finalSemiMajorAxisM: 0, finalEccentricity: 0, reason: 'merger'}
}

/** Time until the track reaches the validity cutoff (default the test-mass separatrix p = (6+2e) GM/c^2), s. Closed-form track + quadrature. */
export function binaryTimeToCutoff(o: BinaryOrbit, options: BinaryTimeOptions = {}): BinaryTimeResult {
  checkOrbit(o.semiMajorAxisM, o.eccentricity)
  const k = ctx(o), a0 = o.semiMajorAxisM, e0 = o.eccentricity, fixed = options.cutoffSemiLatusRectumGM, rtol = options.rtol ?? 1e-13
  if (fixed !== undefined && !(fixed > 0)) throw new RangeError('binary: cutoffSemiLatusRectumGM must be positive')
  const tc = a0 ** 4 / (4 * k.beta), p0 = a0 * (1 - e0) * (1 + e0)
  if (p0 <= cutoffP(k, e0, fixed)) return {timeS: 0, circularReferenceS: tc, ratio: 0, finalSemiMajorAxisM: a0, finalEccentricity: e0, reason: 'initial-beyond-cutoff'}
  if (e0 === 0) {
    const ac = cutoffP(k, 0, fixed)
    return {timeS: tc - ac ** 4 / (4 * k.beta), circularReferenceS: tc, ratio: 1 - (ac / a0) ** 4, finalSemiMajorAxisM: ac, finalEccentricity: 0, reason: 'cutoff'}
  }
  const c0 = trackC0(a0, e0)
  let lo = 0, hi = e0 // p(e) - p_cut(e) is negative at e = 0, positive at e0, monotone in between
  for (let i = 0; i < 200 && hi - lo > 1e-16 * hi; i++) {
    const mid = .5 * (lo + hi)
    if (trackP(c0, mid) > cutoffP(k, mid, fixed)) hi = mid; else lo = mid
  }
  const ec = .5 * (lo + hi), t = trackTime(k, c0, e0, ec, rtol)
  return {timeS: t, circularReferenceS: tc, ratio: t / tc, finalSemiMajorAxisM: trackP(c0, ec) / ((1 - ec) * (1 + ec)), finalEccentricity: ec, reason: 'cutoff'}
}

// ---- validity ---------------------------------------------------------------------------------------------------

/** Validity of the quadrupole orbit-averaged model at (a, e). Never throws: bad input is reported as 'invalid-input'. */
export function binaryValidity(o: BinaryOrbit, options: BinaryValidityOptions = {}): BinaryValidity {
  const bad = (): BinaryValidity => ({level: 'invalid', reasons: ['invalid-input'], gravitationalRadiusM: NaN, semiLatusRectumM: NaN, periapsisM: NaN, cutoffSemiLatusRectumM: NaN, pnParameter: NaN, adiabaticity: NaN})
  let k: Ctx
  try { k = ctx({m1Kg: o.m1Kg, m2Kg: o.m2Kg, G: o.G, c: o.c}); checkOrbit(o.semiMajorAxisM, o.eccentricity) } catch { return bad() }
  const a = o.semiMajorAxisM, e = o.eccentricity, p = a * (1 - e) * (1 + e), q = a * (1 - e)
  const fixed = options.cutoffSemiLatusRectumGM
  const sep = (6 + 2 * e) * k.rg, pc = cutoffP(k, e, fixed)
  const r = [0, 0, 0, 0]
  ratesCtx(k, a, e, r)
  const adiabaticity = 2 * Math.PI * Math.sqrt(a * a * a / k.GM) * Math.abs(r[0]) / a
  const pn = k.rg / p
  const reasons: BinaryValidityReason[] = []
  let rank = 0 // 0 valid, 1 marginal, 2 invalid
  const raise = (l: BinaryValidityLevel, why: BinaryValidityReason) => { reasons.push(why); rank = Math.max(rank, l === 'invalid' ? 2 : 1) }
  // A state that sits on the cutoff (as at the end of evolveBinary) is outside: 1e-9 relative slack for rounding of the landing.
  if (p <= sep * (1 + 1e-9) || p <= pc * (1 + 1e-9)) raise('invalid', 'beyond-separatrix')
  if (options.bodyRadiiM && q <= options.bodyRadiiM[0] + options.bodyRadiiM[1]) raise('invalid', 'contact')
  if (adiabaticity >= 1) raise('invalid', 'non-adiabatic')
  else if (adiabaticity > (options.adiabaticMarginal ?? .1)) raise('marginal', 'non-adiabatic')
  if (pn > (options.pnMarginal ?? .01) && rank < 2) raise('marginal', 'post-newtonian')
  return {level: (['valid', 'marginal', 'invalid'] as const)[rank], reasons, gravitationalRadiusM: k.rg, semiLatusRectumM: p, periapsisM: q, cutoffSemiLatusRectumM: pc, pnParameter: pn, adiabaticity}
}

// ---- adaptive evolution -----------------------------------------------------------------------------------------

export interface BinaryEvolveOptions extends BinaryValidityOptions {
  /** Stop after this much simulated time, s; default unbounded. */
  readonly durationS?: number
  /** Relative tolerance of the step controller; default 1e-10 (allowed 1e-14..1e-3). */
  readonly rtol?: number
  /** Step budget; default 1e6. */
  readonly maxSteps?: number
  /** Keep every accepted step in `samples`. */
  readonly record?: boolean
  /** Called with every accepted state (also when `record` is off). */
  readonly onStep?: (s: BinarySample) => void
}

export interface BinarySample { readonly timeS: number; readonly semiMajorAxisM: number; readonly eccentricity: number }

export interface BinaryEvolution {
  readonly reason: 'cutoff' | 'contact' | 'duration' | 'max-steps' | 'initial-beyond-cutoff'
  readonly timeS: number
  readonly semiMajorAxisM: number
  readonly eccentricity: number
  /** Energy radiated, J: E_orbit(0) - E_orbit(end), exact from the state. */
  readonly radiatedEnergyJ: number
  /** The same quantity integrated as int P dt along the adaptive path, J (diagnostic). */
  readonly integratedPowerJ: number
  /** |integratedPowerJ - radiatedEnergyJ| / radiatedEnergyJ (0 when nothing was radiated). */
  readonly energyClosureError: number
  /** Orbital angular momentum lost, kg m^2/s. */
  readonly angularMomentumLostKgM2S: number
  readonly steps: number
  readonly rejectedSteps: number
  readonly startValidity: BinaryValidity
  readonly endValidity: BinaryValidity
  readonly samples?: readonly BinarySample[]
}

// Dormand-Prince 5(4), FSAL.
const DP_A = [
  [], [1 / 5], [3 / 40, 9 / 40], [44 / 45, -56 / 15, 32 / 9],
  [19372 / 6561, -25360 / 2187, 64448 / 6561, -212 / 729],
  [9017 / 3168, -355 / 33, 46732 / 5247, 49 / 176, -5103 / 18656],
  [35 / 384, 0, 500 / 1113, 125 / 192, -2187 / 6784, 11 / 84],
]
const DP_E = [71 / 57600, 0, -71 / 16695, 71 / 1920, -17253 / 339200, 22 / 525, -1 / 40]

/** Evolve (a, e) under Peters radiation reaction with an adaptive Dormand-Prince integrator until the cutoff, contact or duration. */
export function evolveBinary(o: BinaryOrbit, options: BinaryEvolveOptions = {}): BinaryEvolution {
  checkOrbit(o.semiMajorAxisM, o.eccentricity)
  const k = ctx(o), a0 = o.semiMajorAxisM, e0 = o.eccentricity
  const rtol = options.rtol ?? 1e-10, maxSteps = options.maxSteps ?? 1e6, tEnd = options.durationS ?? Infinity
  if (!(rtol >= 1e-14 && rtol <= 1e-3)) throw new RangeError('binary: rtol must be in [1e-14, 1e-3]')
  if (!(tEnd >= 0)) throw new RangeError('binary: durationS must be non-negative')
  const fixed = options.cutoffSemiLatusRectumGM
  if (fixed !== undefined && !(fixed > 0)) throw new RangeError('binary: cutoffSemiLatusRectumGM must be positive')
  const radii = options.bodyRadiiM, rsum = radii ? radii[0] + radii[1] : 0
  if (radii && !(radii[0] >= 0 && radii[1] >= 0)) throw new RangeError('binary: bodyRadiiM must be non-negative')
  const vopts: BinaryValidityOptions = {cutoffSemiLatusRectumGM: fixed, bodyRadiiM: radii, pnMarginal: options.pnMarginal, adiabaticMarginal: options.adiabaticMarginal, G: k.G, c: k.c}
  const base = {m1Kg: k.m1, m2Kg: k.m2, G: k.G, c: k.c}
  const startValidity = binaryValidity({...base, semiMajorAxisM: a0, eccentricity: e0}, vopts)
  const E0 = -k.G * k.m1 * k.m2 / (2 * a0), L0 = k.mu * Math.sqrt(k.GM * a0 * (1 - e0) * (1 + e0))
  const samples: BinarySample[] | undefined = options.record ? [{timeS: 0, semiMajorAxisM: a0, eccentricity: e0}] : undefined

  // Normalised margin: > 0 inside the model, <= 0 at / beyond the cutoff or contact.
  const margin = (a: number, e: number) => {
    let g = a * (1 - e) * (1 + e) / cutoffP(k, e, fixed) - 1
    if (rsum > 0) g = Math.min(g, a * (1 - e) / rsum - 1)
    return g
  }
  const finish = (reason: BinaryEvolution['reason'], t: number, a: number, e: number, Erad: number, steps: number, rejected: number): BinaryEvolution => {
    const radiated = E0 + k.G * k.m1 * k.m2 / (2 * a), L = k.mu * Math.sqrt(k.GM * a * (1 - e) * (1 + e))
    return {
      reason, timeS: t, semiMajorAxisM: a, eccentricity: e, radiatedEnergyJ: radiated, integratedPowerJ: Erad,
      energyClosureError: radiated > 0 ? Math.abs(Erad - radiated) / radiated : 0, angularMomentumLostKgM2S: L0 - L,
      steps, rejectedSteps: rejected, startValidity, endValidity: binaryValidity({...base, semiMajorAxisM: a, eccentricity: e}, vopts), samples,
    }
  }
  if (margin(a0, e0) <= 0) return finish('initial-beyond-cutoff', 0, a0, e0, 0, 0, 0)

  const scale = [1e-14 * a0, 1e-14, 1e-14 * Math.abs(E0)]
  const r4 = [0, 0, 0, 0]
  const rhs = (y: Float64Array, out: Float64Array) => { ratesCtx(k, y[0], y[1], r4); out[0] = r4[0]; out[1] = r4[1]; out[2] = r4[2] }
  const K = Array.from({length: 7}, () => new Float64Array(3)), tmp = new Float64Array(3), yN = new Float64Array(3), y = Float64Array.of(a0, e0, 0)

  // One DP step from y with k[0] = f(y); fills yN (5th order), K[6] = f(yN), returns scaled error norm.
  const step = (h: number): number => {
    for (let s = 1; s < 7; s++) {
      for (let c = 0; c < 3; c++) { let acc = y[c]; const row = DP_A[s]; for (let j = 0; j < s; j++) acc += h * row[j] * K[j][c]; tmp[c] = acc }
      if (s === 6) yN.set(tmp)
      if (!(tmp[0] > 0) || !(tmp[1] >= 0 && tmp[1] < 1)) return Infinity
      rhs(tmp, K[s])
    }
    let n = 0
    for (let c = 0; c < 3; c++) {
      let err = 0
      for (let j = 0; j < 7; j++) err += DP_E[j] * K[j][c]
      const tol = scale[c] + rtol * Math.max(Math.abs(y[c]), Math.abs(yN[c])), q = h * err / tol
      n = Math.max(n, Math.abs(q))
    }
    return n
  }

  rhs(y, K[0])
  // Elapsed time as an error-free two-term sum: near the end h can be below ulp(t) by many orders of magnitude.
  let tHi = 0, tLo = 0, steps = 0, rejected = 0
  const advance = (dt: number) => { const s = tHi + dt, bb = s - tHi; tLo += (tHi - (s - bb)) + (dt - bb); tHi = s }
  let h = Math.min(.01 * y[0] / Math.abs(K[0][0]), tEnd)
  while (tHi + tLo < tEnd) {
    if (steps >= maxSteps) return finish('max-steps', tHi + tLo, y[0], y[1], y[2], steps, rejected)
    const hmax = .5 * y[0] / Math.abs(K[0][0])
    if (h > hmax) h = hmax
    let clipped = false
    if (tHi + tLo + h >= tEnd) { h = (tEnd - tHi) - tLo; clipped = true }
    const err = step(h)
    if (!(err <= 1)) { rejected++; h *= Math.max(.2, .9 * Math.pow(err, -.2)); if (!(h > 1e-300)) throw new Error('binary: step size underflow'); continue }
    if (margin(yN[0], yN[1]) <= 0) {
      // Illinois root finding of the step length that lands on the cutoff, re-stepping from the unchanged start state.
      let lo = 0, hi = h, flo = margin(y[0], y[1]), fhi = margin(yN[0], yN[1]), side = 0
      let hh = h
      for (let it = 0; it < 100; it++) {
        hh = (lo * fhi - hi * flo) / (fhi - flo)
        if (!(hh > lo && hh < hi)) hh = .5 * (lo + hi)
        step(hh)
        const f = margin(yN[0], yN[1])
        if (Math.abs(f) < 1e-14 || hi - lo < 1e-15 * h) break
        if (f > 0) { lo = hh; flo = f; if (side === 1) fhi *= .5; side = 1 } else { hi = hh; fhi = f; if (side === -1) flo *= .5; side = -1 }
      }
      advance(hh); steps++
      const t = tHi + tLo
      const a = yN[0], e = yN[1]
      const contact = rsum > 0 && a * (1 - e) / rsum - 1 <= a * (1 - e) * (1 + e) / cutoffP(k, e, fixed) - 1
      if (samples) samples.push({timeS: t, semiMajorAxisM: a, eccentricity: e})
      options.onStep?.({timeS: t, semiMajorAxisM: a, eccentricity: e})
      return finish(contact ? 'contact' : 'cutoff', t, a, e, yN[2], steps, rejected)
    }
    if (clipped) { tHi = tEnd; tLo = 0 } else advance(h)
    steps++
    const t = tHi + tLo
    y.set(yN); K[0].set(K[6])
    if (samples) samples.push({timeS: t, semiMajorAxisM: y[0], eccentricity: y[1]})
    options.onStep?.({timeS: t, semiMajorAxisM: y[0], eccentricity: y[1]})
    h *= Math.min(5, Math.max(.2, err === 0 ? 5 : .9 * Math.pow(err, -.2)))
  }
  return finish('duration', tHi + tLo, y[0], y[1], y[2], steps, rejected)
}
