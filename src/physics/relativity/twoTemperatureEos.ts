// Capability 1: Plasma composition, relativistic ion/electron heat capacities, and two-temperature EOS.
//
// References:
//   • Synge (1957), The Relativistic Gas: exact Maxwell–Jüttner EOS, enthalpy h = K_3(1/θ)/K_2(1/θ),
//     and exact isentropic entropy s/k_B = (h - 1)/θ + ln(θ e^{1/θ} K_2(1/θ) / n).
//   • Mathews (1971, ApJ 165, 147); Mignone, Plewa & Bodo (2005, ApJS 160, 199, eqs. 5–8):
//     causal Taub–Mathews relativistic EOS h(θ) = (5/2)θ + √((9/4)θ² + 1) satisfying Taub's inequality.
//   • Sądowski et al. (2017, MNRAS 466, 705); Ressler et al. (2015, MNRAS 454, 1848):
//     two-temperature relativistic ideal plasma mixture thermodynamics.

import {maxwellJuttnerMoments} from './twoTemperatureBessel'
import {
  assertNonNegativeFinite,
  assertPositiveFinite,
  ATOMIC_MASS_UNIT_KG,
  BOLTZMANN_CONSTANT_JK,
  ELECTRON_MASS_KG,
  PROTON_MASS_KG,
  SPEED_OF_LIGHT_MS,
  SYNGE_EOS,
  TwoTemperatureError,
  validateEosModel,
} from './twoTemperatureTypes'
import type {
  PlasmaComposition,
  PlasmaSpecies,
  SpeciesThermodynamics,
  TwoTemperatureEosModel,
  TwoTemperatureState,
} from './twoTemperatureTypes'

export type PlasmaCompositionInput =
  | {
      readonly kind: 'pure-hydrogen'
    }
  | {
      /** Fully ionized hydrogen + helium + optional heavy-element (A/Z ≈ 2, Z_metal ≈ 8) mass fractions X + Y + Z = 1. */
      readonly kind: 'astrophysical'
      readonly hydrogenMassFraction: number
      readonly heliumMassFraction: number
      /** Mean charge of metal ions if Z = 1 - X - Y > 0 (default 8, oxygen-like). */
      readonly metalCharge?: number
      /** Mean atomic mass number of metal ions if Z > 0 (default 16). */
      readonly metalMassNumber?: number
    }
  | {
      /** Explicit fully ionized ion mixture with arbitrary ion mass and charge moments. */
      readonly kind: 'custom'
      readonly label?: string
      readonly ionMassKg: number
      readonly meanIonCharge: number
      /** ⟨Z²⟩ ≥ ⟨Z⟩² (defaults to meanIonCharge² for a single ion species). */
      readonly meanSquaredIonCharge?: number
    }

const HELIUM4_MASS_KG = 4.001506179127 * ATOMIC_MASS_UNIT_KG // 4He nucleus (α particle)

function buildComposition(
  label: string,
  ionMassKg: number,
  meanIonCharge: number,
  meanSquaredIonCharge: number,
): PlasmaComposition {
  assertPositiveFinite(ionMassKg, 'ionMassKg')
  assertPositiveFinite(meanIonCharge, 'meanIonCharge')
  assertPositiveFinite(meanSquaredIonCharge, 'meanSquaredIonCharge')
  if (meanSquaredIonCharge < meanIonCharge * meanIonCharge * (1 - 1e-12)) {
    throw new TwoTemperatureError(
      'invalid-input',
      `meanSquaredIonCharge (${meanSquaredIonCharge}) must satisfy ⟨Z²⟩ ≥ ⟨Z⟩² (${meanIonCharge * meanIonCharge})`,
    )
  }
  const massPerIonKg = ionMassKg + meanIonCharge * ELECTRON_MASS_KG
  const massPerElectronKg = massPerIonKg / meanIonCharge
  const muIon = massPerIonKg / ATOMIC_MASS_UNIT_KG
  const muElectron = massPerElectronKg / ATOMIC_MASS_UNIT_KG
  const muTotal = massPerIonKg / ((1 + meanIonCharge) * ATOMIC_MASS_UNIT_KG)
  return {
    label,
    ionMassKg,
    meanIonCharge,
    meanSquaredIonCharge,
    muElectron,
    muIon,
    muTotal,
    massPerElectronKg,
    massPerIonKg,
  }
}

/** Construct a quasi-neutral fully ionized plasma composition. */
export function plasmaComposition(input: PlasmaCompositionInput): PlasmaComposition {
  if (input.kind === 'pure-hydrogen') {
    return buildComposition('pure-hydrogen', PROTON_MASS_KG, 1, 1)
  }
  if (input.kind === 'custom') {
    const z2 = input.meanSquaredIonCharge ?? input.meanIonCharge * input.meanIonCharge
    return buildComposition(input.label ?? 'custom', input.ionMassKg, input.meanIonCharge, z2)
  }
  if (input.kind === 'astrophysical') {
    const X = input.hydrogenMassFraction
    const Y = input.heliumMassFraction
    assertNonNegativeFinite(X, 'hydrogenMassFraction')
    assertNonNegativeFinite(Y, 'heliumMassFraction')
    const Z = 1 - X - Y
    if (!(Z >= -1e-12 && X + Y <= 1 + 1e-12)) {
      throw new TwoTemperatureError('invalid-input', `Mass fractions must satisfy X ≥ 0, Y ≥ 0, X + Y ≤ 1 (got X=${X}, Y=${Y})`)
    }
    const zClean = Math.max(0, Z)
    const metalZ = input.metalCharge ?? 8
    const metalA = input.metalMassNumber ?? 16
    assertPositiveFinite(metalZ, 'metalCharge')
    assertPositiveFinite(metalA, 'metalMassNumber')

    // Number of ions per unit total mass (using exact proton/alpha/metal nuclear masses + electron masses)
    const mH = PROTON_MASS_KG + ELECTRON_MASS_KG
    const mHe = HELIUM4_MASS_KG + 2 * ELECTRON_MASS_KG
    const mMet = metalA * ATOMIC_MASS_UNIT_KG
    const nH = X / mH
    const nHe = Y / mHe
    const nMet = zClean / mMet
    const nIonTotal = nH + nHe + nMet
    if (!(nIonTotal > 0)) {
      throw new TwoTemperatureError('invalid-input', 'Composition must contain at least one positive mass fraction')
    }
    const fH = nH / nIonTotal
    const fHe = nHe / nIonTotal
    const fMet = nMet / nIonTotal
    const ionMassKg = fH * PROTON_MASS_KG + fHe * HELIUM4_MASS_KG + fMet * (mMet - metalZ * ELECTRON_MASS_KG)
    const meanZ = fH * 1 + fHe * 2 + fMet * metalZ
    const meanZ2 = fH * 1 + fHe * 4 + fMet * metalZ * metalZ
    return buildComposition(
      `astrophysical(X=${X.toFixed(3)},Y=${Y.toFixed(3)},Z=${zClean.toFixed(3)})`,
      ionMassKg,
      meanZ,
      meanZ2,
    )
  }
  throw new TwoTemperatureError('invalid-input', 'Unknown plasma composition kind')
}

/** Pure fully ionized hydrogen plasma (p⁺ + e⁻). */
export const PURE_HYDROGEN_COMPOSITION: PlasmaComposition = plasmaComposition({kind: 'pure-hydrogen'})

/** Standard solar-like fully ionized accretion plasma (X = 0.73, Y = 0.25, Z = 0.02). */
export const SOLAR_PLASMA_COMPOSITION: PlasmaComposition = plasmaComposition({
  kind: 'astrophysical',
  hydrogenMassFraction: 0.73,
  heliumMassFraction: 0.25,
})

/** Quasi-neutral ion and electron number densities from rest-mass density ρ [kg m⁻³]. */
export function speciesDensities(
  densityKgM3: number,
  composition: PlasmaComposition = PURE_HYDROGEN_COMPOSITION,
): {
  readonly ionDensityM3: number
  readonly electronDensityM3: number
  readonly totalParticleDensityM3: number
} {
  assertPositiveFinite(densityKgM3, 'densityKgM3')
  const ionDensityM3 = densityKgM3 / composition.massPerIonKg
  const electronDensityM3 = composition.meanIonCharge * ionDensityM3
  return {
    ionDensityM3,
    electronDensityM3,
    totalParticleDensityM3: ionDensityM3 + electronDensityM3,
  }
}

/**
 * Evaluate dimensionless EOS quantities (h, e/(m c²), c_V/(n k_B), s_0(θ)) for one species at θ = k_B T / (m c²).
 * s_0(θ) is defined so that the dimensionless entropy per particle is s/k_B = s_0(θ) - ln(n_s).
 */
export function speciesDimensionlessEos(
  species: PlasmaSpecies,
  theta: number,
  eos: TwoTemperatureEosModel = SYNGE_EOS,
): {
  readonly enthalpy: number
  readonly internalEnergyOverMc2: number
  readonly dimensionlessCv: number
  readonly entropyDensityTerm: number
} {
  assertPositiveFinite(theta, 'theta')
  validateEosModel(eos)

  if (eos.kind === 'synge') {
    return maxwellJuttnerMoments(theta)
  }

  if (eos.kind === 'taub-mathews') {
    // Mignone, Plewa & Bodo (2005, ApJS 160, 199, eqs. 5–8): h = (5/2)θ + √((9/4)θ² + 1)
    const threeHalvesTheta = 1.5 * theta
    const rad = Math.sqrt(threeHalvesTheta * threeHalvesTheta + 1)
    const enthalpy = 2.5 * theta + rad
    // Cancellation-free √(1 + x²) - 1 = x² / (√(1 + x²) + 1)
    const internalEnergyOverMc2 = threeHalvesTheta + (threeHalvesTheta * threeHalvesTheta) / (rad + 1)
    const dimensionlessCv = 1.5 + (1.5 * threeHalvesTheta) / rad
    // Exact integral of (c̃_V(θ) / θ) dθ = (3/2) ln(θ) + (3/2) asinh((3/2) θ)
    const entropyDensityTerm = 1.5 * Math.log(theta) + 1.5 * Math.asinh(threeHalvesTheta)
    return {enthalpy, internalEnergyOverMc2, dimensionlessCv, entropyDensityTerm}
  }

  const gamma = species === 'ion' ? eos.gammaIon : eos.gammaElectron
  const cvDim = 1 / (gamma - 1)
  const internalEnergyOverMc2 = cvDim * theta
  const enthalpy = 1 + (gamma / (gamma - 1)) * theta
  const entropyDensityTerm = cvDim * Math.log(theta)
  return {enthalpy, internalEnergyOverMc2, dimensionlessCv: cvDim, entropyDensityTerm}
}

/**
 * Evaluate full single-species thermodynamics (pressure, internal energy, enthalpy, c_V, c_P, Γ_eff, Γ_1, entropy)
 * at given number density n_s [m⁻³] and kinetic temperature T_s [K].
 */
export function speciesThermodynamics(
  species: PlasmaSpecies,
  numberDensityM3: number,
  temperatureK: number,
  options: {
    readonly composition?: PlasmaComposition
    readonly eos?: TwoTemperatureEosModel
  } = {},
): SpeciesThermodynamics {
  assertPositiveFinite(numberDensityM3, 'numberDensityM3')
  assertPositiveFinite(temperatureK, 'temperatureK')
  const composition = options.composition ?? PURE_HYDROGEN_COMPOSITION
  const eos = options.eos ?? SYNGE_EOS
  validateEosModel(eos)

  const particleMassKg = species === 'electron' ? ELECTRON_MASS_KG : composition.ionMassKg
  const restEnergyJ = particleMassKg * SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS
  const kBT = BOLTZMANN_CONSTANT_JK * temperatureK
  const theta = kBT / restEnergyJ

  const dim = speciesDimensionlessEos(species, theta, eos)
  const pressurePa = numberDensityM3 * kBT
  const internalEnergyJm3 = numberDensityM3 * restEnergyJ * dim.internalEnergyOverMc2
  const nkB = numberDensityM3 * BOLTZMANN_CONSTANT_JK
  const heatCapacityCvJm3K = nkB * dim.dimensionlessCv
  const heatCapacityCpJm3K = heatCapacityCvJm3K + nkB
  const effectiveGamma = 1 + theta / dim.internalEnergyOverMc2
  const adiabaticGamma1 = 1 + 1 / dim.dimensionlessCv
  const entropyPerParticleK = dim.entropyDensityTerm - Math.log(numberDensityM3)

  return {
    species,
    particleMassKg,
    numberDensityM3,
    temperatureK,
    theta,
    pressurePa,
    internalEnergyJm3,
    specificEnthalpy: dim.enthalpy,
    heatCapacityCvJm3K,
    heatCapacityCpJm3K,
    dimensionlessCv: dim.dimensionlessCv,
    effectiveGamma,
    adiabaticGamma1,
    entropyPerParticleK,
  }
}

/**
 * Construct a complete two-temperature thermodynamic state from (ρ, T_i, T_e).
 * Computes species EOS quantities plus mixture pressure, internal energy, heat capacity,
 * effective Γ_eff, frozen-entropy isentropic Γ_1, and causal relativistic sound speed c_s.
 */
export function twoTemperatureStateFromTemperatures(
  densityKgM3: number,
  ionTemperatureK: number,
  electronTemperatureK: number,
  options: {
    readonly composition?: PlasmaComposition
    readonly eos?: TwoTemperatureEosModel
  } = {},
): TwoTemperatureState {
  assertPositiveFinite(densityKgM3, 'densityKgM3')
  assertPositiveFinite(ionTemperatureK, 'ionTemperatureK')
  assertPositiveFinite(electronTemperatureK, 'electronTemperatureK')
  const composition = options.composition ?? PURE_HYDROGEN_COMPOSITION
  const eos = options.eos ?? SYNGE_EOS
  validateEosModel(eos)

  const {ionDensityM3, electronDensityM3} = speciesDensities(densityKgM3, composition)
  const ions = speciesThermodynamics('ion', ionDensityM3, ionTemperatureK, {composition, eos})
  const electrons = speciesThermodynamics('electron', electronDensityM3, electronTemperatureK, {composition, eos})

  const totalPressurePa = ions.pressurePa + electrons.pressurePa
  const totalInternalEnergyJm3 = ions.internalEnergyJm3 + electrons.internalEnergyJm3
  const restEnergyDensityJm3 = densityKgM3 * SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS
  const totalEnthalpyDensityJm3 = restEnergyDensityJm3 + totalInternalEnergyJm3 + totalPressurePa
  const totalCvJm3K = ions.heatCapacityCvJm3K + electrons.heatCapacityCvJm3K
  const effectiveGamma = 1 + totalPressurePa / totalInternalEnergyJm3
  // Frozen separate-entropy isentropic response: (∂p_tot/∂ln ρ)_{S_i,S_e} = Γ_{1,i} p_i + Γ_{1,e} p_e.
  const adiabaticGamma1 = (ions.adiabaticGamma1 * ions.pressurePa + electrons.adiabaticGamma1 * electrons.pressurePa) / totalPressurePa
  const cs2OverC2 = (adiabaticGamma1 * totalPressurePa) / totalEnthalpyDensityJm3
  const soundSpeedOverC = Math.sqrt(Math.max(0, cs2OverC2))

  return {
    composition,
    eos,
    densityKgM3,
    ions,
    electrons,
    temperatureRatioTiOverTe: ionTemperatureK / electronTemperatureK,
    totalPressurePa,
    totalInternalEnergyJm3,
    totalEnthalpyDensityJm3,
    totalCvJm3K,
    effectiveGamma,
    adiabaticGamma1,
    soundSpeedMs: soundSpeedOverC * SPEED_OF_LIGHT_MS,
    soundSpeedOverC,
  }
}
