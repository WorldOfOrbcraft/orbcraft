// Static, spherically symmetric, non-rotating relativistic stars: the Tolman–Oppenheimer–Volkoff (TOV) equations in SI.
// Docs: docs/relativity/tov.md.
//
// For a perfect fluid with total energy density ε(P) (rest mass included, J/m³) and pressure P (Pa), with
// ds² = −e^{2Φ} c² dt² + dr²/(1 − 2Gm/(rc²)) + r² dΩ², the field equations reduce to (r is the areal radius, m the
// gravitational mass inside r, ρ_e = ε/c²):
//   dm/dr = 4π r² ρ_e
//   dP/dr = −G (ρ_e + P/c²)(m + 4π r³ P/c²) / (r² (1 − 2Gm/(rc²)))
//   dΦ/dr = G (m + 4π r³ P/c²) / (c² r² (1 − 2Gm/(rc²)))       (so dP/dr = −(ε + P) dΦ/dr)
// Tolman 1939, Phys. Rev. 55, 364, doi:10.1103/PhysRev.55.364; Oppenheimer & Volkoff 1939, Phys. Rev. 55, 374
// (doi:10.1103/PhysRev.55.374, a DOI by the journal's pattern); Φ is fixed by matching to Schwarzschild at the
// surface, e^{2Φ(R)} = 1 − 2GM/(Rc²) (Schwarzschild 1916, Sitzungsber. Preuss. Akad. Wiss., 189 and 424).
// The centre starts from the series P = P_c − (2π G/(3c⁴))(ε_c+P_c)(ε_c+3P_c) r², m = 4π ε_c r³/(3c²).
//
// Exact reference: the constant-density (Schwarzschild interior) star, `constantDensityStar`, with
//   P(r) = ε (√(1 − 2GM r²/(R³c²)) − s) / (3 s − √(1 − 2GM r²/(R³c²))),  s = √(1 − 2GM/(Rc²)),  M = 4π ε R³/(3c²)
// whose central pressure diverges at 2GM/(Rc²) = 8/9, i.e. R = 9GM/(4c²): Buchdahl 1959, Phys. Rev. 116, 1027,
// doi:10.1103/PhysRev.116.1027, which proves GM/(Rc²) < 4/9 for any static perfect-fluid sphere with ρ_e ≥ 0 and
// ρ_e non-increasing outward.
//
// Layers: the TOV equations are physics for the given EOS; the EOS callback is the model (a measured or
// theoretical EOS, or an illustrative one); `polytropicEos` is an illustrative toy, not a nuclear-matter EOS.
// The causal bound on the sound speed, c_s ≤ c, is checked, not enforced (Rhoades & Ruffini 1974, Phys. Rev. Lett.
// 32, 324, doi:10.1103/PhysRevLett.32.324, bound a maximum mass by a causal EOS above a fiducial density).
// Limits: non-rotating, cold, one-fluid, no magnetic field, no exterior matter, GR only; the surface is the point
// where P falls to `surfacePressureFraction`·P_c, so the envelope is dropped; a first-order phase transition in the
// EOS (ε jumping at one P) needs the caller to split it, since the integrator assumes ε(P) is continuous.

import {GRAVITATIONAL_CONSTANT as G, SPEED_OF_LIGHT_MS as SPEED_OF_LIGHT} from '../../core/physicalConstants'

const C2 = SPEED_OF_LIGHT * SPEED_OF_LIGHT
const C4 = C2 * C2

export type TovErrorCode =
  | 'invalid-input' // non-finite or non-positive central pressure, bad options
  | 'eos' // the EOS returned a non-finite or negative energy density, or threw
  | 'horizon' // 2Gm/(rc²) reached 1 inside the star
  | 'step-limit' // `maxSteps` accepted steps without reaching the surface
  | 'step-underflow' // the step size fell below the representable resolution
  | 'no-surface' // P did not fall to the surface pressure before `maxRadiusM`
  | 'acausal' // the sound speed exceeded c and `requireCausal` was set

/** The failure of a solve: always explicit, never a silent clamp. `state` is the last accepted point, if any. */
export class TovError extends Error {
  readonly code: TovErrorCode
  readonly state?: {radiusM: number; pressurePa: number; massKg: number}
  constructor(code: TovErrorCode, message: string, state?: TovError['state']) {
    super(`${code}: ${message}`)
    this.name = 'TovError'
    this.code = code
    this.state = state
  }
}

/** A cold equation of state, pressure → total energy density. */
export interface TovEquationOfState {
  /** Total energy density ε(P), rest mass included, in J/m³, for P ≥ 0. Must be finite, ≥ 0 and continuous in P. */
  energyDensity(pressurePa: number): number
  /** Optional (dP/dε)^{1/2}/c. If absent, it is estimated by a central difference of `energyDensity`. */
  soundSpeedRatio?(pressurePa: number): number
}

export interface TovOptions {
  /** Relative step-error tolerance of the embedded Dormand–Prince 5(4) pair. Default 1e-10, range (1e-14, 1e-3). */
  relativeTolerance?: number
  /** The surface is where P ≤ this fraction of the central pressure. Default 1e-14; R is then off by that cut only. */
  surfacePressureFraction?: number
  /** Accepted steps allowed. Default 200000. */
  maxSteps?: number
  /** Largest radius integrated, m. Default 1e9. */
  maxRadiusM?: number
  /** First radius of the series start, m. Default 1e-6 of the star's gravitational length scale. */
  initialRadiusM?: number
  /** Keep the radial profile. Default true. */
  record?: boolean
  /** Throw 'acausal' when the sound speed exceeds c anywhere. Default false (reported in `causal`). */
  requireCausal?: boolean
}

export interface TovProfile {
  /** Areal radius, m. Starts at the series radius, ends at the surface. */
  radiusM: Float64Array
  pressurePa: Float64Array
  energyDensityJm3: Float64Array
  /** Gravitational mass inside r, kg. */
  enclosedMassKg: Float64Array
  /** Φ(r), dimensionless, matched so that Φ(R) = ½ ln(1 − 2GM/(Rc²)); e^{Φ} is the lapse. */
  metricPotential: Float64Array
  /** ∫ 4π r² ρ_e / √(1 − 2Gm/(rc²)) dr, kg: energy-density mass in proper volume (not baryon number). */
  properMassKg: Float64Array
}

export interface TovSolution {
  centralPressurePa: number
  centralEnergyDensityJm3: number
  /** The pressure at which integration stopped. */
  surfacePressurePa: number
  radiusM: number
  /** Gravitational mass, kg. */
  massKg: number
  /** GM/(Rc²). */
  compactness: number
  /** 2GM/(Rc²), the Schwarzschild ratio R_s/R. */
  schwarzschildRatio: number
  /** Buchdahl margin 4/9 − GM/(Rc²); > 0 for every valid static perfect-fluid sphere. */
  buchdahlMargin: number
  /** Redshift of light from the surface to infinity, 1/√(1 − 2GM/(Rc²)) − 1. */
  surfaceRedshift: number
  /** ∫ 4π r² ρ_e/√(1 − 2Gm/(rc²)) dr − M, kg: the gravitational binding in energy-density terms (not baryon mass). */
  properMassExcessKg: number
  /** Largest (dP/dε)^{1/2}/c over the recorded points (Infinity for incompressible matter). */
  maxSoundSpeedRatio: number
  /** maxSoundSpeedRatio ≤ 1. */
  causal: boolean
  /** Largest P/ε; the dominant energy condition needs ≤ 1. */
  maxPressureOverEnergy: number
  steps: number
  rejectedSteps: number
  /** The profile, or an empty one when `record` is false. */
  profile: TovProfile
  /** Honest statements about this solution's validity. */
  limits: string[]
}

const DP = {
  a21: 1 / 5,
  a31: 3 / 40, a32: 9 / 40,
  a41: 44 / 45, a42: -56 / 15, a43: 32 / 9,
  a51: 19372 / 6561, a52: -25360 / 2187, a53: 64448 / 6561, a54: -212 / 729,
  a61: 9017 / 3168, a62: -355 / 33, a63: 46732 / 5247, a64: 49 / 176, a65: -5103 / 18656,
  b1: 35 / 384, b3: 500 / 1113, b4: 125 / 192, b5: -2187 / 6784, b6: 11 / 84,
  // fifth minus fourth order weights
  e1: 35 / 384 - 5179 / 57600, e3: 500 / 1113 - 7571 / 16695, e4: 125 / 192 - 393 / 640,
  e5: -2187 / 6784 + 92097 / 339200, e6: 11 / 84 - 187 / 2100, e7: -1 / 40,
}
const N = 4 // P, m, Φ, proper mass

function energyOf(eos: TovEquationOfState, pressure: number, where: string): number {
  let e: number
  try { e = eos.energyDensity(pressure) } catch (cause) {
    throw new TovError('eos', `energyDensity threw at P = ${pressure} Pa (${where}): ${String(cause)}`)
  }
  if (!Number.isFinite(e) || e < 0) throw new TovError('eos', `energyDensity(${pressure}) = ${e} is not a finite non-negative J/m³ (${where})`)
  return e
}

function soundSpeedRatioOf(eos: TovEquationOfState, pressure: number): number {
  if (eos.soundSpeedRatio) {
    const s = eos.soundSpeedRatio(pressure)
    if (!(s >= 0)) throw new TovError('eos', `soundSpeedRatio(${pressure}) = ${s} is not a non-negative number`)
    return s
  }
  const d = 1e-4
  const de = energyOf(eos, pressure * (1 + d), 'sound speed') - energyOf(eos, pressure * (1 - d), 'sound speed')
  return de > 0 ? Math.sqrt(2 * d * pressure / de) : Infinity
}

/**
 * Integrate the TOV equations outward from the centre to the surface.
 * Throws a `TovError` on any failure; the thrown error carries its code, never a silent partial result.
 */
export function solveTov(eos: TovEquationOfState, centralPressurePa: number, options: TovOptions = {}): TovSolution {
  const Pc = centralPressurePa
  if (!(Number.isFinite(Pc) && Pc > 0)) throw new TovError('invalid-input', `central pressure must be a positive finite number of pascals, got ${Pc}`)
  const rtol = options.relativeTolerance ?? 1e-10
  if (!(rtol > 1e-14 && rtol < 1e-3)) throw new TovError('invalid-input', `relativeTolerance ${rtol} is outside (1e-14, 1e-3)`)
  const surfaceFraction = options.surfacePressureFraction ?? 1e-14
  if (!(surfaceFraction > 0 && surfaceFraction < 1)) throw new TovError('invalid-input', `surfacePressureFraction ${surfaceFraction} is outside (0, 1)`)
  const maxSteps = options.maxSteps ?? 200_000
  const maxRadius = options.maxRadiusM ?? 1e9
  if (!(maxSteps >= 1 && Number.isFinite(maxRadius) && maxRadius > 0)) throw new TovError('invalid-input', 'maxSteps must be ≥ 1 and maxRadiusM positive and finite')
  const record = options.record ?? true

  const epsC = energyOf(eos, Pc, 'centre')
  if (!(epsC > 0)) throw new TovError('invalid-input', `energy density at the central pressure ${Pc} Pa is zero`)
  const surfaceP = Pc * surfaceFraction
  // Gravitational length ℓ = c²/√(G ε_c): the star's radius is ~ √(P_c/ε_c) ℓ in the weak field and ~ ℓ in the strong.
  const ell = SPEED_OF_LIGHT * SPEED_OF_LIGHT / Math.sqrt(G * epsC)
  const r0 = options.initialRadiusM ?? 1e-6 * ell * Math.min(1, Math.sqrt(Pc / epsC))
  if (!(r0 > 0 && r0 < maxRadius)) throw new TovError('invalid-input', `initial radius ${r0} m is not in (0, maxRadiusM)`)

  const P0 = Pc - 2 * Math.PI * G * (epsC + Pc) * (epsC + 3 * Pc) * r0 * r0 / (3 * C4)
  const m0 = 4 * Math.PI * epsC * r0 ** 3 / (3 * C2)
  let r = r0
  let y: Float64Array = Float64Array.from([P0, m0, 0, m0])
  // Absolute floors for the mixed error norm: P to the surface cut, m and proper mass to their series start.
  const atol = Float64Array.from([surfaceP * rtol, m0 * rtol, rtol, m0 * rtol])

  const k = Array.from({length: 7}, () => new Float64Array(N))
  const tmp = new Float64Array(N)

  /** dy/dr at (r, y); false when the state is unphysical (inside the horizon), so a step is retried smaller. */
  function rhs(rr: number, yy: Float64Array, out: Float64Array): boolean {
    const P = yy[0] > 0 ? yy[0] : 0
    const f = 1 - 2 * G * yy[1] / (rr * C2)
    if (!(f > 0)) return false
    const eps = energyOf(eos, P, 'integration')
    const rho = eps / C2
    const g = G * (yy[1] + 4 * Math.PI * rr ** 3 * P / C2) / (rr * rr * f)
    out[0] = -(rho + P / C2) * g
    out[1] = 4 * Math.PI * rr * rr * rho
    out[2] = g / C2
    out[3] = out[1] / Math.sqrt(f)
    return true
  }

  /** One Dormand–Prince step from (r, y) of size h; its fifth-order state and scaled error, or null if unphysical. */
  function trial(rr: number, yy: Float64Array, h: number, k1Ready: boolean): {y5: Float64Array; err: number} | null {
    const stageState = (...coef: [number, number][]) => {
      for (let i = 0; i < N; i++) { let s = 0; for (const [c, j] of coef) s += c * k[j][i]; tmp[i] = yy[i] + h * s }
    }
    if (!k1Ready && !rhs(rr, yy, k[0])) return null
    stageState([DP.a21, 0]); if (!rhs(rr + h / 5, tmp, k[1])) return null
    stageState([DP.a31, 0], [DP.a32, 1]); if (!rhs(rr + .3 * h, tmp, k[2])) return null
    stageState([DP.a41, 0], [DP.a42, 1], [DP.a43, 2]); if (!rhs(rr + .8 * h, tmp, k[3])) return null
    stageState([DP.a51, 0], [DP.a52, 1], [DP.a53, 2], [DP.a54, 3]); if (!rhs(rr + 8 / 9 * h, tmp, k[4])) return null
    stageState([DP.a61, 0], [DP.a62, 1], [DP.a63, 2], [DP.a64, 3], [DP.a65, 4]); if (!rhs(rr + h, tmp, k[5])) return null
    const y5 = new Float64Array(N)
    for (let i = 0; i < N; i++) y5[i] = yy[i] + h * (DP.b1 * k[0][i] + DP.b3 * k[2][i] + DP.b4 * k[3][i] + DP.b5 * k[4][i] + DP.b6 * k[5][i])
    if (!rhs(rr + h, y5, k[6])) return null
    let err = 0
    for (let i = 0; i < N; i++) {
      const e = Math.abs(h * (DP.e1 * k[0][i] + DP.e3 * k[2][i] + DP.e4 * k[3][i] + DP.e5 * k[4][i] + DP.e6 * k[5][i] + DP.e7 * k[6][i]))
      err = Math.max(err, e / (atol[i] + rtol * Math.max(Math.abs(yy[i]), Math.abs(y5[i]))))
    }
    return {y5, err}
  }

  const rs: number[] = [], Ps: number[] = [], ms: number[] = [], phis: number[] = [], mps: number[] = []
  const push = (rr: number, yy: Float64Array) => { rs.push(rr); Ps.push(yy[0] > 0 ? yy[0] : 0); ms.push(yy[1]); phis.push(yy[2]); mps.push(yy[3]) }
  if (record) push(r, y)
  const lastState = () => ({radiusM: r, pressurePa: y[0], massKg: y[1]})

  let h = r0, steps = 0, rejected = 0, surfaceY: Float64Array | undefined, surfaceR = 0
  if (!(1 - 2 * G * y[1] / (r * C2) > 0)) throw new TovError('horizon', 'the series start is inside its horizon', lastState())
  while (!surfaceY) {
    if (steps >= maxSteps) throw new TovError('step-limit', `${maxSteps} steps without reaching the surface`, lastState())
    if (r >= maxRadius) throw new TovError('no-surface', `P = ${y[0]} Pa is still above the surface pressure ${surfaceP} Pa at ${maxRadius} m`, lastState())
    h = Math.min(h, maxRadius - r)
    const t = trial(r, y, h, false)
    if (!t || t.err > 1) {
      rejected++
      if (!t) h *= .5
      else h *= Math.max(.2, .9 * t.err ** -.2)
      if (h < r * 1e-14) {
        const f = 1 - 2 * G * y[1] / (r * C2)
        throw new TovError(f < 1e-9 ? 'horizon' : 'step-underflow', `step ${h} m is below the resolution of r = ${r} m`, lastState())
      }
      continue
    }
    if (t.y5[0] <= surfaceP) {
      // Bisect the step for the radius at which P reaches the surface pressure.
      let lo = 0, hi = h, hiState = t.y5
      for (let i = 0; i < 200 && hi - lo > 1e-15 * (r + hi); i++) {
        const mid = .5 * (lo + hi), s = trial(r, y, mid, false)
        if (s && s.y5[0] > surfaceP) lo = mid
        else { hi = mid; if (s) hiState = s.y5 }
      }
      surfaceY = hiState; surfaceR = r + hi
      break
    }
    r += h; y = t.y5; steps++
    if (record) push(r, y)
    h *= Math.min(5, Math.max(.2, .9 * Math.max(t.err, 1e-10) ** -.2))
  }
  steps++

  const R = surfaceR, M = surfaceY[1], Mp = surfaceY[3]
  if (record) push(R, surfaceY)
  const twoGM = 2 * G * M / (R * C2)
  if (!(twoGM < 1)) throw new TovError('horizon', `2GM/(Rc²) = ${twoGM} at the surface`, lastState())
  // Φ is integrated from an arbitrary zero at the centre; shift it so the lapse matches Schwarzschild at R.
  const shift = .5 * Math.log(1 - twoGM) - surfaceY[2]
  const n = rs.length
  const profile: TovProfile = {
    radiusM: Float64Array.from(rs), pressurePa: Float64Array.from(Ps), energyDensityJm3: new Float64Array(n),
    enclosedMassKg: Float64Array.from(ms), metricPotential: Float64Array.from(phis, (v) => v + shift), properMassKg: Float64Array.from(mps),
  }
  let maxCs = 0, maxPE = 0
  const sample = record ? n : 0
  for (let i = 0; i < sample; i++) {
    const P = profile.pressurePa[i], e = energyOf(eos, P, 'profile')
    profile.energyDensityJm3[i] = e
    if (e > 0) maxPE = Math.max(maxPE, P / e)
    if (P > 0) maxCs = Math.max(maxCs, soundSpeedRatioOf(eos, P))
  }
  if (!record) { maxCs = Math.max(soundSpeedRatioOf(eos, Pc), 0); maxPE = Pc / epsC }
  const causal = maxCs <= 1 + 1e-9
  if (!causal && options.requireCausal) throw new TovError('acausal', `(dP/dε)^½ reaches ${maxCs}·c`, lastState())

  const limits = [
    `non-rotating, cold, GR-only perfect-fluid star; the EOS callback is the model's assumption`,
    `surface at P = ${surfaceFraction}·P_c: matter below it (the envelope) is dropped`,
  ]
  if (!causal) limits.push(`the EOS is acausal: (dP/dε)^½ reaches ${maxCs}·c, so the result is a mathematical solution, not a physical one`)
  if (maxPE > 1) limits.push(`P/ε reaches ${maxPE} > 1: the dominant energy condition fails`)
  if (twoGM > 8 / 9) limits.push('beyond the Buchdahl bound 2GM/(Rc²) = 8/9, which no valid static perfect-fluid sphere can exceed')

  return {
    centralPressurePa: Pc, centralEnergyDensityJm3: epsC, surfacePressurePa: surfaceY[0] > 0 ? surfaceY[0] : 0,
    radiusM: R, massKg: M, compactness: twoGM / 2, schwarzschildRatio: twoGM, buchdahlMargin: 4 / 9 - twoGM / 2,
    surfaceRedshift: 1 / Math.sqrt(1 - twoGM) - 1, properMassExcessKg: Mp - M,
    maxSoundSpeedRatio: maxCs, causal, maxPressureOverEnergy: maxPE,
    steps, rejectedSteps: rejected, profile, limits,
  }
}

export interface PolytropicEosOptions {
  /** P = K ρ^Γ with ρ the rest-mass density (kg/m³) and P in Pa, so K is in Pa·m^{3Γ}/kg^Γ. */
  K: number
  /** Adiabatic index Γ > 1. Γ ≤ 2 is causal at every pressure; Γ > 2 becomes acausal at high P. */
  gamma: number
}

/**
 * The relativistic polytrope ε = ρc² + P/(Γ − 1), P = K ρ^Γ. An illustrative toy EOS, not nuclear matter.
 * (dP/dε)/c² = 1/(ρc²/(ΓP) + 1/(Γ − 1)) < 1 for every Γ ≤ 2, so Γ = 2 is the causal example.
 */
export function polytropicEos({K, gamma}: PolytropicEosOptions): TovEquationOfState & {restMassDensity(pressurePa: number): number} {
  if (!(K > 0 && Number.isFinite(K))) throw new TovError('invalid-input', `polytropic K must be positive and finite, got ${K}`)
  if (!(gamma > 1 && Number.isFinite(gamma))) throw new TovError('invalid-input', `polytropic Γ must be > 1 and finite, got ${gamma}`)
  const rho = (P: number) => (P > 0 ? (P / K) ** (1 / gamma) : 0)
  return {
    restMassDensity: rho,
    energyDensity: (P) => rho(P) * C2 + (P > 0 ? P : 0) / (gamma - 1),
    soundSpeedRatio: (P) => (P > 0 ? Math.sqrt(1 / (rho(P) * C2 / (gamma * P) + 1 / (gamma - 1))) : 0),
  }
}

export interface ConstantDensityStar {
  energyDensityJm3: number
  radiusM: number
  massKg: number
  centralPressurePa: number
  /** 2GM/(Rc²). */
  schwarzschildRatio: number
  pressureAt(radiusM: number): number
  enclosedMassAt(radiusM: number): number
  /** Φ(r) with Φ(R) = ½ ln(1 − 2GM/(Rc²)): e^{Φ} = (3s − √(1 − 2GM r²/(R³c²)))/2. */
  metricPotentialAt(radiusM: number): number
}

/**
 * The exact constant-density star (Schwarzschild interior), given the energy density ε and either the radius R or the
 * central pressure P_c. It is incompressible (c_s = ∞), so acausal: a mathematical reference for the integrator.
 * P_c < ∞ requires 2GM/(Rc²) < 8/9; a radius at or beyond the Buchdahl limit throws.
 */
export function constantDensityStar(input: {energyDensityJm3: number} & ({radiusM: number} | {centralPressurePa: number})): ConstantDensityStar {
  const eps = input.energyDensityJm3
  if (!(eps > 0 && Number.isFinite(eps))) throw new TovError('invalid-input', `energy density must be positive and finite, got ${eps}`)
  let R: number, s: number
  if ('radiusM' in input) {
    R = input.radiusM
    if (!(R > 0 && Number.isFinite(R))) throw new TovError('invalid-input', `radius must be positive and finite, got ${R}`)
    const x = 8 * Math.PI * G * eps * R * R / (3 * C4) // 2GM/(Rc²) = 8πGεR²/(3c⁴)
    if (!(x < 8 / 9)) throw new TovError('invalid-input', `2GM/(Rc²) = ${x} ≥ 8/9: past the Buchdahl limit, the central pressure is unbounded`)
    s = Math.sqrt(1 - x)
  } else {
    const Pc = input.centralPressurePa
    if (!(Pc >= 0 && Number.isFinite(Pc))) throw new TovError('invalid-input', `central pressure must be non-negative and finite, got ${Pc}`)
    s = (eps + Pc) / (3 * Pc + eps)
    R = Math.sqrt(3 * C4 * (1 - s * s) / (8 * Math.PI * G * eps))
  }
  const M = 4 * Math.PI * eps * R ** 3 / (3 * C2)
  const k = 2 * G * M / (R ** 3 * C2)
  const root = (r: number) => Math.sqrt(1 - k * r * r)
  return {
    energyDensityJm3: eps, radiusM: R, massKg: M, schwarzschildRatio: 1 - s * s,
    centralPressurePa: eps * (1 - s) / (3 * s - 1),
    pressureAt: (r) => { const q = root(Math.min(r, R)); return eps * (q - s) / (3 * s - q) },
    enclosedMassAt: (r) => 4 * Math.PI * eps * Math.min(r, R) ** 3 / (3 * C2),
    metricPotentialAt: (r) => Math.log((3 * s - root(Math.min(r, R))) / 2),
  }
}

export interface TovSequencePoint {
  centralPressurePa: number
  /** The solution without its profile, or undefined when the solve failed. */
  solution?: Omit<TovSolution, 'profile'>
  error?: {code: TovErrorCode; message: string}
}

export interface TovSequence {
  points: TovSequencePoint[]
  /** Index of the heaviest successful point, or -1. */
  maximumMassIndex: number
  /** Index of the first interior local maximum of M(P_c) among successes: the stability limit (dM/dP_c = 0), or -1. */
  turningPointIndex: number
  /** Whether a turning point lies inside the scanned range; if not, the sampled maximum is only a lower bound. */
  bracketed: boolean
}

/** Log-spaced pressures from `min` to `max` inclusive. */
export function logSpacedPressures(min: number, max: number, count: number): number[] {
  if (!(min > 0 && max > min && Number.isInteger(count) && count >= 2)) throw new TovError('invalid-input', 'logSpacedPressures needs 0 < min < max and an integer count ≥ 2')
  return Array.from({length: count}, (_, i) => min * (max / min) ** (i / (count - 1)))
}

/**
 * Solve a sequence of central pressures. A failed point is reported, not skipped silently; the maximum mass is that of
 * the sample, bracketed only if M(P_c) turns over inside the range. Stars past the first maximum are radially unstable
 * (the turning-point criterion, Harrison, Thorne, Wakano & Wheeler 1965, *Gravitation Theory and Gravitational
 * Collapse*, ch. 6; necessary, and for one-parameter cold sequences sufficient on the monotone side).
 */
export function tovSequence(eos: TovEquationOfState, centralPressuresPa: ArrayLike<number>, options: TovOptions = {}): TovSequence {
  const points: TovSequencePoint[] = []
  for (let i = 0; i < centralPressuresPa.length; i++) {
    const Pc = centralPressuresPa[i]
    try {
      const {profile: _profile, ...solution} = solveTov(eos, Pc, {...options, record: options.requireCausal ? true : false})
      points.push({centralPressurePa: Pc, solution})
    } catch (error) {
      if (!(error instanceof TovError)) throw error
      points.push({centralPressurePa: Pc, error: {code: error.code, message: error.message}})
    }
  }
  let maximumMassIndex = -1, turningPointIndex = -1
  const ok = points.map((p, i) => ({i, m: p.solution?.massKg})).filter((p): p is {i: number; m: number} => p.m !== undefined)
  for (const p of ok) if (maximumMassIndex < 0 || p.m > points[maximumMassIndex].solution!.massKg) maximumMassIndex = p.i
  for (let j = 1; j + 1 < ok.length; j++) if (ok[j].m > ok[j - 1].m && ok[j].m >= ok[j + 1].m) { turningPointIndex = ok[j].i; break }
  return {points, maximumMassIndex, turningPointIndex, bracketed: turningPointIndex >= 0}
}
