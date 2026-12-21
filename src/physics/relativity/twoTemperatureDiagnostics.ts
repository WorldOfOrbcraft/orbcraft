// Capability 10: Plasma regime / physical-validity diagnostics and thermal Maxwell–Jüttner
// electron binning bridge into Orbcraft's existing `synchrotronMedium` radiative transfer interface.
//
// References:
//   • Spitzer (1962): Debye length λ_D, plasma parameter N_D, classical plasma frequencies.
//   • Rybicki & Lightman (1979); Wardziński & Zdziarski (2000): thermal synchrotron Maxwell–Jüttner electrons.
//   • Svensson (1982, 1984): relativistic pair-production regime threshold θ_e ≳ 1.

import type {ElectronBin} from './synchrotron'
import {maxwellJuttnerMoments, scaledBesselK0123} from './twoTemperatureBessel'
import {twoTemperatureCoolingBudget} from './twoTemperatureCooling'
import type {CoolingBudget, CoolingBudgetOptions} from './twoTemperatureCooling'
import {coulombExchangeRate, coulombLogarithm} from './twoTemperatureCoulomb'
import type {CoulombExchangeOptions, CoulombExchangeResult} from './twoTemperatureCoulomb'
import {
  assertNonNegativeFinite,
  assertPositiveFinite,
  BOLTZMANN_CONSTANT_JK,
  ELECTRON_MASS_KG,
  ELECTRON_REST_ENERGY_J,
  ELEMENTARY_CHARGE_C,
  REDUCED_PLANCK_JS,
  SPEED_OF_LIGHT_MS,
  TwoTemperatureError,
  VACUUM_PERMEABILITY_HM,
  VACUUM_PERMITTIVITY_FM,
} from './twoTemperatureTypes'
import type {TwoTemperatureState} from './twoTemperatureTypes'

export type PlasmaRegimeLabel =
  | 'one-temperature-coupled'
  | 'two-temperature-riaf'
  | 'fast-cooling-electrons'
  | 'weakly-coupled-hot'

export interface TwoTemperatureDiagnosticsOptions {
  /** Optional comoving magnetic field B, T (≥ 0; default 0). */
  readonly magneticFieldT?: number
  /** Optional dynamical / inflow timescale t_dyn, s (> 0) for regime classification. */
  readonly dynamicalTimeS?: number
  /** Optional cooling options (magneticFieldT here overrides top-level if set). */
  readonly cooling?: CoolingBudgetOptions
  readonly coulomb?: CoulombExchangeOptions
}

export interface TwoTemperatureDiagnostics {
  /** Electron-ion Debye length λ_D, m. */
  readonly debyeLengthM: number
  /** Particles in a Debye sphere N_D = (4π/3) n_e λ_D³ (ideal classical plasma requires N_D ≫ 1). */
  readonly plasmaParameterND: number
  /** Electron Fermi temperature T_F = (ħ² / (2 m_e k_B)) (3π² n_e)^{2/3}, K. */
  readonly electronFermiTemperatureK: number
  /** Electron degeneracy ratio T_F / T_e (non-degenerate ideal gas requires T_F / T_e ≪ 1). */
  readonly electronDegeneracyRatio: number
  /** Electron plasma frequency ω_{pe} = √(n_e e² / (ε₀ m_e)), rad s⁻¹. */
  readonly electronPlasmaFrequencyRadS: number
  /** Ion plasma frequency ω_{pi} = √(n_i ⟨Z²⟩ e² / (ε₀ m_i)), rad s⁻¹. */
  readonly ionPlasmaFrequencyRadS: number
  /** Electron cyclotron frequency ω_{ce} = e B / m_e, rad s⁻¹. */
  readonly electronCyclotronFrequencyRadS: number
  /** Ion cyclotron frequency ω_{ci} = Z̄ e B / m_i, rad s⁻¹. */
  readonly ionCyclotronFrequencyRadS: number
  /** Electron thermal Larmor radius r_{L,e} = p_{th,e} / (e B), m (Infinity if B = 0). */
  readonly electronLarmorRadiusM: number
  /** Ion thermal Larmor radius r_{L,i} = p_{th,i} / (Z̄ e B), m (Infinity if B = 0). */
  readonly ionLarmorRadiusM: number
  /** Plasma beta totals β_tot, β_i, β_e (Infinity if B = 0). */
  readonly plasmaBetaTotal: number
  readonly plasmaBetaIon: number
  readonly plasmaBetaElectron: number
  /** Cold-ion magnetization σ_i = B² / (μ₀ n_i m_i c²) and cold-electron σ_e = B² / (μ₀ n_e m_e c²). */
  readonly ionMagnetization: number
  readonly electronMagnetization: number
  readonly coulomb: CoulombExchangeResult
  readonly cooling: CoolingBudget
  /** Ratio t_eq / t_{cool,e} (≫ 1 means electrons cool much faster than ions can reheat them via Coulomb). */
  readonly equilibrationToCoolingRatio: number
  /** Ratio t_eq / t_dyn when `dynamicalTimeS` is supplied (NaN otherwise). */
  readonly equilibrationToDynamicalRatio: number
  /** Ratio t_{cool,e} / t_dyn when `dynamicalTimeS` is supplied (NaN otherwise). */
  readonly coolingToDynamicalRatio: number
  readonly regime: PlasmaRegimeLabel
  readonly validity: {
    readonly level: 'valid' | 'marginal' | 'invalid'
    readonly warnings: readonly string[]
  }
}

/**
 * Evaluate microphysical plasma scales, dimensionless validity bounds (classicality, non-degeneracy,
 * pair-production threshold), timescale hierarchy, and two-temperature accretion regime classification.
 */
export function twoTemperatureDiagnostics(
  state: TwoTemperatureState,
  options: TwoTemperatureDiagnosticsOptions = {},
): TwoTemperatureDiagnostics {
  const B = options.cooling?.magneticFieldT ?? options.magneticFieldT ?? 0
  assertNonNegativeFinite(B, 'magneticFieldT')
  if (options.dynamicalTimeS !== undefined) {
    assertPositiveFinite(options.dynamicalTimeS, 'dynamicalTimeS')
  }

  const ne = state.electrons.numberDensityM3
  const ni = state.ions.numberDensityM3
  const te = state.electrons.temperatureK
  const ti = state.ions.temperatureK

  const cLog = coulombLogarithm(ne, te, ti, state.composition)
  const debyeLengthM = cLog.debyeLengthM
  const plasmaParameterND = (4 * Math.PI / 3) * ne * debyeLengthM * debyeLengthM * debyeLengthM

  const electronFermiTemperatureK =
    ((REDUCED_PLANCK_JS * REDUCED_PLANCK_JS) / (2 * ELECTRON_MASS_KG * BOLTZMANN_CONSTANT_JK)) *
    Math.pow(3 * Math.PI * Math.PI * ne, 2 / 3)
  const electronDegeneracyRatio = electronFermiTemperatureK / te

  const electronPlasmaFrequencyRadS = Math.sqrt((ne * ELEMENTARY_CHARGE_C * ELEMENTARY_CHARGE_C) / (VACUUM_PERMITTIVITY_FM * ELECTRON_MASS_KG))
  const ionPlasmaFrequencyRadS = Math.sqrt(
    (ni * state.composition.meanSquaredIonCharge * ELEMENTARY_CHARGE_C * ELEMENTARY_CHARGE_C) /
      (VACUUM_PERMITTIVITY_FM * state.ions.particleMassKg),
  )

  const electronCyclotronFrequencyRadS = (ELEMENTARY_CHARGE_C * B) / ELECTRON_MASS_KG
  const ionCyclotronFrequencyRadS = (state.composition.meanIonCharge * ELEMENTARY_CHARGE_C * B) / state.ions.particleMassKg

  // Relativistic RMS thermal momentum p_th = m c √(3 θ h(θ))
  const peTh = ELECTRON_MASS_KG * SPEED_OF_LIGHT_MS * Math.sqrt(3 * state.electrons.theta * state.electrons.specificEnthalpy)
  const piTh = state.ions.particleMassKg * SPEED_OF_LIGHT_MS * Math.sqrt(3 * state.ions.theta * state.ions.specificEnthalpy)
  const electronLarmorRadiusM = B > 0 ? peTh / (ELEMENTARY_CHARGE_C * B) : Infinity
  const ionLarmorRadiusM = B > 0 ? piTh / (state.composition.meanIonCharge * ELEMENTARY_CHARGE_C * B) : Infinity

  const uB = (B * B) / (2 * VACUUM_PERMEABILITY_HM)
  const plasmaBetaTotal = uB > 0 ? state.totalPressurePa / uB : Infinity
  const plasmaBetaIon = uB > 0 ? state.ions.pressurePa / uB : Infinity
  const plasmaBetaElectron = uB > 0 ? state.electrons.pressurePa / uB : Infinity
  const ionRestDensity = ni * state.ions.particleMassKg * SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS
  const elecRestDensity = ne * ELECTRON_REST_ENERGY_J
  const ionMagnetization = (2 * uB) / ionRestDensity
  const electronMagnetization = (2 * uB) / elecRestDensity

  const coulomb = coulombExchangeRate(state, options.coulomb)
  const cooling = twoTemperatureCoolingBudget(state, {...options.cooling, magneticFieldT: B})

  const tEq = coulomb.equilibrationTimeS
  const tCoolE = cooling.electronCoolingTimeS
  const equilibrationToCoolingRatio = Number.isFinite(tCoolE) && tCoolE > 0 ? tEq / tCoolE : 0
  const tDyn = options.dynamicalTimeS
  const equilibrationToDynamicalRatio = tDyn !== undefined ? tEq / tDyn : Number.NaN
  const coolingToDynamicalRatio = tDyn !== undefined ? tCoolE / tDyn : Number.NaN

  let regime: PlasmaRegimeLabel
  if (tDyn !== undefined) {
    if (tEq <= 0.1 * tDyn && tEq <= 0.1 * tCoolE) {
      regime = 'one-temperature-coupled'
    } else if (tCoolE < tDyn && tCoolE < tEq) {
      regime = 'fast-cooling-electrons'
    } else if (tEq > tDyn) {
      regime = 'two-temperature-riaf'
    } else {
      regime = 'weakly-coupled-hot'
    }
  } else {
    if (equilibrationToCoolingRatio > 1) {
      regime = 'fast-cooling-electrons'
    } else if (Math.abs(state.temperatureRatioTiOverTe - 1) > 0.25) {
      regime = 'two-temperature-riaf'
    } else if (cLog.weaklyCoupled && state.electrons.theta > 0.1) {
      regime = 'weakly-coupled-hot'
    } else {
      regime = 'one-temperature-coupled'
    }
  }

  const warnings: string[] = []
  let invalid = false
  let marginal = false

  if (electronDegeneracyRatio >= 1) {
    invalid = true
    warnings.push(`Degenerate electrons (T_F / T_e = ${electronDegeneracyRatio.toExponential(2)} ≥ 1): classical Maxwell–Jüttner EOS invalid`)
  } else if (electronDegeneracyRatio >= 0.1) {
    marginal = true
    warnings.push(`Mild electron degeneracy (T_F / T_e = ${electronDegeneracyRatio.toExponential(2)}): quantum statistics corrections become noticeable`)
  }

  if (plasmaParameterND < 1 || !cLog.weaklyCoupled) {
    invalid = true
    warnings.push(`Strongly coupled plasma (N_D = ${plasmaParameterND.toExponential(2)}, Λ = ${cLog.lambdaRatio.toExponential(2)}): binary-collision Coulomb logarithm invalid`)
  } else if (plasmaParameterND < 10) {
    marginal = true
    warnings.push(`Moderately coupled plasma (N_D = ${plasmaParameterND.toExponential(2)} < 10)`)
  }

  if (state.electrons.theta >= 1) {
    marginal = true
    warnings.push(`Relativistic electron temperature (θ_e = ${state.electrons.theta.toFixed(2)} ≥ 1): e± pair production is not included in this model`)
  }

  if (state.ions.theta >= 0.1) {
    marginal = true
    warnings.push(`Relativistic ions (θ_i = ${state.ions.theta.toFixed(2)} ≥ 0.1): hadronic pion-production losses and non-relativistic turbulence fits may not apply`)
  }

  return {
    debyeLengthM,
    plasmaParameterND,
    electronFermiTemperatureK,
    electronDegeneracyRatio,
    electronPlasmaFrequencyRadS,
    ionPlasmaFrequencyRadS,
    electronCyclotronFrequencyRadS,
    ionCyclotronFrequencyRadS,
    electronLarmorRadiusM,
    ionLarmorRadiusM,
    plasmaBetaTotal,
    plasmaBetaIon,
    plasmaBetaElectron,
    ionMagnetization,
    electronMagnetization,
    coulomb,
    cooling,
    equilibrationToCoolingRatio,
    equilibrationToDynamicalRatio,
    coolingToDynamicalRatio,
    regime,
    validity: {
      level: invalid ? 'invalid' : marginal ? 'marginal' : 'valid',
      warnings,
    },
  }
}

export interface ThermalSynchrotronBinsOptions {
  /** Minimum ultrarelativistic electron Lorentz factor included in synchrotron bins (default 2; > 1). */
  readonly minGamma?: number
  /** Upper tail cutoff in units of θ_e above γ = 1 (default 30, where e^{-30} < 1e-13). */
  readonly maxThetaMultiple?: number
  /** Number of log-spaced bins in (γ − 1) (default 32). */
  readonly bins?: number
}

export interface ThermalSynchrotronBinsResult {
  /** Ready-to-use bins for `synchrotronMedium([bins])` in `src/physics/relativity/synchrotron.ts`. */
  readonly bins: ElectronBin[]
  /** Number density of thermal electrons captured in [minGamma, maxGamma], m⁻³. */
  readonly capturedDensityM3: number
  /** Kinetic energy density of captured electrons Σ Δn_k (γ̄_k − 1) m_e c², J m⁻³. */
  readonly capturedKineticEnergyJm3: number
  /** Fraction of total electron number density captured by the bins ∈ [0, 1]. */
  readonly capturedNumberFraction: number
  /** Fraction of total Maxwell–Jüttner kinetic energy density captured by the bins ∈ [0, 1]. */
  readonly capturedEnergyFraction: number
}

/**
 * Bridge a two-temperature Maxwell–Jüttner electron population directly into Orbcraft's existing
 * ultrarelativistic `synchrotronMedium` (`ElectronBin[]`), avoiding any duplication of synchrotron kernels.
 *
 * Each bin integrates the exact Maxwell–Jüttner distribution
 *   dn_e / dγ = [ n_e / (θ_e e^{1/θ_e} K_2(1/θ_e)) ] γ √(γ² − 1) exp(−(γ − 1) / θ_e)
 * via 4-point Gauss–Legendre quadrature so bin density Δn_k and mean Lorentz factor γ̄_k are conserved.
 * Because `synchrotron.ts` uses the ultrarelativistic kernel (γ ≫ 1), `capturedNumberFraction` and
 * `capturedEnergyFraction` report the fraction of the thermal population inside the finite integration interval.
 */
export function buildThermalSynchrotronBins(
  state: TwoTemperatureState,
  perpendicularFieldT: number,
  options: ThermalSynchrotronBinsOptions = {},
): ThermalSynchrotronBinsResult {
  assertNonNegativeFinite(perpendicularFieldT, 'perpendicularFieldT')
  const minGamma = options.minGamma ?? 2
  const maxMult = options.maxThetaMultiple ?? 30
  const binCount = options.bins ?? 32
  if (!(Number.isFinite(minGamma) && minGamma > 1)) {
    throw new TwoTemperatureError('invalid-input', `minGamma must be finite and > 1 (got ${minGamma})`, {minGamma})
  }
  if (!(Number.isFinite(maxMult) && maxMult > 1)) {
    throw new TwoTemperatureError('invalid-input', `maxThetaMultiple must be > 1 (got ${maxMult})`, {maxMult})
  }
  if (!(Number.isInteger(binCount) && binCount >= 1 && binCount <= 2048)) {
    throw new TwoTemperatureError('invalid-input', `bins must be an integer in [1, 2048] (got ${binCount})`, {binCount})
  }

  const theta = state.electrons.theta
  const ne = state.electrons.numberDensityM3
  const maxGamma = Math.max(minGamma * 1.5, 1 + maxMult * theta)
  if (perpendicularFieldT === 0 || (minGamma - 1) / theta > 700) {
    return {
      bins: [],
      capturedDensityM3: 0,
      capturedKineticEnergyJm3: 0,
      capturedNumberFraction: 0,
      capturedEnergyFraction: 0,
    }
  }

  const k2Scaled = scaledBesselK0123(1 / theta).k2
  // Exact normalized PDF in u = γ − 1: f(u) = (1 / (θ K̃_2(1/θ))) (1 + u) √(u (2 + u)) e^{-u/θ}
  const norm = ne / (theta * k2Scaled)
  const uMin = minGamma - 1
  const uMax = maxGamma - 1
  const lnMin = Math.log(uMin)
  const lnMax = Math.log(uMax)
  const dLn = (lnMax - lnMin) / binCount

  // 4-point Gauss–Legendre nodes & weights on [-1, 1]
  const glNodes = [-0.8611363115940526, -0.3399810435848563, 0.3399810435848563, 0.8611363115940526]
  const glWeights = [0.3478548451374538, 0.6521451548625461, 0.6521451548625461, 0.3478548451374538]

  const bins: ElectronBin[] = []
  let capturedDensityM3 = 0
  let capturedKineticEnergyJm3 = 0

  for (let i = 0; i < binCount; i++) {
    const a = lnMin + i * dLn
    const b = a + dLn
    const mid = 0.5 * (a + b)
    const half = 0.5 * (b - a)

    let dn = 0
    let dGammaN = 0
    for (let q = 0; q < 4; q++) {
      const lnU = mid + half * glNodes[q]!
      const u = Math.exp(lnU)
      const expArg = -u / theta
      if (expArg < -700) continue
      const gamma = 1 + u
      const du = u * half * glWeights[q]!
      const pdf = norm * gamma * Math.sqrt(u * (2 + u)) * Math.exp(expArg)
      const w = pdf * du
      dn += w
      dGammaN += w * gamma
    }
    if (dn > 0 && Number.isFinite(dn)) {
      const meanGamma = dGammaN / dn
      if (meanGamma > 1) {
        bins.push({densityM3: dn, gamma: meanGamma, perpendicularFieldT})
        capturedDensityM3 += dn
        capturedKineticEnergyJm3 += dn * (meanGamma - 1) * ELECTRON_REST_ENERGY_J
      }
    }
  }

  const thermalEnergyJm3 = ne * ELECTRON_REST_ENERGY_J * maxwellJuttnerMoments(theta).internalEnergyOverMc2
  return {
    bins,
    capturedDensityM3,
    capturedKineticEnergyJm3,
    capturedNumberFraction: Math.min(1, capturedDensityM3 / ne),
    capturedEnergyFraction: Math.min(1, capturedKineticEnergyJm3 / thermalEnergyJm3),
  }
}
