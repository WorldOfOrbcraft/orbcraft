// Capability 5: Optically thin, self-absorbed synchrotron, bremsstrahlung, and thermal Compton cooling budget.
//
// References:
//   • Svensson (1982, ApJ 258, 335, eqs. 16, 20–21); Narayan & Yi (1995, ApJ 452, 710, eqs. 3.4–3.7):
//     relativistic thermal electron–ion and electron–electron bremsstrahlung cooling rates.
//   • Rybicki & Lightman (1979), Radiative Processes in Astrophysics, §§5.2, 6.1, 7.2:
//     exact Larmor synchrotron power ⟨γ² − 1⟩ = 3 θ_e K_3(1/θ_e)/K_2(1/θ_e) and Compton cooling.
//   • Mahadevan, Narayan & Yi (1996, ApJ 465, 327, eq. 29):
//     angle-averaged thermal synchrotron spectrum M(x_M) used for single-zone Kirchhoff SSA suppression.
//   • Dermer, Liang & Canfield (1991, ApJ 369, 410); Narayan & Yi (1995, §3.3):
//     single-zone thermal Comptonization enhancement factor η_Comp.

import {planckSpecificIntensity} from './transfer'
import {
  assertNonNegativeFinite,
  assertPositiveFinite,
  BOLTZMANN_CONSTANT_JK,
  CLASSICAL_ELECTRON_RADIUS_M,
  ELECTRON_MASS_KG,
  ELECTRON_REST_ENERGY_J,
  ELEMENTARY_CHARGE_C,
  FINE_STRUCTURE_CONSTANT,
  PLANCK_CONSTANT_JS,
  SPEED_OF_LIGHT_MS,
  THOMSON_CROSS_SECTION_M2,
  VACUUM_PERMEABILITY_HM,
} from './twoTemperatureTypes'
import type {TwoTemperatureState} from './twoTemperatureTypes'

/** 2 exp(-γ_E) ≈ 1.1229189671337703 (Euler constant factor in ultrarelativistic bremsstrahlung). */
const TWO_ETA_E = 2 * Math.exp(-0.5772156649015328606)
/** Exact Svensson (1982) non-relativistic e–e quadrupole bremsstrahlung factor (20/(9√π))(44 - 3π²). */
const SVENSSON_EE_NR_COEFF = (20 / (9 * Math.sqrt(Math.PI))) * (44 - 3 * Math.PI * Math.PI)
/** Prefactor σ_T c α_f m_e c² [W m³]. */
const BREM_EI_PREFACTOR_WM3 = THOMSON_CROSS_SECTION_M2 * SPEED_OF_LIGHT_MS * FINE_STRUCTURE_CONSTANT * ELECTRON_REST_ENERGY_J
/** Prefactor r_e² c α_f m_e c² [W m³] = (3/(8π)) σ_T c α_f m_e c². */
const BREM_EE_PREFACTOR_WM3 =
  CLASSICAL_ELECTRON_RADIUS_M * CLASSICAL_ELECTRON_RADIUS_M * SPEED_OF_LIGHT_MS * FINE_STRUCTURE_CONSTANT * ELECTRON_REST_ENERGY_J

export interface CoolingBudgetOptions {
  /** Comoving magnetic field strength B, T (≥ 0; default 0). */
  readonly magneticFieldT?: number
  /** Ambient isotropic radiation energy density u_rad, J m⁻³ (≥ 0; default 0). */
  readonly radiationEnergyDensityJm3?: number
  /** Effective ambient radiation temperature T_rad, K (≥ 0; default 0). When T_rad > T_e, IC heats electrons (negative cooling). */
  readonly radiationTemperatureK?: number
  /**
   * Optional characteristic emitting/scattering thickness H [m] (> 0).
   * When provided:
   *  - Computes Thomson optical depth τ_T = n_e σ_T H and Compton y-parameter.
   *  - Applies single-zone Kirchhoff escape-probability synchrotron self-absorption suppression
   *    using the Mahadevan, Narayan & Yi (1996) thermal emissivity normalized to exact Maxwell–Jüttner power.
   */
  readonly scaleHeightM?: number
  /** Include electron–electron bremsstrahlung (default true). */
  readonly includeElectronElectronBremsstrahlung?: boolean
  /**
   * Include local self-Comptonization enhancement of synchrotron + bremsstrahlung photons
   * via Dermer, Liang & Canfield (1991) when `scaleHeightM` is supplied (default false, to keep external IC distinct).
   */
  readonly includeSelfComptonEnhancement?: boolean
}

export interface CoolingBudget {
  /** Electron–ion thermal bremsstrahlung cooling rate Λ_{br,ei}, W m⁻³. */
  readonly bremsstrahlungEiWm3: number
  /** Electron–electron thermal bremsstrahlung cooling rate Λ_{br,ee}, W m⁻³. */
  readonly bremsstrahlungEeWm3: number
  /** Total thermal bremsstrahlung cooling rate Λ_br = Λ_{br,ei} + Λ_{br,ee}, W m⁻³. */
  readonly bremsstrahlungTotalWm3: number
  /** Exact optically thin Maxwell–Jüttner cyclo-synchrotron cooling rate Λ_{syn,thin}, W m⁻³. */
  readonly synchrotronThinWm3: number
  /** Effective synchrotron cooling rate after single-zone SSA suppression (equals synchrotronThinWm3 if no scaleHeightM), W m⁻³. */
  readonly synchrotronEffectiveWm3: number
  /** Synchrotron self-absorption suppression factor Λ_{syn,eff} / Λ_{syn,thin} ∈ [0, 1]. */
  readonly synchrotronEscapeFraction: number
  /** Estimated synchrotron self-absorption frequency ν_c where τ_ν(H) = 1, Hz (0 if B = 0 or no scaleHeightM). */
  readonly selfAbsorptionFrequencyHz: number
  /** External inverse-Compton cooling rate Λ_IC against ambient u_rad (negative if T_rad > T_e), W m⁻³. */
  readonly inverseComptonWm3: number
  /** Local self-Comptonized excess power (η_Comp - 1) Λ_syn,eff if `includeSelfComptonEnhancement` is enabled, W m⁻³. */
  readonly selfComptonWm3: number
  /** Total net electron radiative cooling rate Λ_e, W m⁻³. */
  readonly totalElectronCoolingWm3: number
  /** Magnetic energy density u_B = B² / (2 μ₀), J m⁻³. */
  readonly magneticEnergyDensityJm3: number
  /** Electron radiative cooling timescale t_{cool,e} = u_e / Λ_e, s (Infinity when Λ_e ≤ 0). */
  readonly electronCoolingTimeS: number
  /** Total plasma cooling timescale through electrons t_{cool,tot} = (u_i + u_e) / Λ_e, s (Infinity when Λ_e ≤ 0). */
  readonly totalCoolingTimeS: number
  /** Thomson optical depth τ_T = n_e σ_T H (0 if no scaleHeightM). */
  readonly thomsonOpticalDepth: number
  /** Thermal Compton y-parameter y = 4 θ_e h_e(θ_e) max(τ_T, τ_T²) (0 if no scaleHeightM). */
  readonly comptonY: number
  /** Single-zone self-Compton enhancement factor η_Comp ≥ 1 (1 if not enabled or no scaleHeightM). */
  readonly comptonEnhancementFactor: number
}

/** Relativistic electron–ion bremsstrahlung shape function F_ei(θ_e) (Svensson 1982; Narayan & Yi 1995, eq. 3.5). */
export function bremsstrahlungEiFactor(thetaE: number): number {
  assertPositiveFinite(thetaE, 'thetaE')
  if (thetaE < 1) {
    return 4 * Math.sqrt((2 * thetaE) / (Math.PI * Math.PI * Math.PI)) * (1 + 1.781 * Math.pow(thetaE, 1.34))
  }
  return ((9 * thetaE) / (2 * Math.PI)) * (Math.log(TWO_ETA_E * thetaE + 0.48) + 1.5)
}

/** Relativistic electron–electron bremsstrahlung shape function F_ee(θ_e) (Svensson 1982, eqs. 20–21; Narayan & Yi 1995, eqs. 3.6–3.7). */
export function bremsstrahlungEeFactor(thetaE: number): number {
  assertPositiveFinite(thetaE, 'thetaE')
  if (thetaE < 1) {
    return (
      SVENSSON_EE_NR_COEFF *
      Math.pow(thetaE, 1.5) *
      (1 + 1.1 * thetaE + thetaE * thetaE - 1.25 * Math.pow(thetaE, 2.5))
    )
  }
  return 24 * thetaE * (Math.log(TWO_ETA_E * thetaE) + 1.25)
}

/**
 * Angle-averaged ultrarelativistic thermal synchrotron spectral shape M(x_M)
 * (Mahadevan, Narayan & Yi 1996, ApJ 465, 327, eq. 29), where x_M = 2 ν / (3 ν_B θ_e²).
 */
function mahadevanSynchrotronShape(xM: number): number {
  const cbrtX = Math.cbrt(xM)
  const expArg = -1.8899 * cbrtX
  if (expArg < -700) return 0
  const sqrtX = Math.sqrt(xM)
  const qrtX = Math.sqrt(sqrtX)
  return (4.0505 / Math.sqrt(cbrtX)) * (1 + 0.4 / qrtX + 0.5316 / sqrtX) * Math.exp(expArg)
}

/**
 * Single-zone Kirchhoff escape-probability synchrotron self-absorption suppression:
 *   Λ_{syn,eff} = ∫₀^∞ 4π j_ν [(1 - e^{-τ_ν}) / τ_ν] dν,   τ_ν = j_ν H / B_ν(T_e),
 * with j_ν normalized so ∫₀^∞ 4π j_ν dν = Λ_{syn,thin} identically.
 */
function computeSelfAbsorbedSynchrotron(
  synThinWm3: number,
  magneticFieldT: number,
  temperatureK: number,
  thetaE: number,
  scaleHeightM: number,
): { readonly effectiveWm3: number, readonly selfAbsorptionFrequencyHz: number } {
  if (!(synThinWm3 > 0 && magneticFieldT > 0)) {
    return {effectiveWm3: 0, selfAbsorptionFrequencyHz: 0}
  }
  const nuB = (ELEMENTARY_CHARGE_C * magneticFieldT) / (2 * Math.PI * ELECTRON_MASS_KG)
  // Smooth characteristic frequency ν_0 = ν_B (1 + 1.5 θ_e²) covering cyclotron (θ_e ≪ 1) to synchrotron (θ_e ≫ 1).
  const nuChar = nuB * (1 + 1.5 * thetaE * thetaE)

  // Log-spaced quadrature over x = ν / ν_Char ∈ [1e-12, 5e4] (where M(x) drops below 1e-20).
  const nGrid = 320
  const lnMin = Math.log(1e-12)
  const lnMax = Math.log(5e4)
  const dLn = (lnMax - lnMin) / nGrid

  // First pass: normalize the spectral shape S(ν) = x M(x) so ∫ S(ν) dν = 1.
  // Because M(x) dx = x M(x) d(ln x), integrate w_j = x_j * (x_j M(x_j)) * dLn.
  const xs = new Float64Array(nGrid + 1)
  const shapeWeight = new Float64Array(nGrid + 1)
  let rawNorm = 0
  for (let i = 0; i <= nGrid; i++) {
    const x = Math.exp(lnMin + i * dLn)
    xs[i] = x
    const trap = i === 0 || i === nGrid ? 0.5 : 1
    // Spectral emissivity j_ν ∝ x M(x), so j_ν dν ∝ ν_char * x² M(x) d(ln x)
    const w = trap * x * x * mahadevanSynchrotronShape(x) * dLn
    shapeWeight[i] = w
    rawNorm += w
  }
  if (!(rawNorm > 0)) {
    return {effectiveWm3: synThinWm3, selfAbsorptionFrequencyHz: 0}
  }

  let effectiveWm3 = 0
  let nuSelfAbs = 0
  let prevTau = Infinity
  let prevNu = 0

  for (let i = 0; i <= nGrid; i++) {
    const x = xs[i]!
    const nu = nuChar * x
    // 4π j_ν dν = synThinWm3 * shapeWeight[i] / rawNorm ⇒ j_ν = (synThinWm3 / (4π)) * (x M(x) / (rawNorm * nuChar))
    const dPowerThin = synThinWm3 * (shapeWeight[i]! / rawNorm)
    const jNu = (synThinWm3 / (4 * Math.PI * rawNorm * nuChar)) * x * mahadevanSynchrotronShape(x)
    const bNu = planckSpecificIntensity(nu, temperatureK)
    const tau = bNu > 0 ? (jNu * scaleHeightM) / bNu : jNu > 0 ? Infinity : 0

    let esc: number
    if (tau <= 1e-8) {
      esc = 1 - 0.5 * tau
    } else if (tau > 700) {
      esc = 1 / tau
    } else {
      esc = -Math.expm1(-tau) / tau
    }
    effectiveWm3 += dPowerThin * esc

    // Track highest frequency crossing where τ_ν drops through 1.
    if (i > 0 && prevTau >= 1 && tau < 1 && Number.isFinite(prevTau) && prevTau > 0 && tau > 0) {
      const frac = Math.log(prevTau) / Math.log(prevTau / tau)
      nuSelfAbs = Math.exp(Math.log(prevNu) + frac * (Math.log(nu) - Math.log(prevNu)))
    }
    prevTau = tau
    prevNu = nu
  }

  return {
    effectiveWm3: Math.min(effectiveWm3, synThinWm3),
    selfAbsorptionFrequencyHz: nuSelfAbs,
  }
}

/**
 * Compute the complete volumetric radiative cooling budget for a two-temperature accretion plasma cell.
 *
 * Channels:
 *  1. Relativistic thermal e–i and e–e bremsstrahlung (Svensson 1982; Narayan & Yi 1995).
 *  2. Exact Maxwell–Jüttner cyclo-synchrotron cooling Λ_{syn,thin} = 4 n_e σ_T c u_B θ_e h_e(θ_e),
 *     with optional single-zone Kirchhoff SSA suppression when `scaleHeightM` is given.
 *  3. Relativistic thermal inverse-Compton cooling Λ_IC = 4 n_e σ_T c u_rad (θ_e − θ_rad) h_e(θ_e),
 *     plus optional Dermer–Liang–Canfield (1991) local self-Comptonization enhancement.
 */
export function twoTemperatureCoolingBudget(
  state: TwoTemperatureState,
  options: CoolingBudgetOptions = {},
): CoolingBudget {
  const B = options.magneticFieldT ?? 0
  const uRad = options.radiationEnergyDensityJm3 ?? 0
  const tRad = options.radiationTemperatureK ?? 0
  const includeEe = options.includeElectronElectronBremsstrahlung ?? true
  const includeSelfCompton = options.includeSelfComptonEnhancement ?? false

  assertNonNegativeFinite(B, 'magneticFieldT')
  assertNonNegativeFinite(uRad, 'radiationEnergyDensityJm3')
  assertNonNegativeFinite(tRad, 'radiationTemperatureK')
  if (options.scaleHeightM !== undefined) {
    assertPositiveFinite(options.scaleHeightM, 'scaleHeightM')
  }

  const ne = state.electrons.numberDensityM3
  const ni = state.ions.numberDensityM3
  const thetaE = state.electrons.theta
  const he = state.electrons.specificEnthalpy

  // 1. Relativistic thermal bremsstrahlung (e-i and e-e)
  const bremsstrahlungEiWm3 =
    state.composition.meanSquaredIonCharge * ne * ni * BREM_EI_PREFACTOR_WM3 * bremsstrahlungEiFactor(thetaE)
  const bremsstrahlungEeWm3 = includeEe ? ne * ne * BREM_EE_PREFACTOR_WM3 * bremsstrahlungEeFactor(thetaE) : 0
  const bremsstrahlungTotalWm3 = bremsstrahlungEiWm3 + bremsstrahlungEeWm3

  // 2. Exact Maxwell–Jüttner thermal cyclo-synchrotron cooling: (4/3) n_e σ_T c u_B ⟨γ² − 1⟩ = 4 n_e σ_T c u_B θ_e h_e(θ_e)
  const magneticEnergyDensityJm3 = (B * B) / (2 * VACUUM_PERMEABILITY_HM)
  const synchrotronThinWm3 = 4 * ne * THOMSON_CROSS_SECTION_M2 * SPEED_OF_LIGHT_MS * magneticEnergyDensityJm3 * thetaE * he

  let synchrotronEffectiveWm3 = synchrotronThinWm3
  let selfAbsorptionFrequencyHz = 0
  let thomsonOpticalDepth = 0
  let comptonY = 0
  let comptonEnhancementFactor = 1
  let selfComptonWm3 = 0

  if (options.scaleHeightM !== undefined) {
    const H = options.scaleHeightM
    thomsonOpticalDepth = ne * THOMSON_CROSS_SECTION_M2 * H
    // Mean fractional photon energy amplification per scattering A - 1 = 4 θ_e h_e(θ_e) (→ 4 θ_e NR, 16 θ_e² UR)
    const amplification = 4 * thetaE * he
    comptonY = amplification * Math.max(thomsonOpticalDepth, thomsonOpticalDepth * thomsonOpticalDepth)

    if (synchrotronThinWm3 > 0) {
      const ssa = computeSelfAbsorbedSynchrotron(synchrotronThinWm3, B, state.electrons.temperatureK, thetaE, H)
      synchrotronEffectiveWm3 = ssa.effectiveWm3
      selfAbsorptionFrequencyHz = ssa.selfAbsorptionFrequencyHz
    }

    if (includeSelfCompton && synchrotronEffectiveWm3 > 0 && selfAbsorptionFrequencyHz > 0) {
      // Dermer, Liang & Canfield (1991, ApJ 369, 410) / Narayan & Yi (1995, eq. 3.22):
      // Saturated Wien photon energy ~ 3 k_B T_e vs seed photon energy h ν_c.
      const xSeed = Math.min(
        1,
        (PLANCK_CONSTANT_JS * selfAbsorptionFrequencyHz) / (3 * BOLTZMANN_CONSTANT_JK * state.electrons.temperatureK),
      )
      const A = 1 + amplification
      const prob = 1 - Math.exp(-thomsonOpticalDepth)
      const s = prob * (A - 1)
      if (xSeed > 0 && xSeed < 1 && s > 0) {
        const jMax = -Math.log(xSeed) / Math.log(A)
        // Bounded geometric enhancement capped at saturated Wien limit 1 / xSeed
        if (Math.abs(s - 1) < 1e-6) {
          comptonEnhancementFactor = Math.min(1 / xSeed, 1 + jMax)
        } else {
          const eta = (1 - Math.pow(s, jMax + 1)) / (1 - s)
          comptonEnhancementFactor = Math.max(1, Math.min(1 / xSeed, eta))
        }
        selfComptonWm3 = (comptonEnhancementFactor - 1) * synchrotronEffectiveWm3
      }
    }
  }

  // 3. Relativistic thermal inverse-Compton cooling against external ambient u_rad
  const thetaRad = (BOLTZMANN_CONSTANT_JK * tRad) / ELECTRON_REST_ENERGY_J
  const inverseComptonWm3 =
    4 * ne * THOMSON_CROSS_SECTION_M2 * SPEED_OF_LIGHT_MS * uRad * (thetaE - thetaRad) * he

  const totalElectronCoolingWm3 =
    bremsstrahlungTotalWm3 + synchrotronEffectiveWm3 + selfComptonWm3 + inverseComptonWm3

  const electronCoolingTimeS =
    totalElectronCoolingWm3 > 0 ? state.electrons.internalEnergyJm3 / totalElectronCoolingWm3 : Infinity
  const totalCoolingTimeS =
    totalElectronCoolingWm3 > 0 ? state.totalInternalEnergyJm3 / totalElectronCoolingWm3 : Infinity
  const synchrotronEscapeFraction = synchrotronThinWm3 > 0 ? synchrotronEffectiveWm3 / synchrotronThinWm3 : 1

  return {
    bremsstrahlungEiWm3,
    bremsstrahlungEeWm3,
    bremsstrahlungTotalWm3,
    synchrotronThinWm3,
    synchrotronEffectiveWm3,
    synchrotronEscapeFraction,
    selfAbsorptionFrequencyHz,
    inverseComptonWm3,
    selfComptonWm3,
    totalElectronCoolingWm3,
    magneticEnergyDensityJm3,
    electronCoolingTimeS,
    totalCoolingTimeS,
    thomsonOpticalDepth,
    comptonY,
    comptonEnhancementFactor,
  }
}
