import {BOLTZMANN_CONSTANT_JK, PLANCK_CONSTANT_JS} from './transfer'
import {
  boseOccupation,
  copyNonNegativeSpectrum,
  EIGHT_PI_H_OVER_C3,
  H_OVER_K,
  PHASE_SPACE_NUMBER_FACTOR,
  RADIATION_CONSTANT_JM3K4,
  type KompaneetsGrid,
  type SpectralRepresentation,
  TWO_H_OVER_C2,
  validateFrequencyGrid,
  validateNonNegativeFinite,
  validatePositiveFinite,
} from './kompaneetsTypes'

export interface ConvertKompaneetsSpectrumOptions {
  readonly frequencyEdgesHz: ArrayLike<number>
  readonly values: ArrayLike<number>
  readonly representation: SpectralRepresentation
  readonly electronTemperatureK?: number
}

export interface ConvertedKompaneetsSpectrum {
  readonly frequencyCentersHz: Float64Array
  readonly occupation: Float64Array
  /** Specific intensity I_ν in W m⁻² Hz⁻¹ sr⁻¹. */
  readonly intensity: Float64Array
  /** Spectral energy density u_ν = (4π/c) I_ν in J m⁻³ Hz⁻¹. */
  readonly energyDensity: Float64Array
  /** Spectral photon number density n_ν = (8π ν² / c³) n in m⁻³ Hz⁻¹. */
  readonly numberDensity: Float64Array
  /** Dimensionless frequency x = hν / (k_B T_e) when electronTemperatureK is provided. */
  readonly dimensionlessX?: Float64Array
}

/**
 * Capability 1: Convert an isotropic photon spectrum between dimensionless occupation n,
 * SI specific intensity I_ν [W m⁻² Hz⁻¹ sr⁻¹], spectral energy density u_ν [J m⁻³ Hz⁻¹],
 * and spectral photon number density n_ν [m⁻³ Hz⁻¹] at arithmetic cell centers.
 */
export function convertKompaneetsSpectrum(
  options: ConvertKompaneetsSpectrumOptions,
): ConvertedKompaneetsSpectrum {
  const grid = validateFrequencyGrid(options.frequencyEdgesHz)
  const values = copyNonNegativeSpectrum(options.values, grid.size, 'values')
  const {representation, electronTemperatureK} = options
  if (
    representation !== 'occupation' &&
    representation !== 'intensity' &&
    representation !== 'energyDensity' &&
    representation !== 'numberDensity'
  ) {
    throw new RangeError(`Unknown spectral representation: ${String(representation)}`)
  }
  const hasTemp = electronTemperatureK !== undefined
  if (hasTemp) validatePositiveFinite(electronTemperatureK, 'electronTemperatureK')

  const occupation = new Float64Array(grid.size)
  const intensity = new Float64Array(grid.size)
  const energyDensity = new Float64Array(grid.size)
  const numberDensity = new Float64Array(grid.size)
  const dimensionlessX = hasTemp ? new Float64Array(grid.size) : undefined
  const scale = hasTemp ? H_OVER_K / electronTemperatureK : 0

  for (let i = 0; i < grid.size; i++) {
    const nu = grid.centersHz[i]!
    const nu2 = nu * nu
    const nu3 = nu2 * nu
    const iFactor = TWO_H_OVER_C2 * nu3
    const uFactor = EIGHT_PI_H_OVER_C3 * nu3
    const nFactor = PHASE_SPACE_NUMBER_FACTOR * nu2
    if (!Number.isFinite(iFactor) || !Number.isFinite(uFactor) || !(nFactor > 0)) {
      throw new RangeError(`Frequency center[${i}] exceeds conversion range`)
    }

    const v = values[i]!
    let occ: number
    if (representation === 'occupation') {
      occ = v
    } else if (representation === 'intensity') {
      occ = v / iFactor
    } else if (representation === 'energyDensity') {
      occ = v / uFactor
    } else {
      occ = v / nFactor
    }

    const iVal = occ * iFactor
    const uVal = occ * uFactor
    const nVal = occ * nFactor
    if (!Number.isFinite(occ) || !Number.isFinite(iVal) || !Number.isFinite(uVal) || !Number.isFinite(nVal)) {
      throw new RangeError(`Converted spectrum at bin ${i} exceeds finite range`)
    }
    occupation[i] = occ
    intensity[i] = iVal
    energyDensity[i] = uVal
    numberDensity[i] = nVal
    if (dimensionlessX) dimensionlessX[i] = nu * scale
  }

  return {
    frequencyCentersHz: grid.centersHz.slice(),
    occupation,
    intensity,
    energyDensity,
    numberDensity,
    ...(dimensionlessX ? {dimensionlessX} : {}),
  }
}

export interface MeasureKompaneetsMomentsOptions {
  readonly frequencyEdgesHz: ArrayLike<number>
  readonly occupation?: ArrayLike<number>
  readonly intensity?: ArrayLike<number>
  readonly electronTemperatureK?: number
}

export interface KompaneetsMoments {
  readonly photonNumberDensityM3: number
  readonly radiationEnergyDensityJm3: number
  /** Energy density integrated with exact ∫ν³ dν cell weights instead of V_ν ν_c, J m⁻³. */
  readonly exactQuarticEnergyDensityJm3: number
  readonly meanPhotonEnergyJ: number
  readonly meanFrequencyHz: number
  /** Stefan-Boltzmann radiation effective temperature (u_r / a)^(1/4), K. */
  readonly effectiveTemperatureK: number
  /** Arithmetic center of the bin with peak specific intensity I_ν, Hz (0 if empty). */
  readonly peakFrequencyHz: number
  /** Per-bin Planck brightness temperature hν / (k_B ln(1 + 1/n)), K. */
  readonly brightnessTemperatureK: Float64Array
  readonly dimensionlessPhotonNumber?: number
  readonly dimensionlessEnergy?: number
}

export function resolveOccupationFromInput(
  grid: KompaneetsGrid,
  occupation?: ArrayLike<number>,
  intensity?: ArrayLike<number>,
): Float64Array {
  if ((occupation === undefined) === (intensity === undefined)) {
    throw new RangeError('Provide exactly one of occupation or intensity')
  }
  if (occupation !== undefined) {
    return copyNonNegativeSpectrum(occupation, grid.size, 'occupation')
  }
  const intArr = copyNonNegativeSpectrum(intensity!, grid.size, 'intensity')
  const occ = new Float64Array(grid.size)
  for (let i = 0; i < grid.size; i++) {
    const nu = grid.centersHz[i]!
    const factor = TWO_H_OVER_C2 * nu * nu * nu
    const val = intArr[i]! / factor
    if (!Number.isFinite(val)) {
      throw new RangeError(`Intensity conversion overflowed at bin ${i}`)
    }
    occ[i] = val
  }
  return occ
}

export function computeMomentsOnGrid(
  grid: KompaneetsGrid,
  occupation: Float64Array,
  electronTemperatureK?: number,
): KompaneetsMoments {
  const hasTemp = electronTemperatureK !== undefined
  if (hasTemp) validatePositiveFinite(electronTemperatureK, 'electronTemperatureK')

  let sumVnuN = 0
  let sumVnuNuCN = 0
  let sumQuarticN = 0
  let peakIntensity = -1
  let peakFrequencyHz = 0
  const brightnessTemperatureK = new Float64Array(grid.size)

  for (let i = 0; i < grid.size; i++) {
    const n = occupation[i]!
    const nuL = grid.edgesHz[i]!
    const nuR = grid.edgesHz[i + 1]!
    const nuC = grid.centersHz[i]!
    const vol = grid.volumesHz3[i]!

    sumVnuN += vol * n
    sumVnuNuCN += vol * nuC * n
    const quartic = ((nuR * nuR - nuL * nuL) * (nuR * nuR + nuL * nuL)) / 4
    sumQuarticN += quartic * n

    const iNu = TWO_H_OVER_C2 * nuC * nuC * nuC * n
    if (n > 0 && iNu > peakIntensity) {
      peakIntensity = iNu
      peakFrequencyHz = nuC
    }

    if (n === 0) {
      brightnessTemperatureK[i] = 0
    } else {
      const denom = Math.log1p(1 / n)
      brightnessTemperatureK[i] = denom > 0 ? (H_OVER_K * nuC) / denom : (H_OVER_K * nuC) * n
    }
  }

  const photonNumberDensityM3 = PHASE_SPACE_NUMBER_FACTOR * sumVnuN
  const radiationEnergyDensityJm3 = EIGHT_PI_H_OVER_C3 * sumVnuNuCN
  const exactQuarticEnergyDensityJm3 = EIGHT_PI_H_OVER_C3 * sumQuarticN
  if (!Number.isFinite(photonNumberDensityM3) || !Number.isFinite(radiationEnergyDensityJm3)) {
    throw new RangeError('Spectral moments exceed finite numerical range')
  }

  const meanPhotonEnergyJ = photonNumberDensityM3 > 0 ? radiationEnergyDensityJm3 / photonNumberDensityM3 : 0
  const meanFrequencyHz = meanPhotonEnergyJ / PLANCK_CONSTANT_JS
  const effectiveTemperatureK =
    radiationEnergyDensityJm3 > 0 ? Math.pow(radiationEnergyDensityJm3 / RADIATION_CONSTANT_JM3K4, 0.25) : 0

  let dimensionlessPhotonNumber: number | undefined
  let dimensionlessEnergy: number | undefined
  if (hasTemp) {
    const scale = H_OVER_K / electronTemperatureK
    const s3 = scale * scale * scale
    dimensionlessPhotonNumber = sumVnuN * s3
    dimensionlessEnergy = sumVnuNuCN * s3 * scale
  }

  return {
    photonNumberDensityM3,
    radiationEnergyDensityJm3,
    exactQuarticEnergyDensityJm3,
    meanPhotonEnergyJ,
    meanFrequencyHz,
    effectiveTemperatureK,
    peakFrequencyHz,
    brightnessTemperatureK,
    ...(hasTemp ? {dimensionlessPhotonNumber, dimensionlessEnergy} : {}),
  }
}

/**
 * Capability 2: Compute exact bin-integrated photon number density, radiation energy density,
 * mean photon energy, effective temperature, and per-bin brightness temperatures.
 */
export function measureKompaneetsMoments(options: MeasureKompaneetsMomentsOptions): KompaneetsMoments {
  const grid = validateFrequencyGrid(options.frequencyEdgesHz)
  const occupation = resolveOccupationFromInput(grid, options.occupation, options.intensity)
  return computeMomentsOnGrid(grid, occupation, options.electronTemperatureK)
}

export type EquilibriumDistributionKind = 'bose-einstein' | 'wien'

export interface SolveBoseEinsteinEquilibriumOptions {
  readonly frequencyEdgesHz: ArrayLike<number>
  readonly electronTemperatureK: number
  readonly distribution?: EquilibriumDistributionKind
  /** Direct dimensionless chemical potential μ >= 0 (Bose-Einstein) or real (Wien). */
  readonly chemicalPotential?: number
  /** Target photon number density in m⁻³ (alternative to providing occupation/intensity). */
  readonly targetPhotonNumberM3?: number
  readonly occupation?: ArrayLike<number>
  readonly intensity?: ArrayLike<number>
  /** When true, solve jointly for (T_eq, μ_eq) conserving both photon number and closed-cell total energy. */
  readonly conserveTotalEnergy?: boolean
  readonly electronDensityM3?: number
  /** Optional explicit total cell energy density (u_r + c_V T_e) in J m⁻³ when using targetPhotonNumberM3. */
  readonly targetTotalEnergyJm3?: number
  /** Dimensionless electron heat capacity multiplier f in c_V = f n_e k_B (default 1.5). */
  readonly heatCapacityFactor?: number
  readonly tolerance?: number
  readonly maxIterations?: number
}

export interface BoseEinsteinEquilibriumResult {
  readonly distribution: EquilibriumDistributionKind
  readonly equilibriumTemperatureK: number
  readonly chemicalPotential: number
  readonly occupation: Float64Array
  readonly intensity: Float64Array
  readonly condensed: boolean
  readonly condensateExcessM3: number
  readonly moments: KompaneetsMoments
  readonly electronEnergyDensityJm3?: number
  readonly totalEnergyDensityJm3?: number
  readonly iterations: number
}

function evaluateEquilibriumAtMu(
  grid: KompaneetsGrid,
  temperatureK: number,
  mu: number,
  distribution: EquilibriumDistributionKind,
  outOccupation: Float64Array,
): {photonNumberM3: number; dPhotonNumberDMu: number; energyJm3: number} {
  const scale = H_OVER_K / temperatureK
  let sumN = 0
  let sumDN = 0
  let sumE = 0
  for (let i = 0; i < grid.size; i++) {
    const x = grid.centersHz[i]! * scale
    const z = x + mu
    let n: number
    let dn: number
    if (distribution === 'bose-einstein') {
      n = boseOccupation(z)
      // dn/dmu = -e^z / (e^z - 1)^2 = -n(1 + n)
      dn = -n * (1 + n)
    } else {
      n = z > 745 ? 0 : Math.exp(-z)
      dn = -n
    }
    outOccupation[i] = n
    const vol = grid.volumesHz3[i]!
    sumN += vol * n
    sumDN += vol * dn
    sumE += vol * grid.centersHz[i]! * n
  }
  return {
    photonNumberM3: PHASE_SPACE_NUMBER_FACTOR * sumN,
    dPhotonNumberDMu: PHASE_SPACE_NUMBER_FACTOR * sumDN,
    energyJm3: EIGHT_PI_H_OVER_C3 * sumE,
  }
}

function solveMuForPhotonNumber(
  grid: KompaneetsGrid,
  temperatureK: number,
  targetPhotonNumberM3: number,
  distribution: EquilibriumDistributionKind,
  tolerance: number,
  maxIterations: number,
  outOccupation: Float64Array,
): {mu: number; condensed: boolean; condensateExcessM3: number; energyJm3: number; iterations: number} {
  if (targetPhotonNumberM3 === 0) {
    outOccupation.fill(0)
    return {mu: Infinity, condensed: false, condensateExcessM3: 0, energyJm3: 0, iterations: 0}
  }

  const wien0 = evaluateEquilibriumAtMu(grid, temperatureK, 0, 'wien', outOccupation)
  if (distribution === 'wien') {
    if (!(wien0.photonNumberM3 > 0)) {
      throw new RangeError('Wien basis underflowed on grid at this temperature')
    }
    const mu = -Math.log(targetPhotonNumberM3 / wien0.photonNumberM3)
    const evalMu = evaluateEquilibriumAtMu(grid, temperatureK, mu, 'wien', outOccupation)
    return {mu, condensed: false, condensateExcessM3: 0, energyJm3: evalMu.energyJm3, iterations: 1}
  }

  const planck = evaluateEquilibriumAtMu(grid, temperatureK, 0, 'bose-einstein', outOccupation)
  if (targetPhotonNumberM3 > planck.photonNumberM3 * (1 + tolerance)) {
    return {
      mu: 0,
      condensed: true,
      condensateExcessM3: targetPhotonNumberM3 - planck.photonNumberM3,
      energyJm3: planck.energyJm3,
      iterations: 0,
    }
  }
  if (Math.abs(targetPhotonNumberM3 - planck.photonNumberM3) <= tolerance * planck.photonNumberM3) {
    return {
      mu: 0,
      condensed: false,
      condensateExcessM3: 0,
      energyJm3: planck.energyJm3,
      iterations: 0,
    }
  }

  // Since n_BE(x+mu) > exp(-(x+mu)), wienMu where N_wien(wienMu) = target is a guaranteed lower bound.
  const wienMu = wien0.photonNumberM3 > 0 ? Math.max(0, -Math.log(targetPhotonNumberM3 / wien0.photonNumberM3)) : 0
  let lo = wienMu
  let fLo = evaluateEquilibriumAtMu(grid, temperatureK, lo, 'bose-einstein', outOccupation).photonNumberM3 - targetPhotonNumberM3
  if (Math.abs(fLo) <= tolerance * targetPhotonNumberM3) {
    const ev = evaluateEquilibriumAtMu(grid, temperatureK, lo, 'bose-einstein', outOccupation)
    return {mu: lo, condensed: false, condensateExcessM3: 0, energyJm3: ev.energyJm3, iterations: 1}
  }

  let hi = Math.max(1, lo + 1)
  let step = 1
  let fHi = evaluateEquilibriumAtMu(grid, temperatureK, hi, 'bose-einstein', outOccupation).photonNumberM3 - targetPhotonNumberM3
  let iter = 0
  while (fHi > 0 && iter < maxIterations) {
    lo = hi
    fLo = fHi
    step *= 2
    hi = lo + step
    fHi = evaluateEquilibriumAtMu(grid, temperatureK, hi, 'bose-einstein', outOccupation).photonNumberM3 - targetPhotonNumberM3
    iter++
  }
  if (fHi > 0) {
    throw new RangeError('Target photon number falls below floating-point range at this temperature')
  }

  let mu = 0.5 * (lo + hi)
  for (let k = 0; k < maxIterations; k++) {
    iter++
    const ev = evaluateEquilibriumAtMu(grid, temperatureK, mu, 'bose-einstein', outOccupation)
    const f = ev.photonNumberM3 - targetPhotonNumberM3
    if (Math.abs(f) <= tolerance * targetPhotonNumberM3 || Math.abs(hi - lo) <= tolerance * (1 + mu)) {
      return {mu, condensed: false, condensateExcessM3: 0, energyJm3: ev.energyJm3, iterations: iter}
    }
    if (f > 0) {
      lo = mu
      fLo = f
    } else {
      hi = mu
      fHi = f
    }
    let next = ev.dPhotonNumberDMu !== 0 ? mu - f / ev.dPhotonNumberDMu : 0.5 * (lo + hi)
    if (!(next > lo && next < hi)) {
      next = 0.5 * (lo + hi)
    }
    mu = next
  }

  throw new RangeError('Bose-Einstein chemical potential solver did not converge within maxIterations')
}

function occupationToIntensity(grid: KompaneetsGrid, occupation: Float64Array): Float64Array {
  const intensity = new Float64Array(grid.size)
  for (let i = 0; i < grid.size; i++) {
    const nu = grid.centersHz[i]!
    intensity[i] = TWO_H_OVER_C2 * nu * nu * nu * occupation[i]!
  }
  return intensity
}

/**
 * Capability 3: Construct Planck, Bose-Einstein (μ >= 0), or Wien equilibria; solve for the
 * chemical potential μ conserving a given photon number density; or solve for the closed-cell
 * joint equilibrium (T_eq, μ_eq) conserving both photon number and total electron+photon energy.
 */
export function solveBoseEinsteinEquilibrium(
  options: SolveBoseEinsteinEquilibriumOptions,
): BoseEinsteinEquilibriumResult {
  const grid = validateFrequencyGrid(options.frequencyEdgesHz)
  const temperatureK = validatePositiveFinite(options.electronTemperatureK, 'electronTemperatureK')
  const distribution: EquilibriumDistributionKind = options.distribution ?? 'bose-einstein'
  if (distribution !== 'bose-einstein' && distribution !== 'wien') {
    throw new RangeError(`Unknown equilibrium distribution: ${String(distribution)}`)
  }
  const tolerance = options.tolerance ?? 1e-12
  const maxIterations = options.maxIterations ?? 128
  if (!Number.isFinite(tolerance) || tolerance <= 0 || tolerance > 1e-2) {
    throw new RangeError(`tolerance must be in (0, 1e-2] (got ${tolerance})`)
  }
  if (!Number.isSafeInteger(maxIterations) || maxIterations < 1) {
    throw new RangeError(`maxIterations must be a positive integer (got ${maxIterations})`)
  }

  const hasSpectrum = options.occupation !== undefined || options.intensity !== undefined
  const hasTargetN = options.targetPhotonNumberM3 !== undefined
  if (hasSpectrum && hasTargetN) {
    throw new RangeError('Provide either targetPhotonNumberM3 or occupation/intensity, not both')
  }
  if (options.chemicalPotential !== undefined && (hasSpectrum || hasTargetN || options.conserveTotalEnergy)) {
    throw new RangeError('chemicalPotential cannot be combined with target photon conservation or conserveTotalEnergy')
  }

  const outOccupation = new Float64Array(grid.size)

  if (options.conserveTotalEnergy) {
    const density = validatePositiveFinite(options.electronDensityM3 ?? NaN, 'electronDensityM3')
    const heatCapacityFactor = validatePositiveFinite(options.heatCapacityFactor ?? 1.5, 'heatCapacityFactor')
    const cV = heatCapacityFactor * density * BOLTZMANN_CONSTANT_JK

    let targetN: number
    let totalEnergy: number
    if (hasSpectrum) {
      const inputOcc = resolveOccupationFromInput(grid, options.occupation, options.intensity)
      const initMoments = computeMomentsOnGrid(grid, inputOcc, temperatureK)
      targetN = initMoments.photonNumberDensityM3
      totalEnergy = initMoments.radiationEnergyDensityJm3 + cV * temperatureK
    } else if (hasTargetN && options.targetTotalEnergyJm3 !== undefined) {
      targetN = validateNonNegativeFinite(options.targetPhotonNumberM3!, 'targetPhotonNumberM3')
      totalEnergy = validateNonNegativeFinite(options.targetTotalEnergyJm3, 'targetTotalEnergyJm3')
    } else {
      throw new RangeError(
        'conserveTotalEnergy requires either (occupation|intensity) or (targetPhotonNumberM3 and targetTotalEnergyJm3)',
      )
    }

    if (totalEnergy === 0) {
      throw new RangeError('Total cell energy must be positive for positive equilibrium temperature')
    }
    if (targetN === 0) {
      const eqT = totalEnergy / cV
      outOccupation.fill(0)
      const moments = computeMomentsOnGrid(grid, outOccupation, eqT)
      return {
        distribution,
        equilibriumTemperatureK: eqT,
        chemicalPotential: Infinity,
        occupation: outOccupation,
        intensity: new Float64Array(grid.size),
        condensed: false,
        condensateExcessM3: 0,
        moments,
        electronEnergyDensityJm3: cV * eqT,
        totalEnergyDensityJm3: totalEnergy,
        iterations: 0,
      }
    }

    const totalEnergyAtT = (T: number) => {
      const res = solveMuForPhotonNumber(grid, T, targetN, distribution, tolerance * 0.1, maxIterations, outOccupation)
      return {total: res.energyJm3 + cV * T, ...res}
    }

    // Upper bound on T_eq is totalEnergy / cV (all energy in electrons), lower bound > 0.
    let hiT = totalEnergy / cV
    let loT = Math.min(hiT * 0.1, temperatureK * 0.5)
    let evalLo = totalEnergyAtT(loT)
    let guard = 0
    while (evalLo.total > totalEnergy && guard < 100) {
      hiT = loT
      loT *= 0.25
      evalLo = totalEnergyAtT(loT)
      guard++
    }
    let evalHi = totalEnergyAtT(hiT)
    while (evalHi.total < totalEnergy && guard < 200) {
      loT = hiT
      hiT *= 2
      evalHi = totalEnergyAtT(hiT)
      guard++
    }
    if (evalLo.total > totalEnergy || evalHi.total < totalEnergy) {
      throw new RangeError('Failed to bracket closed-cell equilibrium temperature')
    }

    let eqT = 0.5 * (loT + hiT)
    let fLo = evalLo.total - totalEnergy
    let fHi = evalHi.total - totalEnergy
    let best = evalLo
    let iter = 0
    for (let k = 0; k < maxIterations; k++) {
      iter++
      // Secant when well-behaved, bisection fallback.
      let nextT = fHi !== fLo ? hiT - (fHi * (hiT - loT)) / (fHi - fLo) : 0.5 * (loT + hiT)
      if (!(nextT > loT && nextT < hiT)) {
        nextT = 0.5 * (loT + hiT)
      }
      eqT = nextT
      best = totalEnergyAtT(eqT)
      const f = best.total - totalEnergy
      if (Math.abs(f) <= tolerance * totalEnergy || Math.abs(hiT - loT) <= tolerance * eqT) {
        break
      }
      if (f < 0) {
        loT = eqT
        fLo = f
      } else {
        hiT = eqT
        fHi = f
      }
    }
    // Re-evaluate at final eqT so outOccupation matches eqT exactly.
    best = totalEnergyAtT(eqT)
    const moments = computeMomentsOnGrid(grid, outOccupation, eqT)
    const electronEnergyDensityJm3 = cV * eqT
    return {
      distribution,
      equilibriumTemperatureK: eqT,
      chemicalPotential: best.mu,
      occupation: outOccupation,
      intensity: occupationToIntensity(grid, outOccupation),
      condensed: best.condensed,
      condensateExcessM3: best.condensateExcessM3,
      moments,
      electronEnergyDensityJm3,
      totalEnergyDensityJm3: moments.radiationEnergyDensityJm3 + electronEnergyDensityJm3,
      iterations: iter,
    }
  }

  if (hasSpectrum || hasTargetN) {
    const targetN = hasSpectrum
      ? computeMomentsOnGrid(grid, resolveOccupationFromInput(grid, options.occupation, options.intensity)).photonNumberDensityM3
      : validateNonNegativeFinite(options.targetPhotonNumberM3!, 'targetPhotonNumberM3')
    const solved = solveMuForPhotonNumber(
      grid,
      temperatureK,
      targetN,
      distribution,
      tolerance,
      maxIterations,
      outOccupation,
    )
    const moments = computeMomentsOnGrid(grid, outOccupation, temperatureK)
    return {
      distribution,
      equilibriumTemperatureK: temperatureK,
      chemicalPotential: solved.mu,
      occupation: outOccupation,
      intensity: occupationToIntensity(grid, outOccupation),
      condensed: solved.condensed,
      condensateExcessM3: solved.condensateExcessM3,
      moments,
      iterations: solved.iterations,
    }
  }

  const mu = options.chemicalPotential ?? 0
  if (!Number.isFinite(mu) || (distribution === 'bose-einstein' && mu < 0)) {
    throw new RangeError(`Invalid chemicalPotential (${mu}) for ${distribution} distribution`)
  }
  evaluateEquilibriumAtMu(grid, temperatureK, mu, distribution, outOccupation)
  const moments = computeMomentsOnGrid(grid, outOccupation, temperatureK)
  return {
    distribution,
    equilibriumTemperatureK: temperatureK,
    chemicalPotential: mu,
    occupation: outOccupation,
    intensity: occupationToIntensity(grid, outOccupation),
    condensed: false,
    condensateExcessM3: 0,
    moments,
    iterations: 0,
  }
}
