// Blandford–Znajek (1977) electromagnetic energy extraction diagnostics for a Kerr black hole in SI units.
//
// References:
//   • Blandford & Znajek (1977, MNRAS 179, 433): force-free magnetosphere around a Kerr hole.
//   • Thorne, Price & MacDonald (1986, Black Holes: The Membrane Paradigm, Ch. IV): horizon impedance Z₀ = μ₀ c.
//   • Tchekhovskoy, Narayan & McKinney (2010, ApJ 711, 50, eq. 9): high-spin expansion f(ω_H) = 1 + 1.38 ω_H² − 9.2 ω_H⁴.
//   • Tchekhovskoy, Narayan & McKinney (2011, MNRAS 418, L79): magnetically arrested disk (MAD) flux φ_MAD ≈ 50 (Gaussian).
//
// Exact SI formulation:
//   P_BZ = (κ / (μ₀ c)) · [4 ν_F (1 − ν_F)] · Ω_H² · Φ_H² · f(ω_H)   [W]
// where:
//   • Φ_H = ½ ∮_H |B_n| dA [Wb] is the unsigned magnetic flux threading one hemisphere of the event horizon,
//   • Ω_H = c a_* / (2 r_+) [rad s⁻¹] is the horizon angular velocity and ω_H = Ω_H r_g / c = a_* / [2 (1 + √(1 − a_*²))],
//   • ν_F = Ω_F / Ω_H ∈ [0, 1] is the field-line-to-horizon angular velocity ratio (optimal match ν_F = 1/2),
//   • κ = 1/(6π) ≈ 0.05305 for a split monopole, κ ≈ 0.044 for a paraboloidal magnetosphere,
//   • μ₀ = 4π × 10⁻⁷ H m⁻¹ (exact pre-2019 SI; accurate to < 10⁻⁹ relative to CODATA 2018), Z₀ = μ₀ c ≈ 376.730 Ω.
//
// Scope: analytic/semi-analytic Kerr horizon electrodynamics (force-free / MAD scaling). It does not solve the 2D
// Grad–Shafranov equation or evolve the Kerr spacetime; it supplies physical energy/flux diagnostics and boundary targets.

import {GRAVITATIONAL_CONSTANT, SPEED_OF_LIGHT_MS as C} from '../../core/physicalConstants'
import {kerrBlackHole} from './kerr'
import type {KerrBlackHole} from './kerr'

/** Vacuum permeability μ₀ = 4π × 10⁻⁷ H m⁻¹ (SI). */
export const VACUUM_PERMEABILITY_HM = 4e-7 * Math.PI
/** Impedance of free space (and stretched Kerr event horizon) Z₀ = μ₀ c ≈ 376.7303 Ω. */
export const HORIZON_IMPEDANCE_OHM = VACUUM_PERMEABILITY_HM * C
/** Proton mass, kg (CODATA 2018). */
export const PROTON_MASS_KG = 1.67262192369e-27
/** Thomson cross section σ_T, m² (CODATA 2018). */
export const THOMSON_CROSS_SECTION_M2 = 6.6524587321e-29

/** Geometric BZ flux factor κ for standard magnetosphere topologies. */
export const BZ_KAPPA_SPLIT_MONOPOLE = 1 / (6 * Math.PI)
export const BZ_KAPPA_PARABOLOIDAL = 0.044
/** Canonical Gaussian dimensionless MAD saturation flux φ_MAD ≈ 50 (Tchekhovskoy et al. 2011). */
export const BZ_MAD_DIMENSIONLESS_FLUX = 50

export type BzTopology = 'split-monopole' | 'paraboloidal'
export type BzSpinModel = 'tnm10' | 'bz77'

export interface BlandfordZnajekInput {
  /** Black-hole mass, kg (> 0). */
  massKg: number
  /** Dimensionless Kerr spin χ = cJ / (GM²) ∈ [0, 1]. */
  spin: number
  /**
   * One-hemisphere event-horizon magnetic flux Φ_H = ½ ∮ |B_n| dA, Wb (≥ 0).
   * Provide either `horizonFluxWb` or `horizonFieldT` (which sets Φ_H = ½ A_H B_H).
   */
  horizonFluxWb?: number
  /** Characteristic normal magnetic field strength at the horizon, T (≥ 0). Ignored if `horizonFluxWb` is given. */
  horizonFieldT?: number
  /** Field-line angular velocity fraction ν_F = Ω_F / Ω_H ∈ [0, 1]. Default 0.5 (maximum power). */
  omegaRatio?: number
  /** Magnetosphere geometry factor κ or preset topology. Default 'split-monopole' (κ = 1/(6π)). */
  topology?: BzTopology | number
  /** High-spin correction: 'tnm10' (6th-order Tchekhovskoy et al. 2010, default) or 'bz77' (leading-order Ω_H²). */
  spinModel?: BzSpinModel
  /** Optional mass accretion rate Ṁ, kg s⁻¹ (> 0), for efficiency η_BZ = P_BZ/(Ṁc²) and dimensionless flux φ_BH. */
  massAccretionRateKgS?: number
  /** Reference MAD dimensionless flux φ_MAD (Gaussian convention, default 50). */
  madFluxLimit?: number
}

export interface BlandfordZnajekDiagnostics {
  blackHole: KerrBlackHole
  /** Dimensionless horizon angular velocity ω_H = Ω_H r_g / c = a_* / [2 (1 + √(1 − a_*²))] ∈ [0, 0.5]. */
  dimensionlessOmegaH: number
  /** Field-line angular velocity Ω_F = ν_F Ω_H, rad s⁻¹. */
  fieldLineAngularVelocityRadS: number
  /** Ratio ν_F = Ω_F / Ω_H. */
  omegaRatio: number
  /** Geometry constant κ used. */
  kappa: number
  /** High-spin correction factor f(ω_H). */
  spinCorrectionFactor: number
  /** One-hemisphere horizon magnetic flux Φ_H, Wb. */
  horizonFluxWb: number
  /** Equivalent area-averaged horizon normal field B_H = Φ_H / (½ A_H), T. */
  equivalentHorizonFieldT: number
  /** Total two-sided Blandford–Znajek electromagnetic jet power P_BZ, W. */
  powerW: number
  /** Electromagnetic torque (angular momentum extraction rate) dJ/dt = P_BZ / Ω_F, N m (0 when Ω_H = 0 or ν_F = 0). */
  torqueNm: number
  /** Rate of rotational energy lost by the black hole Ω_H dJ/dt, W. */
  horizonSpinDownPowerW: number
  /** Horizon entropy-generating dissipation (Ω_H − Ω_F) dJ/dt, W (≥ 0 by the 2nd law for ν_F ∈ (0, 1]). */
  horizonDissipationW: number
  /** Pure-hydrogen Thomson Eddington luminosity L_Edd = 4π G M m_p c / σ_T, W. */
  eddingtonLuminosityW: number
  /** Ratio P_BZ / L_Edd. */
  eddingtonRatio: number
  /** Optional accretion-normalized diagnostics when `massAccretionRateKgS` is supplied. */
  accretion?: {
    massAccretionRateKgS: number
    /** Dimensionless horizon flux φ_BH = √(4π/μ₀) Φ_H / √(Ṁ r_g² c) in the Gaussian TNM11 convention. */
    dimensionlessFluxGaussian: number
    /** Jet launching efficiency η_BZ = P_BZ / (Ṁ c²) (can exceed 1 for high-spin MAD flows). */
    efficiency: number
    /** MAD saturation flux Φ_MAD [Wb] corresponding to `madFluxLimit`. */
    madSaturationFluxWb: number
    /** Ratio Φ_H / Φ_MAD. */
    madFluxFraction: number
  }
}

/** Pure ionized-hydrogen Thomson Eddington luminosity L_Edd = 4π G M m_p c / σ_T, W. */
export function eddingtonLuminosityW(massKg: number): number {
  if (!(Number.isFinite(massKg) && massKg > 0))
    throw new RangeError(`eddingtonLuminosityW: mass must be finite and > 0 (got ${massKg})`)
  return 4 * Math.PI * GRAVITATIONAL_CONSTANT * massKg * PROTON_MASS_KG * C / THOMSON_CROSS_SECTION_M2
}

/** Tchekhovskoy, Narayan & McKinney (2010, eq. 9) high-spin expansion f(ω_H) = 1 + 1.38 ω_H² − 9.2 ω_H⁴. */
export function bzSpinCorrection(dimensionlessOmegaH: number, spinModel: BzSpinModel = 'tnm10'): number {
  if (!(Number.isFinite(dimensionlessOmegaH) && dimensionlessOmegaH >= 0 && dimensionlessOmegaH <= 0.5 + 1e-15))
    throw new RangeError(`bzSpinCorrection: ω_H must be in [0, 0.5] (got ${dimensionlessOmegaH})`)
  if (spinModel === 'bz77') return 1
  if (spinModel !== 'tnm10') throw new RangeError(`bzSpinCorrection: unknown spinModel ${String(spinModel)}`)
  const w2 = dimensionlessOmegaH * dimensionlessOmegaH
  return 1 + 1.38 * w2 - 9.2 * w2 * w2
}

/** Convert one-hemisphere horizon magnetic flux Φ_H [Wb] to the Gaussian TNM11 dimensionless parameter φ_BH. */
export function dimensionlessHorizonFlux(horizonFluxWb: number, massKg: number, massAccretionRateKgS: number): number {
  if (!(Number.isFinite(horizonFluxWb) && horizonFluxWb >= 0))
    throw new RangeError(`dimensionlessHorizonFlux: flux must be finite and ≥ 0 (got ${horizonFluxWb})`)
  if (!(Number.isFinite(massAccretionRateKgS) && massAccretionRateKgS > 0))
    throw new RangeError(`dimensionlessHorizonFlux: accretion rate must be finite and > 0 (got ${massAccretionRateKgS})`)
  const rg = GRAVITATIONAL_CONSTANT * massKg / (C * C)
  if (!(Number.isFinite(rg) && rg > 0)) throw new RangeError(`dimensionlessHorizonFlux: invalid mass ${massKg}`)
  return Math.sqrt(4 * Math.PI / VACUUM_PERMEABILITY_HM) * horizonFluxWb / Math.sqrt(massAccretionRateKgS * rg * rg * C)
}

/** One-hemisphere MAD saturation magnetic flux Φ_MAD [Wb] for a given mass, Ṁ and Gaussian φ_MAD (default 50). */
export function madSaturationFluxWb(massKg: number, massAccretionRateKgS: number, madFluxLimit = BZ_MAD_DIMENSIONLESS_FLUX): number {
  if (!(Number.isFinite(madFluxLimit) && madFluxLimit > 0))
    throw new RangeError(`madSaturationFluxWb: madFluxLimit must be finite and > 0 (got ${madFluxLimit})`)
  if (!(Number.isFinite(massAccretionRateKgS) && massAccretionRateKgS > 0))
    throw new RangeError(`madSaturationFluxWb: accretion rate must be finite and > 0 (got ${massAccretionRateKgS})`)
  const rg = GRAVITATIONAL_CONSTANT * massKg / (C * C)
  if (!(Number.isFinite(rg) && rg > 0)) throw new RangeError(`madSaturationFluxWb: invalid mass ${massKg}`)
  return madFluxLimit * Math.sqrt(VACUUM_PERMEABILITY_HM * massAccretionRateKgS * rg * rg * C / (4 * Math.PI))
}

function resolveKappa(topology: BzTopology | number | undefined): number {
  if (topology === undefined || topology === 'split-monopole') return BZ_KAPPA_SPLIT_MONOPOLE
  if (topology === 'paraboloidal') return BZ_KAPPA_PARABOLOIDAL
  if (typeof topology === 'number' && Number.isFinite(topology) && topology > 0) return topology
  throw new RangeError(`blandfordZnajek: invalid topology/kappa ${String(topology)}`)
}

/** Compute Blandford–Znajek energy extraction, torque, horizon dissipation and MAD/Eddington diagnostics in SI units. */
export function blandfordZnajekDiagnostics(input: BlandfordZnajekInput): BlandfordZnajekDiagnostics {
  const bh = kerrBlackHole(input.massKg, input.spin)
  const omegaRatio = input.omegaRatio ?? 0.5
  if (!(Number.isFinite(omegaRatio) && omegaRatio >= 0 && omegaRatio <= 1))
    throw new RangeError(`blandfordZnajek: omegaRatio must be finite and in [0, 1] (got ${omegaRatio})`)
  const kappa = resolveKappa(input.topology)
  const spinModel = input.spinModel ?? 'tnm10'

  let horizonFluxWb: number
  if (input.horizonFluxWb !== undefined) {
    if (!(Number.isFinite(input.horizonFluxWb) && input.horizonFluxWb >= 0))
      throw new RangeError(`blandfordZnajek: horizonFluxWb must be finite and ≥ 0 (got ${input.horizonFluxWb})`)
    horizonFluxWb = input.horizonFluxWb
  } else if (input.horizonFieldT !== undefined) {
    if (!(Number.isFinite(input.horizonFieldT) && input.horizonFieldT >= 0))
      throw new RangeError(`blandfordZnajek: horizonFieldT must be finite and ≥ 0 (got ${input.horizonFieldT})`)
    horizonFluxWb = 0.5 * bh.horizonAreaM2 * input.horizonFieldT
  } else {
    throw new RangeError('blandfordZnajek: provide either horizonFluxWb or horizonFieldT')
  }

  const omegaH = bh.horizonAngularVelocityRadS
  const dimensionlessOmegaH = omegaH * bh.timeS
  const omegaF = omegaRatio * omegaH
  const spinCorrectionFactor = bzSpinCorrection(dimensionlessOmegaH, spinModel)
  const impedanceFactor = 4 * omegaRatio * (1 - omegaRatio)
  const powerW = (kappa / HORIZON_IMPEDANCE_OHM) * impedanceFactor * omegaH * omegaH * horizonFluxWb * horizonFluxWb * spinCorrectionFactor
  // Torque = (4 κ / Z₀) (Ω_H − Ω_F) Φ_H² f(ω_H) so it stays smooth even as ν_F → 0:
  const torqueNm = (4 * kappa / HORIZON_IMPEDANCE_OHM) * (omegaH - omegaF) * horizonFluxWb * horizonFluxWb * spinCorrectionFactor
  const horizonSpinDownPowerW = omegaH * torqueNm
  const horizonDissipationW = Math.max(0, horizonSpinDownPowerW - powerW)
  const lEdd = eddingtonLuminosityW(input.massKg)
  const equivalentHorizonFieldT = horizonFluxWb / (0.5 * bh.horizonAreaM2)

  let accretion: BlandfordZnajekDiagnostics['accretion']
  if (input.massAccretionRateKgS !== undefined) {
    const mdot = input.massAccretionRateKgS
    const madLimit = input.madFluxLimit ?? BZ_MAD_DIMENSIONLESS_FLUX
    const phiBh = dimensionlessHorizonFlux(horizonFluxWb, input.massKg, mdot)
    const madWb = madSaturationFluxWb(input.massKg, mdot, madLimit)
    accretion = {
      massAccretionRateKgS: mdot,
      dimensionlessFluxGaussian: phiBh,
      efficiency: powerW / (mdot * C * C),
      madSaturationFluxWb: madWb,
      madFluxFraction: horizonFluxWb / madWb,
    }
  }

  return {
    blackHole: bh,
    dimensionlessOmegaH,
    fieldLineAngularVelocityRadS: omegaF,
    omegaRatio,
    kappa,
    spinCorrectionFactor,
    horizonFluxWb,
    equivalentHorizonFieldT,
    powerW,
    torqueNm,
    horizonSpinDownPowerW,
    horizonDissipationW,
    eddingtonLuminosityW: lEdd,
    eddingtonRatio: powerW / lEdd,
    accretion,
  }
}
