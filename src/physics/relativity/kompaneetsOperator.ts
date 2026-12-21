import {SPEED_OF_LIGHT_MS} from '../../core/physicalConstants'
import {BOLTZMANN_CONSTANT_JK, PLANCK_CONSTANT_JS} from './transfer'
import {
  boseOccupation,
  EIGHT_PI_H_OVER_C3,
  ELECTRON_REST_ENERGY_J,
  H_OVER_K,
  type KompaneetsGrid,
  PHASE_SPACE_NUMBER_FACTOR,
  PHYSICAL_KOMPANEETS_FACTOR,
  resolveOptionalPerBinArray,
  type SpectralBoundaryPair,
  type SpectralBoundarySpec,
  THOMSON_CROSS_SECTION_M2,
  validateFrequencyGrid,
  validateNonNegativeFinite,
  validatePositiveFinite,
} from './kompaneetsTypes'
import {computeMomentsOnGrid, resolveOccupationFromInput} from './kompaneetsSpectra'

export interface EvaluateSpectralBoundaryOptions {
  readonly frequencyEdgesHz: ArrayLike<number>
  readonly electronTemperatureK: number
  readonly side: 'lower' | 'upper'
  readonly boundary: SpectralBoundarySpec
  readonly adjacentOccupation: number
  readonly includeStimulated?: boolean
  readonly electronDensityM3?: number
}

export interface SpectralBoundaryEvaluation {
  readonly side: 'lower' | 'upper'
  readonly kind: SpectralBoundarySpec['kind']
  readonly ghostFrequencyHz: number
  readonly ghostOccupation: number | null
  /** Downward face flux F (positive = toward lower frequency), per unit Compton y. */
  readonly downwardFluxPerComptonY: number
  /** Inward photon flux into the domain (-F_0 for lower, +F_N for upper), per unit Compton y. */
  readonly inwardPhotonFluxPerComptonY: number
  readonly dInwardFluxDAdjacent: number
  readonly inwardPhotonFluxM3S?: number
  readonly inwardEnergyFluxJm3S?: number
}

export interface InternalBoundaryTerm {
  readonly downwardFlux: number
  readonly linearDownwardFlux: number
  readonly stimulatedDownwardFlux: number
  readonly dDownwardFluxDAdj: number
  readonly dDownwardFluxDTePhysical: number
  readonly ghostFrequencyHz: number
  readonly ghostOccupation: number | null
}

export function validateBoundarySpec(
  boundary: SpectralBoundarySpec,
  side: 'lower' | 'upper',
  edgeHz: number,
): void {
  const kind = boundary.kind
  if (kind === 'reflecting') return
  if (kind === 'dirichlet') {
    validateNonNegativeFinite(boundary.occupation, `${side} dirichlet occupation`)
    if (boundary.ghostFrequencyHz !== undefined) {
      validatePositiveFinite(boundary.ghostFrequencyHz, `${side} ghostFrequencyHz`)
      if (side === 'lower' && !(boundary.ghostFrequencyHz < edgeHz)) {
        throw new RangeError(`lower ghostFrequencyHz (${boundary.ghostFrequencyHz}) must be < edge (${edgeHz})`)
      }
      if (side === 'upper' && !(boundary.ghostFrequencyHz > edgeHz)) {
        throw new RangeError(`upper ghostFrequencyHz (${boundary.ghostFrequencyHz}) must be > edge (${edgeHz})`)
      }
    }
    return
  }
  if (kind === 'thermalBath') {
    validatePositiveFinite(boundary.temperatureK, `${side} thermalBath temperatureK`)
    if (boundary.chemicalPotential !== undefined) {
      validateNonNegativeFinite(boundary.chemicalPotential, `${side} thermalBath chemicalPotential`)
    }
    if (boundary.ghostFrequencyHz !== undefined) {
      validatePositiveFinite(boundary.ghostFrequencyHz, `${side} ghostFrequencyHz`)
      if (side === 'lower' && !(boundary.ghostFrequencyHz < edgeHz)) {
        throw new RangeError(`lower ghostFrequencyHz (${boundary.ghostFrequencyHz}) must be < edge (${edgeHz})`)
      }
      if (side === 'upper' && !(boundary.ghostFrequencyHz > edgeHz)) {
        throw new RangeError(`upper ghostFrequencyHz (${boundary.ghostFrequencyHz}) must be > edge (${edgeHz})`)
      }
    }
    return
  }
  if (kind === 'outflow') {
    if (boundary.ghostFrequencyHz !== undefined) {
      validatePositiveFinite(boundary.ghostFrequencyHz, `${side} ghostFrequencyHz`)
      if (side === 'lower' && !(boundary.ghostFrequencyHz < edgeHz)) {
        throw new RangeError(`lower ghostFrequencyHz (${boundary.ghostFrequencyHz}) must be < edge (${edgeHz})`)
      }
      if (side === 'upper' && !(boundary.ghostFrequencyHz > edgeHz)) {
        throw new RangeError(`upper ghostFrequencyHz (${boundary.ghostFrequencyHz}) must be > edge (${edgeHz})`)
      }
    }
    return
  }
  if (kind === 'flux') {
    const hasY = boundary.fluxPerComptonY !== undefined
    const hasPhys = boundary.photonFluxM3S !== undefined
    if (hasY === hasPhys) {
      throw new RangeError(`${side} flux boundary requires exactly one of fluxPerComptonY or photonFluxM3S`)
    }
    if (hasY && !Number.isFinite(boundary.fluxPerComptonY)) {
      throw new RangeError(`${side} fluxPerComptonY must be finite`)
    }
    if (hasPhys && !Number.isFinite(boundary.photonFluxM3S)) {
      throw new RangeError(`${side} photonFluxM3S must be finite`)
    }
    return
  }
  throw new RangeError(`Unknown ${side} boundary kind: ${String(kind)}`)
}

export function evaluateBoundaryTerm(
  grid: KompaneetsGrid,
  electronTemperatureK: number,
  side: 'lower' | 'upper',
  boundary: SpectralBoundarySpec,
  adjacentOccupation: number,
  includeStimulated: boolean,
  physicalMode: boolean,
  electronDensityM3?: number,
): InternalBoundaryTerm {
  const edgeHz = side === 'lower' ? grid.edgesHz[0]! : grid.edgesHz[grid.size]!
  const centerHz = side === 'lower' ? grid.centersHz[0]! : grid.centersHz[grid.size - 1]!
  validateBoundarySpec(boundary, side, edgeHz)

  const scale = H_OVER_K / electronTemperatureK
  const s = includeStimulated ? 1 : 0

  if (boundary.kind === 'reflecting') {
    return {
      downwardFlux: 0,
      linearDownwardFlux: 0,
      stimulatedDownwardFlux: 0,
      dDownwardFluxDAdj: 0,
      dDownwardFluxDTePhysical: 0,
      ghostFrequencyHz: edgeHz,
      ghostOccupation: null,
    }
  }

  if (boundary.kind === 'flux') {
    let fluxVal: number
    let dTe = 0
    if (boundary.fluxPerComptonY !== undefined) {
      if (physicalMode) {
        const ne = validatePositiveFinite(electronDensityM3 ?? NaN, 'electronDensityM3')
        const rate = ((ne * THOMSON_CROSS_SECTION_M2 * SPEED_OF_LIGHT_MS * BOLTZMANN_CONSTANT_JK) / ELECTRON_REST_ENERGY_J) * electronTemperatureK
        const alpha = scale
        const conv = rate / (alpha * alpha * alpha)
        fluxVal = boundary.fluxPerComptonY * conv
        dTe = (4 * fluxVal) / electronTemperatureK
      } else {
        fluxVal = boundary.fluxPerComptonY
      }
    } else {
      const ne = validatePositiveFinite(electronDensityM3 ?? NaN, 'electronDensityM3')
      const physFluxNu = boundary.photonFluxM3S! / PHASE_SPACE_NUMBER_FACTOR
      if (physicalMode) {
        fluxVal = physFluxNu
      } else {
        const rate = ((ne * THOMSON_CROSS_SECTION_M2 * SPEED_OF_LIGHT_MS * BOLTZMANN_CONSTANT_JK) / ELECTRON_REST_ENERGY_J) * electronTemperatureK
        const alpha = scale
        fluxVal = physFluxNu / (rate / (alpha * alpha * alpha))
      }
    }
    return {
      downwardFlux: fluxVal,
      linearDownwardFlux: fluxVal,
      stimulatedDownwardFlux: 0,
      dDownwardFluxDAdj: 0,
      dDownwardFluxDTePhysical: dTe,
      ghostFrequencyHz: edgeHz,
      ghostOccupation: null,
    }
  }

  const ghostHz = boundary.ghostFrequencyHz ?? edgeHz
  const dNu = side === 'lower' ? centerHz - ghostHz : ghostHz - centerHz
  const dx = dNu * scale
  const expNeg = dx > 709 ? 0 : Math.exp(-dx)
  const oneMinusExpNeg = -Math.expm1(-dx)

  let ghostOcc: number
  if (boundary.kind === 'outflow') {
    ghostOcc = 0
  } else if (boundary.kind === 'dirichlet') {
    ghostOcc = boundary.occupation
  } else {
    const bathZ = (H_OVER_K * ghostHz) / boundary.temperatureK + (boundary.chemicalPotential ?? 0)
    ghostOcc = boseOccupation(bathZ)
  }

  const edgeCoord = physicalMode ? edgeHz : edgeHz * scale
  const edge4 = edgeCoord * edgeCoord * edgeCoord * edgeCoord
  const neFactor = physicalMode ? PHYSICAL_KOMPANEETS_FACTOR * validatePositiveFinite(electronDensityM3 ?? NaN, 'electronDensityM3') : 1
  const A = neFactor * edge4
  const D = A / oneMinusExpNeg
  const U = D * expNeg
  const dUdTe = physicalMode ? (U / electronTemperatureK) * (dx / oneMinusExpNeg) : 0

  if (side === 'lower') {
    const lin = D * adjacentOccupation - U * ghostOcc
    const stim = s * A * ghostOcc * adjacentOccupation
    return {
      downwardFlux: lin + stim,
      linearDownwardFlux: lin,
      stimulatedDownwardFlux: stim,
      dDownwardFluxDAdj: D + s * A * ghostOcc,
      dDownwardFluxDTePhysical: dUdTe * (adjacentOccupation - ghostOcc),
      ghostFrequencyHz: ghostHz,
      ghostOccupation: ghostOcc,
    }
  } else {
    const lin = D * ghostOcc - U * adjacentOccupation
    const stim = s * A * adjacentOccupation * ghostOcc
    return {
      downwardFlux: lin + stim,
      linearDownwardFlux: lin,
      stimulatedDownwardFlux: stim,
      dDownwardFluxDAdj: -U + s * A * ghostOcc,
      dDownwardFluxDTePhysical: dUdTe * (ghostOcc - adjacentOccupation),
      ghostFrequencyHz: ghostHz,
      ghostOccupation: ghostOcc,
    }
  }
}

/**
 * Capability 5: Evaluate a conservative Chang-Cooper spectral boundary condition
 * ('reflecting', 'dirichlet', 'thermalBath', 'outflow', or 'flux') at the lower or upper band edge.
 */
export function evaluateSpectralBoundary(options: EvaluateSpectralBoundaryOptions): SpectralBoundaryEvaluation {
  const grid = validateFrequencyGrid(options.frequencyEdgesHz)
  const T = validatePositiveFinite(options.electronTemperatureK, 'electronTemperatureK')
  const adj = validateNonNegativeFinite(options.adjacentOccupation, 'adjacentOccupation')
  const includeStimulated = options.includeStimulated ?? true
  if (options.side !== 'lower' && options.side !== 'upper') {
    throw new RangeError(`side must be 'lower' or 'upper' (got ${String(options.side)})`)
  }
  if (options.electronDensityM3 !== undefined) {
    validatePositiveFinite(options.electronDensityM3, 'electronDensityM3')
  }

  const term = evaluateBoundaryTerm(
    grid,
    T,
    options.side,
    options.boundary,
    adj,
    includeStimulated,
    false,
    options.electronDensityM3,
  )

  const inward = options.side === 'lower' ? -term.downwardFlux : term.downwardFlux
  const dInward = options.side === 'lower' ? -term.dDownwardFluxDAdj : term.dDownwardFluxDAdj

  let inwardPhotonFluxM3S: number | undefined
  let inwardEnergyFluxJm3S: number | undefined
  if (options.electronDensityM3 !== undefined) {
    const ne = options.electronDensityM3
    const rate = ((ne * THOMSON_CROSS_SECTION_M2 * SPEED_OF_LIGHT_MS * BOLTZMANN_CONSTANT_JK) / ELECTRON_REST_ENERGY_J) * T
    const scale = H_OVER_K / T
    const physFactor = PHASE_SPACE_NUMBER_FACTOR * (rate / (scale * scale * scale))
    inwardPhotonFluxM3S = inward * physFactor
    const adjCenterHz = options.side === 'lower' ? grid.centersHz[0]! : grid.centersHz[grid.size - 1]!
    inwardEnergyFluxJm3S = inwardPhotonFluxM3S * PLANCK_CONSTANT_JS * adjCenterHz
  }

  return {
    side: options.side,
    kind: options.boundary.kind,
    ghostFrequencyHz: term.ghostFrequencyHz,
    ghostOccupation: term.ghostOccupation,
    downwardFluxPerComptonY: term.downwardFlux,
    inwardPhotonFluxPerComptonY: inward,
    dInwardFluxDAdjacent: dInward,
    ...(inwardPhotonFluxM3S !== undefined ? {inwardPhotonFluxM3S, inwardEnergyFluxJm3S} : {}),
  }
}

export interface DimensionlessOperatorCache {
  readonly grid: KompaneetsGrid
  readonly temperatureK: number
  readonly scale: number
  readonly xEdges: Float64Array
  readonly xCenters: Float64Array
  readonly xVolumes: Float64Array
  readonly drift: Float64Array
  readonly diffusion: Float64Array
  readonly upward: Float64Array
  readonly dX: Float64Array
}

export function buildDimensionlessOperatorCache(
  grid: KompaneetsGrid,
  temperatureK: number,
): DimensionlessOperatorCache {
  const scale = H_OVER_K / temperatureK
  const n = grid.size
  const xEdges = new Float64Array(n + 1)
  const xCenters = new Float64Array(n)
  const xVolumes = new Float64Array(n)
  const s3 = scale * scale * scale

  for (let i = 0; i <= n; i++) {
    xEdges[i] = grid.edgesHz[i]! * scale
    if (!Number.isFinite(xEdges[i]!) || !(xEdges[i]! > 0)) {
      throw new RangeError(`Dimensionless edge x[${i}] exceeded numerical range`)
    }
  }
  for (let i = 0; i < n; i++) {
    xCenters[i] = grid.centersHz[i]! * scale
    xVolumes[i] = grid.volumesHz3[i]! * s3
    if (!Number.isFinite(xVolumes[i]!) || !(xVolumes[i]! > 0)) {
      throw new RangeError(`Dimensionless volume[${i}] exceeded numerical range`)
    }
  }

  const drift = new Float64Array(Math.max(0, n - 1))
  const diffusion = new Float64Array(Math.max(0, n - 1))
  const upward = new Float64Array(Math.max(0, n - 1))
  const dX = new Float64Array(Math.max(0, n - 1))

  for (let i = 0; i < n - 1; i++) {
    const sep = xCenters[i + 1]! - xCenters[i]!
    const xEdge = xEdges[i + 1]!
    const a = xEdge * xEdge * xEdge * xEdge
    const d = a / -Math.expm1(-sep)
    const u = d * Math.exp(-sep)
    if (!Number.isFinite(d) || !(d > 0)) {
      throw new RangeError(`Kompaneets face coefficient[${i}] exceeded numerical range`)
    }
    dX[i] = sep
    drift[i] = a
    diffusion[i] = d
    upward[i] = u
  }

  return {grid, temperatureK, scale, xEdges, xCenters, xVolumes, drift, diffusion, upward, dX}
}

/** Solve tridiagonal system a[i]*x[i-1] + b[i]*x[i] + c[i]*x[i+1] = rhs[i] into out. */
export function solveTridiagonal(
  a: Float64Array,
  b: Float64Array,
  c: Float64Array,
  rhs: Float64Array,
  out: Float64Array,
  cPrime: Float64Array,
  dPrime: Float64Array,
): boolean {
  const n = rhs.length
  if (n === 0) return true
  const b0 = b[0]!
  if (!Number.isFinite(b0) || Math.abs(b0) <= 1e-300) return false
  cPrime[0] = n > 1 ? c[0]! / b0 : 0
  dPrime[0] = rhs[0]! / b0

  for (let i = 1; i < n; i++) {
    const denom = b[i]! - a[i]! * cPrime[i - 1]!
    if (!Number.isFinite(denom) || Math.abs(denom) <= 1e-300) return false
    cPrime[i] = i < n - 1 ? c[i]! / denom : 0
    dPrime[i] = (rhs[i]! - a[i]! * dPrime[i - 1]!) / denom
  }

  out[n - 1] = dPrime[n - 1]!
  if (!Number.isFinite(out[n - 1]!)) return false
  for (let i = n - 2; i >= 0; i--) {
    const val = dPrime[i]! - cPrime[i]! * out[i + 1]!
    if (!Number.isFinite(val)) return false
    out[i] = val
  }
  return true
}

export interface EvaluateKompaneetsTendencyOptions {
  readonly frequencyEdgesHz: ArrayLike<number>
  readonly occupation?: ArrayLike<number>
  readonly intensity?: ArrayLike<number>
  readonly electronTemperatureK: number
  readonly boundaries?: SpectralBoundaryPair
  readonly includeStimulated?: boolean
  readonly sourcePerComptonY?: ArrayLike<number> | number
  readonly escapeRatePerComptonY?: ArrayLike<number> | number
  readonly electronDensityM3?: number
}

export interface KompaneetsTendencyResult {
  readonly faceFluxesPerComptonY: Float64Array
  readonly linearFaceFluxesPerComptonY: Float64Array
  readonly stimulatedFaceFluxesPerComptonY: Float64Array
  readonly dnDy: Float64Array
  readonly dnDyCompton: Float64Array
  readonly dnDyLinear: Float64Array
  readonly dnDyStimulated: Float64Array
  readonly photonNumberExchangeRatePerComptonY: number
  /** Exact Compton energy transfer rate from electrons to photons: -Σ Δx_i F_{i+1}. */
  readonly comptonEnergyExchangeRatePerComptonY: number
  readonly linearComptonEnergyRatePerComptonY: number
  readonly stimulatedComptonEnergyRatePerComptonY: number
  readonly totalEnergyRatePerComptonY: number
  readonly boundaryInwardPhotonRatePerComptonY: number
  readonly boundaryInwardEnergyRatePerComptonY: number
  readonly maxInteriorFluxMagnitude: number
  readonly maxTendencyMagnitude: number
  readonly comptonTimeRatePerS?: number
  readonly photonHeatingPowerWm3?: number
  readonly electronHeatingPowerWm3?: number
}

/**
 * Capability 6: Evaluate the conservative Chang-Cooper Kompaneets operator, face fluxes,
 * boundary fluxes, and instantaneous photon number & energy exchange rates decomposed
 * into linear (diffusion + recoil) and nonlinear stimulated (n²) components.
 */
export function evaluateKompaneetsTendency(
  options: EvaluateKompaneetsTendencyOptions,
): KompaneetsTendencyResult {
  const grid = validateFrequencyGrid(options.frequencyEdgesHz)
  const T = validatePositiveFinite(options.electronTemperatureK, 'electronTemperatureK')
  const occ = resolveOccupationFromInput(grid, options.occupation, options.intensity)
  const includeStimulated = options.includeStimulated ?? true
  const s = includeStimulated ? 1 : 0
  const source = resolveOptionalPerBinArray(options.sourcePerComptonY, grid.size, 'sourcePerComptonY')
  const escape = resolveOptionalPerBinArray(options.escapeRatePerComptonY, grid.size, 'escapeRatePerComptonY')
  if (options.electronDensityM3 !== undefined) {
    validatePositiveFinite(options.electronDensityM3, 'electronDensityM3')
  }

  const lowerSpec: SpectralBoundarySpec = options.boundaries?.lower ?? {kind: 'reflecting'}
  const upperSpec: SpectralBoundarySpec = options.boundaries?.upper ?? {kind: 'reflecting'}
  const cache = buildDimensionlessOperatorCache(grid, T)
  const n = grid.size

  const faceFluxes = new Float64Array(n + 1)
  const linearFluxes = new Float64Array(n + 1)
  const stimFluxes = new Float64Array(n + 1)

  const lowerBnd = evaluateBoundaryTerm(grid, T, 'lower', lowerSpec, occ[0]!, includeStimulated, false, options.electronDensityM3)
  const upperBnd = evaluateBoundaryTerm(grid, T, 'upper', upperSpec, occ[n - 1]!, includeStimulated, false, options.electronDensityM3)
  faceFluxes[0] = lowerBnd.downwardFlux
  linearFluxes[0] = lowerBnd.linearDownwardFlux
  stimFluxes[0] = lowerBnd.stimulatedDownwardFlux
  faceFluxes[n] = upperBnd.downwardFlux
  linearFluxes[n] = upperBnd.linearDownwardFlux
  stimFluxes[n] = upperBnd.stimulatedDownwardFlux

  let maxInteriorFluxMagnitude = 0
  let comptonEnergy = 0
  let linearComptonEnergy = 0
  let stimComptonEnergy = 0

  for (let i = 0; i < n - 1; i++) {
    const left = occ[i]!
    const right = occ[i + 1]!
    const lin = cache.diffusion[i]! * right - cache.upward[i]! * left
    const stim = s * cache.drift[i]! * left * right
    const tot = lin + stim
    linearFluxes[i + 1] = lin
    stimFluxes[i + 1] = stim
    faceFluxes[i + 1] = tot
    const absTot = Math.abs(tot)
    if (absTot > maxInteriorFluxMagnitude) maxInteriorFluxMagnitude = absTot

    const dx = cache.dX[i]!
    comptonEnergy -= dx * tot
    linearComptonEnergy -= dx * lin
    stimComptonEnergy -= dx * stim
  }

  const dnDy = new Float64Array(n)
  const dnDyCompton = new Float64Array(n)
  const dnDyLinear = new Float64Array(n)
  const dnDyStimulated = new Float64Array(n)
  let maxTendencyMagnitude = 0
  let photonNumberExchange = 0
  let totalEnergyRate = 0

  for (let i = 0; i < n; i++) {
    const vol = cache.xVolumes[i]!
    const divLin = (linearFluxes[i + 1]! - linearFluxes[i]!) / vol
    const divStim = (stimFluxes[i + 1]! - stimFluxes[i]!) / vol
    const divTot = (faceFluxes[i + 1]! - faceFluxes[i]!) / vol
    const tot = divTot + source[i]! - escape[i]! * occ[i]!
    dnDyLinear[i] = divLin
    dnDyStimulated[i] = divStim
    dnDyCompton[i] = divTot
    dnDy[i] = tot
    const absTot = Math.abs(tot)
    if (absTot > maxTendencyMagnitude) maxTendencyMagnitude = absTot
    photonNumberExchange += vol * tot
    totalEnergyRate += vol * cache.xCenters[i]! * tot
  }

  const boundaryInwardPhotonRate = faceFluxes[n]! - faceFluxes[0]!
  const boundaryInwardEnergyRate =
    cache.xCenters[n - 1]! * faceFluxes[n]! - cache.xCenters[0]! * faceFluxes[0]!

  let comptonTimeRatePerS: number | undefined
  let photonHeatingPowerWm3: number | undefined
  let electronHeatingPowerWm3: number | undefined
  if (options.electronDensityM3 !== undefined) {
    const ne = options.electronDensityM3
    comptonTimeRatePerS =
      ((ne * THOMSON_CROSS_SECTION_M2 * SPEED_OF_LIGHT_MS * BOLTZMANN_CONSTANT_JK) / ELECTRON_REST_ENERGY_J) * T
    const scale = BOLTZMANN_CONSTANT_JK * T / PLANCK_CONSTANT_JS
    const energyUnit = EIGHT_PI_H_OVER_C3 * scale * scale * scale * scale
    photonHeatingPowerWm3 = comptonEnergy * energyUnit * comptonTimeRatePerS
    electronHeatingPowerWm3 = -photonHeatingPowerWm3
  }

  return {
    faceFluxesPerComptonY: faceFluxes,
    linearFaceFluxesPerComptonY: linearFluxes,
    stimulatedFaceFluxesPerComptonY: stimFluxes,
    dnDy,
    dnDyCompton,
    dnDyLinear,
    dnDyStimulated,
    photonNumberExchangeRatePerComptonY: photonNumberExchange,
    comptonEnergyExchangeRatePerComptonY: comptonEnergy,
    linearComptonEnergyRatePerComptonY: linearComptonEnergy,
    stimulatedComptonEnergyRatePerComptonY: stimComptonEnergy,
    totalEnergyRatePerComptonY: totalEnergyRate,
    boundaryInwardPhotonRatePerComptonY: boundaryInwardPhotonRate,
    boundaryInwardEnergyRatePerComptonY: boundaryInwardEnergyRate,
    maxInteriorFluxMagnitude,
    maxTendencyMagnitude,
    ...(comptonTimeRatePerS !== undefined
      ? {comptonTimeRatePerS, photonHeatingPowerWm3, electronHeatingPowerWm3}
      : {}),
  }
}

export interface AnalyzeStimulatedScatteringOptions {
  readonly frequencyEdgesHz: ArrayLike<number>
  readonly occupation?: ArrayLike<number>
  readonly intensity?: ArrayLike<number>
  readonly electronTemperatureK: number
  readonly electronDensityM3?: number
}

export interface StimulatedScatteringAnalysis {
  readonly maxOccupation: number
  readonly maxBrightnessTemperatureK: number
  readonly brightnessToElectronRatio: Float64Array
  /** Per interior face fraction |F_stim| / (|F_lin| + |F_stim|), length N - 1. */
  readonly stimulatedFluxFraction: Float64Array
  readonly peakStimulatedFaceFrequencyHz: number
  /** Lowest frequency where occupation crosses 1 (log-linear interpolated), or null if no crossing. */
  readonly stimulatedDominanceCrossoverHz: number | null
  readonly continuumDiffusiveHeatingRatePerComptonY: number
  readonly continuumRecoilCoolingRatePerComptonY: number
  readonly continuumStimulatedCoolingRatePerComptonY: number
  readonly discreteLinearEnergyRatePerComptonY: number
  readonly discreteStimulatedEnergyRatePerComptonY: number
  /** Ratio |induced cooling| / |spontaneous recoil cooling| (>1 means stimulated heating dominates recoil). */
  readonly inducedToSpontaneousCoolingRatio: number
  /** Characteristic Compton y timescale for induced downward cascade (Infinity if n = 0). */
  readonly minimumInducedCascadeComptonY: number
  readonly inducedElectronHeatingPowerWm3?: number
}

/**
 * Capability 7: Quantify stimulated (induced) Compton scattering dominance, brightness
 * temperature saturation, induced electron heating rate, and cascade timescale.
 */
export function analyzeStimulatedScattering(
  options: AnalyzeStimulatedScatteringOptions,
): StimulatedScatteringAnalysis {
  const grid = validateFrequencyGrid(options.frequencyEdgesHz)
  const T = validatePositiveFinite(options.electronTemperatureK, 'electronTemperatureK')
  const occ = resolveOccupationFromInput(grid, options.occupation, options.intensity)
  const moments = computeMomentsOnGrid(grid, occ, T)
  const tendency = evaluateKompaneetsTendency({
    frequencyEdgesHz: options.frequencyEdgesHz,
    occupation: occ,
    electronTemperatureK: T,
    includeStimulated: true,
    ...(options.electronDensityM3 !== undefined ? {electronDensityM3: options.electronDensityM3} : {}),
  })
  const cache = buildDimensionlessOperatorCache(grid, T)
  const n = grid.size

  let maxOccupation = 0
  let maxBrightnessTemperatureK = 0
  const brightnessToElectronRatio = new Float64Array(n)
  let continuumDiff = 0
  let continuumRecoil = 0
  let continuumStim = 0
  let crossoverHz: number | null = null

  for (let i = 0; i < n; i++) {
    const ni = occ[i]!
    if (ni > maxOccupation) maxOccupation = ni
    const tb = moments.brightnessTemperatureK[i]!
    if (tb > maxBrightnessTemperatureK) maxBrightnessTemperatureK = tb
    brightnessToElectronRatio[i] = tb / T

    const dxCell = (grid.widthsHz[i]! * H_OVER_K) / T
    const xc = cache.xCenters[i]!
    const xc3 = xc * xc * xc
    continuumDiff += 4 * dxCell * xc3 * ni
    continuumRecoil -= dxCell * xc3 * xc * ni
    continuumStim -= dxCell * xc3 * xc * ni * ni

    if (crossoverHz === null && i < n - 1) {
      const nNext = occ[i + 1]!
      if ((ni >= 1 && nNext < 1) || (ni < 1 && nNext >= 1)) {
        const frac = (1 - ni) / (nNext - ni)
        crossoverHz = grid.centersHz[i]! + frac * (grid.centersHz[i + 1]! - grid.centersHz[i]!)
      }
    }
  }

  const stimulatedFluxFraction = new Float64Array(Math.max(0, n - 1))
  let peakStim = 0
  let peakStimFreq = 0
  let minCascadeY = Infinity

  for (let i = 0; i < n - 1; i++) {
    const fl = Math.abs(tendency.linearFaceFluxesPerComptonY[i + 1]!)
    const fs = Math.abs(tendency.stimulatedFaceFluxesPerComptonY[i + 1]!)
    const denom = fl + fs
    stimulatedFluxFraction[i] = denom > 0 ? fs / denom : 0
    if (fs > peakStim) {
      peakStim = fs
      peakStimFreq = grid.edgesHz[i + 1]!
    }
    const nEdge = Math.max(occ[i]!, occ[i + 1]!)
    if (nEdge > 0) {
      const rate = (cache.drift[i]! * nEdge) / Math.min(cache.xVolumes[i]!, cache.xVolumes[i + 1]!)
      if (rate > 0) {
        const yScale = 1 / rate
        if (yScale < minCascadeY) minCascadeY = yScale
      }
    }
  }

  const inducedToSpontaneousCoolingRatio =
    continuumRecoil < 0 ? Math.abs(continuumStim) / Math.abs(continuumRecoil) : 0

  let inducedElectronHeatingPowerWm3: number | undefined
  if (options.electronDensityM3 !== undefined) {
    const ne = options.electronDensityM3
    const rate = ((ne * THOMSON_CROSS_SECTION_M2 * SPEED_OF_LIGHT_MS * BOLTZMANN_CONSTANT_JK) / ELECTRON_REST_ENERGY_J) * T
    const scale = (BOLTZMANN_CONSTANT_JK * T) / PLANCK_CONSTANT_JS
    const energyUnit = EIGHT_PI_H_OVER_C3 * scale * scale * scale * scale
    inducedElectronHeatingPowerWm3 = -tendency.stimulatedComptonEnergyRatePerComptonY * energyUnit * rate
  }

  return {
    maxOccupation,
    maxBrightnessTemperatureK,
    brightnessToElectronRatio,
    stimulatedFluxFraction,
    peakStimulatedFaceFrequencyHz: peakStimFreq,
    stimulatedDominanceCrossoverHz: crossoverHz,
    continuumDiffusiveHeatingRatePerComptonY: continuumDiff,
    continuumRecoilCoolingRatePerComptonY: continuumRecoil,
    continuumStimulatedCoolingRatePerComptonY: continuumStim,
    discreteLinearEnergyRatePerComptonY: tendency.linearComptonEnergyRatePerComptonY,
    discreteStimulatedEnergyRatePerComptonY: tendency.stimulatedComptonEnergyRatePerComptonY,
    inducedToSpontaneousCoolingRatio,
    minimumInducedCascadeComptonY: minCascadeY,
    ...(inducedElectronHeatingPowerWm3 !== undefined ? {inducedElectronHeatingPowerWm3} : {}),
  }
}

export interface SolveComptonTemperatureOptions {
  readonly frequencyEdgesHz: ArrayLike<number>
  readonly occupation?: ArrayLike<number>
  readonly intensity?: ArrayLike<number>
  readonly includeStimulated?: boolean
  readonly tolerance?: number
  readonly maxIterations?: number
}

export interface ComptonTemperatureResult {
  /** Exact discrete Compton equilibrium temperature where net Kompaneets energy transfer vanishes, K. */
  readonly comptonTemperatureK: number
  /** Analytic continuum Compton temperature h/(4 k_B) ∫ν⁴ n(1+n)dν / ∫ν³ n dν, K. */
  readonly continuumComptonTemperatureK: number
  /** Compton equilibrium temperature neglecting stimulated scattering (n² = 0), K. */
  readonly linearComptonTemperatureK: number
  /** Shift T_C(full) - T_C(linear) caused by stimulated scattering, K. */
  readonly stimulatedShiftK: number
  readonly residualRatePerComptonY: number
  readonly iterations: number
}

function discreteEnergyRateAtT(
  grid: KompaneetsGrid,
  occ: Float64Array,
  temperatureK: number,
  includeStimulated: boolean,
): number {
  const scale = H_OVER_K / temperatureK
  const s = includeStimulated ? 1 : 0
  let comptonEnergy = 0
  for (let i = 0; i < grid.size - 1; i++) {
    const sep = (grid.centersHz[i + 1]! - grid.centersHz[i]!) * scale
    const nuEdge = grid.edgesHz[i + 1]!
    const xEdge = nuEdge * scale
    const a = xEdge * xEdge * xEdge * xEdge
    const d = a / -Math.expm1(-sep)
    const u = d * Math.exp(-sep)
    const left = occ[i]!
    const right = occ[i + 1]!
    const flux = d * right - u * left + s * a * left * right
    comptonEnergy -= sep * flux
  }
  return comptonEnergy
}

function solveDiscreteComptonT(
  grid: KompaneetsGrid,
  occ: Float64Array,
  tGuess: number,
  includeStimulated: boolean,
  tolerance: number,
  maxIterations: number,
): {temperatureK: number; residual: number; iterations: number} {
  // Normalized rate f(T) = comptonEnergy / T^... Actually sign of discreteEnergyRateAtT is
  // negative at T -> 0 (photons cool) and positive at T -> inf (photons heat).
  const fEval = (T: number) => {
    // Multiply by T^(-4) so magnitude stays O(1) across decades of T!
    const rate = discreteEnergyRateAtT(grid, occ, T, includeStimulated)
    const scale = H_OVER_K / T
    return rate / (scale * scale * scale * scale)
  }

  let lo = Math.max(1e-6, tGuess * 0.5)
  let hi = Math.max(lo * 2, tGuess * 2)
  let fLo = fEval(lo)
  let fHi = fEval(hi)

  let guard = 0
  while (fLo > 0 && lo > 1e-12 && guard < 120) {
    hi = lo
    fHi = fLo
    lo *= 0.25
    fLo = fEval(lo)
    guard++
  }
  while (fHi < 0 && hi < 1e24 && guard < 240) {
    lo = hi
    fLo = fHi
    hi *= 4
    fHi = fEval(hi)
    guard++
  }

  if (!(fLo <= 0 && fHi >= 0)) {
    throw new RangeError(
      'No finite discrete Compton equilibrium temperature exists for this spectrum on the given grid (e.g., upper boundary bin prevents upscattering)',
    )
  }

  // Bisection + secant in log(T) for scale invariance over arbitrary decades.
  let logLo = Math.log(lo)
  let logHi = Math.log(hi)
  let iter = 0
  let T = Math.exp(0.5 * (logLo + logHi))
  let f = fEval(T)

  for (let k = 0; k < maxIterations; k++) {
    iter++
    if (f === 0 || Math.abs(logHi - logLo) <= tolerance) {
      return {temperatureK: T, residual: discreteEnergyRateAtT(grid, occ, T, includeStimulated), iterations: iter}
    }
    let nextLog =
      fHi !== fLo
        ? logHi - (fHi * (logHi - logLo)) / (fHi - fLo)
        : 0.5 * (logLo + logHi)
    if (!(nextLog > logLo + 0.02 * (logHi - logLo) && nextLog < logHi - 0.02 * (logHi - logLo))) {
      nextLog = 0.5 * (logLo + logHi)
    }
    T = Math.exp(nextLog)
    f = fEval(T)
    if (f <= 0) {
      logLo = nextLog
      fLo = f
    } else {
      logHi = nextLog
      fHi = f
    }
  }

  return {temperatureK: T, residual: discreteEnergyRateAtT(grid, occ, T, includeStimulated), iterations: iter}
}

/**
 * Capability 4: Solve for the exact discrete Compton equilibrium temperature T_C where
 * net electron-photon energy exchange vanishes (including stimulated scattering), alongside
 * the continuum analytic Compton temperature and linear (non-stimulated) reference.
 */
export function solveComptonTemperature(options: SolveComptonTemperatureOptions): ComptonTemperatureResult {
  const grid = validateFrequencyGrid(options.frequencyEdgesHz)
  if (grid.size < 2) {
    throw new RangeError('Compton equilibrium temperature requires at least 2 frequency bins')
  }
  const occ = resolveOccupationFromInput(grid, options.occupation, options.intensity)
  const includeStimulated = options.includeStimulated ?? true
  const tolerance = options.tolerance ?? 1e-12
  const maxIterations = options.maxIterations ?? 128
  if (!Number.isFinite(tolerance) || tolerance <= 0 || tolerance > 1e-2) {
    throw new RangeError(`tolerance must be in (0, 1e-2] (got ${tolerance})`)
  }
  if (!Number.isSafeInteger(maxIterations) || maxIterations < 1) {
    throw new RangeError(`maxIterations must be a positive integer (got ${maxIterations})`)
  }

  let numFull = 0
  let numLin = 0
  let denom = 0
  for (let i = 0; i < grid.size; i++) {
    const n = occ[i]!
    if (n === 0) continue
    const nu = grid.centersHz[i]!
    const w = grid.widthsHz[i]! * nu * nu * nu
    denom += w * n
    numLin += w * nu * n
    numFull += w * nu * n * (1 + n)
  }
  if (!(denom > 0)) {
    throw new RangeError('Compton equilibrium temperature is undefined for an empty photon spectrum')
  }

  const continuumFull = (H_OVER_K / 4) * ((includeStimulated ? numFull : numLin) / denom)
  const continuumLin = (H_OVER_K / 4) * (numLin / denom)

  const linearSolved = solveDiscreteComptonT(grid, occ, continuumLin, false, tolerance, maxIterations)
  const fullSolved = includeStimulated
    ? solveDiscreteComptonT(grid, occ, continuumFull, true, tolerance, maxIterations)
    : linearSolved

  return {
    comptonTemperatureK: fullSolved.temperatureK,
    continuumComptonTemperatureK: continuumFull,
    linearComptonTemperatureK: linearSolved.temperatureK,
    stimulatedShiftK: fullSolved.temperatureK - linearSolved.temperatureK,
    residualRatePerComptonY: fullSolved.residual,
    iterations: fullSolved.iterations,
  }
}
