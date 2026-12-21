// Capability 8: Adapters bridging Orbcraft's GRMHD primitives (1D GrmhdPrimitive, 3D KerrFluidPrimitive,
// and orthonormal GrmhdOrthonormalPrimitive) and KerrFluid3D radiative 4-force feedback to SI two-temperature states.
//
// Zero duplication: delegates metric/4-velocity/comoving-field evaluations to existing `evaluateGrmhd`,
// `evaluateKerrFluid`, `comovingRadiationForce`, and `kerrScales`.
//
// Unit convention (matching grmhd.ts, kerrFluidPhysics.ts, jetNozzle.ts):
//   Code units use geometric Heaviside–Lorentz (c = 1, magnetic pressure b²/2, no 4π).
//   Given length scale L₀ [m] and density scale ρ₀ [kg m⁻³]:
//     t_SI = (L₀ / c) t_code,    ρ_SI = ρ₀ ρ_code,    p_SI = ρ₀ c² p_code,
//     B'_SI = √(μ₀ ρ₀) c √(b²_code),    Λ_SI = (ρ₀ c³ / L₀) Λ_code.
//   Dimensionless plasma β = 2p/b² and σ = b²/(ρh) are invariant under this scaling.

import {evaluateGrmhd, GrmhdWork} from './grmhd'
import type {GrmhdEos, GrmhdPrimitive} from './grmhd'
import type {GrmhdMetricSample} from './grmhdMetric'
import {kerrScales} from './kerr'
import type {KerrFluidMetricSample} from './kerrFluidMetric'
import {comovingRadiationForce, evaluateKerrFluid, KerrFluidWork} from './kerrFluidPhysics'
import type {KerrFluidCovariantForce, KerrFluidEos, KerrFluidPrimitive} from './kerrFluidPhysics'
import type {GrmhdOrthonormalPrimitive} from './radM1Types'
import {PURE_HYDROGEN_COMPOSITION, speciesDensities, twoTemperatureStateFromTemperatures} from './twoTemperatureEos'
import {moscibrodzkaTemperatureRatio} from './twoTemperatureHeating'
import {
  recoverTwoTemperatureFromPressureAndRatio,
  recoverTwoTemperatureFromTotalEnergyAndElectronEntropy,
} from './twoTemperatureRecovery'
import {
  assertFinite,
  assertPositiveFinite,
  BOLTZMANN_CONSTANT_JK,
  SPEED_OF_LIGHT_MS,
  SYNGE_EOS,
  TwoTemperatureError,
  VACUUM_PERMEABILITY_HM,
} from './twoTemperatureTypes'
import type {PlasmaComposition, TwoTemperatureEosModel, TwoTemperatureState} from './twoTemperatureTypes'

/** SI ↔ geometric Heaviside–Lorentz unit scale (structurally compatible with `JetSiScale`). */
export interface TwoTemperatureSiScale {
  /** Coordinate length unit L₀, m. */
  readonly lengthM: number
  /** Coordinate time unit L₀ / c, s. */
  readonly timeS: number
  /** Rest-mass density unit ρ₀, kg m⁻³. */
  readonly densityKgM3: number
  /** Pressure and energy-density unit ρ₀ c², Pa = J m⁻³. */
  readonly pressurePa: number
  /** Magnetic field unit B₀ = √(μ₀ ρ₀) c, T. */
  readonly magneticFieldT: number
  /** Volumetric power / cooling-rate unit ρ₀ c³ / L₀, W m⁻³. */
  readonly powerDensityWm3: number
}

/** Construct SI ↔ code-unit conversion factors from (lengthM, densityKgM3). */
export function twoTemperatureScale(input: {
  readonly lengthM: number
  readonly densityKgM3: number
}): TwoTemperatureSiScale {
  assertPositiveFinite(input.lengthM, 'lengthM')
  assertPositiveFinite(input.densityKgM3, 'densityKgM3')
  const {lengthM, densityKgM3} = input
  const timeS = lengthM / SPEED_OF_LIGHT_MS
  const pressurePa = densityKgM3 * SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS
  const magneticFieldT = Math.sqrt(VACUUM_PERMEABILITY_HM * densityKgM3) * SPEED_OF_LIGHT_MS
  const powerDensityWm3 = pressurePa / timeS
  return {lengthM, timeS, densityKgM3, pressurePa, magneticFieldT, powerDensityWm3}
}

/** Construct a black-hole gravitational-radius scale L₀ = r_g = GM/c² from mass and one density or magnetic-field anchor. */
export function twoTemperatureScaleFromBlackHole(input: {
  readonly massKg: number
  readonly densityKgM3?: number
  readonly magneticFieldT?: number
}): TwoTemperatureSiScale {
  const {gravitationalRadiusM: lengthM} = kerrScales(input.massKg)
  const hasRho = input.densityKgM3 !== undefined
  const hasB = input.magneticFieldT !== undefined
  if (hasRho === hasB) {
    throw new TwoTemperatureError(
      'invalid-input',
      'twoTemperatureScaleFromBlackHole requires exactly one of densityKgM3 or magneticFieldT',
    )
  }
  const densityKgM3 = hasRho
    ? input.densityKgM3!
    : (() => {
        assertPositiveFinite(input.magneticFieldT!, 'magneticFieldT')
        return (input.magneticFieldT! * input.magneticFieldT!) / (VACUUM_PERMEABILITY_HM * SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS)
      })()
  return twoTemperatureScale({lengthM, densityKgM3})
}

/** Closure mapping a single-fluid GRMHD gas state (ρ, p, β) into a two-temperature (T_i, T_e) state. */
export type TwoTemperatureGrmhdClosure =
  | { readonly kind: 'moscibrodzka', readonly rLow?: number, readonly rHigh?: number }
  | { readonly kind: 'temperature-ratio', readonly ratioTiOverTe: number }
  | { readonly kind: 'electron-pressure-fraction', readonly fraction: number }
  | { readonly kind: 'electron-temperature', readonly electronTemperatureK: number }
  | { readonly kind: 'electron-entropy', readonly electronEntropyPerParticleK: number }

export interface TwoTemperatureGrmhdAdapterOptions {
  readonly composition?: PlasmaComposition
  readonly eos?: TwoTemperatureEosModel
  /** Closure splitting single-fluid GRMHD pressure/energy into ion and electron temperatures. Default: Mościbrodzka (R_low=1, R_high=20). */
  readonly closure?: TwoTemperatureGrmhdClosure
}

export interface TwoTemperatureGrmhdSample {
  readonly state: TwoTemperatureState
  /** Comoving magnetic field magnitude B' = √(b²) B₀, T. */
  readonly comovingMagneticFieldT: number
  /** Comoving magnetic energy density u_B = B'² / (2 μ₀), J m⁻³. */
  readonly magneticEnergyDensityJm3: number
  /** Eulerian Lorentz factor W. */
  readonly lorentzFactor: number
  /** Total gas-to-magnetic pressure ratio β = 2 p_code / b²_code = p_tot / u_B (Infinity when B' = 0). */
  readonly plasmaBeta: number
  /** Ion plasma beta β_i = p_i / u_B (Infinity when B' = 0). */
  readonly ionPlasmaBeta: number
  /** GRMHD enthalpy magnetization σ = b²_code / (ρ h)_code. */
  readonly sigma: number
  /** Cold-ion magnetization σ_i = B'² / (μ₀ n_i m_i c²) (used by PIC reconnection heating fits). */
  readonly ionMagnetization: number
  /** Two-temperature enthalpy magnetization σ_w = B'² / (μ₀ w_tot). */
  readonly enthalpyMagnetization: number
}

function liftToTwoTemperature(
  rhoCode: number,
  pCode: number,
  b2Code: number,
  lorentzFactor: number,
  grmhdGamma: number,
  grmhdEnthalpy: number,
  scale: Pick<TwoTemperatureSiScale, 'densityKgM3' | 'pressurePa' | 'magneticFieldT'>,
  options: TwoTemperatureGrmhdAdapterOptions,
): TwoTemperatureGrmhdSample {
  assertPositiveFinite(scale.densityKgM3, 'scale.densityKgM3')
  assertPositiveFinite(scale.pressurePa, 'scale.pressurePa')
  assertPositiveFinite(scale.magneticFieldT, 'scale.magneticFieldT')

  const composition = options.composition ?? PURE_HYDROGEN_COMPOSITION
  const eos = options.eos ?? SYNGE_EOS
  const closure: TwoTemperatureGrmhdClosure = options.closure ?? {kind: 'moscibrodzka'}

  const rhoSi = rhoCode * scale.densityKgM3
  const pSi = pCode * scale.pressurePa
  const bSi = Math.sqrt(Math.max(0, b2Code)) * scale.magneticFieldT
  const uB = (bSi * bSi) / (2 * VACUUM_PERMEABILITY_HM)
  const plasmaBeta = b2Code > 0 ? (2 * pCode) / b2Code : Infinity
  const sigma = b2Code / (rhoCode * grmhdEnthalpy)

  let state: TwoTemperatureState
  if (closure.kind === 'moscibrodzka') {
    const ratio = moscibrodzkaTemperatureRatio(plasmaBeta, closure.rLow ?? 1, closure.rHigh ?? 20)
    state = recoverTwoTemperatureFromPressureAndRatio(rhoSi, pSi, ratio, {composition, eos})
  } else if (closure.kind === 'temperature-ratio') {
    state = recoverTwoTemperatureFromPressureAndRatio(rhoSi, pSi, closure.ratioTiOverTe, {composition, eos})
  } else if (closure.kind === 'electron-pressure-fraction') {
    const f = closure.fraction
    if (!(Number.isFinite(f) && f > 0 && f < 1)) {
      throw new TwoTemperatureError('invalid-input', `electron-pressure-fraction must satisfy 0 < f < 1 (got ${f})`, {f})
    }
    const {ionDensityM3, electronDensityM3} = speciesDensities(rhoSi, composition)
    const te = (f * pSi) / (electronDensityM3 * BOLTZMANN_CONSTANT_JK)
    const ti = ((1 - f) * pSi) / (ionDensityM3 * BOLTZMANN_CONSTANT_JK)
    state = twoTemperatureStateFromTemperatures(rhoSi, ti, te, {composition, eos})
  } else if (closure.kind === 'electron-temperature') {
    assertPositiveFinite(closure.electronTemperatureK, 'electronTemperatureK')
    const {ionDensityM3, electronDensityM3} = speciesDensities(rhoSi, composition)
    const pe = electronDensityM3 * BOLTZMANN_CONSTANT_JK * closure.electronTemperatureK
    const pi = pSi - pe
    if (!(pi > 0)) {
      throw new TwoTemperatureError(
        'unphysical-regime',
        `Fixed electron temperature yields p_e (${pe} Pa) ≥ p_tot (${pSi} Pa)`,
        {pe, pSi},
      )
    }
    const ti = pi / (ionDensityM3 * BOLTZMANN_CONSTANT_JK)
    state = twoTemperatureStateFromTemperatures(rhoSi, ti, closure.electronTemperatureK, {composition, eos})
  } else if (closure.kind === 'electron-entropy') {
    const uTotSi = pSi / (grmhdGamma - 1)
    state = recoverTwoTemperatureFromTotalEnergyAndElectronEntropy(
      rhoSi,
      uTotSi,
      closure.electronEntropyPerParticleK,
      {composition, eos},
    ).state
  } else {
    throw new TwoTemperatureError('invalid-input', 'Unknown two-temperature GRMHD closure')
  }

  const ionRestDensity = state.ions.numberDensityM3 * state.ions.particleMassKg * SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS
  return {
    state,
    comovingMagneticFieldT: bSi,
    magneticEnergyDensityJm3: uB,
    lorentzFactor,
    plasmaBeta,
    ionPlasmaBeta: uB > 0 ? state.ions.pressurePa / uB : Infinity,
    sigma,
    ionMagnetization: (2 * uB) / ionRestDensity,
    enthalpyMagnetization: (2 * uB) / state.totalEnthalpyDensityJm3,
  }
}

const grmhd1DWork = new GrmhdWork()
const kerr3DWork = new KerrFluidWork()

/**
 * Adapter 1: Lift a 1D GRMHD primitive (`GrmhdPrimitive`, `GrmhdMetricSample`, `GrmhdEos`)
 * into a physical SI two-temperature plasma sample.
 */
export function twoTemperatureFromGrmhd1D(
  primitive: Readonly<GrmhdPrimitive>,
  metric: Readonly<GrmhdMetricSample>,
  grmhdEos: GrmhdEos,
  scale: Pick<TwoTemperatureSiScale, 'densityKgM3' | 'pressurePa' | 'magneticFieldT'>,
  options: TwoTemperatureGrmhdAdapterOptions = {},
): TwoTemperatureGrmhdSample {
  if (!evaluateGrmhd(primitive, metric, grmhdEos, grmhd1DWork)) {
    throw new TwoTemperatureError('invalid-state', 'Invalid or superluminal 1D GrmhdPrimitive state')
  }
  return liftToTwoTemperature(
    primitive.rho,
    primitive.p,
    grmhd1DWork.b2,
    grmhd1DWork.W,
    grmhdEos.gamma,
    grmhd1DWork.enthalpy,
    scale,
    options,
  )
}

/**
 * Adapter 2: Lift a 3D Kerr GRMHD primitive (`KerrFluidPrimitive`, `KerrFluidMetricSample`, `KerrFluidEos`)
 * on an arbitrary non-diagonal 3+1 stationary metric into a physical SI two-temperature plasma sample.
 */
export function twoTemperatureFromKerrFluid3D(
  primitive: Readonly<KerrFluidPrimitive>,
  metric: Readonly<KerrFluidMetricSample>,
  grmhdEos: KerrFluidEos,
  scale: Pick<TwoTemperatureSiScale, 'densityKgM3' | 'pressurePa' | 'magneticFieldT'>,
  options: TwoTemperatureGrmhdAdapterOptions = {},
): TwoTemperatureGrmhdSample {
  if (!evaluateKerrFluid(primitive, metric, grmhdEos, kerr3DWork)) {
    throw new TwoTemperatureError('invalid-state', 'Invalid or superluminal 3D KerrFluidPrimitive state')
  }
  return liftToTwoTemperature(
    primitive.rho,
    primitive.p,
    kerr3DWork.b2,
    kerr3DWork.W,
    grmhdEos.gamma,
    kerr3DWork.enthalpy,
    scale,
    options,
  )
}

/**
 * Adapter 3: Lift an Eulerian orthonormal GRMHD primitive (`GrmhdOrthonormalPrimitive`, as used by `radM1`)
 * into a physical SI two-temperature plasma sample.
 */
export function twoTemperatureFromOrthonormalGrmhd(
  primitive: Readonly<GrmhdOrthonormalPrimitive>,
  grmhdEos: GrmhdEos,
  scale: Pick<TwoTemperatureSiScale, 'densityKgM3' | 'pressurePa' | 'magneticFieldT'>,
  options: TwoTemperatureGrmhdAdapterOptions = {},
): TwoTemperatureGrmhdSample {
  const {rho, p, vx, vy, vz, bx, by, bz} = primitive
  const v2 = vx * vx + vy * vy + vz * vz
  if (!(rho > 0 && p > 0 && v2 >= 0 && v2 < 1 && Number.isFinite(rho + p + v2 + bx + by + bz))) {
    throw new TwoTemperatureError('invalid-state', 'Invalid or superluminal GrmhdOrthonormalPrimitive state')
  }
  const W = 1 / Math.sqrt(1 - v2)
  const vDotB = vx * bx + vy * by + vz * bz
  const B2 = bx * bx + by * by + bz * bz
  const b2 = B2 / (W * W) + vDotB * vDotB
  const enthalpy = 1 + (grmhdEos.gamma / (grmhdEos.gamma - 1)) * (p / rho)
  return liftToTwoTemperature(rho, p, b2, W, grmhdEos.gamma, enthalpy, scale, options)
}

/**
 * Reverse feedback adapter: convert an SI comoving volumetric cooling rate Λ_SI [W m⁻³]
 * (positive = radiative cooling, negative = heating) into a coordinate covariant 4-force density G_μ
 * in geometric Heaviside–Lorentz units for `KerrFluid3D.externalSource`, delegating the exact 3+1 boost
 * to `comovingRadiationForce`.
 */
export function twoTemperatureCoolingToKerrFluidForce(
  coolingRateWm3: number,
  primitive: Readonly<KerrFluidPrimitive>,
  metric: Readonly<KerrFluidMetricSample>,
  scale: Pick<TwoTemperatureSiScale, 'powerDensityWm3'>,
  out?: KerrFluidCovariantForce,
): KerrFluidCovariantForce {
  assertFinite(coolingRateWm3, 'coolingRateWm3')
  assertPositiveFinite(scale.powerDensityWm3, 'scale.powerDensityWm3')
  const netHeatingCode = -coolingRateWm3 / scale.powerDensityWm3
  return comovingRadiationForce(netHeatingCode, [0, 0, 0], primitive, metric, out)
}
