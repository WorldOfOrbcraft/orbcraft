// Shared constants, types, and error hierarchy for two-temperature accretion plasma thermodynamics.
//
// Units: SI throughout (metres, kilograms, seconds, kelvin, joules, watts, pascals, tesla).
// Geometric Heaviside–Lorentz GRMHD conversions live in twoTemperatureGrmhd.ts.

import {SPEED_OF_LIGHT_MS} from '../../core/physicalConstants'
import {PROTON_MASS_KG, THOMSON_CROSS_SECTION_M2, VACUUM_PERMEABILITY_HM} from './jetBz'
import {BOLTZMANN_CONSTANT_JK, PLANCK_CONSTANT_JS} from './transfer'

export {
  BOLTZMANN_CONSTANT_JK,
  PLANCK_CONSTANT_JS,
  PROTON_MASS_KG,
  SPEED_OF_LIGHT_MS,
  THOMSON_CROSS_SECTION_M2,
  VACUUM_PERMEABILITY_HM,
}

/** Electron rest mass, kg (CODATA 2018/2022). */
export const ELECTRON_MASS_KG = 9.1093837015e-31
/** Elementary charge, C (exact SI 2019). */
export const ELEMENTARY_CHARGE_C = 1.602176634e-19
/** Unified atomic mass unit, kg (CODATA 2018/2022). */
export const ATOMIC_MASS_UNIT_KG = 1.66053906660e-27
/** Reduced Planck constant ħ = h / (2π), J s. */
export const REDUCED_PLANCK_JS = PLANCK_CONSTANT_JS / (2 * Math.PI)
/** Vacuum electric permittivity ε₀ = 1 / (μ₀ c²), F m⁻¹. */
export const VACUUM_PERMITTIVITY_FM = 1 / (VACUUM_PERMEABILITY_HM * SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS)
/** Fine-structure constant α_f = e² / (4π ε₀ ħ c), dimensionless (~1 / 137.036). */
export const FINE_STRUCTURE_CONSTANT =
  (ELEMENTARY_CHARGE_C * ELEMENTARY_CHARGE_C) /
  (4 * Math.PI * VACUUM_PERMITTIVITY_FM * REDUCED_PLANCK_JS * SPEED_OF_LIGHT_MS)
/** Classical electron radius r_e = e² / (4π ε₀ m_e c²), m. */
export const CLASSICAL_ELECTRON_RADIUS_M =
  (ELEMENTARY_CHARGE_C * ELEMENTARY_CHARGE_C) /
  (4 * Math.PI * VACUUM_PERMITTIVITY_FM * ELECTRON_MASS_KG * SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS)
/** Electron rest energy m_e c², J. */
export const ELECTRON_REST_ENERGY_J = ELECTRON_MASS_KG * SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS
/** Proton rest energy m_p c², J. */
export const PROTON_REST_ENERGY_J = PROTON_MASS_KG * SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS

export type TwoTemperatureErrorCode =
  | 'invalid-input'
  | 'invalid-state'
  | 'convergence-failed'
  | 'unphysical-regime'

export class TwoTemperatureError extends Error {
  constructor(
    readonly code: TwoTemperatureErrorCode,
    message: string,
    readonly detail?: Record<string, number | string>,
  ) {
    super(message)
    this.name = 'TwoTemperatureError'
  }
}

export type PlasmaSpecies = 'electron' | 'ion'

/**
 * Equation-of-state closure for each species' relativistic thermal kinematics:
 *  - 'synge': exact Maxwell–Jüttner relativistic ideal gas (Synge 1957; Chandrasekhar 1939).
 *  - 'taub-mathews': causal Taub–Mathews algebraic relativistic EOS (Mathews 1971; Mignone, Plewa & Bodo 2005).
 *  - 'constant-gamma': constant adiabatic index Γ_s ∈ (1, 2] per species (e.g. Γ_i = 5/3, Γ_e = 4/3).
 */
export type TwoTemperatureEosModel =
  | { readonly kind: 'synge' }
  | { readonly kind: 'taub-mathews' }
  | { readonly kind: 'constant-gamma', readonly gammaIon: number, readonly gammaElectron: number }

export const SYNGE_EOS: TwoTemperatureEosModel = {kind: 'synge'}
export const TAUB_MATHEWS_EOS: TwoTemperatureEosModel = {kind: 'taub-mathews'}

/**
 * Fully ionized, quasi-neutral plasma composition (n_e = meanIonCharge * n_i).
 * Rest-mass density satisfies ρ = n_i * ionMassKg + n_e * m_e.
 */
export interface PlasmaComposition {
  readonly label: string
  /** Mean ion mass m_i = ⟨m⟩_i, kg. */
  readonly ionMassKg: number
  /** Mean ion charge Z̄ = ⟨Z⟩ = n_e / n_i (> 0). */
  readonly meanIonCharge: number
  /** Mean squared ion charge ⟨Z²⟩ = Σ f_k Z_k² (≥ Z̄²). */
  readonly meanSquaredIonCharge: number
  /** Effective mass per electron μ_e = ρ / (n_e m_u), dimensionless. */
  readonly muElectron: number
  /** Effective mass per ion μ_i = ρ / (n_i m_u), dimensionless. */
  readonly muIon: number
  /** Effective mass per particle μ = ρ / ((n_e + n_i) m_u), dimensionless. */
  readonly muTotal: number
  /** Effective mass per electron in kg, ρ / n_e. */
  readonly massPerElectronKg: number
  /** Effective mass per ion in kg, ρ / n_i. */
  readonly massPerIonKg: number
}

/** Thermodynamic properties of a single species (ions or electrons) at fixed (n_s, T_s). */
export interface SpeciesThermodynamics {
  readonly species: PlasmaSpecies
  /** Particle rest mass m_s, kg. */
  readonly particleMassKg: number
  /** Number density n_s, m⁻³. */
  readonly numberDensityM3: number
  /** Kinetic temperature T_s, K. */
  readonly temperatureK: number
  /** Dimensionless relativistic temperature θ_s = k_B T_s / (m_s c²). */
  readonly theta: number
  /** Partial thermal pressure p_s = n_s k_B T_s, Pa. */
  readonly pressurePa: number
  /** Internal (kinetic) energy density u_s (excluding rest mass), J m⁻³. */
  readonly internalEnergyJm3: number
  /** Dimensionless specific enthalpy per rest energy h_s = (n_s m_s c² + u_s + p_s) / (n_s m_s c²). */
  readonly specificEnthalpy: number
  /** Volumetric heat capacity at constant number density c_{V,s} = (∂u_s / ∂T_s)_{n_s}, J m⁻³ K⁻¹. */
  readonly heatCapacityCvJm3K: number
  /** Volumetric heat capacity at constant pressure c_{P,s} = c_{V,s} + n_s k_B, J m⁻³ K⁻¹. */
  readonly heatCapacityCpJm3K: number
  /** Dimensionless heat capacity per particle c_{V,s} / (n_s k_B) ∈ [3/2, 3] for relativistic Maxwellian. */
  readonly dimensionlessCv: number
  /** Effective pressure-to-energy adiabatic index Γ_{eff,s} = 1 + p_s / u_s. */
  readonly effectiveGamma: number
  /** Thermodynamic isentropic index Γ_{1,s} = (∂ ln p_s / ∂ ln n_s)_S = c_{P,s} / c_{V,s} = 1 + 1 / c̃_{V,s}. */
  readonly adiabaticGamma1: number
  /** Dimensionless entropy per particle s_s / k_B (up to an EOS-consistent additive reference constant). */
  readonly entropyPerParticleK: number
}

/** Complete thermodynamic state of a two-temperature, quasi-neutral ion-electron plasma. */
export interface TwoTemperatureState {
  readonly composition: PlasmaComposition
  readonly eos: TwoTemperatureEosModel
  /** Total rest-mass density ρ = n_i m_i + n_e m_e, kg m⁻³. */
  readonly densityKgM3: number
  readonly ions: SpeciesThermodynamics
  readonly electrons: SpeciesThermodynamics
  /** Temperature ratio T_i / T_e. */
  readonly temperatureRatioTiOverTe: number
  /** Total gas pressure p_tot = p_i + p_e, Pa. */
  readonly totalPressurePa: number
  /** Total internal energy density u_tot = u_i + u_e, J m⁻³. */
  readonly totalInternalEnergyJm3: number
  /** Total enthalpy density w_tot = ρ c² + u_tot + p_tot, J m⁻³. */
  readonly totalEnthalpyDensityJm3: number
  /** Total volumetric heat capacity at constant density c_{V,tot} = c_{V,i} + c_{V,e}, J m⁻³ K⁻¹. */
  readonly totalCvJm3K: number
  /** Mixture effective adiabatic index Γ_eff = 1 + p_tot / u_tot. */
  readonly effectiveGamma: number
  /** Mixture isentropic index Γ_1 = (p_i Γ_{1,i} + p_e Γ_{1,e}) / (p_i + p_e) for frozen separate entropies. */
  readonly adiabaticGamma1: number
  /** Relativistic adiabatic sound speed c_s = c √(Γ_1 p_tot / w_tot), m s⁻¹. */
  readonly soundSpeedMs: number
  /** Dimensionless sound speed c_s / c. */
  readonly soundSpeedOverC: number
}

export function assertPositiveFinite(value: number, name: string): void {
  if (!(Number.isFinite(value) && value > 0)) {
    throw new TwoTemperatureError('invalid-input', `${name} must be finite and > 0 (got ${value})`, {[name]: value})
  }
}

export function assertNonNegativeFinite(value: number, name: string): void {
  if (!(Number.isFinite(value) && value >= 0)) {
    throw new TwoTemperatureError('invalid-input', `${name} must be finite and ≥ 0 (got ${value})`, {[name]: value})
  }
}

export function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new TwoTemperatureError('invalid-input', `${name} must be finite (got ${value})`, {[name]: value})
  }
}

export function validateEosModel(eos: TwoTemperatureEosModel): void {
  if (eos.kind === 'synge' || eos.kind === 'taub-mathews') return
  if (eos.kind === 'constant-gamma') {
    if (!(Number.isFinite(eos.gammaIon) && eos.gammaIon > 1 && eos.gammaIon <= 2)) {
      throw new TwoTemperatureError('invalid-input', `gammaIon must satisfy 1 < Γ_i ≤ 2 (got ${eos.gammaIon})`, {
        gammaIon: eos.gammaIon,
      })
    }
    if (!(Number.isFinite(eos.gammaElectron) && eos.gammaElectron > 1 && eos.gammaElectron <= 2)) {
      throw new TwoTemperatureError('invalid-input', `gammaElectron must satisfy 1 < Γ_e ≤ 2 (got ${eos.gammaElectron})`, {
        gammaElectron: eos.gammaElectron,
      })
    }
    return
  }
  throw new TwoTemperatureError('invalid-input', `Unknown two-temperature EOS model`)
}
