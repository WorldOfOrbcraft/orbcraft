// Axisymmetric jet flux-tube geometry metrics, exact steady relativistic hydrodynamic (Bernoulli) & magnetized
// (Michel / relativistic Weber–Davis) reference solutions, and SI ↔ geometric Heaviside–Lorentz unit scaling.
//
// References:
//   • Michel (1969, ApJ 158, 727): relativistic magnetized wind, critical terminal Lorentz factor Γ_∞ = (1 + σ_M^{2/3})^{1/2}.
//   • Goldreich & Julian (1970, ApJ 160, 971); Camenzind (1986, A&A 162, 32); Takahashi et al. (1990, ApJ 363, 206);
//     Beskin (1997, Phys. Usp. 40, 659): relativistic MHD invariants (Φ, J_M, K, Ω_F, L, μ) and Alfvén/fast critical points.
//   • Begelman & Li (1994, ApJ 426, 269); Komissarov et al. (2009, MNRAS 394, 1182); Lyubarsky (2009, ApJ 698, 1570):
//     differential poloidal flux-surface divergence (w_⊥ / r_⊥ > 1) converting Poynting flux into bulk kinetic energy.
//   • Asada & Nakamura (2012, ApJ 745, L28): broken paraboloidal-to-conical collimation profile (e.g. M87*).
//
// Geometry convention (for Grmhd1D in grmhdMetric.ts / grmhdSolver.ts):
//   x = axial (or radial) coordinate, y = azimuthal angle φ (γ_yy = r_⊥²), z = cross-streamline width (γ_zz = w_⊥²).
//   Proper cross-sectional area scales as √(γ_yy γ_zz) = r_⊥ w_⊥. A prescribed ratio w_⊥ / r_⊥ > 1 models 2D
//   differential flux-surface bunching in 1D; it is a prescribed geometry, not a self-consistent 2D Grad–Shafranov solve.

import {SPEED_OF_LIGHT_MS as C} from '../../core/physicalConstants'
import {evaluateGrmhd, GrmhdError, GrmhdWork} from './grmhd'
import type {GrmhdEos, GrmhdPrimitive} from './grmhd'
import {createMetricSample} from './grmhdMetric'
import type {GrmhdMetric, GrmhdMetricSample} from './grmhdMetric'
import {kerrScales} from './kerr'
import {VACUUM_PERMEABILITY_HM} from './jetBz'

export interface JetNozzleGeometry {
  readonly name: string
  /** Underlying 1D stationary metric for `Grmhd1D`. */
  readonly metric: GrmhdMetric
  /** True for flat-spacetime paraxial flux tubes (α = 1, β^x = 0, γ_xx = 1). */
  readonly flat: boolean
  /** Cylindrical azimuthal lever arm r_⊥(x) = √γ_yy. */
  radius(x: number): number
  /** Cross-streamline flux-tube width w_⊥(x) = √γ_zz. */
  width(x: number): number
  /** Dimensionless cross-sectional area factor r_⊥(x) w_⊥(x) = √(γ_yy γ_zz). */
  areaFactor(x: number): number
}

function setMetric(
  out: GrmhdMetricSample,
  alpha: number, betaX: number, gxx: number, gyy: number, gzz: number,
  dAlpha: number, dBetaX: number, dgxx: number, dgyy: number, dgzz: number,
): GrmhdMetricSample {
  out.alpha = alpha; out.betaX = betaX; out.gammaXX = gxx; out.gammaYY = gyy; out.gammaZZ = gzz
  out.dAlpha = dAlpha; out.dBetaX = dBetaX; out.dGammaXX = dgxx; out.dGammaYY = dgyy; out.dGammaZZ = dgzz
  return out
}

export interface PowerLawNozzleOptions {
  /** Cylindrical radius r_⊥ at reference coordinate z0 (> 0). */
  radius0: number
  /** Reference axial coordinate z0 (> 0). Default 1. */
  z0?: number
  /** Collimation exponent q in r_⊥(z) = r_0 (z / z_0)^q: 0 cylindrical, 0.5 paraboloidal, 1 conical. */
  exponent: number
  /**
   * Optional cross-streamline width exponent q_w in w_⊥(z) = r_0 (z / z_0)^{q_w} (default = exponent).
   * Setting q_w > q prescribes differential magnetic flux-surface divergence λ_div = (z/z_0)^{q_w − q} > 1,
   * driving Poynting-to-kinetic acceleration beyond the Michel conical limit.
   */
  widthExponent?: number
}

/** Flat-spacetime axisymmetric power-law jet nozzle: r_⊥(z) = r_0 (z/z_0)^q, w_⊥(z) = r_0 (z/z_0)^{q_w}. */
export function powerLawNozzle(o: PowerLawNozzleOptions): JetNozzleGeometry {
  const z0 = o.z0 ?? 1
  const q = o.exponent
  const qw = o.widthExponent ?? q
  if (!(Number.isFinite(o.radius0) && o.radius0 > 0 && Number.isFinite(z0) && z0 > 0))
    throw new RangeError('powerLawNozzle: radius0 and z0 must be finite and > 0')
  if (!(Number.isFinite(q) && q >= 0 && Number.isFinite(qw) && qw >= 0))
    throw new RangeError('powerLawNozzle: exponents must be finite and ≥ 0')
  const r0 = o.radius0
  const radius = (z: number) => q === 0 ? (Number.isFinite(z) ? r0 : NaN) : (z > 0 ? r0 * (z / z0) ** q : NaN)
  const width = (z: number) => qw === 0 ? (Number.isFinite(z) ? r0 : NaN) : (z > 0 ? r0 * (z / z0) ** qw : NaN)
  const metric: GrmhdMetric = {
    name: `jet-powerlaw(q=${q},qw=${qw})`,
    sample(z, out) {
      const r = radius(z), w = width(z)
      if (!(r > 0 && w > 0)) return setMetric(out, 1, 0, 1, NaN, NaN, 0, 0, 0, NaN, NaN)
      const gyy = r * r, gzz = w * w
      const dgyy = q === 0 ? 0 : 2 * q * gyy / z
      const dgzz = qw === 0 ? 0 : 2 * qw * gzz / z
      return setMetric(out, 1, 0, 1, gyy, gzz, 0, 0, 0, dgyy, dgzz)
    },
  }
  return {name: metric.name, metric, flat: true, radius, width, areaFactor: z => radius(z) * width(z)}
}

export interface BrokenCollimationNozzleOptions {
  /** Cylindrical radius at z0 (> 0). */
  radius0: number
  /** Reference axial coordinate z0 (> 0). Default 1. */
  z0?: number
  /** Collimation break coordinate z_b (> 0) where the profile transitions from innerExponent to outerExponent. */
  zBreak: number
  /** Inner collimation slope q_1 (e.g. 0.5 for paraboloidal base). */
  innerExponent: number
  /** Outer expansion slope q_2 (e.g. 1.0 for conical free expansion). */
  outerExponent: number
  /** Smoothness s > 0 of the transition (larger = sharper). Default 2. */
  sharpness?: number
}

/**
 * Smoothly broken paraboloidal-to-conical jet nozzle (Asada & Nakamura 2012):
 *   R(z) = R_0 (z / z_0)^{q_1} [(1 + (z / z_b)^s) / (1 + (z_0 / z_b)^s)]^{(q_2 − q_1)/s}.
 */
export function brokenCollimationNozzle(o: BrokenCollimationNozzleOptions): JetNozzleGeometry {
  const z0 = o.z0 ?? 1
  const s = o.sharpness ?? 2
  const {radius0: r0, zBreak: zb, innerExponent: q1, outerExponent: q2} = o
  if (!(Number.isFinite(r0) && r0 > 0 && Number.isFinite(z0) && z0 > 0 && Number.isFinite(zb) && zb > 0))
    throw new RangeError('brokenCollimationNozzle: radius0, z0, zBreak must be finite and > 0')
  if (!(Number.isFinite(q1) && q1 >= 0 && Number.isFinite(q2) && q2 >= 0 && Number.isFinite(s) && s > 0))
    throw new RangeError('brokenCollimationNozzle: exponents must be ≥ 0 and sharpness > 0')
  const norm = (1 + (z0 / zb) ** s) ** ((q2 - q1) / s)
  const radius = (z: number) => {
    if (!(z > 0)) return NaN
    const u = (z / zb) ** s
    return r0 * (z / z0) ** q1 * (1 + u) ** ((q2 - q1) / s) / norm
  }
  const metric: GrmhdMetric = {
    name: `jet-broken(q1=${q1},q2=${q2},zb=${zb})`,
    sample(z, out) {
      if (!(z > 0)) return setMetric(out, 1, 0, 1, NaN, NaN, 0, 0, 0, NaN, NaN)
      const u = (z / zb) ** s
      const r = r0 * (z / z0) ** q1 * (1 + u) ** ((q2 - q1) / s) / norm
      // d ln R / d ln z = q1 + (q2 - q1) * u / (1 + u)
      const qEff = q1 + (q2 - q1) * u / (1 + u)
      const g = r * r
      const dg = 2 * qEff * g / z
      return setMetric(out, 1, 0, 1, g, g, 0, 0, 0, dg, dg)
    },
  }
  return {name: metric.name, metric, flat: true, radius, width: radius, areaFactor: z => { const r = radius(z); return r * r }}
}

export interface CustomNozzleOptions {
  name?: string
  radius(z: number): number
  dRadius(z: number): number
  width?(z: number): number
  dWidth?(z: number): number
}

/** Flat-spacetime paraxial flux tube with caller-supplied radius r_⊥(z), width w_⊥(z) and analytic derivatives. */
export function customJetNozzle(o: CustomNozzleOptions): JetNozzleGeometry {
  const width = o.width ?? o.radius
  const dWidth = o.dWidth ?? o.dRadius
  const name = o.name ?? 'jet-custom'
  const metric: GrmhdMetric = {
    name,
    sample(z, out) {
      const r = o.radius(z), dr = o.dRadius(z)
      const w = width(z), dw = dWidth(z)
      return setMetric(out, 1, 0, 1, r * r, w * w, 0, 0, 0, 2 * r * dr, 2 * w * dw)
    },
  }
  return {name, metric, flat: true, radius: o.radius, width, areaFactor: z => o.radius(z) * width(z)}
}

/**
 * Radial conical jet channel along a fixed polar angle θ_0 ∈ (0, π) on ingoing Kerr–Schild Schwarzschild spacetime:
 *   α = 1/√(1+2M/r), β^r = (2M/r)/(1+2M/r), γ_rr = 1+2M/r, γ_φφ = (r sin θ_0)², γ_θθ = r².
 * Horizon-penetrating and regular for all r > 0.
 */
export function kerrSchildJetNozzle(mass: number, colatitudeRad = Math.PI / 6): JetNozzleGeometry {
  if (!(Number.isFinite(mass) && mass > 0)) throw new RangeError('kerrSchildJetNozzle: mass must be finite and > 0')
  if (!(Number.isFinite(colatitudeRad) && colatitudeRad > 0 && colatitudeRad < Math.PI))
    throw new RangeError('kerrSchildJetNozzle: colatitudeRad must be in (0, π)')
  const sinT = Math.sin(colatitudeRad), sin2 = sinT * sinT
  const metric: GrmhdMetric = {
    name: `jet-kerr-schild(M=${mass},theta=${colatitudeRad.toFixed(3)})`,
    sample(r, out) {
      if (!(r > 0)) return setMetric(out, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN, NaN)
      const z = 2 * mass / r, dz = -z / r, onePlus = 1 + z
      return setMetric(
        out,
        1 / Math.sqrt(onePlus), z / onePlus, onePlus, r * r * sin2, r * r,
        -0.5 * dz * onePlus ** -1.5, dz / (onePlus * onePlus), dz, 2 * r * sin2, 2 * r,
      )
    },
  }
  return {
    name: metric.name,
    metric,
    flat: false,
    radius: r => r > 0 ? r * sinT : NaN,
    width: r => r > 0 ? r : NaN,
    areaFactor: r => r > 0 ? r * r * sinT : NaN,
  }
}

// ---------- Exact steady relativistic hydrodynamic jet (Bernoulli nozzle) ----------

export interface BernoulliJetParams {
  eos: GrmhdEos
  /** Polytropic entropy constant K = p / ρ^Γ (> 0). */
  entropyK: number
  /** Rest-mass flux J_M = A_rel ρ u_z (> 0). */
  massFlux: number
  /** Relativistic Bernoulli constant μ = h W (> 1). */
  bernoulli: number
  /** Cross-sectional area factor A_rel = r_⊥ w_⊥ (> 0). */
  areaFactor: number
  /** Flow branch relative to the relativistic sonic point v = c_s. Default 'supersonic'. */
  branch?: 'supersonic' | 'subsonic'
}

export interface BernoulliJetSolution {
  primitive: GrmhdPrimitive
  lorentz: number
  fourVelocity: number
  specificEnthalpy: number
  soundSpeed: number
  relativisticMach: number
  sonicFourVelocity: number
  minBernoulli: number
}

function brentRoot(fn: (x: number) => number, a0: number, b0: number, tol = 1e-14, maxIt = 200): number {
  let a = a0, b = b0, fa = fn(a), fb = fn(b)
  if (!(Number.isFinite(fa) && Number.isFinite(fb) && fa * fb <= 0))
    throw new GrmhdError('invalid-input', 'Root bracket does not change sign', {a, b, fa, fb})
  if (fa === 0) return a
  if (fb === 0) return b
  let c = a, fc = fa, d = b - a, e = d
  for (let i = 0; i < maxIt; i++) {
    if (fb * fc > 0) { c = a; fc = fa; d = b - a; e = d }
    if (Math.abs(fc) < Math.abs(fb)) { a = b; b = c; c = a; fa = fb; fb = fc; fc = fa }
    const tol1 = 2 * 2.220446049250313e-16 * Math.abs(b) + 0.5 * tol * Math.abs(b)
    const xm = 0.5 * (c - b)
    if (Math.abs(xm) <= tol1 || fb === 0) return b
    if (Math.abs(e) >= tol1 && Math.abs(fa) > Math.abs(fb)) {
      const s = fb / fa
      let p: number, q: number
      if (a === c) { p = 2 * xm * s; q = 1 - s } else {
        const qq = fa / fc, r = fb / fc
        p = s * (2 * xm * qq * (qq - r) - (b - a) * (r - 1))
        q = (qq - 1) * (r - 1) * (s - 1)
      }
      if (p > 0) q = -q
      p = Math.abs(p)
      if (2 * p < Math.min(3 * xm * q - Math.abs(tol1 * q), Math.abs(e * q))) { e = d; d = p / q } else { d = xm; e = d }
    } else { d = xm; e = d }
    a = b; fa = fb
    b += Math.abs(d) > tol1 ? d : (xm >= 0 ? tol1 : -tol1)
    fb = fn(b)
  }
  return b
}

/**
 * Exact steady relativistic hydrodynamic flow along a flat nozzle of area factor A_rel = r_⊥ w_⊥:
 *   p = K ρ^Γ,  J_M = A_rel ρ u,  μ = h(ρ) √(1 + u²).
 */
export function solveBernoulliJet(params: BernoulliJetParams): BernoulliJetSolution {
  const {eos, entropyK: K, massFlux: jm, bernoulli: mu, areaFactor: area} = params
  const branch = params.branch ?? 'supersonic'
  if (!(K > 0 && jm > 0 && mu > 1 && area > 0 && Number.isFinite(K + jm + mu + area)))
    throw new GrmhdError('invalid-input', 'Bernoulli jet requires finite K > 0, massFlux > 0, bernoulli > 1, areaFactor > 0')
  const g = eos.gamma, k = g / (g - 1)
  const rhoOf = (u: number) => jm / (area * u)
  const hOf = (u: number) => 1 + k * K * rhoOf(u) ** (g - 1)
  const F = (u: number) => hOf(u) * Math.hypot(1, u)
  // Sonic condition: v² − c_s² = u²/(1+u²) − (Γ−1)(h−1)/h = 0, strictly increasing in u > 0.
  const sonicRes = (u: number) => {
    const h = hOf(u)
    return (u * u) / (1 + u * u) - (g - 1) * (h - 1) / h
  }
  let uLo = 1e-6, uHi = 1
  while (sonicRes(uLo) >= 0 && uLo > 1e-300) uLo *= 0.1
  while (sonicRes(uHi) <= 0 && uHi < 1e100) uHi *= 10
  const uSonic = brentRoot(sonicRes, uLo, uHi, 1e-14)
  const minBernoulli = F(uSonic)
  if (mu < minBernoulli * (1 - 1e-12))
    throw new GrmhdError('invalid-input', `Choked nozzle: bernoulli ${mu} < sonic minimum ${minBernoulli}`, {mu, minBernoulli})

  let u: number
  if (Math.abs(mu - minBernoulli) <= 1e-13 * minBernoulli) {
    u = uSonic
  } else if (branch === 'supersonic') {
    let hi = Math.max(uSonic * 2, mu)
    while (F(hi) < mu) hi *= 2
    u = brentRoot(x => F(x) - mu, uSonic, hi, 1e-14)
  } else {
    let lo = uSonic * 0.5
    while (F(lo) < mu && lo > 1e-300) lo *= 0.1
    u = brentRoot(x => F(x) - mu, lo, uSonic, 1e-14)
  }
  const rho = rhoOf(u)
  const p = K * rho ** g
  const h = hOf(u)
  const W = Math.hypot(1, u)
  const vx = u / W
  const cs = Math.sqrt(g * p / (rho * h))
  const csGamma = 1 / Math.sqrt(1 - cs * cs)
  return {
    primitive: {rho, p, vx, vy: 0, vz: 0, bx: 0, by: 0, bz: 0},
    lorentz: W,
    fourVelocity: u,
    specificEnthalpy: h,
    soundSpeed: cs,
    relativisticMach: u / (cs * csGamma),
    sonicFourVelocity: uSonic,
    minBernoulli,
  }
}

/** Extract exact Bernoulli invariants (K, J_M, μ) from a hydrodynamic base state at areaFactor. */
export function bernoulliJetFromBase(base: {
  rho: number
  p: number
  vx: number
  areaFactor: number
  eos: GrmhdEos
}): Omit<BernoulliJetParams, 'areaFactor' | 'branch'> {
  const {rho, p, vx, areaFactor, eos} = base
  if (!(rho > 0 && p > 0 && vx > 0 && vx < 1 && areaFactor > 0 && Number.isFinite(rho + p + vx + areaFactor)))
    throw new GrmhdError('invalid-input', 'Invalid base state for Bernoulli jet')
  const W = 1 / Math.sqrt((1 - vx) * (1 + vx))
  const u = W * vx
  const h = 1 + (eos.gamma / (eos.gamma - 1)) * p / rho
  return {
    eos,
    entropyK: p / rho ** eos.gamma,
    massFlux: areaFactor * rho * u,
    bernoulli: h * W,
  }
}

// ---------- Exact steady relativistic magnetized jet / Michel wind ----------

export interface MichelWindLimit {
  /** Michel magnetization parameter σ_M = Φ² Ω_F² / J_M. */
  sigmaM: number
  /** Critical asymptotic radial 4-velocity u_∞ = σ_M^{1/3}. */
  terminalFourVelocity: number
  /** Critical terminal Lorentz factor Γ_∞ = √(1 + σ_M^{2/3}). */
  terminalLorentz: number
  /** Critical Bernoulli energy per unit rest mass μ = (1 + σ_M^{2/3})^{3/2}. */
  bernoulli: number
  /** Asymptotic Poynting-to-matter energy flux ratio σ_∞ = (μ − Γ_∞)/Γ_∞ = σ_M^{2/3}. */
  asymptoticFluxMagnetization: number
}

/** Exact cold conical Michel (1969) critical relativistic magnetized wind asymptotics for σ_M > 0. */
export function michelWindLimit(sigmaM: number): MichelWindLimit {
  if (!(Number.isFinite(sigmaM) && sigmaM > 0))
    throw new RangeError(`michelWindLimit: sigmaM must be finite and > 0 (got ${sigmaM})`)
  const uInf = Math.cbrt(sigmaM)
  const s23 = uInf * uInf
  const wInf = Math.sqrt(1 + s23)
  return {
    sigmaM,
    terminalFourVelocity: uInf,
    terminalLorentz: wInf,
    bernoulli: wInf * (1 + s23),
    asymptoticFluxMagnetization: s23,
  }
}

export interface MagnetizedJetInvariants {
  eos: GrmhdEos
  /** Polytropic entropy constant K = p / ρ^Γ (> 0). */
  entropyK: number
  /** Poloidal magnetic flux Φ = r_⊥ w_⊥ B_p (≠ 0). */
  magneticFlux: number
  /** Rest-mass flux J_M = r_⊥ w_⊥ ρ u_p (> 0). */
  massFlux: number
  /** Ferraro isorotation angular velocity Ω_F = (v_φ − v_p B_φ / B_p) / r_⊥. */
  omegaF: number
  /** Total specific angular momentum L = r_⊥ h u_φ − (Φ / J_M) r_⊥ B_φ. */
  angularMomentum: number
  /** Total Bernoulli energy per unit rest mass μ = h W − (Ω_F Φ / J_M) r_⊥ B_φ (> 1). */
  bernoulli: number
}

export interface MagnetizedJetSolution {
  primitive: GrmhdPrimitive
  lorentz: number
  uPoloidal: number
  uPhi: number
  vPhi: number
  bPoloidal: number
  bPhi: number
  specificEnthalpy: number
  /** Poloidal Alfvén Mach number squared M_A² = ρ h u_p² / B_p². */
  alfvenMach2: number
  /** Matter Bernoulli contribution μ_HD = h W. */
  bernoulliMatter: number
  /** Electromagnetic (Poynting) Bernoulli contribution μ_EM = −(Ω_F Φ / J_M) r_⊥ B_φ. */
  bernoulliEm: number
  /** Poynting-to-matter energy flux ratio σ_flux = μ_EM / μ_HD. */
  fluxMagnetization: number
  /** Comoving magnetization σ = b² / (ρ h). */
  comovingSigma: number
  /** Local fast-point poloidal 4-velocity u_f at this (r_⊥, w_⊥). */
  fastPointU: number
}

/**
 * Extract the exact five steady relativistic MHD invariants (K, Φ, J_M, Ω_F, L, μ) from a physical base state
 * on a flat flux tube with cylindrical radius `radius` and cross-streamline width `width` (default = radius).
 */
export function magnetizedJetFromBase(base: {
  rho: number
  p: number
  vx: number
  vPhi: number
  bPoloidal: number
  bPhi: number
  radius: number
  width?: number
  eos: GrmhdEos
}): MagnetizedJetInvariants {
  const {rho, p, vx, vPhi, bPoloidal: bp, bPhi, radius: r, eos} = base
  const w = base.width ?? r
  if (!(rho > 0 && p > 0 && vx > 0 && r > 0 && w > 0 && bp !== 0 && Number.isFinite(rho + p + vx + vPhi + bp + bPhi + r + w)))
    throw new GrmhdError('invalid-input', 'Invalid base state for magnetized jet')
  const v2 = vx * vx + vPhi * vPhi
  if (!(v2 < 1)) throw new GrmhdError('invalid-state', 'Base state velocity is not subluminal')
  const W = 1 / Math.sqrt(1 - v2)
  const up = W * vx, uphi = W * vPhi
  const h = 1 + (eos.gamma / (eos.gamma - 1)) * p / rho
  const area = r * w
  const phi = area * bp
  const jm = area * rho * up
  const eta = jm / phi
  const omegaF = (vPhi - vx * bPhi / bp) / r
  const L = r * h * uphi - r * bPhi / eta
  const mu = h * W - omegaF * r * bPhi / eta
  if (!(mu > 1)) throw new GrmhdError('invalid-state', `Base state Bernoulli μ = ${mu} must exceed 1`)
  return {
    eos,
    entropyK: p / rho ** eos.gamma,
    magneticFlux: phi,
    massFlux: jm,
    omegaF,
    angularMomentum: L,
    bernoulli: mu,
  }
}

/**
 * Solve the exact steady relativistic magnetized wind/jet algebraic equation (Michel 1969; Camenzind 1986;
 * Beskin 1997) at a flat flux-tube station (r_⊥, w_⊥) for given invariants (K, Φ, J_M, Ω_F, L, μ).
 *
 * Solves on the super-Alfvénic region (M_A² > 1 − Ω_F² r_⊥²):
 *   'super-fast' (default): u_p ≥ u_fast (super-fast-magnetosonic relativistic jet),
 *   'sub-fast': u_A < u_p ≤ u_fast.
 */
export function solveMagnetizedJet(
  inv: MagnetizedJetInvariants,
  radius: number,
  width = radius,
  branch: 'super-fast' | 'sub-fast' = 'super-fast',
): MagnetizedJetSolution {
  const {eos, entropyK: K, magneticFlux: phi, massFlux: jm, omegaF, angularMomentum: L, bernoulli: mu} = inv
  if (!(K > 0 && phi !== 0 && jm > 0 && mu > 1 && radius > 0 && width > 0))
    throw new GrmhdError('invalid-input', 'Magnetized jet requires K > 0, Φ ≠ 0, J_M > 0, μ > 1, r > 0, w > 0')
  const g = eos.gamma, k = g / (g - 1)
  const area = radius * width
  const x = omegaF * radius
  const x2 = x * x
  const phi2 = phi * phi
  const muMinusOL = mu - omegaF * L

  const rhoOf = (u: number) => jm / (area * u)
  const hOf = (u: number) => 1 + k * K * rhoOf(u) ** (g - 1)
  const ma2Of = (u: number) => jm * hOf(u) * u * area / phi2

  // Lower bound uMin where both D(u) = M_A² − 1 + x² > 0 and h W numerator = μ(M_A² − 1) + Ω_F L > 0.
  const ma2Floor = Math.max(0, 1 - x2, 1 - omegaF * L / mu)
  let uMin = 0
  if (ma2Floor > 0) {
    // M_A²(u) is strictly increasing for 1 < Γ ≤ 2. Check limit at u → 0⁺.
    const ma2Tiny = ma2Of(1e-30)
    if (ma2Tiny < ma2Floor) {
      let lo = 1e-30, hi = 1
      while (ma2Of(hi) <= ma2Floor) hi *= 10
      uMin = brentRoot(u => ma2Of(u) - ma2Floor, lo, hi, 1e-14)
    }
  }

  const evalG = (u: number): number => {
    const h = hOf(u)
    const ma2 = jm * h * u * area / phi2
    const denom = ma2 - 1 + x2
    if (!(denom > 0)) return -Infinity
    const hW = (mu * (ma2 - 1) + omegaF * L) / denom
    if (!(hW > 0)) return -Infinity
    const hUphi = (ma2 * (L / radius) - x * muMinusOL) / denom
    return hW * hW - hUphi * hUphi - h * h * (1 + u * u)
  }

  // Upper bound guaranteed to have G(uHi) < 0: as u → ∞, hW → μ while h√(1+u²) → u.
  let uHi = Math.max(2 * mu, uMin * 4, 4)
  while (evalG(uHi) >= 0 && uHi < 1e100) uHi *= 2

  // Log-scan above uMin to bracket the unique fast-magnetosonic peak u_f of G(u).
  const uScanLo = Math.max(uMin * (1 + 1e-9), 1e-10)
  const logLo = Math.log(uScanLo), logHi = Math.log(uHi)
  const samples = 96
  let bestIdx = 0, bestVal = -Infinity
  const gridU = new Float64Array(samples + 1)
  const gridG = new Float64Array(samples + 1)
  for (let i = 0; i <= samples; i++) {
    const u = Math.exp(logLo + (logHi - logLo) * (i / samples))
    const val = evalG(u)
    gridU[i] = u; gridG[i] = val
    if (val > bestVal) { bestVal = val; bestIdx = i }
  }
  // Golden-section refinement of peak u_f in log(u)
  let aL = Math.log(gridU[Math.max(0, bestIdx - 1)]!)
  let bL = Math.log(gridU[Math.min(samples, bestIdx + 1)]!)
  const gr = 0.5 * (Math.sqrt(5) - 1)
  let cL = bL - gr * (bL - aL), dL = aL + gr * (bL - aL)
  let fc = evalG(Math.exp(cL)), fd = evalG(Math.exp(dL))
  for (let it = 0; it < 90 && (bL - aL) > 1e-13; it++) {
    if (fc < fd) { aL = cL; cL = dL; fc = fd; dL = aL + gr * (bL - aL); fd = evalG(Math.exp(dL)) }
    else { bL = dL; dL = cL; fd = fc; cL = bL - gr * (bL - aL); fc = evalG(Math.exp(cL)) }
  }
  const uFast = Math.exp(0.5 * (aL + bL))
  const gFast = evalG(uFast)
  if (gFast < -1e-11 * mu * mu)
    throw new GrmhdError('invalid-input', `No real super-Alfvénic root at r=${radius}, w=${width} (max G = ${gFast})`, {radius, width, gFast})

  let u: number
  if (Math.abs(gFast) <= 1e-12 * mu * mu) {
    u = uFast
  } else if (branch === 'super-fast') {
    u = brentRoot(evalG, uFast, uHi, 1e-14)
  } else {
    let lo = uScanLo
    if (evalG(lo) > 0) {
      while (lo > uMin * (1 + 1e-14) && evalG(lo) > 0) lo = uMin > 0 ? uMin + 0.25 * (lo - uMin) : lo * 0.1
    }
    if (!(evalG(lo) <= 0))
      throw new GrmhdError('invalid-input', 'Sub-fast branch is not bracketed above Alfvén point (flow does not cross zero below u_f)')
    u = brentRoot(evalG, lo, uFast, 1e-14)
  }

  const rho = rhoOf(u)
  const p = K * rho ** g
  const h = hOf(u)
  const ma2 = jm * h * u * area / phi2
  const denom = ma2 - 1 + x2
  const W = (mu * (ma2 - 1) + omegaF * L) / (h * denom)
  const uphi = (ma2 * (L / radius) - x * muMinusOL) / (h * denom)
  const vx = u / W, vPhi = uphi / W
  const bp = phi / area
  const bPhi = (bp / u) * (uphi - W * x)
  const primitive: GrmhdPrimitive = {
    rho, p, vx, vy: vPhi / radius, vz: 0,
    bx: bp, by: bPhi / radius, bz: 0,
  }
  const wScratch = new GrmhdWork()
  const gSample = createMetricSample()
  gSample.gammaYY = radius * radius; gSample.gammaZZ = width * width
  if (!evaluateGrmhd(primitive, gSample, eos, wScratch))
    throw new GrmhdError('invalid-state', 'Solved magnetized jet state failed relativistic validity check')
  const eta = jm / phi
  const bernoulliMatter = h * W
  const bernoulliEm = -omegaF * radius * bPhi / eta
  return {
    primitive,
    lorentz: W,
    uPoloidal: u,
    uPhi: uphi,
    vPhi,
    bPoloidal: bp,
    bPhi,
    specificEnthalpy: h,
    alfvenMach2: ma2,
    bernoulliMatter,
    bernoulliEm,
    fluxMagnetization: bernoulliEm / bernoulliMatter,
    comovingSigma: wScratch.b2 / (rho * h),
    fastPointU: uFast,
  }
}

// ---------- Exact SI ↔ geometric Heaviside–Lorentz scaling ----------

export interface JetSiScaleInput {
  /** Coordinate length unit L_0, metres (> 0). For black-hole jets typically r_g = G M / c². */
  lengthM: number
  /** Rest-mass density unit ρ_0, kg m⁻³ (> 0). Sets pressure unit ρ_0 c² and field unit √(μ_0 ρ_0) c. */
  densityKgM3: number
  /**
   * Dimensionless cross-section factor κ_A converting √(γ_yy γ_zz) L_0² to physical jet cross-sectional area A_SI [m²].
   * Default π (circular cross section of radius R = √γ_yy when γ_yy = γ_zz = R²).
   */
  areaFactor?: number
}

export interface JetSiScale {
  /** Coordinate length unit L_0, m. */
  lengthM: number
  /** Time unit L_0 / c, s. */
  timeS: number
  /** Rest-mass density unit ρ_0, kg m⁻³. */
  densityKgM3: number
  /** Pressure & energy-density unit ρ_0 c², Pa = J m⁻³. */
  pressurePa: number
  /** Magnetic field unit B_0 = √(μ_0 ρ_0) c, T (maps code HL b²/2 to SI B²/(2μ_0)). */
  magneticFieldT: number
  /** Dimensionless cross-section factor κ_A. */
  areaFactor: number
  /** Poloidal magnetic flux unit κ_A L_0² B_0, Wb. */
  magneticFluxWb: number
  /** Mass outflow rate unit κ_A ρ_0 c L_0², kg s⁻¹. */
  massFluxKgS: number
  /** Jet power unit κ_A ρ_0 c³ L_0², W. */
  powerW: number
  /** Angular momentum flux (torque) unit κ_A ρ_0 c² L_0³, N m. */
  torqueNm: number
  /** Angular velocity unit c / L_0, rad s⁻¹. */
  angularVelocityRadS: number
}

/** Construct exact SI ↔ geometric Heaviside–Lorentz conversion factors for jet fluid, fields and powers. */
export function jetSiScale(input: JetSiScaleInput): JetSiScale {
  const {lengthM, densityKgM3} = input
  const areaFactor = input.areaFactor ?? Math.PI
  if (!(Number.isFinite(lengthM) && lengthM > 0)) throw new RangeError(`jetSiScale: lengthM must be > 0 (got ${lengthM})`)
  if (!(Number.isFinite(densityKgM3) && densityKgM3 > 0)) throw new RangeError(`jetSiScale: densityKgM3 must be > 0 (got ${densityKgM3})`)
  if (!(Number.isFinite(areaFactor) && areaFactor > 0)) throw new RangeError(`jetSiScale: areaFactor must be > 0 (got ${areaFactor})`)
  const timeS = lengthM / C
  const pressurePa = densityKgM3 * C * C
  const magneticFieldT = Math.sqrt(VACUUM_PERMEABILITY_HM * densityKgM3) * C
  const areaUnit = areaFactor * lengthM * lengthM
  return {
    lengthM,
    timeS,
    densityKgM3,
    pressurePa,
    magneticFieldT,
    areaFactor,
    magneticFluxWb: areaUnit * magneticFieldT,
    massFluxKgS: areaUnit * densityKgM3 * C,
    powerW: areaUnit * pressurePa * C,
    torqueNm: areaUnit * pressurePa * lengthM,
    angularVelocityRadS: C / lengthM,
  }
}

export interface BlackHoleJetScaleInput {
  /** Black-hole mass M, kg (> 0); sets L_0 = r_g = G M / c². */
  massKg: number
  /** Supply exactly one of `densityKgM3`, `magneticFieldT` (sets ρ_0 = B_0² / (μ_0 c²)), or `massFluxKgS` (sets ρ_0 = Ṁ_0 / (κ_A c r_g²)). */
  densityKgM3?: number
  magneticFieldT?: number
  massFluxKgS?: number
  /** Dimensionless cross-section factor κ_A (default π). */
  areaFactor?: number
}

/** Convenience SI scale anchored to a black hole's gravitational radius L_0 = r_g = G M / c². */
export function jetSiScaleFromBlackHole(input: BlackHoleJetScaleInput): JetSiScale {
  const {gravitationalRadiusM: rg} = kerrScales(input.massKg)
  const areaFactor = input.areaFactor ?? Math.PI
  const provided = [input.densityKgM3, input.magneticFieldT, input.massFluxKgS].filter(v => v !== undefined).length
  if (provided !== 1) throw new RangeError('jetSiScaleFromBlackHole: supply exactly one of densityKgM3, magneticFieldT or massFluxKgS')
  let rho0: number
  if (input.densityKgM3 !== undefined) {
    rho0 = input.densityKgM3
  } else if (input.magneticFieldT !== undefined) {
    if (!(Number.isFinite(input.magneticFieldT) && input.magneticFieldT > 0))
      throw new RangeError(`jetSiScaleFromBlackHole: magneticFieldT must be > 0 (got ${input.magneticFieldT})`)
    rho0 = (input.magneticFieldT * input.magneticFieldT) / (VACUUM_PERMEABILITY_HM * C * C)
  } else {
    const mdot = input.massFluxKgS!
    if (!(Number.isFinite(mdot) && mdot > 0))
      throw new RangeError(`jetSiScaleFromBlackHole: massFluxKgS must be > 0 (got ${mdot})`)
    rho0 = mdot / (areaFactor * C * rg * rg)
  }
  return jetSiScale({lengthM: rg, densityKgM3: rho0, areaFactor})
}
