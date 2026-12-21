// Emission and absorption laws for the transfer solver (transfer.ts). Every medium here works in the rest frame of the
// plasma and reports j_ν [W m⁻³ Hz⁻¹ sr⁻¹] and α_ν [m⁻¹] at a comoving frequency ν; transfer.ts applies g and ℓ.
//
// Scientific content: Kirchhoff's law (thermal j = α B_ν; Rybicki & Lightman 1979 §1.5) and thermal free–free absorption
// (R&L eq. 5.19b). Authored or illustrative content: the grey and power-law media are parameterised by the caller and
// make no claim about any real source. Scattering and magnetised (synchrotron) emissivities are not provided.

import {BOLTZMANN_CONSTANT_JK, PLANCK_CONSTANT_JS, planckSpecificIntensity, type TransferMedium} from './transfer'

/** A per-segment array or one value for every segment. */
export type PerSegment = Float64Array | number

function at(v: PerSegment, i: number): number {
  return typeof v === 'number' ? v : v[i]!
}

/** Medium built from a function that fills j and α; the caller owns the validity of the law. */
export function functionMedium(fn: (segment: number, nuEmitHz: number, out: Float64Array) => void): TransferMedium {
  return {coefficients: fn}
}

/**
 * R&L eq. 5.19b in CGS is α = 3.7×10⁸ T^{−1/2} Z² n_e n_i ν⁻³ (1 − e^{−hν/kT}) ḡ_ff [cm⁻¹], n in cm⁻³. The printed 3.7×10⁸ is
 * the rounded value of (4e⁶/3mhc)(2π/3km)^{1/2} = 3.692×10⁸ (evaluated from CGS constants in the unit tests). Converting
 * n → 10⁻⁶ n and cm⁻¹ → 10² m⁻¹ gives the SI coefficient below.
 */
export const FREE_FREE_COEFFICIENT_SI = 3.692e8 * 1e-12 * 100

/**
 * Thermal bremsstrahlung absorption [m⁻¹], stimulated emission included through (1 − e^{−hν/kT}).
 * Densities in m⁻³, T in K, ν in Hz, `gaunt` the velocity-averaged Gaunt factor ḡ_ff (order unity; R&L give about 1–5
 * for hν/kT between 1 and 10⁻⁴, so pass a value suited to the regime). Valid for a fully ionised, non-degenerate,
 * non-relativistic plasma (kT ≪ m_e c²); no check is made.
 */
export function freeFreeAbsorption(nuHz: number, temperatureK: number, electronDensityM3: number, ionDensityM3: number,
  ionCharge = 1, gaunt = 1): number {
  if (!(Number.isFinite(nuHz) && nuHz > 0 && Number.isFinite(temperatureK) && temperatureK > 0 &&
    Number.isFinite(electronDensityM3) && electronDensityM3 >= 0 && Number.isFinite(ionDensityM3) && ionDensityM3 >= 0 &&
    Number.isFinite(ionCharge) && ionCharge > 0 && Number.isFinite(gaunt) && gaunt > 0))
    throw new RangeError('freeFreeAbsorption: need ν, T, charge and Gaunt factor > 0 and non-negative finite densities')
  const x = PLANCK_CONSTANT_JS * nuHz / (BOLTZMANN_CONSTANT_JK * temperatureK)
  return FREE_FREE_COEFFICIENT_SI * gaunt * ionCharge * ionCharge * electronDensityM3 * ionDensityM3 /
    (Math.sqrt(temperatureK) * nuHz ** 3) * -Math.expm1(-x)
}

export interface ThermalMediumOptions {
  /** Kinetic temperature of each segment, K (≥ 0). */
  temperatureK: PerSegment
  /** Grey absorption [m⁻¹] per segment, or a function of (segment, comoving ν) for a frequency-dependent law. */
  absorption: PerSegment | ((segment: number, nuEmitHz: number) => number)
}

/** LTE medium: α as given, j_ν = α B_ν(T) (Kirchhoff). A large optical depth drives the intensity to B_ν(T). */
export function thermalMedium(options: ThermalMediumOptions): TransferMedium {
  const {temperatureK, absorption} = options
  return {
    coefficients(segment, nuEmitHz, out) {
      const alpha = typeof absorption === 'function' ? absorption(segment, nuEmitHz) : at(absorption, segment)
      out[1] = alpha
      out[0] = alpha === 0 ? 0 : alpha * planckSpecificIntensity(nuEmitHz, at(temperatureK, segment))
    }
  }
}

export interface FreeFreeMediumOptions {
  temperatureK: PerSegment
  electronDensityM3: PerSegment
  /** Ion density, m⁻³; default n_e / Z (charge-neutral single ion species). */
  ionDensityM3?: PerSegment
  /** Ion charge number Z, default 1. */
  ionCharge?: number
  /** ḡ_ff, a constant or a function of (ν, T); default 1. */
  gauntFactor?: number | ((nuHz: number, temperatureK: number) => number)
}

/** LTE thermal bremsstrahlung: α from `freeFreeAbsorption`, j_ν = α B_ν(T). */
export function freeFreeMedium(options: FreeFreeMediumOptions): TransferMedium {
  const z = options.ionCharge ?? 1, gaunt = options.gauntFactor ?? 1
  return {
    coefficients(segment, nuEmitHz, out) {
      const t = at(options.temperatureK, segment), ne = at(options.electronDensityM3, segment)
      const ni = options.ionDensityM3 === undefined ? ne / z : at(options.ionDensityM3, segment)
      if (ne === 0 || ni === 0) { out[0] = 0; out[1] = 0; return }
      const alpha = freeFreeAbsorption(nuEmitHz, t, ne, ni, z, typeof gaunt === 'function' ? gaunt(nuEmitHz, t) : gaunt)
      out[1] = alpha
      out[0] = alpha * planckSpecificIntensity(nuEmitHz, t)
    }
  }
}

export interface PowerLawMediumOptions {
  /** Emissivity at the reference frequency, W m⁻³ Hz⁻¹ sr⁻¹, per segment. */
  emissivity: PerSegment
  /** Absorption at the reference frequency, m⁻¹, per segment (default 0). */
  absorption?: PerSegment
  referenceHz: number
  /** j ∝ ν^{−p}, default 0.7 (illustrative; not tied to any source). */
  emissivityIndex?: number
  /** α ∝ ν^{−q}, default 2.5 (illustrative). */
  absorptionIndex?: number
}

/**
 * Non-thermal parameterised medium j = j₀ (ν/ν₀)^{−p}, α = α₀ (ν/ν₀)^{−q}. The caller supplies amplitude and indices; it does
 * not obey Kirchhoff's law and is meant for tests and authored scenes, not for a specific measured plasma.
 */
export function powerLawMedium(options: PowerLawMediumOptions): TransferMedium {
  const p = options.emissivityIndex ?? 0.7, q = options.absorptionIndex ?? 2.5, nu0 = options.referenceHz
  if (!(Number.isFinite(nu0) && nu0 > 0 && Number.isFinite(p) && Number.isFinite(q))) throw new RangeError('powerLawMedium: referenceHz must be > 0 and indices finite')
  return {
    coefficients(segment, nuEmitHz, out) {
      const ratio = nuEmitHz / nu0
      out[0] = at(options.emissivity, segment) * ratio ** -p
      out[1] = options.absorption === undefined ? 0 : at(options.absorption, segment) * ratio ** -q
    }
  }
}
