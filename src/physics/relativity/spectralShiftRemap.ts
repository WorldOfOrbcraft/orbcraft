// Conservative log-frequency finite-volume spectral remap (Capability 1), dual photon-number &
// radiation-energy conservation budgeting (Capability 6), and finite frequency-window boundary
// conditions with exact leakage & analytic tail inflow accounting (Capability 7).

import {planckBandFraction} from './radiationBands'
import {BOLTZMANN_CONSTANT_JK, PLANCK_CONSTANT_JS} from './transfer'
import {
  buildDualMomentReconstruction,
  integrateExpPoly,
  integratePoly,
  PLANCK_MEAN_ENERGY_KT,
  planckPhotonNumberFraction,
  RADIATION_CONSTANT_JM3K4,
  reconstructSpectralProfile,
} from './spectralShiftReconstruction'
import {
  SpectralShiftError,
  type RemapSpectralOptions,
  type RemapSpectralResult,
  type SpectralBoundaryPair,
  type SpectralBudget,
  type SpectralConservationMode,
  type SpectralMomentsSummary,
  type SpectralTailModel,
  type SpectralWindowEdgeFlux,
} from './spectralShiftTypes'

const DEFAULT_BOUNDARIES: SpectralBoundaryPair = {
  low: {kind: 'outflow'},
  high: {kind: 'outflow'},
}

export function resolveBoundaries(partial?: Partial<SpectralBoundaryPair>): SpectralBoundaryPair {
  return {
    low: partial?.low ?? DEFAULT_BOUNDARIES.low,
    high: partial?.high ?? DEFAULT_BOUNDARIES.high,
  }
}

export function zeroEdgeFlux(): SpectralWindowEdgeFlux {
  return {
    escapedNumber: 0,
    escapedEnergy: 0,
    inflowNumber: 0,
    inflowEnergy: 0,
    clampedNumber: 0,
    clampedEnergy: 0,
  }
}

/** Validate a non-negative finite array matching `expectedLength`. */
export function validateNonNegativeArray(values: ArrayLike<number>, expectedLength: number, label: string): Float64Array {
  if (values.length !== expectedLength) {
    throw new SpectralShiftError('invalid-input', `${label} length must match grid.count`, {
      expected: expectedLength,
      got: values.length,
    })
  }
  const out = new Float64Array(expectedLength)
  for (let i = 0; i < expectedLength; i++) {
    const v = values[i]!
    if (!(Number.isFinite(v) && v >= 0)) {
      throw new SpectralShiftError('invalid-state', `${label} entries must be finite and non-negative`, {index: i, value: v})
    }
    out[i] = v
  }
  return out
}

/** Compute integrated photon-number, radiation-energy, mean-frequency, and effective-temperature diagnostics. */
export function computeSpectralMoments(
  bandEnergies: ArrayLike<number>,
  bandPhotonNumbers: ArrayLike<number>,
  planckConstant = PLANCK_CONSTANT_JS,
): SpectralMomentsSummary {
  if (bandEnergies.length !== bandPhotonNumbers.length) {
    throw new SpectralShiftError('invalid-input', 'bandEnergies and bandPhotonNumbers must have identical lengths', {
      energies: bandEnergies.length,
      numbers: bandPhotonNumbers.length,
    })
  }
  if (!(Number.isFinite(planckConstant) && planckConstant > 0)) {
    throw new SpectralShiftError('invalid-input', 'planckConstant must be finite and positive', {planckConstant})
  }
  let totalEnergy = 0
  let totalNumber = 0
  for (let i = 0; i < bandEnergies.length; i++) {
    const e = bandEnergies[i]!
    const n = bandPhotonNumbers[i]!
    if (!(Number.isFinite(e) && e >= 0 && Number.isFinite(n) && n >= 0)) {
      throw new SpectralShiftError('invalid-state', 'Band energies and photon numbers must be finite and non-negative', {index: i, e, n})
    }
    totalEnergy += e
    totalNumber += n
  }
  const meanPhotonEnergy = totalNumber > 0 ? totalEnergy / totalNumber : 0
  const meanFrequencyHz = meanPhotonEnergy / planckConstant
  // Convert meanPhotonEnergy (in caller energy units * (SI J / h_caller)) to K:
  // When planckConstant === PLANCK_CONSTANT_JS, meanPhotonEnergy is in J per photon, so / (2.701178 k_B) gives K.
  const effectiveTemperatureK =
    totalNumber > 0 ? (meanFrequencyHz * PLANCK_CONSTANT_JS) / (PLANCK_MEAN_ENERGY_KT * BOLTZMANN_CONSTANT_JK) : 0
  return {
    totalNumber,
    totalEnergy,
    meanPhotonEnergy,
    meanFrequencyHz,
    effectiveTemperatureK,
  }
}

/** Assemble a closed dual photon-number and radiation-energy conservation budget. */
export function computeSpectralBudget(params: {
  readonly shiftFactor: number
  readonly numberDilation: number
  readonly before: SpectralMomentsSummary
  readonly after: SpectralMomentsSummary
  readonly lowEdge: SpectralWindowEdgeFlux
  readonly highEdge: SpectralWindowEdgeFlux
}): SpectralBudget {
  const {shiftFactor, numberDilation, before, after, lowEdge, highEdge} = params
  const energyDilation = shiftFactor * numberDilation
  const expectedNumber = numberDilation * before.totalNumber
  const expectedEnergy = energyDilation * before.totalEnergy
  const dilationEnergy = (numberDilation - 1) * before.totalEnergy
  const shiftWorkEnergy = (shiftFactor - 1) * numberDilation * before.totalEnergy

  const accountedNumber =
    after.totalNumber + lowEdge.escapedNumber + highEdge.escapedNumber - lowEdge.inflowNumber - highEdge.inflowNumber
  const accountedEnergy =
    after.totalEnergy + lowEdge.escapedEnergy + highEdge.escapedEnergy - lowEdge.inflowEnergy - highEdge.inflowEnergy

  const numberResidual = accountedNumber - expectedNumber
  const energyResidual = accountedEnergy - expectedEnergy
  const numberScale = Math.max(Math.abs(expectedNumber), Math.abs(after.totalNumber), 1e-300)
  const energyScale = Math.max(Math.abs(expectedEnergy), Math.abs(after.totalEnergy), 1e-300)

  return {
    shiftFactor,
    numberDilation,
    energyDilation,
    before,
    after,
    lowEdge,
    highEdge,
    shiftWorkEnergy,
    dilationEnergy,
    numberResidual,
    relativeNumberResidual: Math.abs(numberResidual) / numberScale,
    energyResidual,
    relativeEnergyResidual: Math.abs(energyResidual) / energyScale,
  }
}

/** Exact integral ∫_{sA}^{sB} exp(gamma * (u − uEdge)) du without singularity at gamma = 0. */
function integrateExponentialTail(sA: number, sB: number, uEdge: number, gamma: number): number {
  const delta = sB - sA
  if (delta <= 0) return 0
  const z = gamma * delta
  const phi = Math.abs(z) < 1e-4 ? 1 + z * (0.5 + z * (1 / 6 + z / 24)) : Math.expm1(z) / z
  return Math.exp(gamma * (sA - uEdge)) * delta * phi
}

/** Evaluate exact analytic tail inflow (unshifted source energy & number) on source log-interval [sA, sB]. */
function evaluateTailInflow(
  tail: SpectralTailModel,
  sA: number,
  sB: number,
  nuA: number,
  nuB: number,
  uEdge: number,
  nuEdge: number,
  fallbackEdgeDensity: number,
  densityKind: 'energy' | 'number',
  planckConstant: number,
): {number: number; energy: number} {
  if (sB <= sA || nuB <= nuA) return {number: 0, energy: 0}
  if (tail.kind === 'planck') {
    const T = tail.temperatureK
    const aR = tail.radiationConstant ?? RADIATION_CONSTANT_JM3K4
    if (!(Number.isFinite(T) && T > 0 && Number.isFinite(aR) && aR > 0)) {
      throw new SpectralShiftError('invalid-input', 'Planck tail requires finite positive temperatureK and radiationConstant', {
        temperatureK: T,
        radiationConstant: aR,
      })
    }
    const bolE = aR * T ** 4
    const bolN = bolE / (PLANCK_MEAN_ENERGY_KT * BOLTZMANN_CONSTANT_JK * T)
    const energy = bolE * planckBandFraction(nuA, nuB, T)
    const number = bolN * planckPhotonNumberFraction(nuA, nuB, T)
    return {number, energy}
  }
  const p = tail.spectralIndex
  if (!Number.isFinite(p)) {
    throw new SpectralShiftError('invalid-input', 'Power-law tail spectralIndex must be finite', {spectralIndex: p})
  }
  const anchor = tail.edgeDensity ?? fallbackEdgeDensity
  if (!(Number.isFinite(anchor) && anchor >= 0)) {
    throw new SpectralShiftError('invalid-input', 'Power-law tail edgeDensity must be finite and non-negative', {anchor})
  }
  if (anchor === 0) return {number: 0, energy: 0}
  if (densityKind === 'energy') {
    // Ẽ(u) = anchor * exp((p + 1)(u − uEdge)), ñ(u) = (anchor / (h ν_edge)) * exp(p (u − uEdge))
    const energy = anchor * integrateExponentialTail(sA, sB, uEdge, p + 1)
    const number = (anchor / (planckConstant * nuEdge)) * integrateExponentialTail(sA, sB, uEdge, p)
    return {number, energy}
  }
  // ñ(u) = anchor * exp(p (u − uEdge)), Ẽ(u) = h ν_edge * anchor * exp((p + 1)(u − uEdge))
  const number = anchor * integrateExponentialTail(sA, sB, uEdge, p)
  const energy = planckConstant * nuEdge * anchor * integrateExponentialTail(sA, sB, uEdge, p + 1)
  return {number, energy}
}

/**
 * Conservative finite-volume spectral remap in logarithmic frequency u = ln ν for an arbitrary
 * multiplicative frequency shift g = ν' / ν > 0 (arbitrary multi-bin Courant number, uniform or
 * non-uniform grids, same-grid or cross-grid regridding).
 */
export function remapSpectralSpectrum(options: RemapSpectralOptions): RemapSpectralResult {
  const {
    sourceGrid,
    targetGrid = sourceGrid,
    shiftFactor,
    reconstruction = 'plm-mc',
    numberDilation = 1,
    planckConstant = PLANCK_CONSTANT_JS,
  } = options

  if (!(Number.isFinite(shiftFactor) && shiftFactor > 0)) {
    throw new SpectralShiftError('invalid-shift', 'shiftFactor g must be finite and strictly positive', {shiftFactor})
  }
  if (!(Number.isFinite(numberDilation) && numberDilation > 0)) {
    throw new SpectralShiftError('invalid-input', 'numberDilation must be finite and strictly positive', {numberDilation})
  }
  if (!(Number.isFinite(planckConstant) && planckConstant > 0)) {
    throw new SpectralShiftError('invalid-input', 'planckConstant must be finite and strictly positive', {planckConstant})
  }

  const hasE = options.bandEnergies !== undefined
  const hasN = options.bandPhotonNumbers !== undefined
  if (!hasE && !hasN) {
    throw new SpectralShiftError('invalid-input', 'Provide bandEnergies, bandPhotonNumbers, or both')
  }

  const conserve: SpectralConservationMode =
    options.conserve ?? (hasE && hasN ? 'dual-moment' : hasE ? 'energy' : 'photon-number')
  const boundaries = resolveBoundaries(options.boundaries)
  const nSrc = sourceGrid.count
  const nDst = targetGrid.count

  const inE = hasE ? validateNonNegativeArray(options.bandEnergies!, nSrc, 'bandEnergies') : undefined
  const inN = hasN ? validateNonNegativeArray(options.bandPhotonNumbers!, nSrc, 'bandPhotonNumbers') : undefined

  if (conserve === 'dual-moment' && (!inE || !inN)) {
    throw new SpectralShiftError('invalid-input', "conserve: 'dual-moment' requires both bandEnergies and bandPhotonNumbers")
  }

  // Validate physical consistency of (N_i, E_i) bounds when both are supplied for dual-moment.
  if (conserve === 'dual-moment' && inE && inN) {
    for (let i = 0; i < nSrc; i++) {
      const e = inE[i]!
      const n = inN[i]!
      if (n === 0 && e > 0) {
        throw new SpectralShiftError('invalid-state', 'Zero photon number cannot carry positive band energy', {index: i, e, n})
      }
      if (n > 0) {
        const minE = planckConstant * sourceGrid.edgesHz[i]! * n * (1 - 1e-12)
        const maxE = planckConstant * sourceGrid.edgesHz[i + 1]! * n * (1 + 1e-12)
        if (e < minE || e > maxE) {
          throw new SpectralShiftError('invalid-state', 'Band energy lies outside [h ν_low N, h ν_high N]', {
            index: i,
            e,
            minE,
            maxE,
          })
        }
      }
    }
  }

  // Build sub-grid reconstruction of either Ẽ(u) ('energy') or ñ(u) ('photon-number' / 'dual-moment').
  const densityKind: 'energy' | 'number' = conserve === 'energy' ? 'energy' : 'number'
  let rec
  if (conserve === 'dual-moment') {
    rec = buildDualMomentReconstruction(sourceGrid, inN!, inE!, planckConstant)
  } else if (conserve === 'energy') {
    const cellAvg = new Float64Array(nSrc)
    for (let i = 0; i < nSrc; i++) {
      const e = inE ? inE[i]! : inN![i]! * planckConstant * sourceGrid.logMeanHz[i]!
      cellAvg[i] = e / sourceGrid.logWidths[i]!
    }
    rec = reconstructSpectralProfile(sourceGrid, cellAvg, reconstruction)
  } else {
    const cellAvg = new Float64Array(nSrc)
    for (let i = 0; i < nSrc; i++) {
      const n = inN ? inN[i]! : inE![i]! / (planckConstant * sourceGrid.logMeanHz[i]!)
      cellAvg[i] = n / sourceGrid.logWidths[i]!
    }
    rec = reconstructSpectralProfile(sourceGrid, cellAvg, reconstruction)
  }

  // Evaluate exact continuous source bin energies & photon numbers of the reconstructed profile so the
  // discrete before/after conservation budget is closed to machine precision.
  const srcEnergies = new Float64Array(nSrc)
  const srcNumbers = new Float64Array(nSrc)
  // A positive quadratic cannot represent every admissible mean frequency.
  // For an unresolved edge peak transport a line at E/(hN), retaining both
  // input moments instead of silently substituting the limited polynomial.
  let linePositions: Float64Array | undefined
  for (let i = 0; i < nSrc; i++) {
    const du = sourceGrid.logWidths[i]!
    const nuLo = sourceGrid.edgesHz[i]!
    const c0 = rec.c0[i]!
    const c1 = rec.c1[i]!
    const c2 = rec.c2[i]!
    if (densityKind === 'energy') {
      srcEnergies[i] = integratePoly(du, 0, 1, c0, c1, c2)
      srcNumbers[i] = integrateExpPoly(nuLo, du, 0, 1, c0, c1, c2, -1) / planckConstant
    } else {
      srcNumbers[i] = integratePoly(du, 0, 1, c0, c1, c2)
      srcEnergies[i] = planckConstant * integrateExpPoly(nuLo, du, 0, 1, c0, c1, c2, 1)
      if (conserve === 'dual-moment' && inN![i]! > 0) {
        const energy = inE![i]!
        const count = inN![i]!
        if (Math.abs(srcEnergies[i]! - energy) > 32 * Number.EPSILON * energy) {
          linePositions ??= new Float64Array(nSrc).fill(-1)
          const xi = Math.log(energy / (planckConstant * nuLo * count)) / du
          linePositions[i] = Math.max(0, Math.min(1, xi))
        }
        srcEnergies[i] = energy
        srcNumbers[i] = count
      }
    }
  }

  const before = computeSpectralMoments(srcEnergies, srcNumbers, planckConstant)

  const outEnergies = new Float64Array(nDst)
  const outNumbers = new Float64Array(nDst)

  const logShift = Math.log(shiftFactor)
  const energyScale = shiftFactor * numberDilation

  const wEdges = targetGrid.logEdges
  const wMin = wEdges[0]!
  const wMax = wEdges[nDst]!

  let escLowN = 0
  let escLowE = 0
  let escHighN = 0
  let escHighE = 0
  let clampLowN = 0
  let clampLowE = 0
  let clampHighN = 0
  let clampHighE = 0
  let inLowN = 0
  let inLowE = 0
  let inHighN = 0
  let inHighE = 0

  const integrateCell = (i: number, xiA: number, xiB: number): [number, number] => {
    if (xiB <= xiA) return [0, 0]
    if (linePositions && linePositions[i]! >= 0) {
      const xi = linePositions[i]!
      return xi >= xiA && (xi < xiB || xiB === 1)
        ? [numberDilation * srcNumbers[i]!, energyScale * srcEnergies[i]!]
        : [0, 0]
    }
    const du = sourceGrid.logWidths[i]!
    const nuLo = sourceGrid.edgesHz[i]!
    const c0 = rec.c0[i]!
    const c1 = rec.c1[i]!
    const c2 = rec.c2[i]!
    if (densityKind === 'energy') {
      const e = integratePoly(du, xiA, xiB, c0, c1, c2)
      const n = integrateExpPoly(nuLo, du, xiA, xiB, c0, c1, c2, -1) / planckConstant
      return [numberDilation * n, energyScale * e]
    }
    const n = integratePoly(du, xiA, xiB, c0, c1, c2)
    const e = planckConstant * integrateExpPoly(nuLo, du, xiA, xiB, c0, c1, c2, 1)
    return [numberDilation * n, energyScale * e]
  }

  // Push-forward exact overlap partitioning for each source cell i in O(nSrc + nDst) time.
  let dstPtr = 0
  for (let i = 0; i < nSrc; i++) {
    const du = sourceGrid.logWidths[i]!
    const a = sourceGrid.logEdges[i]! + logShift
    const b = sourceGrid.logEdges[i + 1]! + logShift

    // 1. Portion below target lower edge wMin
    if (a < wMin) {
      const xiB = b <= wMin ? 1 : Math.max(0, Math.min(1, (wMin - a) / du))
      const [n, e] = integrateCell(i, 0, xiB)
      if (boundaries.low.kind === 'clamp') {
        outNumbers[0] = outNumbers[0]! + n
        outEnergies[0] = outEnergies[0]! + e
        clampLowN += n
        clampLowE += e
      } else {
        escLowN += n
        escLowE += e
      }
      if (b <= wMin) continue
    }

    // 2. Advance target pointer while target cell ends at or below `a`
    while (dstPtr < nDst && wEdges[dstPtr + 1]! <= a) dstPtr++

    // 3. Accumulate into all overlapping target cells
    let j = dstPtr
    while (j < nDst && wEdges[j]! < b) {
      const oA = a > wEdges[j]! ? a : wEdges[j]!
      const oB = b < wEdges[j + 1]! ? b : wEdges[j + 1]!
      if (oB > oA) {
        const xiA = oA === a ? 0 : Math.max(0, Math.min(1, (oA - a) / du))
        const xiB = oB === b ? 1 : Math.max(0, Math.min(1, (oB - a) / du))
        const [n, e] = integrateCell(i, xiA, xiB)
        outNumbers[j] = outNumbers[j]! + n
        outEnergies[j] = outEnergies[j]! + e
      }
      if (wEdges[j + 1]! <= b) j++
      else break
    }
    dstPtr = j > 0 && j <= nDst && wEdges[j]! >= b ? j - 1 : Math.min(j, nDst - 1)
    if (dstPtr < 0) dstPtr = 0

    // 4. Portion above target upper edge wMax
    if (b > wMax) {
      const xiA = a >= wMax ? 0 : Math.max(0, Math.min(1, (wMax - a) / du))
      const [n, e] = integrateCell(i, xiA, 1)
      if (boundaries.high.kind === 'clamp') {
        outNumbers[nDst - 1] = outNumbers[nDst - 1]! + n
        outEnergies[nDst - 1] = outEnergies[nDst - 1]! + e
        clampHighN += n
        clampHighE += e
      } else {
        escHighN += n
        escHighE += e
      }
    }
  }

  // 5. Analytic tail inflow across low edge when shifted source lower edge > target wMin
  const shiftedSrcMin = sourceGrid.logEdges[0]! + logShift
  if (boundaries.low.kind === 'extrapolate-tail' && shiftedSrcMin > wMin) {
    const fillEnd = Math.min(wMax, shiftedSrcMin)
    const uEdge = sourceGrid.logEdges[0]!
    const nuEdge = sourceGrid.edgesHz[0]!
    const fallback = rec.leftValues[0]!
    for (let j = 0; j < nDst && wEdges[j]! < fillEnd; j++) {
      const oA = wEdges[j]!
      const oB = Math.min(wEdges[j + 1]!, fillEnd)
      if (oB <= oA) continue
      const sA = oA - logShift
      const sB = oB - logShift
      const nuA = targetGrid.edgesHz[j]! / shiftFactor
      const nuB = oB === wEdges[j + 1]! ? targetGrid.edgesHz[j + 1]! / shiftFactor : Math.exp(sB)
      const tail = evaluateTailInflow(
        boundaries.low.tail,
        sA,
        sB,
        nuA,
        nuB,
        uEdge,
        nuEdge,
        fallback,
        densityKind,
        planckConstant,
      )
      const n = numberDilation * tail.number
      const e = energyScale * tail.energy
      outNumbers[j] = outNumbers[j]! + n
      outEnergies[j] = outEnergies[j]! + e
      inLowN += n
      inLowE += e
    }
  }

  // 6. Analytic tail inflow across high edge when shifted source upper edge < target wMax
  const shiftedSrcMax = sourceGrid.logEdges[nSrc]! + logShift
  if (boundaries.high.kind === 'extrapolate-tail' && shiftedSrcMax < wMax) {
    const fillStart = Math.max(wMin, shiftedSrcMax)
    const uEdge = sourceGrid.logEdges[nSrc]!
    const nuEdge = sourceGrid.edgesHz[nSrc]!
    const fallback = rec.rightValues[nSrc - 1]!
    for (let j = nDst - 1; j >= 0 && wEdges[j + 1]! > fillStart; j--) {
      const oA = Math.max(wEdges[j]!, fillStart)
      const oB = wEdges[j + 1]!
      if (oB <= oA) continue
      const sA = oA - logShift
      const sB = oB - logShift
      const nuA = oA === wEdges[j]! ? targetGrid.edgesHz[j]! / shiftFactor : Math.exp(sA)
      const nuB = targetGrid.edgesHz[j + 1]! / shiftFactor
      const tail = evaluateTailInflow(
        boundaries.high.tail,
        sA,
        sB,
        nuA,
        nuB,
        uEdge,
        nuEdge,
        fallback,
        densityKind,
        planckConstant,
      )
      const n = numberDilation * tail.number
      const e = energyScale * tail.energy
      outNumbers[j] = outNumbers[j]! + n
      outEnergies[j] = outEnergies[j]! + e
      inHighN += n
      inHighE += e
    }
  }

  const after = computeSpectralMoments(outEnergies, outNumbers, planckConstant)
  const lowEdge: SpectralWindowEdgeFlux = {
    escapedNumber: escLowN,
    escapedEnergy: escLowE,
    inflowNumber: inLowN,
    inflowEnergy: inLowE,
    clampedNumber: clampLowN,
    clampedEnergy: clampLowE,
  }
  const highEdge: SpectralWindowEdgeFlux = {
    escapedNumber: escHighN,
    escapedEnergy: escHighE,
    inflowNumber: inHighN,
    inflowEnergy: inHighE,
    clampedNumber: clampHighN,
    clampedEnergy: clampHighE,
  }
  const budget = computeSpectralBudget({
    shiftFactor,
    numberDilation,
    before,
    after,
    lowEdge,
    highEdge,
  })

  return {
    grid: targetGrid,
    conserve,
    reconstruction: conserve === 'dual-moment' ? 'plm-mc' : reconstruction,
    bandEnergies: outEnergies,
    bandPhotonNumbers: outNumbers,
    budget,
  }
}
