// Multigroup relativistic M1 moment remap (Capability 8), heterogeneous shift chain composition,
// inversion & splitting analysis (Capability 9), and Strang-split continuous frequency-drift &
// thermal relaxation evolution (Capability 10).

import {planckBandFraction} from './radiationBands'
import {
  comovingToEulerianRadiation,
  eulerianToComovingRadiation,
  m1RadiationRestVelocity,
} from './radM1Closure'
import type {RadM1Moments} from './radM1Types'
import {PLANCK_CONSTANT_JS} from './transfer'
import {integrateExpPoly, minmod2, minmod3, reconstructSpectralProfile} from './spectralShiftReconstruction'
import {
  computeSpectralBudget,
  computeSpectralMoments,
  remapSpectralSpectrum,
  validateNonNegativeArray,
} from './spectralShiftRemap'
import {
  computeCosmologicalShift,
  computeDopplerShift,
  computeLapseShift,
  computeStationaryMetricShift,
} from './spectralShiftPhysics'
import {
  SpectralShiftError,
  type ApplyShiftChainOptions,
  type ApplyShiftChainResult,
  type ChainSplittingComparison,
  type ComposedShiftChain,
  type EvaluatedShiftStage,
  type MultigroupMomentRemapOptions,
  type MultigroupMomentRemapResult,
  type RemapSpectralResult,
  type SpectralBudget,
  type SpectralDriftOptions,
  type SpectralDriftResult,
  type SpectralShiftStage,
  type SpectralWindowEdgeFlux,
} from './spectralShiftTypes'

// ---------------------------------------------------------------------------
// Capability 8: Realizability-Preserving Multigroup M1 Moment Remap
// ---------------------------------------------------------------------------

/** Largest θ ∈ [0, 1] such that |f + θ d| ≤ rMax, assuming |f| ≤ rMax. */
function maxLinearNormFactor(
  fx: number,
  fy: number,
  fz: number,
  dx: number,
  dy: number,
  dz: number,
  rMax: number,
): number {
  const a = dx * dx + dy * dy + dz * dz
  if (a === 0) return 1
  const f2 = fx * fx + fy * fy + fz * fz
  const b = fx * dx + fy * dy + fz * dz
  const c = f2 - rMax * rMax
  if (c >= 0) return 0
  if (a + 2 * b + c <= 0) return 1
  const disc = Math.sqrt(Math.max(0, b * b - a * c))
  const root = b >= 0 ? -c / (b + disc) : (-b + disc) / a
  return Math.max(0, Math.min(1, root))
}

/** Integrate (a + s ξ)(c0 + c1 ξ + c2 ξ²) du on [xiA, xiB] ⊆ [0, 1] exactly in closed form. */
function integrateFluxPoly(
  duCell: number,
  xiA: number,
  xiB: number,
  c0: number,
  c1: number,
  c2: number,
  ax: number,
  ay: number,
  az: number,
  sx: number,
  sy: number,
  sz: number,
): [number, number, number, number] {
  const dXi = xiB - xiA
  if (dXi <= 0) return [0, 0, 0, 0]
  const sum = xiA + xiB
  const q2 = xiA * xiA + xiA * xiB + xiB * xiB
  const q3 = sum * (xiA * xiA + xiB * xiB)
  const i0 = duCell * dXi * (c0 + 0.5 * c1 * sum + (c2 / 3) * q2)
  const i1 = duCell * dXi * (0.5 * c0 * sum + (c1 / 3) * q2 + 0.25 * c2 * q3)
  return [i0, ax * i0 + sx * i1, ay * i0 + sy * i1, az * i0 + sz * i1]
}

function addMoment(target: RadM1Moments, e: number, fx: number, fy: number, fz: number): void {
  target.E += e
  target.fx += fx
  target.fy += fy
  target.fz += fz
}

/**
 * Conservatively remap a multigroup array of realizable orthonormal M1 moments `{(E_i, F_i^x, F_i^y, F_i^z)}`
 * across frequency bins, with optional per-group Lorentz boost via `eulerianToComovingRadiation` /
 * `comovingToEulerianRadiation`.
 *
 * Guarantees per-group realizability `|F'_j| ≤ E'_j` mathematically by convexity using energy-centroid-centered,
 * Euclidean-norm-limited reduced-flux reconstruction `f_i(ξ) = f̄_i + s_i (ξ − ξ̄_i)` with `|f_i(ξ)| ≤ 1`.
 */
export function remapMultigroupMoments(options: MultigroupMomentRemapOptions): MultigroupMomentRemapResult {
  const {
    sourceGrid,
    targetGrid = sourceGrid,
    moments,
    shiftFactor = 1,
    boostVelocity,
    boostDirection = 'eulerian-to-comoving',
    closure = 'levermore',
    reconstruction = 'plm-mc',
    numberDilation = 1,
    planckConstant = PLANCK_CONSTANT_JS,
  } = options

  const nSrc = sourceGrid.count
  const nDst = targetGrid.count
  if (moments.length !== nSrc) {
    throw new SpectralShiftError('invalid-input', 'moments length must match sourceGrid.count', {
      expected: nSrc,
      got: moments.length,
    })
  }
  if (!(Number.isFinite(shiftFactor) && shiftFactor > 0)) {
    throw new SpectralShiftError('invalid-shift', 'shiftFactor must be finite and strictly positive', {shiftFactor})
  }
  if (!(Number.isFinite(numberDilation) && numberDilation > 0)) {
    throw new SpectralShiftError('invalid-input', 'numberDilation must be finite and strictly positive', {numberDilation})
  }

  let boostSpeed = 0
  let boostW = 1
  let ux = 0
  let uy = 0
  let uz = 0
  if (boostVelocity) {
    boostSpeed = Math.hypot(boostVelocity.vx, boostVelocity.vy, boostVelocity.vz)
    if (!(Number.isFinite(boostSpeed) && boostSpeed < 1)) {
      throw new SpectralShiftError('invalid-input', 'boostVelocity must be finite and strictly subluminal', {boostSpeed})
    }
    boostW = boostSpeed === 0 ? 1 : 1 / Math.sqrt((1 - boostSpeed) * (1 + boostSpeed))
    const sign = boostDirection === 'eulerian-to-comoving' ? 1 : -1
    ux = sign * boostVelocity.vx
    uy = sign * boostVelocity.vy
    uz = sign * boostVelocity.vz
  }

  const lowKind = options.boundaries?.low?.kind ?? 'outflow'
  const highKind = options.boundaries?.high?.kind ?? 'outflow'

  // Validate input realizability and apply optional per-group Lorentz boost.
  const totalBefore: RadM1Moments = {E: 0, fx: 0, fy: 0, fz: 0}
  const totalBoosted: RadM1Moments = {E: 0, fx: 0, fy: 0, fz: 0}
  const boosted: RadM1Moments[] = new Array(nSrc)
  const groupShiftFactors = new Float64Array(nSrc)
  const groupNumberScales = new Float64Array(nSrc)
  const boostedAvgE = new Float64Array(nSrc)
  const rawSrcEnergies = new Float64Array(nSrc)

  for (let i = 0; i < nSrc; i++) {
    const m = moments[i]!
    if (!(Number.isFinite(m.E + m.fx + m.fy + m.fz) && m.E >= 0)) {
      throw new SpectralShiftError('invalid-state', 'Radiation moments must be finite with E ≥ 0', {index: i, E: m.E})
    }
    const fMag = Math.hypot(m.fx, m.fy, m.fz)
    if (fMag > m.E * (1 + 1e-14) || (m.E === 0 && fMag > 0)) {
      throw new SpectralShiftError('non-realizable', 'Input radiation group violates |F| ≤ E', {index: i, E: m.E, fMag})
    }
    addMoment(totalBefore, m.E, m.fx, m.fy, m.fz)
    rawSrcEnergies[i] = m.E

    if (m.E === 0) {
      boosted[i] = {E: 0, fx: 0, fy: 0, fz: 0}
      groupShiftFactors[i] = shiftFactor
      groupNumberScales[i] = numberDilation
      boostedAvgE[i] = 0
      continue
    }

    let bm: RadM1Moments
    let gBoost = 1
    let nBoost = 1
    if (boostVelocity && boostSpeed > 0) {
      const transformed =
        boostDirection === 'eulerian-to-comoving'
          ? eulerianToComovingRadiation(m, boostVelocity, closure)
          : comovingToEulerianRadiation(m, boostVelocity, closure)
      bm = transformed.moments
      const rest = m1RadiationRestVelocity(m)
      // Cancellation-free 1 − u · β_R
      const uDotB = ux * rest.bx + uy * rest.by + uz * rest.bz
      const prod = boostSpeed * rest.speed
      const cosUB = prod > 0 ? Math.max(-1, Math.min(1, uDotB / prod)) : 0
      const oneMinusUB = (1 - prod) + prod * (1 - cosUB)
      nBoost = boostW * oneMinusUB
      const eBoost = bm.E / m.E
      gBoost = eBoost / nBoost
    } else {
      bm = {E: m.E, fx: m.fx, fy: m.fy, fz: m.fz}
    }

    const extraEnergyScale = shiftFactor * numberDilation
    const scaled: RadM1Moments = {
      E: extraEnergyScale * bm.E,
      fx: extraEnergyScale * bm.fx,
      fy: extraEnergyScale * bm.fy,
      fz: extraEnergyScale * bm.fz,
    }
    boosted[i] = scaled
    groupShiftFactors[i] = shiftFactor * gBoost
    groupNumberScales[i] = numberDilation * nBoost
    boostedAvgE[i] = scaled.E / sourceGrid.logWidths[i]!
    addMoment(totalBoosted, scaled.E, scaled.fx, scaled.fy, scaled.fz)
  }

  // Reconstruct boosted energy density Ẽ'(u) ≥ 0 on the source grid.
  const recE = reconstructSpectralProfile(sourceGrid, boostedAvgE, reconstruction)

  // Compute source photon numbers consistently from unboosted energy reconstruction.
  const unboostedAvgE = new Float64Array(nSrc)
  for (let i = 0; i < nSrc; i++) unboostedAvgE[i] = rawSrcEnergies[i]! / sourceGrid.logWidths[i]!
  const recSrcE = reconstructSpectralProfile(sourceGrid, unboostedAvgE, reconstruction)
  const srcNumbers = new Float64Array(nSrc)
  for (let i = 0; i < nSrc; i++) {
    srcNumbers[i] =
      integrateExpPoly(sourceGrid.edgesHz[i]!, sourceGrid.logWidths[i]!, 0, 1, recSrcE.c0[i]!, recSrcE.c1[i]!, recSrcE.c2[i]!, -1) /
      planckConstant
  }
  const beforeSummary = computeSpectralMoments(rawSrcEnergies, srcNumbers, planckConstant)

  // Reconstruct energy-centroid-centered, Euclidean-norm-limited reduced flux f_i(ξ) = a_i + s_i ξ.
  const fBarX = new Float64Array(nSrc)
  const fBarY = new Float64Array(nSrc)
  const fBarZ = new Float64Array(nSrc)
  const fBarNorm = new Float64Array(nSrc)
  for (let i = 0; i < nSrc; i++) {
    const bm = boosted[i]!
    if (bm.E > 0) {
      fBarX[i] = bm.fx / bm.E
      fBarY[i] = bm.fy / bm.E
      fBarZ[i] = bm.fz / bm.E
      fBarNorm[i] = Math.min(1, Math.hypot(fBarX[i]!, fBarY[i]!, fBarZ[i]!))
    }
  }

  const ax = new Float64Array(nSrc)
  const ay = new Float64Array(nSrc)
  const az = new Float64Array(nSrc)
  const sx = new Float64Array(nSrc)
  const sy = new Float64Array(nSrc)
  const sz = new Float64Array(nSrc)

  const centers = sourceGrid.logCenters
  const widths = sourceGrid.logWidths

  for (let i = 0; i < nSrc; i++) {
    const fx0 = fBarX[i]!
    const fy0 = fBarY[i]!
    const fz0 = fBarZ[i]!
    const bm = boosted[i]!
    if (bm.E === 0 || reconstruction === 'pcm' || nSrc === 1) {
      ax[i] = fx0
      ay[i] = fy0
      az[i] = fz0
      continue
    }
    const c0 = recE.c0[i]!
    const c1 = recE.c1[i]!
    const c2 = recE.c2[i]!
    const m0 = c0 + 0.5 * c1 + c2 / 3
    const m1 = 0.5 * c0 + c1 / 3 + 0.25 * c2
    const xiBar = m0 > 0 ? Math.max(0, Math.min(1, m1 / m0)) : 0.5
    const h = widths[i]!

    // Componentwise TVD slope on reduced flux vector
    const slopeComp = (arr: Float64Array): number => {
      const v = arr[i]!
      if (i === 0) return boosted[1]!.E > 0 ? ((arr[1]! - v) / (centers[1]! - centers[0]!)) * h : 0
      if (i === nSrc - 1) return boosted[nSrc - 2]!.E > 0 ? ((v - arr[nSrc - 2]!) / (centers[nSrc - 1]! - centers[nSrc - 2]!)) * h : 0
      if (boosted[i - 1]!.E === 0 || boosted[i + 1]!.E === 0) return 0
      const sL = (v - arr[i - 1]!) / (centers[i]! - centers[i - 1]!)
      const sR = (arr[i + 1]! - v) / (centers[i + 1]! - centers[i]!)
      if (reconstruction === 'plm-minmod') return minmod2(sL, sR) * h
      const sC = (arr[i + 1]! - arr[i - 1]!) / (centers[i + 1]! - centers[i - 1]!)
      return minmod3(2 * sL, sC, 2 * sR) * h
    }

    const rawSx = slopeComp(fBarX)
    const rawSy = slopeComp(fBarY)
    const rawSz = slopeComp(fBarZ)

    const rNeighbor = Math.min(
      1,
      Math.max(
        fBarNorm[i]!,
        i > 0 && boosted[i - 1]!.E > 0 ? fBarNorm[i - 1]! : 0,
        i < nSrc - 1 && boosted[i + 1]!.E > 0 ? fBarNorm[i + 1]! : 0,
      ),
    )
    const theta0 = maxLinearNormFactor(fx0, fy0, fz0, -xiBar * rawSx, -xiBar * rawSy, -xiBar * rawSz, rNeighbor)
    const theta1 = maxLinearNormFactor(
      fx0,
      fy0,
      fz0,
      (1 - xiBar) * rawSx,
      (1 - xiBar) * rawSy,
      (1 - xiBar) * rawSz,
      rNeighbor,
    )
    const theta = Math.min(theta0, theta1) * (1 - 1e-15)
    const limSx = theta * rawSx
    const limSy = theta * rawSy
    const limSz = theta * rawSz
    sx[i] = limSx
    sy[i] = limSy
    sz[i] = limSz
    ax[i] = fx0 - xiBar * limSx
    ay[i] = fy0 - xiBar * limSy
    az[i] = fz0 - xiBar * limSz
  }

  // Push-forward each source cell i onto shifted interval [u_i + ln g_i, u_{i+1} + ln g_i].
  const outMoments: RadM1Moments[] = Array.from({length: nDst}, () => ({E: 0, fx: 0, fy: 0, fz: 0}))
  const outNumbers = new Float64Array(nDst)
  const escapedLow: RadM1Moments = {E: 0, fx: 0, fy: 0, fz: 0}
  const escapedHigh: RadM1Moments = {E: 0, fx: 0, fy: 0, fz: 0}
  let escLowN = 0
  let escHighN = 0
  let clampLowN = 0
  let clampLowE = 0
  let clampHighN = 0
  let clampHighE = 0

  const wEdges = targetGrid.logEdges
  const wMin = wEdges[0]!
  const wMax = wEdges[nDst]!

  const subNumber = (i: number, xiA: number, xiB: number): number => {
    if (xiB <= xiA) return 0
    return (
      (groupNumberScales[i]! *
        integrateExpPoly(sourceGrid.edgesHz[i]!, widths[i]!, xiA, xiB, recSrcE.c0[i]!, recSrcE.c1[i]!, recSrcE.c2[i]!, -1)) /
      planckConstant
    )
  }

  for (let i = 0; i < nSrc; i++) {
    if (boosted[i]!.E === 0) continue
    const du = widths[i]!
    const logG = Math.log(groupShiftFactors[i]!)
    const a = sourceGrid.logEdges[i]! + logG
    const b = sourceGrid.logEdges[i + 1]! + logG
    const c0 = recE.c0[i]!
    const c1 = recE.c1[i]!
    const c2 = recE.c2[i]!
    const axi = ax[i]!
    const ayi = ay[i]!
    const azi = az[i]!
    const sxi = sx[i]!
    const syi = sy[i]!
    const szi = sz[i]!

    // 1. Below wMin
    if (a < wMin) {
      const xiB = b <= wMin ? 1 : Math.max(0, Math.min(1, (wMin - a) / du))
      const [e, fx, fy, fz] = integrateFluxPoly(du, 0, xiB, c0, c1, c2, axi, ayi, azi, sxi, syi, szi)
      const n = subNumber(i, 0, xiB)
      if (lowKind === 'clamp') {
        addMoment(outMoments[0]!, e, fx, fy, fz)
        outNumbers[0] = outNumbers[0]! + n
        clampLowN += n
        clampLowE += e
      } else {
        addMoment(escapedLow, e, fx, fy, fz)
        escLowN += n
      }
      if (b <= wMin) continue
    }

    // 2. Binary search first target cell with wEdges[j + 1] > a
    let lo = 0
    let hi = nDst
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (wEdges[mid + 1]! <= a) lo = mid + 1
      else hi = mid
    }

    // 3. Overlapping interior target cells
    for (let j = lo; j < nDst && wEdges[j]! < b; j++) {
      const oA = a > wEdges[j]! ? a : wEdges[j]!
      const oB = b < wEdges[j + 1]! ? b : wEdges[j + 1]!
      if (oB > oA) {
        const xiA = oA === a ? 0 : Math.max(0, Math.min(1, (oA - a) / du))
        const xiB = oB === b ? 1 : Math.max(0, Math.min(1, (oB - a) / du))
        const [e, fx, fy, fz] = integrateFluxPoly(du, xiA, xiB, c0, c1, c2, axi, ayi, azi, sxi, syi, szi)
        const n = subNumber(i, xiA, xiB)
        addMoment(outMoments[j]!, e, fx, fy, fz)
        outNumbers[j] = outNumbers[j]! + n
      }
    }

    // 4. Above wMax
    if (b > wMax) {
      const xiA = a >= wMax ? 0 : Math.max(0, Math.min(1, (wMax - a) / du))
      const [e, fx, fy, fz] = integrateFluxPoly(du, xiA, 1, c0, c1, c2, axi, ayi, azi, sxi, syi, szi)
      const n = subNumber(i, xiA, 1)
      if (highKind === 'clamp') {
        addMoment(outMoments[nDst - 1]!, e, fx, fy, fz)
        outNumbers[nDst - 1] = outNumbers[nDst - 1]! + n
        clampHighN += n
        clampHighE += e
      } else {
        addMoment(escapedHigh, e, fx, fy, fz)
        escHighN += n
      }
    }
  }

  const outEnergies = new Float64Array(nDst)
  const totalAfter: RadM1Moments = {E: 0, fx: 0, fy: 0, fz: 0}
  let maxFluxFactor = 0
  let allRealizable = true
  for (let j = 0; j < nDst; j++) {
    const m = outMoments[j]!
    outEnergies[j] = m.E
    addMoment(totalAfter, m.E, m.fx, m.fy, m.fz)
    const fMag = Math.hypot(m.fx, m.fy, m.fz)
    if (m.E > 0) {
      const ff = fMag / m.E
      if (ff > maxFluxFactor) maxFluxFactor = ff
      if (fMag > m.E * (1 + 1e-14)) allRealizable = false
    } else if (m.E < 0 || fMag > 0) {
      allRealizable = false
    }
  }

  const accE = totalAfter.E + escapedLow.E + escapedHigh.E
  const accFx = totalAfter.fx + escapedLow.fx + escapedHigh.fx
  const accFy = totalAfter.fy + escapedLow.fy + escapedHigh.fy
  const accFz = totalAfter.fz + escapedLow.fz + escapedHigh.fz
  const energyConservationError =
    Math.abs(accE - totalBoosted.E) / Math.max(totalBoosted.E, accE, 1e-300)
  const fluxDiff = Math.hypot(accFx - totalBoosted.fx, accFy - totalBoosted.fy, accFz - totalBoosted.fz)
  const fluxScale = Math.max(
    Math.hypot(totalBoosted.fx, totalBoosted.fy, totalBoosted.fz),
    totalBoosted.E,
    1e-300,
  )
  const fluxConservationError = fluxDiff / fluxScale

  // Compute effective global number dilation & mean shift for closed budget.
  let expectedTotalN = 0
  for (let i = 0; i < nSrc; i++) expectedTotalN += groupNumberScales[i]! * srcNumbers[i]!
  const effNumberDilation = beforeSummary.totalNumber > 0 ? expectedTotalN / beforeSummary.totalNumber : numberDilation
  const effEnergyDilation = beforeSummary.totalEnergy > 0 ? totalBoosted.E / beforeSummary.totalEnergy : shiftFactor * numberDilation
  const effShiftFactor = effNumberDilation > 0 ? effEnergyDilation / effNumberDilation : shiftFactor

  const afterSummary = computeSpectralMoments(outEnergies, outNumbers, planckConstant)
  const lowEdge: SpectralWindowEdgeFlux = {
    escapedNumber: escLowN,
    escapedEnergy: escapedLow.E,
    inflowNumber: 0,
    inflowEnergy: 0,
    clampedNumber: clampLowN,
    clampedEnergy: clampLowE,
  }
  const highEdge: SpectralWindowEdgeFlux = {
    escapedNumber: escHighN,
    escapedEnergy: escapedHigh.E,
    inflowNumber: 0,
    inflowEnergy: 0,
    clampedNumber: clampHighN,
    clampedEnergy: clampHighE,
  }
  const budget = computeSpectralBudget({
    shiftFactor: effShiftFactor,
    numberDilation: effNumberDilation,
    before: beforeSummary,
    after: afterSummary,
    lowEdge,
    highEdge,
  })

  return {
    grid: targetGrid,
    moments: outMoments,
    bandEnergies: outEnergies,
    bandPhotonNumbers: outNumbers,
    groupShiftFactors,
    maxFluxFactor,
    allRealizable,
    totalBefore,
    totalBoosted,
    totalAfter,
    escapedLow,
    escapedHigh,
    energyConservationError,
    fluxConservationError,
    budget,
  }
}

// ---------------------------------------------------------------------------
// Capability 9: Shift Chain Composition, Inversion & Splitting Analysis
// ---------------------------------------------------------------------------

function evaluateStage(stage: SpectralShiftStage, index: number): EvaluatedShiftStage {
  let shiftFactor: number
  let numberDilation = 1
  const label = stage.label ?? `${stage.kind}#${index}`

  if (stage.kind === 'factor') {
    shiftFactor = stage.shiftFactor
    numberDilation = stage.numberDilation ?? 1
    if (!(Number.isFinite(shiftFactor) && shiftFactor > 0 && Number.isFinite(numberDilation) && numberDilation > 0)) {
      throw new SpectralShiftError('invalid-shift', 'Factor stage requires finite positive shiftFactor and numberDilation', {
        index,
        shiftFactor,
        numberDilation,
      })
    }
  } else if (stage.kind === 'doppler') {
    const dop = computeDopplerShift(stage.velocity, stage.rayDirection, stage.direction ?? 'eulerian-to-comoving')
    shiftFactor = dop.shiftFactor
    numberDilation = stage.includeNumberBoost ? dop.shiftFactor : 1
  } else if (stage.kind === 'lapse') {
    shiftFactor = computeLapseShift(stage.sourceLapse, stage.destinationLapse).shiftFactor
  } else if (stage.kind === 'metric') {
    shiftFactor = computeStationaryMetricShift(
      stage.sourceMetric,
      stage.destinationMetric,
      stage.sourceDirection,
      stage.destinationDirection,
    ).shiftFactor
  } else {
    const cosmo = computeCosmologicalShift(stage.sourceScaleFactor, stage.destinationScaleFactor)
    shiftFactor = cosmo.shiftFactor
    numberDilation = (stage.frame ?? 'physical') === 'physical' ? cosmo.physicalNumberFactor : 1
  }

  return {
    index,
    kind: stage.kind,
    label,
    shiftFactor,
    logShift: Math.log(shiftFactor),
    numberDilation,
    energyDilation: shiftFactor * numberDilation,
  }
}

/**
 * Algebraically compose an ordered chain of heterogeneous physical spectral shift stages
 * (`'factor' | 'doppler' | 'lapse' | 'metric' | 'cosmological'`) in logarithmic space to avoid
 * intermediate overflow/underflow.
 */
export function composeShiftChain(stages: readonly SpectralShiftStage[]): ComposedShiftChain {
  if (stages.length === 0) {
    return {
      stages: [],
      totalLogShift: 0,
      totalShiftFactor: 1,
      totalNumberDilation: 1,
      totalEnergyDilation: 1,
    }
  }
  const evaluated: EvaluatedShiftStage[] = []
  let totalLogShift = 0
  let totalLogN = 0
  for (let i = 0; i < stages.length; i++) {
    const ev = evaluateStage(stages[i]!, i)
    evaluated.push(ev)
    totalLogShift += ev.logShift
    totalLogN += Math.log(ev.numberDilation)
  }
  const totalShiftFactor = Math.exp(totalLogShift)
  const totalNumberDilation = Math.exp(totalLogN)
  const totalEnergyDilation = Math.exp(totalLogShift + totalLogN)
  if (!(Number.isFinite(totalShiftFactor) && totalShiftFactor > 0 && Number.isFinite(totalEnergyDilation))) {
    throw new SpectralShiftError('invalid-shift', 'Composed shift chain overflowed or underflowed binary64 range', {
      totalLogShift,
      totalLogN,
    })
  }
  return {
    stages: evaluated,
    totalLogShift,
    totalShiftFactor,
    totalNumberDilation,
    totalEnergyDilation,
  }
}

/**
 * Construct the exact physical inverse of a heterogeneous shift chain by reversing stage order
 * and inverting each physical stage (including exact Doppler aberration of `rayDirection`).
 */
export function invertShiftChain(stages: readonly SpectralShiftStage[]): SpectralShiftStage[] {
  const inverse: SpectralShiftStage[] = []
  for (let i = stages.length - 1; i >= 0; i--) {
    const s = stages[i]!
    const invLabel = s.label ? `inv(${s.label})` : undefined
    if (s.kind === 'factor') {
      const g = s.shiftFactor
      const vn = s.numberDilation ?? 1
      if (!(Number.isFinite(g) && g > 0 && Number.isFinite(vn) && vn > 0)) {
        throw new SpectralShiftError('invalid-shift', 'Cannot invert invalid factor stage', {g, vn})
      }
      inverse.push({kind: 'factor', label: invLabel, shiftFactor: 1 / g, numberDilation: 1 / vn})
    } else if (s.kind === 'doppler') {
      const dir = s.direction ?? 'eulerian-to-comoving'
      const dop = computeDopplerShift(s.velocity, s.rayDirection, dir)
      inverse.push({
        kind: 'doppler',
        label: invLabel,
        velocity: s.velocity,
        direction: dir === 'eulerian-to-comoving' ? 'comoving-to-eulerian' : 'eulerian-to-comoving',
        rayDirection: dop.destinationDirection,
        includeNumberBoost: s.includeNumberBoost,
      })
    } else if (s.kind === 'lapse') {
      inverse.push({
        kind: 'lapse',
        label: invLabel,
        sourceLapse: s.destinationLapse,
        destinationLapse: s.sourceLapse,
      })
    } else if (s.kind === 'metric') {
      inverse.push({
        kind: 'metric',
        label: invLabel,
        sourceMetric: s.destinationMetric,
        destinationMetric: s.sourceMetric,
        sourceDirection: s.destinationDirection ?? s.sourceDirection,
        destinationDirection: s.sourceDirection,
      })
    } else {
      inverse.push({
        kind: 'cosmological',
        label: invLabel,
        sourceScaleFactor: s.destinationScaleFactor,
        destinationScaleFactor: s.sourceScaleFactor,
        frame: s.frame,
      })
    }
  }
  return inverse
}

/**
 * Execute a heterogeneous spectral shift chain in `'composed'` (single conservative remap, zero
 * intermediate numerical diffusion), `'sequential'` (operator-split per stage), or `'compare'` mode
 * (running both and quantifying L1/L2/L∞ splitting diffusion and intermediate window-clipping loss).
 */
export function applyShiftChain(options: ApplyShiftChainOptions): ApplyShiftChainResult {
  const {
    sourceGrid,
    targetGrid = sourceGrid,
    stages,
    mode = 'composed',
    planckConstant = PLANCK_CONSTANT_JS,
  } = options
  const composedChain = composeShiftChain(stages)

  const runComposed = (): RemapSpectralResult =>
    remapSpectralSpectrum({
      sourceGrid,
      targetGrid,
      shiftFactor: composedChain.totalShiftFactor,
      numberDilation: composedChain.totalNumberDilation,
      conserve: options.conserve,
      bandEnergies: options.bandEnergies,
      bandPhotonNumbers: options.bandPhotonNumbers,
      reconstruction: options.reconstruction,
      boundaries: options.boundaries,
      planckConstant,
    })

  const runSequential = (): {result: RemapSpectralResult; stageBudgets: SpectralBudget[]} => {
    if (composedChain.stages.length === 0) {
      const r = runComposed()
      return {result: r, stageBudgets: [r.budget]}
    }
    let curE = options.bandEnergies
    let curN = options.bandPhotonNumbers
    let curGrid = sourceGrid
    const stageBudgets: SpectralBudget[] = []
    let last: RemapSpectralResult | null = null

    let escLowN = 0
    let escLowE = 0
    let escHighN = 0
    let escHighE = 0
    let inLowN = 0
    let inLowE = 0
    let inHighN = 0
    let inHighE = 0
    let clampLowN = 0
    let clampLowE = 0
    let clampHighN = 0
    let clampHighE = 0

    for (let k = 0; k < composedChain.stages.length; k++) {
      const st = composedChain.stages[k]!
      const dst = k === composedChain.stages.length - 1 ? targetGrid : sourceGrid
      const res = remapSpectralSpectrum({
        sourceGrid: curGrid,
        targetGrid: dst,
        shiftFactor: st.shiftFactor,
        numberDilation: st.numberDilation,
        conserve: k === 0 ? options.conserve : last!.conserve,
        bandEnergies: curE,
        bandPhotonNumbers: curN,
        reconstruction: options.reconstruction,
        boundaries: options.boundaries,
        planckConstant,
      })
      stageBudgets.push(res.budget)
      escLowN = escLowN * st.numberDilation + res.budget.lowEdge.escapedNumber
      escLowE = escLowE * st.energyDilation + res.budget.lowEdge.escapedEnergy
      escHighN = escHighN * st.numberDilation + res.budget.highEdge.escapedNumber
      escHighE = escHighE * st.energyDilation + res.budget.highEdge.escapedEnergy
      inLowN = inLowN * st.numberDilation + res.budget.lowEdge.inflowNumber
      inLowE = inLowE * st.energyDilation + res.budget.lowEdge.inflowEnergy
      inHighN = inHighN * st.numberDilation + res.budget.highEdge.inflowNumber
      inHighE = inHighE * st.energyDilation + res.budget.highEdge.inflowEnergy
      clampLowN = clampLowN * st.numberDilation + res.budget.lowEdge.clampedNumber
      clampLowE = clampLowE * st.energyDilation + res.budget.lowEdge.clampedEnergy
      clampHighN = clampHighN * st.numberDilation + res.budget.highEdge.clampedNumber
      clampHighE = clampHighE * st.energyDilation + res.budget.highEdge.clampedEnergy
      last = res
      curE = res.bandEnergies
      curN = res.bandPhotonNumbers
      curGrid = res.grid
    }

    const finalRes = last!
    const globalBudget =
      stageBudgets.length === 1
        ? finalRes.budget
        : computeSpectralBudget({
            shiftFactor: composedChain.totalShiftFactor,
            numberDilation: composedChain.totalNumberDilation,
            before: stageBudgets[0]!.before,
            after: finalRes.budget.after,
            lowEdge: {
              escapedNumber: escLowN,
              escapedEnergy: escLowE,
              inflowNumber: inLowN,
              inflowEnergy: inLowE,
              clampedNumber: clampLowN,
              clampedEnergy: clampLowE,
            },
            highEdge: {
              escapedNumber: escHighN,
              escapedEnergy: escHighE,
              inflowNumber: inHighN,
              inflowEnergy: inHighE,
              clampedNumber: clampHighN,
              clampedEnergy: clampHighE,
            },
          })

    return {result: {...finalRes, budget: globalBudget}, stageBudgets}
  }

  if (mode === 'composed') {
    return {composedChain, mode, result: runComposed()}
  }
  if (mode === 'sequential') {
    const {result, stageBudgets} = runSequential()
    return {composedChain, mode, result, sequentialResult: result, stageBudgets}
  }

  const composedResult = runComposed()
  const {result: sequentialResult, stageBudgets} = runSequential()
  let l1 = 0
  let l2Sq = 0
  let lInf = 0
  let refL1 = 0
  for (let i = 0; i < targetGrid.count; i++) {
    const a = composedResult.bandEnergies[i]!
    const b = sequentialResult.bandEnergies[i]!
    const diff = Math.abs(a - b)
    l1 += diff
    l2Sq += diff * diff
    if (diff > lInf) lInf = diff
    refL1 += a
  }
  const compEscE = composedResult.budget.lowEdge.escapedEnergy + composedResult.budget.highEdge.escapedEnergy
  const seqEscE = sequentialResult.budget.lowEdge.escapedEnergy + sequentialResult.budget.highEdge.escapedEnergy
  const compEscN = composedResult.budget.lowEdge.escapedNumber + composedResult.budget.highEdge.escapedNumber
  const seqEscN = sequentialResult.budget.lowEdge.escapedNumber + sequentialResult.budget.highEdge.escapedNumber
  const splittingComparison: ChainSplittingComparison = {
    energyL1Difference: l1,
    energyL2Difference: Math.sqrt(l2Sq),
    energyLinfDifference: lInf,
    relativeEnergyL1Difference: l1 / Math.max(refL1, 1e-300),
    extraEscapedEnergy: seqEscE - compEscE,
    extraEscapedNumber: seqEscN - compEscN,
  }
  return {
    composedChain,
    mode,
    result: composedResult,
    sequentialResult,
    stageBudgets,
    splittingComparison,
  }
}

// ---------------------------------------------------------------------------
// Capability 10: Strang-Split Continuous Frequency-Drift & Thermal Relaxation
// ---------------------------------------------------------------------------

/** 3-point Gauss–Legendre integral of f(t) on [tA, tB] (5th-order accurate). */
function integrateRate(rate: number | ((time: number) => number), tA: number, tB: number): number {
  const dt = tB - tA
  if (dt === 0) return 0
  if (typeof rate === 'number') {
    if (!Number.isFinite(rate)) throw new SpectralShiftError('invalid-input', 'Drift/dilation rate must be finite', {rate})
    return rate * dt
  }
  const mid = 0.5 * (tA + tB)
  const half = 0.5 * dt
  const r = Math.sqrt(3 / 5)
  const v0 = rate(mid - r * half)
  const v1 = rate(mid)
  const v2 = rate(mid + r * half)
  if (!Number.isFinite(v0 + v1 + v2)) {
    throw new SpectralShiftError('invalid-input', 'Time-dependent drift/dilation rate returned non-finite value')
  }
  return half * ((5 / 9) * v0 + (8 / 9) * v1 + (5 / 9) * v2)
}

/**
 * Evolve a multigroup radiation spectrum under a continuous log-frequency drift rate du/dt = d(ln ν)/dt
 * optionally coupled to per-band thermal emission and absorption via `RadiationBand` (`radiationBands.ts`).
 *
 * Uses CFL-unrestricted semi-Lagrangian conservative finite-volume remap in log-frequency space coupled with
 * exact exponential source integration per band via 2nd-order Strang splitting (default) or 1st-order Lie splitting.
 */
export function evolveSpectralDrift(options: SpectralDriftOptions): SpectralDriftResult {
  const {
    grid,
    duration,
    steps,
    driftRate,
    numberDilationRate = 0,
    bands,
    matterDensity,
    matterTemperatureK,
    splitting = 'strang',
    reconstruction = 'plm-mc',
    boundaries,
    planckConstant = PLANCK_CONSTANT_JS,
  } = options

  if (!(Number.isFinite(duration) && duration >= 0)) {
    throw new SpectralShiftError('invalid-input', 'Evolution duration must be finite and non-negative', {duration})
  }
  if (!(Number.isSafeInteger(steps) && steps >= 1)) {
    throw new SpectralShiftError('invalid-input', 'Evolution steps must be a positive integer', {steps})
  }

  let curE = validateNonNegativeArray(options.initialEnergies, grid.count, 'initialEnergies')
  if (bands) {
    if (bands.length !== grid.count) {
      throw new SpectralShiftError('invalid-input', 'bands length must match grid.count', {
        expected: grid.count,
        got: bands.length,
      })
    }
    for (let i = 0; i < grid.count; i++) {
      const b = bands[i]!
      const lo = grid.edgesHz[i]!
      const hi = grid.edgesHz[i + 1]!
      if (Math.abs(b.lowerHz - lo) > 1e-12 * lo || Math.abs(b.upperHz - hi) > 1e-12 * hi) {
        throw new SpectralShiftError('invalid-grid', 'RadiationBand edges must match SpectralGrid edges', {
          index: i,
          bandLow: b.lowerHz,
          gridLow: lo,
          bandHigh: b.upperHz,
          gridHigh: hi,
        })
      }
    }
    if (!(matterDensity !== undefined && Number.isFinite(matterDensity) && matterDensity >= 0)) {
      throw new SpectralShiftError('invalid-input', 'matterDensity must be finite and non-negative when bands are supplied')
    }
    if (matterTemperatureK === undefined) {
      throw new SpectralShiftError('invalid-input', 'matterTemperatureK is required when bands are supplied')
    }
  }

  // Initial photon numbers from exact energy reconstruction
  const initRec = reconstructSpectralProfile(
    grid,
    Float64Array.from(curE, (e, i) => e / grid.logWidths[i]!),
    reconstruction,
  )
  let curN: Float64Array = new Float64Array(grid.count)
  let initialEnergy = 0
  let initialNumber = 0
  for (let i = 0; i < grid.count; i++) {
    initialEnergy += curE[i]!
    const n =
      integrateExpPoly(grid.edgesHz[i]!, grid.logWidths[i]!, 0, 1, initRec.c0[i]!, initRec.c1[i]!, initRec.c2[i]!, -1) /
      planckConstant
    curN[i] = n
    initialNumber += n
  }

  let totalLogShift = 0
  let shiftWorkEnergy = 0
  let dilationEnergy = 0
  let sourceEnergyAdded = 0
  let sourceNumberAdded = 0
  let escapedLowEnergy = 0
  let escapedHighEnergy = 0
  let inflowLowEnergy = 0
  let inflowHighEnergy = 0
  let escapedLowNumber = 0
  let escapedHighNumber = 0
  let inflowLowNumber = 0
  let inflowHighNumber = 0

  const applyDriftSubstep = (tA: number, tB: number): void => {
    const du = integrateRate(driftRate, tA, tB)
    const dv = integrateRate(numberDilationRate, tA, tB)
    totalLogShift += du
    const g = Math.exp(du)
    const vN = Math.exp(dv)
    if (du === 0 && dv === 0) return
    const res = remapSpectralSpectrum({
      sourceGrid: grid,
      shiftFactor: g,
      numberDilation: vN,
      conserve: 'energy',
      bandEnergies: curE,
      reconstruction,
      boundaries,
      planckConstant,
    })
    curE = res.bandEnergies
    curN = res.bandPhotonNumbers
    shiftWorkEnergy += res.budget.shiftWorkEnergy
    dilationEnergy += res.budget.dilationEnergy
    escapedLowEnergy += res.budget.lowEdge.escapedEnergy
    escapedHighEnergy += res.budget.highEdge.escapedEnergy
    inflowLowEnergy += res.budget.lowEdge.inflowEnergy
    inflowHighEnergy += res.budget.highEdge.inflowEnergy
    escapedLowNumber += res.budget.lowEdge.escapedNumber
    escapedHighNumber += res.budget.highEdge.escapedNumber
    inflowLowNumber += res.budget.lowEdge.inflowNumber
    inflowHighNumber += res.budget.highEdge.inflowNumber
  }

  const applySourceSubstep = (tMid: number, dt: number): void => {
    if (!bands || dt === 0) return
    const T = typeof matterTemperatureK === 'function' ? matterTemperatureK(tMid) : matterTemperatureK!
    if (!(Number.isFinite(T) && T > 0)) {
      throw new SpectralShiftError('invalid-input', 'matterTemperatureK must be finite and positive', {T})
    }
    const rho = matterDensity!
    const nextE = new Float64Array(grid.count)
    const nextN = new Float64Array(grid.count)
    for (let i = 0; i < grid.count; i++) {
      const band = bands[i]!
      const op = band.thermal.opacity(rho, T)
      const kappaA = op.kappaA
      const extra = op.extraEmissivity ?? 0
      if (!(Number.isFinite(kappaA) && kappaA >= 0 && Number.isFinite(extra) && extra >= 0)) {
        throw new SpectralShiftError('invalid-state', 'Band opacity kappaA and extraEmissivity must be finite and non-negative', {
          index: i,
          kappaA,
          extra,
        })
      }
      const eqEnergy =
        band.thermal.radiationConstant === 0
          ? 0
          : band.thermal.radiationConstant * T ** 4 * planckBandFraction(band.lowerHz, band.upperHz, T)
      const eOld = curE[i]!
      let eNew: number
      if (kappaA === 0) {
        eNew = eOld + extra * dt
      } else {
        const tau = kappaA * dt
        const phi = tau < 1e-4 ? 1 - 0.5 * tau + (tau * tau) / 6 - (tau * tau * tau) / 24 : -Math.expm1(-tau) / tau
        eNew = eOld + dt * phi * (kappaA * (eqEnergy - eOld) + extra)
      }
      const dE = eNew - eOld
      const dN = dE / (planckConstant * grid.logMeanHz[i]!)
      nextE[i] = Math.max(0, eNew)
      nextN[i] = Math.max(0, curN[i]! + dN)
      sourceEnergyAdded += nextE[i]! - eOld
      sourceNumberAdded += nextN[i]! - curN[i]!
    }
    curE = nextE
    curN = nextN
  }

  const dt = duration / steps
  if (dt > 0) {
    if (splitting === 'strang') {
      // Exact Strang splitting with merged adjacent half-drifts (N + 1 remaps instead of 2N):
      // D(dt/2) · S(dt) · [D(dt) · S(dt)]^{N-1} · D(dt/2).
      applyDriftSubstep(0, 0.5 * dt)
      for (let k = 0; k < steps; k++) {
        const tMid = (k + 0.5) * dt
        applySourceSubstep(tMid, dt)
        if (k < steps - 1) applyDriftSubstep(tMid, tMid + dt)
      }
      applyDriftSubstep(duration - 0.5 * dt, duration)
    } else {
      for (let k = 0; k < steps; k++) {
        const t0 = k * dt
        const tMid = t0 + 0.5 * dt
        const t1 = (k + 1) * dt
        applyDriftSubstep(t0, t1)
        applySourceSubstep(tMid, dt)
      }
    }
  }

  let finalEnergy = 0
  let finalNumber = 0
  for (let i = 0; i < grid.count; i++) {
    finalEnergy += curE[i]!
    finalNumber += curN[i]!
  }

  const accountedEnergy = finalEnergy + escapedLowEnergy + escapedHighEnergy - inflowLowEnergy - inflowHighEnergy
  const expectedEnergy = initialEnergy + shiftWorkEnergy + dilationEnergy + sourceEnergyAdded
  const energyResidual = accountedEnergy - expectedEnergy
  const energyScale = Math.max(Math.abs(expectedEnergy), Math.abs(finalEnergy), Math.abs(initialEnergy), 1e-300)

  return {
    grid,
    splitting,
    steps,
    elapsed: duration,
    totalLogShift,
    totalShiftFactor: Math.exp(totalLogShift),
    bandEnergies: curE,
    bandPhotonNumbers: curN,
    initialEnergy,
    finalEnergy,
    initialNumber,
    finalNumber,
    shiftWorkEnergy,
    dilationEnergy,
    sourceEnergyAdded,
    sourceNumberAdded,
    escapedLowEnergy,
    escapedHighEnergy,
    inflowLowEnergy,
    inflowHighEnergy,
    escapedLowNumber,
    escapedHighNumber,
    inflowLowNumber,
    inflowHighNumber,
    energyResidual,
    relativeEnergyResidual: Math.abs(energyResidual) / energyScale,
  }
}
