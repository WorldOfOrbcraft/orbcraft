// Capability 3: Relativistic electron–ion Coulomb energy exchange and equilibration timescales.
//
// References:
//   • Stepney & Guilbert (1983, MNRAS 204, 1269, eqs. 14–16): exact relativistic Maxwell–Jüttner
//     ion-electron Coulomb energy exchange rate using modified Bessel functions K_0, K_1, K_2.
//   • Spitzer (1962), Physics of Fully Ionized Gases, Ch. 5: non-relativistic equipartition timescale
//     and classical/quantum Coulomb logarithm ln Λ.
//   • Mahadevan & Quataert (1997, ApJ 490, 605, eq. 5); Sądowski et al. (2017, MNRAS 466, 705, eq. 26).

import {scaledBesselK0123} from './twoTemperatureBessel'
import {PURE_HYDROGEN_COMPOSITION} from './twoTemperatureEos'
import {
  assertPositiveFinite,
  BOLTZMANN_CONSTANT_JK,
  ELECTRON_MASS_KG,
  ELEMENTARY_CHARGE_C,
  REDUCED_PLANCK_JS,
  SPEED_OF_LIGHT_MS,
  THOMSON_CROSS_SECTION_M2,
  TwoTemperatureError,
  VACUUM_PERMITTIVITY_FM,
} from './twoTemperatureTypes'
import type {PlasmaComposition, TwoTemperatureState} from './twoTemperatureTypes'

export type CoulombModel = 'stepney-guilbert' | 'spitzer'

export interface CoulombLogarithmResult {
  /** Debye screening length λ_D, m. */
  readonly debyeLengthM: number
  /** Classical 90° deflection impact parameter b_cl, m. */
  readonly classicalImpactM: number
  /** Quantum de Broglie impact parameter b_qm = ħ / (2 p_th), m. */
  readonly quantumImpactM: number
  /** Dominant minimum impact parameter b_min = max(b_cl, b_qm), m. */
  readonly minImpactM: number
  /** Raw plasma parameter ratio Λ = λ_D / b_min. */
  readonly lambdaRatio: number
  /** Coulomb logarithm ln Λ (clamped below at 1 when weakly screened; check `weaklyCoupled`). */
  readonly lnLambda: number
  /** True when Λ ≥ e (ln Λ ≥ 1), where the binary-collision Fokker–Planck approximation applies. */
  readonly weaklyCoupled: boolean
}

/**
 * Physical Debye-screened Coulomb logarithm ln Λ for electron–ion collisions with both classical
 * closest-approach and quantum de Broglie cutoffs (Spitzer 1962; NRL Plasma Formulary).
 * Uses relativistic thermal momentum p_th = m_e c √(3 θ_e (1 + 4 θ_e)) smoothly bridging non-relativistic
 * (p_th = √(3 m_e k_B T_e)) and ultrarelativistic (p_th ≈ √12 k_B T_e / c) electrons.
 */
export function coulombLogarithm(
  electronDensityM3: number,
  electronTemperatureK: number,
  ionTemperatureK = electronTemperatureK,
  composition: PlasmaComposition = PURE_HYDROGEN_COMPOSITION,
): CoulombLogarithmResult {
  assertPositiveFinite(electronDensityM3, 'electronDensityM3')
  assertPositiveFinite(electronTemperatureK, 'electronTemperatureK')
  assertPositiveFinite(ionTemperatureK, 'ionTemperatureK')

  const ni = electronDensityM3 / composition.meanIonCharge
  const invLambdaD2 =
    (ELEMENTARY_CHARGE_C * ELEMENTARY_CHARGE_C) /
    (VACUUM_PERMITTIVITY_FM * BOLTZMANN_CONSTANT_JK) *
    (electronDensityM3 / electronTemperatureK + (composition.meanSquaredIonCharge * ni) / ionTemperatureK)
  const debyeLengthM = 1 / Math.sqrt(invLambdaD2)

  const thetaE = (BOLTZMANN_CONSTANT_JK * electronTemperatureK) / (ELECTRON_MASS_KG * SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS)
  // Smooth thermal kinetic energy scale 3 k_B T_e and thermal momentum scale p_th = m_e c √(3 θ_e (1 + 4 θ_e))
  const classicalImpactM =
    (composition.meanIonCharge * ELEMENTARY_CHARGE_C * ELEMENTARY_CHARGE_C) /
    (4 * Math.PI * VACUUM_PERMITTIVITY_FM * 3 * BOLTZMANN_CONSTANT_JK * electronTemperatureK)
  const thermalMomentum = ELECTRON_MASS_KG * SPEED_OF_LIGHT_MS * Math.sqrt(3 * thetaE * (1 + 4 * thetaE))
  const quantumImpactM = REDUCED_PLANCK_JS / (2 * thermalMomentum)
  const minImpactM = Math.max(classicalImpactM, quantumImpactM)
  const lambdaRatio = debyeLengthM / minImpactM
  const weaklyCoupled = lambdaRatio >= Math.E
  const lnLambda = weaklyCoupled ? Math.log(lambdaRatio) : 1

  return {
    debyeLengthM,
    classicalImpactM,
    quantumImpactM,
    minImpactM,
    lambdaRatio,
    lnLambda,
    weaklyCoupled,
  }
}

export interface CoulombExchangeOptions {
  /** Relativistic Stepney & Guilbert (1983) (default) or non-relativistic Spitzer (1962) limit. */
  readonly model?: CoulombModel
  /** Optional fixed Coulomb logarithm ln Λ (> 0). If omitted, computed physically via `coulombLogarithm`. */
  readonly lnLambda?: number
}

export interface CoulombExchangeResult {
  readonly model: CoulombModel
  /** Volumetric ion-to-electron heating rate Q_ie [W m⁻³]. Positive when T_i > T_e (ions cool, electrons heat). */
  readonly ionToElectronRateWm3: number
  /** Coulomb logarithm ln Λ used in the evaluation. */
  readonly lnLambda: number
  /** Dimensionless relativistic coupling kernel K_rel(θ_e, θ_i) (reduces to √(2/π) (θ_e + θ_i)^{-3/2} for θ_e, θ_i ≪ 1). */
  readonly relativisticFactor: number
  /** Local temperature equilibration timescale t_eq = C_eff / (dQ_ie/dΔT) = C_eff |T_i - T_e| / |Q_ie|, s. */
  readonly equilibrationTimeS: number
  /** Effective two-species series heat capacity C_eff = c_{V,i} c_{V,e} / (c_{V,i} + c_{V,e}), J m⁻³ K⁻¹. */
  readonly effectiveHeatCapacityJm3K: number
}

/**
 * Evaluate the volumetric ion-to-electron Coulomb energy transfer rate Q_ie [W m⁻³] and equilibration timescale.
 *
 * Exact Stepney & Guilbert (1983, eq. 14) formula generalized to arbitrary mean squared ion charge ⟨Z²⟩:
 *   Q_ie = (3/2) (m_e / m_i) ⟨Z²⟩ n_e n_i σ_T c ln(Λ) k_B (T_i - T_e) · K_rel(θ_e, θ_i),
 * where with a = 1/θ_e, b = 1/θ_i, θ_m = θ_e θ_i / (θ_e + θ_i) (so 1/θ_m = a + b):
 *   K_rel = [ ((2(θ_e + θ_i)² + 1) / (θ_e + θ_i)) K̃_1(a + b) + 2 K̃_0(a + b) ] / [ K̃_2(a) K̃_2(b) ],
 * with K̃_ν(z) = e^z K_ν(z). The exponential factors e^{-(a+b)} cancel identically, avoiding overflow/underflow
 * down to arbitrarily cold temperatures.
 */
export function coulombExchangeRate(
  state: TwoTemperatureState,
  options: CoulombExchangeOptions = {},
): CoulombExchangeResult {
  const model = options.model ?? 'stepney-guilbert'
  if (model !== 'stepney-guilbert' && model !== 'spitzer') {
    throw new TwoTemperatureError('invalid-input', `Unknown Coulomb model: ${String(model)}`)
  }

  let lnLambda: number
  if (options.lnLambda !== undefined) {
    assertPositiveFinite(options.lnLambda, 'lnLambda')
    lnLambda = options.lnLambda
  } else {
    lnLambda = coulombLogarithm(
      state.electrons.numberDensityM3,
      state.electrons.temperatureK,
      state.ions.temperatureK,
      state.composition,
    ).lnLambda
  }

  const thetaE = state.electrons.theta
  const thetaI = state.ions.theta
  const thetaSum = thetaE + thetaI

  let relativisticFactor: number
  if (model === 'spitzer') {
    relativisticFactor = Math.sqrt(2 / Math.PI) * Math.pow(thetaSum, -1.5)
  } else {
    const a = 1 / thetaE
    const b = 1 / thetaI
    const ab = a + b
    const bE = scaledBesselK0123(a)
    const bI = scaledBesselK0123(b)
    const bSum = scaledBesselK0123(ab)
    const numerator = ((2 * thetaSum * thetaSum + 1) / thetaSum) * bSum.k1 + 2 * bSum.k0
    const denominator = bE.k2 * bI.k2
    relativisticFactor = numerator / denominator
  }

  const prefactorPerK =
    1.5 *
    (ELECTRON_MASS_KG / state.composition.ionMassKg) *
    state.composition.meanSquaredIonCharge *
    state.electrons.numberDensityM3 *
    state.ions.numberDensityM3 *
    THOMSON_CROSS_SECTION_M2 *
    SPEED_OF_LIGHT_MS *
    lnLambda *
    BOLTZMANN_CONSTANT_JK *
    relativisticFactor

  const deltaT = state.ions.temperatureK - state.electrons.temperatureK
  const ionToElectronRateWm3 = prefactorPerK * deltaT

  const cvi = state.ions.heatCapacityCvJm3K
  const cve = state.electrons.heatCapacityCvJm3K
  const effectiveHeatCapacityJm3K = (cvi * cve) / (cvi + cve)
  const equilibrationTimeS = prefactorPerK > 0 ? effectiveHeatCapacityJm3K / prefactorPerK : Infinity

  return {
    model,
    ionToElectronRateWm3,
    lnLambda,
    relativisticFactor,
    equilibrationTimeS,
    effectiveHeatCapacityJm3K,
  }
}
