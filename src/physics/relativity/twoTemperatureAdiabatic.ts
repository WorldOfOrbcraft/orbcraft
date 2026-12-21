// Capability 7: Exact relativistic two-temperature adiabatic compression and expansion response.
//
// Under isentropic compression or expansion from ρ₀ to ρ₁ = λ ρ₀ (λ > 0) with frozen separate entropies
// dS_i = 0 and dS_e = 0, each species obeys:
//   d(ln θ_s) / d(ln ρ) = Γ_{1,s}(θ_s) − 1 = 1 / c̃_{V,s}(θ_s),
// equivalently conserving its exact dimensionless entropy per particle s_s(θ_s, n_s) / k_B:
//   s_{0,s}(θ_{s,1}) = s_{0,s}(θ_{s,0}) + ln λ.
//
// Because non-relativistic ions (Γ_{1,i} ≈ 5/3) and relativistic electrons (Γ_{1,e} ≈ 4/3) have different
// isentropic indices, adiabatic compression increases T_i / T_e at rate d ln(T_i/T_e) / d ln ρ = Γ_{1,i} − Γ_{1,e} > 0
// (≈ +1/3 in the classic RIAF regime).
//
// References:
//   • Synge (1957), The Relativistic Gas; Mignone, Plewa & Bodo (2005, ApJS 160, 199).
//   • Ressler et al. (2015, MNRAS 454, 1848); Sądowski et al. (2017, MNRAS 466, 705).

import {twoTemperatureStateFromTemperatures} from './twoTemperatureEos'
import {recoverSpeciesThetaFromEntropyTerm} from './twoTemperatureRecovery'
import {
  assertPositiveFinite,
  BOLTZMANN_CONSTANT_JK,
  ELECTRON_REST_ENERGY_J,
  SPEED_OF_LIGHT_MS,
} from './twoTemperatureTypes'
import type {TwoTemperatureState} from './twoTemperatureTypes'

export interface AdiabaticResponseOptions {
  /** Relative tolerance on recovered θ_s (default 1e-14). */
  readonly tolerance?: number
  /** Maximum entropy-inversion iterations per species (default 80). */
  readonly maxIterations?: number
}

export interface AdiabaticResponseResult {
  /** Final two-temperature state at ρ₁ = densityRatio · ρ₀. */
  readonly state: TwoTemperatureState
  /** Applied density ratio λ = ρ₁ / ρ₀ (> 1 compression, < 1 expansion). */
  readonly densityRatio: number
  /** Ratio T_{i,1} / T_{i,0}. */
  readonly ionTemperatureRatio: number
  /** Ratio T_{e,1} / T_{e,0}. */
  readonly electronTemperatureRatio: number
  /** Differential heating factor (T_{i,1}/T_{e,1}) / (T_{i,0}/T_{e,0}). */
  readonly temperatureRatioShift: number
  /** Chord effective polytropic index ln(p_{i,1}/p_{i,0}) / ln(λ) (equals initial Γ_{1,i} at λ = 1). */
  readonly effectiveIonPolytropicIndex: number
  /** Chord effective polytropic index ln(p_{e,1}/p_{e,0}) / ln(λ) (equals initial Γ_{1,e} at λ = 1). */
  readonly effectiveElectronPolytropicIndex: number
  /** Chord effective mixture polytropic index ln(p_{tot,1}/p_{tot,0}) / ln(λ). */
  readonly effectiveTotalPolytropicIndex: number
  /** Exact reversible ion compression work per unit plasma mass Δ(u_i / ρ) = −∫ p_i d(1/ρ), J kg⁻¹. */
  readonly specificIonWorkJKg: number
  /** Exact reversible electron compression work per unit plasma mass Δ(u_e / ρ) = −∫ p_e d(1/ρ), J kg⁻¹. */
  readonly specificElectronWorkJKg: number
  /** Total reversible compression work per unit plasma mass Δ(u_tot / ρ), J kg⁻¹. */
  readonly specificTotalWorkJKg: number
  /** Instantaneous differential susceptibility d ln(T_i/T_e) / d ln ρ = Γ_{1,i} − Γ_{1,e} at the initial state. */
  readonly initialDifferentialSusceptibility: number
  /** Instantaneous differential susceptibility d ln(T_i/T_e) / d ln ρ = Γ_{1,i} − Γ_{1,e} at the final state. */
  readonly finalDifferentialSusceptibility: number
  /** Entropy conservation residuals |s_{s,1} - s_{s,0}| / k_B. */
  readonly ionEntropyResidual: number
  readonly electronEntropyResidual: number
}

/**
 * Compute the exact isentropic adiabatic response of a two-temperature relativistic plasma
 * when rest-mass density changes from ρ₀ to ρ₁ = densityRatio · ρ₀ with dS_i = dS_e = 0.
 */
export function evolveTwoTemperatureAdiabatic(
  state: TwoTemperatureState,
  densityRatio: number,
  options: AdiabaticResponseOptions = {},
): AdiabaticResponseResult {
  assertPositiveFinite(densityRatio, 'densityRatio')
  const tol = options.tolerance ?? 1e-14
  const maxIt = options.maxIterations ?? 80

  const initSuscept = state.ions.adiabaticGamma1 - state.electrons.adiabaticGamma1
  if (densityRatio === 1) {
    return {
      state,
      densityRatio: 1,
      ionTemperatureRatio: 1,
      electronTemperatureRatio: 1,
      temperatureRatioShift: 1,
      effectiveIonPolytropicIndex: state.ions.adiabaticGamma1,
      effectiveElectronPolytropicIndex: state.electrons.adiabaticGamma1,
      effectiveTotalPolytropicIndex: state.adiabaticGamma1,
      specificIonWorkJKg: 0,
      specificElectronWorkJKg: 0,
      specificTotalWorkJKg: 0,
      initialDifferentialSusceptibility: initSuscept,
      finalDifferentialSusceptibility: initSuscept,
      ionEntropyResidual: 0,
      electronEntropyResidual: 0,
    }
  }

  const lnLambda = Math.log(densityRatio)
  const rho1 = state.densityKgM3 * densityRatio

  // s_s / k_B = s_0(θ_s) - ln(n_s) = const ⇒ s_0(θ_{s,1}) = s_s/k_B + ln(λ n_{s,0})
  const targetIonS0 = state.ions.entropyPerParticleK + Math.log(state.ions.numberDensityM3) + lnLambda
  const targetElecS0 = state.electrons.entropyPerParticleK + Math.log(state.electrons.numberDensityM3) + lnLambda

  const ionInv = recoverSpeciesThetaFromEntropyTerm('ion', targetIonS0, state.eos, tol, maxIt)
  const elecInv = recoverSpeciesThetaFromEntropyTerm('electron', targetElecS0, state.eos, tol, maxIt)

  const ionRestJ = state.ions.particleMassKg * SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS
  const ti1 = (ionInv.theta * ionRestJ) / BOLTZMANN_CONSTANT_JK
  const te1 = (elecInv.theta * ELECTRON_REST_ENERGY_J) / BOLTZMANN_CONSTANT_JK

  const next = twoTemperatureStateFromTemperatures(rho1, ti1, te1, {
    composition: state.composition,
    eos: state.eos,
  })

  const specificIonWorkJKg = next.ions.internalEnergyJm3 / rho1 - state.ions.internalEnergyJm3 / state.densityKgM3
  const specificElectronWorkJKg =
    next.electrons.internalEnergyJm3 / rho1 - state.electrons.internalEnergyJm3 / state.densityKgM3

  return {
    state: next,
    densityRatio,
    ionTemperatureRatio: next.ions.temperatureK / state.ions.temperatureK,
    electronTemperatureRatio: next.electrons.temperatureK / state.electrons.temperatureK,
    temperatureRatioShift: next.temperatureRatioTiOverTe / state.temperatureRatioTiOverTe,
    effectiveIonPolytropicIndex: Math.log(next.ions.pressurePa / state.ions.pressurePa) / lnLambda,
    effectiveElectronPolytropicIndex: Math.log(next.electrons.pressurePa / state.electrons.pressurePa) / lnLambda,
    effectiveTotalPolytropicIndex: Math.log(next.totalPressurePa / state.totalPressurePa) / lnLambda,
    specificIonWorkJKg,
    specificElectronWorkJKg,
    specificTotalWorkJKg: specificIonWorkJKg + specificElectronWorkJKg,
    initialDifferentialSusceptibility: initSuscept,
    finalDifferentialSusceptibility: next.ions.adiabaticGamma1 - next.electrons.adiabaticGamma1,
    ionEntropyResidual: Math.abs(next.ions.entropyPerParticleK - state.ions.entropyPerParticleK),
    electronEntropyResidual: Math.abs(next.electrons.entropyPerParticleK - state.electrons.entropyPerParticleK),
  }
}
