// Capability 2: Exact temperature recovery from species energies, mixture pressure/ratio, or electron entropy.
//
// References:
//   • Mignone, Plewa & Bodo (2005, ApJS 160, 199): exact algebraic inversion θ = y(y + 2) / (3(y + 1)) for Taub–Mathews.
//   • Ressler et al. (2015, MNRAS 454, 1848); Sądowski et al. (2017, MNRAS 466, 705):
//     recovering (T_i, T_e) from total internal energy u_tot and evolved electron entropy s_e.

import {
  PURE_HYDROGEN_COMPOSITION,
  speciesDensities,
  speciesDimensionlessEos,
  twoTemperatureStateFromTemperatures,
} from './twoTemperatureEos'
import {
  assertFinite,
  assertPositiveFinite,
  BOLTZMANN_CONSTANT_JK,
  ELECTRON_MASS_KG,
  SPEED_OF_LIGHT_MS,
  SYNGE_EOS,
  TwoTemperatureError,
  validateEosModel,
} from './twoTemperatureTypes'
import type {
  PlasmaComposition,
  PlasmaSpecies,
  TwoTemperatureEosModel,
  TwoTemperatureState,
} from './twoTemperatureTypes'

export interface TemperatureRecoveryOptions {
  readonly composition?: PlasmaComposition
  readonly eos?: TwoTemperatureEosModel
  /** Relative tolerance on θ (default 1e-14). */
  readonly tolerance?: number
  /** Maximum safeguarded Newton iterations (default 60). */
  readonly maxIterations?: number
}

/**
 * Invert dimensionless internal energy y = u_s / (n_s m_s c²) > 0 to dimensionless temperature θ_s = k_B T_s / (m_s c²).
 * Exact closed-form for 'taub-mathews' and 'constant-gamma'; globally bracketed Newton–Raphson for 'synge'.
 */
export function recoverSpeciesTheta(
  species: PlasmaSpecies,
  internalEnergyOverMc2: number,
  eos: TwoTemperatureEosModel = SYNGE_EOS,
  tolerance = 1e-14,
  maxIterations = 60,
): { readonly theta: number, readonly iterations: number } {
  assertPositiveFinite(internalEnergyOverMc2, 'internalEnergyOverMc2')
  validateEosModel(eos)
  if (!(Number.isFinite(tolerance) && tolerance > 0 && Number.isInteger(maxIterations) && maxIterations >= 1)) {
    throw new TwoTemperatureError('invalid-input', 'Invalid tolerance or maxIterations for temperature recovery')
  }

  if (eos.kind === 'constant-gamma') {
    const gamma = species === 'ion' ? eos.gammaIon : eos.gammaElectron
    return {theta: (gamma - 1) * internalEnergyOverMc2, iterations: 0}
  }

  if (eos.kind === 'taub-mathews') {
    // Exact inverse of y = (3/2)θ + √((9/4)θ² + 1) - 1: θ = y (y + 2) / (3 (y + 1)).
    const y = internalEnergyOverMc2
    return {theta: (y * (y + 2)) / (3 * (y + 1)), iterations: 0}
  }

  // Exact Maxwell–Jüttner ('synge'): e(θ)/(mc²) is strictly increasing and bounded by (3/2)θ ≤ y ≤ 3θ.
  // Therefore exact universal bracket is [y / 3, (2/3) y] for ALL y ∈ (0, ∞)!
  const y = internalEnergyOverMc2
  let lo = y / 3
  let hi = (2 / 3) * y
  // Taub–Mathews analytic inverse is within ~2% of exact Synge everywhere: ideal initial guess.
  let theta = Math.min(Math.max((y * (y + 2)) / (3 * (y + 1)), lo), hi)

  for (let it = 1; it <= maxIterations; it++) {
    const m = speciesDimensionlessEos(species, theta, eos)
    const f = m.internalEnergyOverMc2 - y
    if (Math.abs(f) <= tolerance * y) {
      return {theta, iterations: it}
    }
    if (f < 0) lo = theta
    else hi = theta

    const dTheta = f / m.dimensionlessCv
    const cand = theta - dTheta
    // Safeguarded Newton: stay strictly inside (lo, hi)
    if (cand > lo && cand < hi) {
      theta = cand
    } else {
      theta = 0.5 * (lo + hi)
    }
    if (Math.abs(hi - lo) <= tolerance * theta) {
      return {theta, iterations: it}
    }
  }
  throw new TwoTemperatureError(
    'convergence-failed',
    `recoverSpeciesTheta did not converge in ${maxIterations} iterations for y = ${y}`,
    {y},
  )
}

/**
 * Invert dimensionless entropy per particle s_0(θ) = s_s/k_B + ln(n_s) to dimensionless temperature θ_s.
 * Strictly increasing (ds_0/dθ = c̃_V(θ)/θ > 0) for all EOS models.
 */
export function recoverSpeciesThetaFromEntropyTerm(
  species: PlasmaSpecies,
  entropyDensityTerm: number,
  eos: TwoTemperatureEosModel = SYNGE_EOS,
  tolerance = 1e-14,
  maxIterations = 80,
): { readonly theta: number, readonly iterations: number } {
  assertFinite(entropyDensityTerm, 'entropyDensityTerm')
  validateEosModel(eos)
  if (!(Number.isFinite(tolerance) && tolerance > 0 && Number.isInteger(maxIterations) && maxIterations >= 1)) {
    throw new TwoTemperatureError('invalid-input', 'Invalid tolerance or maxIterations for entropy inversion')
  }

  if (eos.kind === 'constant-gamma') {
    const gamma = species === 'ion' ? eos.gammaIon : eos.gammaElectron
    const lnTheta = (gamma - 1) * entropyDensityTerm
    if (!(lnTheta > -700 && lnTheta < 700)) {
      throw new TwoTemperatureError('unphysical-regime', 'Entropy exceeds IEEE-754 temperature range', {lnTheta})
    }
    return {theta: Math.exp(lnTheta), iterations: 0}
  }

  // Work in u = ln(θ) where f(u) = s_0(e^u) - target has strictly bounded derivative df/du = c̃_V(e^u) ∈ [3/2, 3]!
  // Because 3/2 ≤ df/du ≤ 3 everywhere, Newton in ln(θ) is globally well-conditioned and quadratically convergent.
  let u =
    eos.kind === 'taub-mathews'
      ? (entropyDensityTerm > 2 ? (entropyDensityTerm - 1.5 * Math.log(3)) / 3 : entropyDensityTerm / 1.5)
      : (entropyDensityTerm > 5 ? (entropyDensityTerm - 4 - Math.log(2)) / 3 : (entropyDensityTerm - 2.5 - 0.5 * Math.log(Math.PI / 2)) / 1.5)
  u = Math.min(Math.max(u, -500), 500)

  let lo = -600
  let hi = 600
  for (let it = 1; it <= maxIterations; it++) {
    const theta = Math.exp(u)
    const m = speciesDimensionlessEos(species, theta, eos)
    const f = m.entropyDensityTerm - entropyDensityTerm
    if (Math.abs(f) <= tolerance * Math.max(1, Math.abs(entropyDensityTerm))) {
      return {theta, iterations: it}
    }
    if (f < 0) lo = u
    else hi = u

    const du = f / m.dimensionlessCv
    const cand = u - du
    if (cand > lo && cand < hi) {
      u = cand
    } else {
      u = 0.5 * (lo + hi)
    }
    if (Math.abs(du) <= tolerance && Math.abs(f) <= 10 * tolerance * Math.max(1, Math.abs(entropyDensityTerm))) {
      return {theta: Math.exp(u), iterations: it}
    }
  }
  throw new TwoTemperatureError(
    'convergence-failed',
    `recoverSpeciesThetaFromEntropyTerm did not converge in ${maxIterations} iterations`,
    {entropyDensityTerm},
  )
}

/**
 * Recover single-species temperature T_s [K] from number density n_s [m⁻³] and internal energy density u_s [J m⁻³].
 */
export function recoverSpeciesTemperature(
  species: PlasmaSpecies,
  numberDensityM3: number,
  internalEnergyJm3: number,
  options: TemperatureRecoveryOptions = {},
): { readonly temperatureK: number, readonly theta: number, readonly iterations: number } {
  assertPositiveFinite(numberDensityM3, 'numberDensityM3')
  assertPositiveFinite(internalEnergyJm3, 'internalEnergyJm3')
  const composition = options.composition ?? PURE_HYDROGEN_COMPOSITION
  const eos = options.eos ?? SYNGE_EOS
  const massKg = species === 'electron' ? ELECTRON_MASS_KG : composition.ionMassKg
  const restEnergyJ = massKg * SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS
  const y = internalEnergyJm3 / (numberDensityM3 * restEnergyJ)
  const {theta, iterations} = recoverSpeciesTheta(
    species,
    y,
    eos,
    options.tolerance ?? 1e-14,
    options.maxIterations ?? 60,
  )
  return {
    temperatureK: (theta * restEnergyJ) / BOLTZMANN_CONSTANT_JK,
    theta,
    iterations,
  }
}

/**
 * Recover full two-temperature state from rest-mass density ρ and evolved species internal energy densities (u_i, u_e).
 */
export function recoverTwoTemperatureFromEnergies(
  densityKgM3: number,
  ionInternalEnergyJm3: number,
  electronInternalEnergyJm3: number,
  options: TemperatureRecoveryOptions = {},
): { readonly state: TwoTemperatureState, readonly ionIterations: number, readonly electronIterations: number } {
  assertPositiveFinite(densityKgM3, 'densityKgM3')
  assertPositiveFinite(ionInternalEnergyJm3, 'ionInternalEnergyJm3')
  assertPositiveFinite(electronInternalEnergyJm3, 'electronInternalEnergyJm3')
  const composition = options.composition ?? PURE_HYDROGEN_COMPOSITION
  const eos = options.eos ?? SYNGE_EOS
  const {ionDensityM3, electronDensityM3} = speciesDensities(densityKgM3, composition)

  const ionRec = recoverSpeciesTemperature('ion', ionDensityM3, ionInternalEnergyJm3, {...options, composition, eos})
  const elecRec = recoverSpeciesTemperature('electron', electronDensityM3, electronInternalEnergyJm3, {
    ...options,
    composition,
    eos,
  })
  const state = twoTemperatureStateFromTemperatures(densityKgM3, ionRec.temperatureK, elecRec.temperatureK, {
    composition,
    eos,
  })
  return {state, ionIterations: ionRec.iterations, electronIterations: elecRec.iterations}
}

/**
 * Recover full two-temperature state from (ρ, p_tot, R = T_i / T_e).
 * Exact closed-form: p_tot = k_B T_e (n_i R + n_e) ⇒ T_e = p_tot / (k_B (n_i R + n_e)), T_i = R T_e.
 */
export function recoverTwoTemperatureFromPressureAndRatio(
  densityKgM3: number,
  totalPressurePa: number,
  temperatureRatioTiOverTe: number,
  options: {
    readonly composition?: PlasmaComposition
    readonly eos?: TwoTemperatureEosModel
  } = {},
): TwoTemperatureState {
  assertPositiveFinite(densityKgM3, 'densityKgM3')
  assertPositiveFinite(totalPressurePa, 'totalPressurePa')
  assertPositiveFinite(temperatureRatioTiOverTe, 'temperatureRatioTiOverTe')
  const composition = options.composition ?? PURE_HYDROGEN_COMPOSITION
  const eos = options.eos ?? SYNGE_EOS
  const {ionDensityM3, electronDensityM3} = speciesDensities(densityKgM3, composition)
  const electronTemperatureK =
    totalPressurePa / (BOLTZMANN_CONSTANT_JK * (ionDensityM3 * temperatureRatioTiOverTe + electronDensityM3))
  const ionTemperatureK = temperatureRatioTiOverTe * electronTemperatureK
  return twoTemperatureStateFromTemperatures(densityKgM3, ionTemperatureK, electronTemperatureK, {composition, eos})
}

/**
 * Recover full two-temperature state from (ρ, u_tot, f_u = u_e / u_tot) with 0 < f_u < 1.
 */
export function recoverTwoTemperatureFromTotalEnergyAndFraction(
  densityKgM3: number,
  totalInternalEnergyJm3: number,
  electronEnergyFraction: number,
  options: TemperatureRecoveryOptions = {},
): { readonly state: TwoTemperatureState, readonly ionIterations: number, readonly electronIterations: number } {
  assertPositiveFinite(densityKgM3, 'densityKgM3')
  assertPositiveFinite(totalInternalEnergyJm3, 'totalInternalEnergyJm3')
  if (!(Number.isFinite(electronEnergyFraction) && electronEnergyFraction > 0 && electronEnergyFraction < 1)) {
    throw new TwoTemperatureError(
      'invalid-input',
      `electronEnergyFraction must satisfy 0 < f_u < 1 (got ${electronEnergyFraction})`,
      {electronEnergyFraction},
    )
  }
  const ue = electronEnergyFraction * totalInternalEnergyJm3
  const ui = (1 - electronEnergyFraction) * totalInternalEnergyJm3
  return recoverTwoTemperatureFromEnergies(densityKgM3, ui, ue, options)
}

/**
 * Recover full two-temperature state from (ρ, u_tot, s_e / k_B) where s_e / k_B is the evolved electron
 * dimensionless entropy per particle (`state.electrons.entropyPerParticleK`), as used in entropy-advected
 * two-temperature GRMHD (Ressler et al. 2015; Sądowski et al. 2017).
 *
 * Throws `TwoTemperatureError('unphysical-regime')` if the electron energy implied by s_e exceeds u_tot.
 */
export function recoverTwoTemperatureFromTotalEnergyAndElectronEntropy(
  densityKgM3: number,
  totalInternalEnergyJm3: number,
  electronEntropyPerParticleK: number,
  options: TemperatureRecoveryOptions = {},
): { readonly state: TwoTemperatureState, readonly ionIterations: number, readonly electronIterations: number } {
  assertPositiveFinite(densityKgM3, 'densityKgM3')
  assertPositiveFinite(totalInternalEnergyJm3, 'totalInternalEnergyJm3')
  assertFinite(electronEntropyPerParticleK, 'electronEntropyPerParticleK')
  const composition = options.composition ?? PURE_HYDROGEN_COMPOSITION
  const eos = options.eos ?? SYNGE_EOS
  const tol = options.tolerance ?? 1e-14
  const maxIt = options.maxIterations ?? 80
  const {ionDensityM3, electronDensityM3} = speciesDensities(densityKgM3, composition)

  // s_e / k_B = s_0(θ_e) - ln(n_e) ⇒ s_0(θ_e) = s_e / k_B + ln(n_e)
  const s0e = electronEntropyPerParticleK + Math.log(electronDensityM3)
  const {theta: thetaE, iterations: electronIterations} = recoverSpeciesThetaFromEntropyTerm(
    'electron',
    s0e,
    eos,
    tol,
    maxIt,
  )
  const restE = ELECTRON_MASS_KG * SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS
  const dimE = speciesDimensionlessEos('electron', thetaE, eos)
  const ue = electronDensityM3 * restE * dimE.internalEnergyOverMc2
  const ui = totalInternalEnergyJm3 - ue
  if (!(ui > 0)) {
    throw new TwoTemperatureError(
      'unphysical-regime',
      `Electron entropy implies u_e (${ue}) ≥ u_tot (${totalInternalEnergyJm3}), leaving non-positive ion energy`,
      {ue, totalInternalEnergyJm3},
    )
  }
  const te = (thetaE * restE) / BOLTZMANN_CONSTANT_JK
  const ionRec = recoverSpeciesTemperature('ion', ionDensityM3, ui, {composition, eos, tolerance: tol, maxIterations: maxIt})
  const state = twoTemperatureStateFromTemperatures(densityKgM3, ionRec.temperatureK, te, {composition, eos})
  return {state, ionIterations: ionRec.iterations, electronIterations}
}
