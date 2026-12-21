// Local emissivity of a thin relativistic accretion disk and the redshift of its circular-orbit emitters, for use as the
// surface or source of transfer.ts. Equatorial Kerr, Boyer–Lindquist coordinates, Rg = GM/c² = 1, c = 1 in the helpers.
//
// Disk flux (Novikov & Thorne 1973; Page & Thorne 1974, ApJ 191, 499; Thorne 1974, ApJ 191, 507): for a steady thin disk with
// zero torque at the ISCO, the flux leaving each face in the gas rest frame is
//   F(r) = (Ṁ c² / 4π Rg²) ℱ(x),   ℱ(x) = f̃(x) / x,   x = r/Rg,
//   f̃(x) = −Ω̃′ (Ẽ − Ω̃ L̃)⁻² ∫_{x_isco}^{x} (Ẽ − Ω̃ L̃) L̃′ dx′,
// with Ẽ, L̃, Ω̃ the specific energy, angular momentum and angular velocity of the circular geodesic (kerr.ts, BPT 1972)
// in units c², Rg c and c/Rg. The √(−g) = r of the equatorial plane is already folded into the 1/x. The code integrates this
// directly with analytic derivatives; tests compare it to the Page–Thorne closed form, the Newtonian limit
// F → 3GMṀ/(8π r³)(1 − √(r_isco/r)) and the energy balance ∫ Ẽ f̃ dx = 1 − Ẽ_isco (luminosity at infinity from both faces).
//
// Layers: the flux law is scientific for a geometrically thin, optically thick, steady disk; the colour correction and the
// limb-darkening law are caller-authored approximations (see below). Nothing inside the ISCO is radiated (plunging gas
// ignored), the disk is axisymmetric and returns no self-irradiation or returning radiation.

import {SPEED_OF_LIGHT_MS} from '../../core/physicalConstants'
import {kerrIscoRadiusM, kerrScales, type KerrSense} from './kerr'
import {planckSpecificIntensity, STEFAN_BOLTZMANN_WM2K4, type SurfaceEmitter} from './transfer'
import {integrateAdaptive} from './transferQuadrature'

const sign = (sense: KerrSense) => (sense === 'prograde' ? 1 : -1)

interface Orbit {e: number, l: number, omega: number, dl: number, dOmega: number}

/** Circular-orbit E, L, Ω and their radial derivatives at x = r/Rg for spin χ and orbit sign s (+1 prograde). Requires x > r_ph. */
function circularOrbit(x: number, chi: number, s: number): Orbit {
  const sq = Math.sqrt(x), x32 = x * sq
  const d = 1 - 3 / x + 2 * s * chi / x32
  if (!(d > 0)) throw new RangeError(`circular orbit: no timelike geodesic at x = ${x} (spin ${chi})`)
  const sd = Math.sqrt(d)
  const n = x * x - 2 * s * chi * sq + chi * chi
  const e = (1 - 2 / x + s * chi / x32) / sd
  const l = s * n / (x32 * sd)
  const den = x32 + s * chi
  const dn = 2 * x - s * chi / sq
  const dd = 3 / (x * x) - 3 * s * chi / (x * x32)
  return {e, l, omega: s / den, dl: l * (dn / n - 1.5 / x - dd / (2 * d)), dOmega: -s * 1.5 * sq / (den * den)}
}

/** dimensionless Page–Thorne integrand (Ẽ − Ω̃ L̃) L̃′. */
function pageThorneIntegrand(x: number, chi: number, s: number): number {
  const o = circularOrbit(x, chi, s)
  return (o.e - o.omega * o.l) * o.dl
}

export interface NovikovThorneParameters {
  massKg: number
  /** χ = cJ/(GM²) ∈ [0, 1]. Prograde χ = 1 is rejected: its ISCO coincides with the horizon limit. */
  spin: number
  /** Disk rotation relative to the hole's spin, default 'prograde'. */
  sense?: KerrSense
  /** Mass accretion rate Ṁ, kg s⁻¹ (> 0). */
  accretionRateKgS: number
}

export interface NovikovThorneDisk {
  readonly massKg: number
  readonly spin: number
  readonly sense: KerrSense
  readonly accretionRateKgS: number
  readonly gravitationalRadiusM: number
  readonly iscoRadiusM: number
  /** 1 − Ẽ_isco: radiative efficiency; L_∞ = efficiency × Ṁ c². */
  readonly radiativeEfficiency: number
  /** ℱ(x) with F = Ṁ c²/(4π Rg²) ℱ; zero for x ≤ x_isco. */
  dimensionlessFlux(x: number): number
  /** Flux per face in the gas rest frame, W m⁻²; zero at and inside the ISCO. */
  fluxWm2(radiusM: number): number
  /** Flux for many radii (any order); one adaptive integral per ascending interval. `out` has the same length. */
  fluxInto(radiusM: ArrayLike<number>, out: Float64Array): Float64Array
  /** (F/σ)^{1/4}, K. */
  effectiveTemperatureK(radiusM: number): number
  /** Luminosity at infinity from both faces between the ISCO and `outerRadiusM` (default ∞), W. */
  luminosityW(outerRadiusM?: number): number
}

/** Steady Novikov–Thorne thin disk with the Page–Thorne flux integral. */
export function createNovikovThorneDisk(p: NovikovThorneParameters): NovikovThorneDisk {
  const sense = p.sense ?? 'prograde', s = sign(sense), chi = p.spin
  if (!(Number.isFinite(p.massKg) && p.massKg > 0 && Number.isFinite(chi) && chi >= 0 && chi <= 1))
    throw new RangeError(`Novikov–Thorne disk: mass must be > 0 and spin in [0, 1] (mass ${p.massKg}, spin ${chi})`)
  if (!(Number.isFinite(p.accretionRateKgS) && p.accretionRateKgS > 0)) throw new RangeError('Novikov–Thorne disk: accretionRateKgS must be finite and > 0')
  if (chi === 1 && s > 0) throw new RangeError('Novikov–Thorne disk: extremal prograde disk (ISCO at the horizon limit) is not supported; use spin < 1')
  const rg = kerrScales(p.massKg).gravitationalRadiusM
  const iscoM = kerrIscoRadiusM(p.massKg, chi, sense), xIn = iscoM / rg
  const inner = circularOrbit(xIn, chi, s)
  const prefactor = p.accretionRateKgS * SPEED_OF_LIGHT_MS ** 2 / (4 * Math.PI * rg * rg)
  const integrand = (x: number) => pageThorneIntegrand(x, chi, s)
  const flux = (x: number, integral: number) => {
    const o = circularOrbit(x, chi, s), w = o.e - o.omega * o.l
    return Math.max(0, -o.dOmega / (w * w) * integral / x)
  }
  const checkRadius = (r: number) => {
    if (!(Number.isFinite(r) && r > 0)) throw new RangeError(`Novikov–Thorne disk: radius must be finite and > 0 (got ${r})`)
  }
  const dimensionlessFlux = (x: number) => {
    if (!(x > xIn)) return 0
    return flux(x, integrateAdaptive(integrand, xIn, x).value)
  }
  return {
    massKg: p.massKg, spin: chi, sense, accretionRateKgS: p.accretionRateKgS, gravitationalRadiusM: rg,
    iscoRadiusM: iscoM, radiativeEfficiency: 1 - inner.e,
    dimensionlessFlux(x) { checkRadius(x); return dimensionlessFlux(x) },
    fluxWm2(radiusM) { checkRadius(radiusM); return prefactor * dimensionlessFlux(radiusM / rg) },
    fluxInto(radiusM, out) {
      const n = radiusM.length
      if (out.length !== n) throw new RangeError('fluxInto: output length must match the radius list')
      const order = new Uint32Array(n)
      for (let i = 0; i < n; i++) { checkRadius(radiusM[i]!); order[i] = i }
      order.sort((a, b) => radiusM[a]! - radiusM[b]!)
      let x0 = xIn, accumulated = 0
      for (let k = 0; k < n; k++) {
        const i = order[k]!, x = radiusM[i]! / rg
        if (!(x > xIn)) { out[i] = 0; continue }
        if (x > x0) accumulated += integrateAdaptive(integrand, x0, x).value
        x0 = Math.max(x0, x)
        out[i] = prefactor * flux(x, accumulated)
      }
      return out
    },
    effectiveTemperatureK(radiusM) {
      checkRadius(radiusM)
      return (prefactor * dimensionlessFlux(radiusM / rg) / STEFAN_BOLTZMANN_WM2K4) ** 0.25
    },
    luminosityW(outerRadiusM = Infinity) {
      if (!(outerRadiusM > iscoM)) return 0
      const g = (x: number) => circularOrbit(x, chi, s).e * flux(x, integrateAdaptive(integrand, xIn, x).value) * x
      // Ẽ f̃ = Ẽ ℱ x; the factor 4π r E F dr over both faces reduces to Ṁ c² Ẽ f̃ dx.
      const xOut = outerRadiusM / rg
      let sum: number
      if (Number.isFinite(xOut)) sum = integrateAdaptive(g, xIn, xOut, {relTol: 1e-11}).value
      else {
        const split = 100 * xIn
        // tail with t = 1/x: ∫ g dx = ∫ g(1/t) / t² dt over (0, 1/split); g ~ 1.5/x² keeps the integrand finite at t → 0.
        sum = integrateAdaptive(g, xIn, split, {relTol: 1e-11}).value +
          integrateAdaptive(t => g(1 / t) / (t * t), 0, 1 / split, {relTol: 1e-11}).value
      }
      return p.accretionRateKgS * SPEED_OF_LIGHT_MS ** 2 * sum
    }
  }
}

/** Page–Thorne in the √r form (their eq. 15n), as an independent check on the integral: ℱ(x) for spin 0 < a < 1, prograde. */
export function pageThorneClosedFormFlux(spin: number, radiusRg: number): number {
  const a = spin
  if (!(a > 0 && a < 1)) throw new RangeError('pageThorneClosedFormFlux: spin must be in (0, 1)')
  const rIsco = kerrIscoRadiusM(1, a, 'prograde') / kerrScales(1).gravitationalRadiusM
  const x = Math.sqrt(radiusRg), x0 = Math.sqrt(rIsco)
  if (!(x > x0)) return 0
  const th = Math.acos(a) / 3
  const x1 = 2 * Math.cos(th - Math.PI / 3), x2 = 2 * Math.cos(th + Math.PI / 3), x3 = -2 * Math.cos(th)
  const term = (xi: number, xj: number, xk: number) =>
    3 * (xi - a) ** 2 / (xi * (xi - xj) * (xi - xk)) * Math.log((x - xi) / (x0 - xi))
  const bracket = x - x0 - 1.5 * a * Math.log(x / x0) - term(x1, x2, x3) - term(x2, x1, x3) - term(x3, x1, x2)
  return 1.5 * bracket / (x ** 4 * (x ** 3 - 3 * x + 2 * a))
}

// ───────────────────────── redshift of circular-orbit emitters ─────────────────────────

export interface CircularFourVelocity {
  /** u^t (dimensionless, = dt/dτ with c = 1). */
  ut: number
  /** u^φ = Ω u^t in units c/Rg. */
  uphi: number
  /** Ω in c/Rg, positive along +spin. */
  omega: number
}

/** Four-velocity of a circular equatorial geodesic from the Kerr metric (BL, Rg = c = 1): u^t = (−g_tt − 2 g_tφ Ω − g_φφ Ω²)^{−1/2}. */
export function circularFourVelocity(spin: number, radiusRg: number, sense: KerrSense = 'prograde'): CircularFourVelocity {
  if (!(Number.isFinite(spin) && spin >= 0 && spin <= 1 && Number.isFinite(radiusRg) && radiusRg > 0)) throw new RangeError('circularFourVelocity: need spin in [0, 1] and radius > 0')
  const s = sign(sense), x = radiusRg
  const omega = s / (x * Math.sqrt(x) + s * spin)
  const norm = 1 - 2 / x + 4 * spin * omega / x - omega * omega * (x * x + spin * spin + 2 * spin * spin / x)
  if (!(norm > 0)) throw new RangeError(`circularFourVelocity: no timelike circular orbit at ${x} Rg (spin ${spin}, ${sense})`)
  const ut = 1 / Math.sqrt(norm)
  return {ut, uphi: omega * ut, omega}
}

/**
 * g = ν_obs/ν_emit of a photon reaching infinity from a circular-orbit emitter: g = 1/[u^t (1 − Ω b)], with the photon's
 * conserved b = L_z/E in Rg, signed about the +spin axis (Cunningham 1975, ApJ 202, 788; Luminet 1979). For a ray that
 * arrives at a screen point with Bardeen coordinate α and inclination i, b = −α sin i.
 */
export function diskRedshift(spin: number, radiusRg: number, sense: KerrSense, impactParameterRg: number): number {
  if (!Number.isFinite(impactParameterRg)) throw new RangeError('diskRedshift: impact parameter must be finite')
  const u = circularFourVelocity(spin, radiusRg, sense)
  const denominator = u.ut * (1 - u.omega * impactParameterRg)
  if (!(denominator > 0)) throw new RangeError('diskRedshift: photon is not future-directed in the emitter frame (1 − Ω b ≤ 0)')
  return 1 / denominator
}

/**
 * cos θ_e between the photon and the disk normal in the emitter frame, |k_θ| g / (r |k_t|). `kTheta` is the covariant
 * θ-component (units of k·Rg), `kT` the covariant t-component (so |k_t| = E_∞), `radiusRg` the emission radius and `g` the
 * redshift from `diskRedshift`. Throws when the result exceeds 1 by more than rounding (inconsistent inputs).
 */
export function diskEmissionCosine(kTheta: number, kT: number, radiusRg: number, redshift: number): number {
  if (!(Number.isFinite(kTheta) && Number.isFinite(kT) && kT !== 0 && radiusRg > 0 && redshift > 0)) throw new RangeError('diskEmissionCosine: invalid inputs')
  const mu = Math.abs(kTheta) * redshift / (radiusRg * Math.abs(kT))
  if (mu > 1 + 1e-8) throw new RangeError(`diskEmissionCosine: cos θ_e = ${mu} > 1; kθ, k_t, r and g are inconsistent`)
  return Math.min(1, mu)
}

// ───────────────────────── local surface intensity ─────────────────────────

export type LimbDarkening = 'isotropic' | 'electron-scattering'

export interface DiskAtmosphere {
  /** Spectral hardening f; I_ν = f⁻⁴ B_ν(f T_eff) conserves the flux. Default 1 (pure blackbody). Authored: pick a value for the regime. */
  colorCorrection?: number
  /** 'isotropic' (default) or the approximate electron-scattering law I ∝ 1 + 2.06 μ. */
  limbDarkening?: LimbDarkening
}

const LIMB_COEFFICIENT = 2.06

/** Angular factor a(μ) normalised so that ∫₀¹ a(μ) 2μ dμ = 1; the outgoing flux is then π times the isotropic intensity. */
export function limbDarkeningFactor(law: LimbDarkening, cosEmission: number): number {
  if (!(cosEmission >= 0 && cosEmission <= 1)) throw new RangeError(`limbDarkeningFactor: cos θ_e must be in [0, 1] (got ${cosEmission})`)
  if (law === 'isotropic') return 1
  if (law === 'electron-scattering') return (1 + LIMB_COEFFICIENT * cosEmission) / (1 + 2 * LIMB_COEFFICIENT / 3)
  throw new RangeError(`limbDarkeningFactor: unknown law ${String(law)}`)
}

/**
 * Specific intensity leaving the disk surface in the gas frame, W m⁻² Hz⁻¹ sr⁻¹, at comoving ν and emission cosine μ:
 * a(μ) f⁻⁴ B_ν(f T_eff). Its flux over the outgoing hemisphere is f⁻⁴ ∫ π B_ν(f T) dν = σ T_eff⁴ for any f and law.
 */
export function diskSurfaceIntensity(effectiveTemperatureK: number, nuEmitHz: number, cosEmission: number, atmosphere: DiskAtmosphere = {}): number {
  const f = atmosphere.colorCorrection ?? 1
  if (!(Number.isFinite(f) && f > 0)) throw new RangeError('diskSurfaceIntensity: colorCorrection must be finite and > 0')
  if (effectiveTemperatureK === 0) return 0
  return limbDarkeningFactor(atmosphere.limbDarkening ?? 'isotropic', cosEmission) * planckSpecificIntensity(nuEmitHz, f * effectiveTemperatureK) / f ** 4
}

export interface DiskSurfaceEmitterOptions extends DiskAtmosphere {
  /** T_eff of the disk point hit by each ray, K. */
  effectiveTemperatureK: Float64Array
  /** cos θ_e of each ray at the hit, from `diskEmissionCosine`. */
  cosEmission: Float64Array
}

/** Adapter that lets integrateTransfer terminate rays on the disk surface. Index = ray. */
export function diskSurfaceEmitter(options: DiskSurfaceEmitterOptions): SurfaceEmitter {
  const {effectiveTemperatureK, cosEmission, ...atmosphere} = options
  return {specificIntensity: (ray, nuEmitHz) => diskSurfaceIntensity(effectiveTemperatureK[ray]!, nuEmitHz, cosEmission[ray]!, atmosphere)}
}
