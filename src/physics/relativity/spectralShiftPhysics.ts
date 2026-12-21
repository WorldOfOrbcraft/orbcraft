// Physical relativistic spectral shift drivers:
//   • Capability 3: Relativistic Doppler Shift & Levermore M1 Angular Broadening
//   • Capability 4: Gravitational Lapse & Stationary-Metric (Kerr-Schild) Redshift
//   • Capability 5: Cosmological FLRW Spectral Evolution (physical & comoving frames)

import {isValidKerrFluidMetricSample, type KerrFluidMetricSample} from './kerrFluidMetric'
import {kerrRadiationFrame} from './kerrRadiationFrame'
import {m1PressureTensor, m1RadiationRestVelocity} from './radM1Closure'
import type {RadM1Velocity} from './radM1Types'
import {PLANCK_CONSTANT_JS} from './transfer'
import {computeSpectralBudget, computeSpectralMoments, remapSpectralSpectrum} from './spectralShiftRemap'
import {
  SpectralShiftError,
  type CosmologicalEvolutionOptions,
  type CosmologicalEvolutionResult,
  type CosmologicalShiftResult,
  type DopplerRemapOptions,
  type DopplerRemapResult,
  type DopplerShiftResult,
  type GravitationalRemapOptions,
  type GravitationalRemapResult,
  type GravitationalShiftResult,
  type SpectralBudget,
  type SpectralDirection,
  type SpectralWindowEdgeFlux,
} from './spectralShiftTypes'

// ---------------------------------------------------------------------------
// Shared geometry & quadrature helpers
// ---------------------------------------------------------------------------

function normalizeDirection(d: SpectralDirection, label = 'direction'): SpectralDirection {
  const norm = Math.hypot(d.nx, d.ny, d.nz)
  if (!(Number.isFinite(norm) && norm > 0)) {
    throw new SpectralShiftError('invalid-input', `${label} must be a finite non-zero 3-vector`, {
      nx: d.nx,
      ny: d.ny,
      nz: d.nz,
    })
  }
  return {nx: d.nx / norm, ny: d.ny / norm, nz: d.nz / norm}
}

function validateVelocity(v: RadM1Velocity, label = 'velocity'): {vx: number; vy: number; vz: number; speed: number; lorentz: number} {
  const speed = Math.hypot(v.vx, v.vy, v.vz)
  if (!(Number.isFinite(speed) && speed < 1)) {
    throw new SpectralShiftError('invalid-input', `${label} must be finite and strictly subluminal (|v| < 1)`, {speed})
  }
  const lorentz = speed === 0 ? 1 : 1 / Math.sqrt((1 - speed) * (1 + speed))
  return {vx: v.vx, vy: v.vy, vz: v.vz, speed, lorentz}
}

/** Cancellation-free evaluation of 1 − u · n̂ for subluminal |u| < 1 and unit n̂. */
function oneMinusDot(ux: number, uy: number, uz: number, speed: number, lorentz: number, n: SpectralDirection): number {
  if (speed === 0) return 1
  const invS = 1 / speed
  const hx = ux * invS
  const hy = uy * invS
  const hz = uz * invS
  const cosTheta = Math.max(-1, Math.min(1, hx * n.nx + hy * n.ny + hz * n.nz))
  // Use 1 − cos θ = |û − n̂|² / 2 when cos θ > 0 to avoid catastrophic cancellation at small θ.
  const oneMinusCos =
    cosTheta > 0
      ? 0.5 * ((hx - n.nx) ** 2 + (hy - n.ny) ** 2 + (hz - n.nz) ** 2)
      : 1 - cosTheta
  return 1 / (lorentz * lorentz * (1 + speed)) + speed * oneMinusCos
}

/** Gauss–Legendre nodes & weights on [−1, 1] via Newton iteration on P_n(x). */
function gaussLegendreNodesWeights(count: number): {nodes: Float64Array; weights: Float64Array} {
  if (!(Number.isSafeInteger(count) && count >= 1)) {
    throw new SpectralShiftError('invalid-input', 'Quadrature node count must be a positive integer', {count})
  }
  const nodes = new Float64Array(count)
  const weights = new Float64Array(count)
  const half = (count + 1) >> 1
  for (let i = 0; i < half; i++) {
    let x = Math.cos((Math.PI * (i + 0.75)) / (count + 0.5))
    let dp = 0
    for (let iter = 0; iter < 30; iter++) {
      let p0 = 1
      let p1 = x
      for (let k = 2; k <= count; k++) {
        const pk = ((2 * k - 1) * x * p1 - (k - 1) * p0) / k
        p0 = p1
        p1 = pk
      }
      dp = (count * (x * p1 - p0)) / (x * x - 1)
      const dx = p1 / dp
      x -= dx
      if (Math.abs(dx) <= 1e-15) break
    }
    const w = 2 / ((1 - x * x) * dp * dp)
    nodes[i] = -x
    nodes[count - 1 - i] = x
    weights[i] = w
    weights[count - 1 - i] = w
  }
  return {nodes, weights}
}

/** Build an orthonormal right-handed basis (e1, e2, e3) with e3 aligned along unit vector `axis`. */
function orthonormalBasisFromAxis(axis: SpectralDirection): [SpectralDirection, SpectralDirection, SpectralDirection] {
  const e3 = axis
  const ref: SpectralDirection =
    Math.abs(e3.nx) < 0.9 ? {nx: 1, ny: 0, nz: 0} : {nx: 0, ny: 1, nz: 0}
  // e1 = normalize(ref × e3)
  const e1 = normalizeDirection({
    nx: ref.ny * e3.nz - ref.nz * e3.ny,
    ny: ref.nz * e3.nx - ref.nx * e3.nz,
    nz: ref.nx * e3.ny - ref.ny * e3.nx,
  })
  // e2 = e3 × e1
  const e2: SpectralDirection = {
    nx: e3.ny * e1.nz - e3.nz * e1.ny,
    ny: e3.nz * e1.nx - e3.nx * e1.nz,
    nz: e3.nx * e1.ny - e3.ny * e1.nx,
  }
  return [e1, e2, e3]
}

// ---------------------------------------------------------------------------
// Capability 3: Relativistic Doppler Shift & M1 Angular Broadening
// ---------------------------------------------------------------------------

/**
 * Compute exact cancellation-free relativistic Doppler frequency shift and light aberration for a
 * directed photon ray between the Eulerian frame and a fluid frame moving at orthonormal 3-velocity `velocity`.
 *
 * - `'eulerian-to-comoving'` (default): source ray direction `rayDirection` is in the Eulerian frame;
 *   returns g = ν_comoving / ν_Eulerian = W (1 − v · n̂).
 * - `'comoving-to-eulerian'`: source ray direction `rayDirection` is in the comoving fluid frame;
 *   returns g = ν_Eulerian / ν_comoving = W (1 + v · n̂').
 */
export function computeDopplerShift(
  velocity: RadM1Velocity,
  rayDirection: SpectralDirection,
  direction: 'eulerian-to-comoving' | 'comoving-to-eulerian' = 'eulerian-to-comoving',
): DopplerShiftResult {
  const v = validateVelocity(velocity)
  const n = normalizeDirection(rayDirection, 'rayDirection')
  // Boost vector of destination frame relative to source frame: +v for E→C, −v for C→E.
  const sign = direction === 'eulerian-to-comoving' ? 1 : -1
  const ux = sign * v.vx
  const uy = sign * v.vy
  const uz = sign * v.vz
  const om = oneMinusDot(ux, uy, uz, v.speed, v.lorentz, n)
  const shiftFactor = v.lorentz * om
  const uDotN = ux * n.nx + uy * n.ny + uz * n.nz
  const cosAngle = v.speed > 0 ? Math.max(-1, Math.min(1, uDotN / v.speed)) : 0
  // Exact Lorentz boost of null 4-vector (1, n̂) into destination frame moving at +u:
  // Near alignment, evaluate γ(cos θ − β) along the boost axis using
  // 1 − cos θ = |n − û|²/2. Subtracting two O(γ) terms loses the ray.
  const hx = v.speed ? ux / v.speed : 0
  const hy = v.speed ? uy / v.speed : 0
  const hz = v.speed ? uz / v.speed : 0
  const gap = 0.5 * ((n.nx - hx) ** 2 + (n.ny - hy) ** 2 + (n.nz - hz) ** 2)
  const parallel = v.lorentz * ((1 - v.speed) - gap)
  const destinationDirection = normalizeDirection({
    nx: (n.nx - hx) + (gap + parallel) * hx,
    ny: (n.ny - hy) + (gap + parallel) * hy,
    nz: (n.nz - hz) + (gap + parallel) * hz,
  })
  return {
    shiftFactor,
    speed: v.speed,
    lorentz: v.lorentz,
    cosAngle,
    destinationDirection,
  }
}

/**
 * Compute the exact relative Doppler shift g = ν_obs / ν_emit for a photon whose propagation direction
 * in the common Eulerian/lab frame is `labRayDirection`, between an emitter moving at `emitterVelocity`
 * and an observer moving at `observerVelocity` (both orthonormal subluminal 3-velocities in the lab frame):
 *   g = [W_obs (1 − v_obs · n̂_lab)] / [W_emit (1 − v_emit · n̂_lab)].
 */
export function computeRelativeDopplerShift(
  emitterVelocity: RadM1Velocity,
  observerVelocity: RadM1Velocity,
  labRayDirection: SpectralDirection,
): number {
  const emit = computeDopplerShift(emitterVelocity, labRayDirection, 'eulerian-to-comoving')
  const obs = computeDopplerShift(observerVelocity, labRayDirection, 'eulerian-to-comoving')
  return obs.shiftFactor / emit.shiftFactor
}

/**
 * Remap a multigroup radiation spectrum across a relativistic Lorentz boost.
 *
 * Supports three angular models:
 * - `'beam'`: single directed photon beam along `rayDirection` with exact shift g = [W(1 − u · n̂)].
 * - `'m1-angle-averaged'`: exact Gauss–Legendre angular quadrature over the Levermore M1 isotropic
 *   radiation rest frame, capturing physical relativistic Doppler line broadening while exactly matching
 *   the covariant photon-number boost N'/N = W (1 − u · β_R) and energy boost E'/E = W²(1 − 2 u·f + u_a u_b P̃^{ab}).
 * - `'m1-mean'`: single effective mean frequency shift g_eff = (E'/E) / (N'/N) with number boost N'/N.
 */
export function remapDopplerSpectrum(options: DopplerRemapOptions): DopplerRemapResult {
  const {
    sourceGrid,
    targetGrid = sourceGrid,
    velocity,
    direction = 'eulerian-to-comoving',
    angularModel = options.rayDirection ? 'beam' : 'm1-angle-averaged',
    polarNodes = 24,
    azimuthalNodes = 12,
    planckConstant = PLANCK_CONSTANT_JS,
  } = options

  const v = validateVelocity(velocity)
  const sign = direction === 'eulerian-to-comoving' ? 1 : -1
  const ux = sign * v.vx
  const uy = sign * v.vy
  const uz = sign * v.vz

  if (angularModel === 'beam') {
    if (!options.rayDirection) {
      throw new SpectralShiftError('invalid-input', "angularModel: 'beam' requires rayDirection")
    }
    const dop = computeDopplerShift(velocity, options.rayDirection, direction)
    const numberBoost = dop.shiftFactor
    const energyBoost = dop.shiftFactor * dop.shiftFactor
    const res = remapSpectralSpectrum({
      sourceGrid,
      targetGrid,
      shiftFactor: dop.shiftFactor,
      numberDilation: numberBoost,
      conserve: options.conserve,
      bandEnergies: options.bandEnergies,
      bandPhotonNumbers: options.bandPhotonNumbers,
      reconstruction: options.reconstruction,
      boundaries: options.boundaries,
      planckConstant,
    })
    return {
      ...res,
      lorentz: v.lorentz,
      speed: v.speed,
      minShiftFactor: dop.shiftFactor,
      maxShiftFactor: dop.shiftFactor,
      numberBoost,
      energyBoost,
    }
  }

  // Validate reduced flux f = F / E in source frame (|f| < 1 for finite Levermore rest frame).
  const rf = options.reducedFlux ?? {fx: 0, fy: 0, fz: 0}
  const fMag = Math.hypot(rf.fx, rf.fy, rf.fz)
  if (!(Number.isFinite(fMag) && fMag < 1)) {
    throw new SpectralShiftError(
      'non-realizable',
      'M1 angular Doppler models require a finite reducedFlux with |f| < 1 (use angularModel: "beam" for |f| = 1)',
      {fMag},
    )
  }

  const unitMoments = {E: 1, fx: rf.fx, fy: rf.fy, fz: rf.fz}
  const rest = m1RadiationRestVelocity(unitMoments)
  const P = m1PressureTensor(unitMoments, 'levermore')
  const numberBoost = v.lorentz * (1 - (ux * rest.bx + uy * rest.by + uz * rest.bz))
  const uPu =
    ux * (P.pxx * ux + P.pxy * uy + P.pxz * uz) +
    uy * (P.pxy * ux + P.pyy * uy + P.pyz * uz) +
    uz * (P.pxz * ux + P.pyz * uy + P.pzz * uz)
  const energyBoost = v.lorentz * v.lorentz * (1 - 2 * (ux * rf.fx + uy * rf.fy + uz * rf.fz) + uPu)
  const meanShift = energyBoost / numberBoost

  if (angularModel === 'm1-mean' || v.speed === 0) {
    const res = remapSpectralSpectrum({
      sourceGrid,
      targetGrid,
      shiftFactor: meanShift,
      numberDilation: numberBoost,
      conserve: options.conserve,
      bandEnergies: options.bandEnergies,
      bandPhotonNumbers: options.bandPhotonNumbers,
      reconstruction: options.reconstruction,
      boundaries: options.boundaries,
      planckConstant,
    })
    return {
      ...res,
      lorentz: v.lorentz,
      speed: v.speed,
      minShiftFactor: meanShift,
      maxShiftFactor: meanShift,
      numberBoost,
      energyBoost,
    }
  }

  // Exact Gauss–Legendre angular quadrature over the Levermore M1 isotropic radiation rest frame S_R.
  const {nodes: muNodes, weights: muWeights} = gaussLegendreNodesWeights(polarNodes)
  const nDst = targetGrid.count
  const accE = new Float64Array(nDst)
  const accN = new Float64Array(nDst)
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

  let minShift = Infinity
  let maxShift = 0
  let beforeSummary = null as ReturnType<typeof computeSpectralMoments> | null
  let resolvedConserve = options.conserve ?? 'energy'
  let resolvedRec = options.reconstruction ?? 'plm-mc'

  // Build list of (g_q, weightNumber, weightEnergy) quadrature rays.
  const rays: Array<{g: number; wN: number; wE: number}> = []
  if (rest.speed === 0) {
    // Isotropic in source frame S: exact 1D polar quadrature along û.
    for (let q = 0; q < polarNodes; q++) {
      const mu = muNodes[q]!
      const w = 0.5 * muWeights[q]!
      const om = 1 / (v.lorentz * v.lorentz * (1 + v.speed)) + v.speed * (1 - mu)
      const g = v.lorentz * om
      rays.push({g, wN: w * g, wE: w * g}) // note: remapSpectralSpectrum multiplies E by one factor of g
    }
  } else {
    // Anisotropic Levermore M1: uniform rays (μ_R, φ_R) in S_R mapped to S via exact aberration.
    const betaAxis = normalizeDirection({nx: rest.bx, ny: rest.by, nz: rest.bz})
    const [e1, e2, e3] = orthonormalBasisFromAxis(betaAxis)
    const uDotE1 = ux * e1.nx + uy * e1.ny + uz * e1.nz
    const uDotE2 = ux * e2.nx + uy * e2.ny + uz * e2.nz
    const uDotE3 = ux * e3.nx + uy * e3.ny + uz * e3.nz
    const uPerp = Math.hypot(uDotE1, uDotE2)
    // If u is collinear with β_R, azimuth drops out completely!
    const nPhi = uPerp < 1e-14 ? 1 : azimuthalNodes
    if (!(Number.isSafeInteger(nPhi) && nPhi >= 1)) {
      throw new SpectralShiftError('invalid-input', 'azimuthalNodes must be a positive integer', {azimuthalNodes})
    }
    const restEnergyNorm = (4 * rest.lorentz * rest.lorentz - 1) / 3
    let sumWN = 0
    let sumWE = 0
    for (let iq = 0; iq < polarNodes; iq++) {
      const muR = muNodes[iq]!
      const sinR = Math.sqrt(Math.max(0, 1 - muR * muR))
      const wMu = 0.5 * muWeights[iq]!
      // Shift from S_R to S: g_{R→S} = γ_R (1 + β_R μ_R)
      const gRS = rest.lorentz * (1 / (rest.lorentz * rest.lorentz * (1 + rest.speed)) + rest.speed * (1 + muR))
      const muS = (muR + rest.speed) / (1 + rest.speed * muR)
      const sinS = sinR / gRS
      const wNBase = (gRS / rest.lorentz) * wMu
      const wEBase = ((gRS * gRS) / restEnergyNorm) * wMu
      for (let ip = 0; ip < nPhi; ip++) {
        // Symmetric on [0, π] around the (e3, u) plane
        const phi = nPhi === 1 ? 0 : (Math.PI * (ip + 0.5)) / nPhi
        const uDotN = uDotE3 * muS + uPerp * sinS * Math.cos(phi)
        const cosUN = Math.max(-1, Math.min(1, uDotN / v.speed))
        const g = v.lorentz * (1 / (v.lorentz * v.lorentz * (1 + v.speed)) + v.speed * (1 - cosUN))
        const wPhi = 1 / nPhi
        const wN = wNBase * wPhi * g
        const wE = wEBase * wPhi * g
        sumWN += wN
        sumWE += wE * g
        rays.push({g, wN, wE})
      }
    }
    // Normalize tiny finite-azimuthal-quadrature drift (< 1e-13 for 24×12) to exact covariant B_N, B_E.
    const corrN = numberBoost / sumWN
    const corrE = energyBoost / sumWE
    for (const r of rays) {
      r.wN *= corrN
      r.wE *= corrE
    }
  }

  for (const ray of rays) {
    if (ray.g < minShift) minShift = ray.g
    if (ray.g > maxShift) maxShift = ray.g
    const sub = remapSpectralSpectrum({
      sourceGrid,
      targetGrid,
      shiftFactor: ray.g,
      numberDilation: 1,
      conserve: options.conserve,
      bandEnergies: options.bandEnergies,
      bandPhotonNumbers: options.bandPhotonNumbers,
      reconstruction: options.reconstruction,
      boundaries: options.boundaries,
      planckConstant,
    })
    if (!beforeSummary) {
      beforeSummary = sub.budget.before
      resolvedConserve = sub.conserve
      resolvedRec = sub.reconstruction
    }
    for (let j = 0; j < nDst; j++) {
      accN[j] = accN[j]! + ray.wN * sub.bandPhotonNumbers[j]!
      accE[j] = accE[j]! + ray.wE * sub.bandEnergies[j]!
    }
    escLowN += ray.wN * sub.budget.lowEdge.escapedNumber
    escLowE += ray.wE * sub.budget.lowEdge.escapedEnergy
    escHighN += ray.wN * sub.budget.highEdge.escapedNumber
    escHighE += ray.wE * sub.budget.highEdge.escapedEnergy
    inLowN += ray.wN * sub.budget.lowEdge.inflowNumber
    inLowE += ray.wE * sub.budget.lowEdge.inflowEnergy
    inHighN += ray.wN * sub.budget.highEdge.inflowNumber
    inHighE += ray.wE * sub.budget.highEdge.inflowEnergy
    clampLowN += ray.wN * sub.budget.lowEdge.clampedNumber
    clampLowE += ray.wE * sub.budget.lowEdge.clampedEnergy
    clampHighN += ray.wN * sub.budget.highEdge.clampedNumber
    clampHighE += ray.wE * sub.budget.highEdge.clampedEnergy
  }

  const after = computeSpectralMoments(accE, accN, planckConstant)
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
    shiftFactor: meanShift,
    numberDilation: numberBoost,
    before: beforeSummary!,
    after,
    lowEdge,
    highEdge,
  })

  return {
    grid: targetGrid,
    conserve: resolvedConserve,
    reconstruction: resolvedRec,
    bandEnergies: accE,
    bandPhotonNumbers: accN,
    budget,
    lorentz: v.lorentz,
    speed: v.speed,
    minShiftFactor: minShift,
    maxShiftFactor: maxShift,
    numberBoost,
    energyBoost,
  }
}

// ---------------------------------------------------------------------------
// Capability 4: Gravitational Lapse & Stationary-Metric Redshift
// ---------------------------------------------------------------------------

/**
 * Compute exact gravitational frequency shift between two static/zero-shift Eulerian observers
 * at ADM lapses `sourceLapse` (α_src) and `destinationLapse` (α_dst):
 *   g = ν_dst / ν_src = α_src / α_dst.
 * For Schwarzschild static observers, α = √(1 − 2M/r), reproducing g = √((1 − 2M/r_src)/(1 − 2M/r_dst)).
 */
export function computeLapseShift(sourceLapse: number, destinationLapse: number): GravitationalShiftResult {
  if (!(Number.isFinite(sourceLapse) && sourceLapse > 0 && Number.isFinite(destinationLapse) && destinationLapse > 0)) {
    throw new SpectralShiftError('invalid-metric', 'Lapse values α_src and α_dst must be finite and strictly positive', {
      sourceLapse,
      destinationLapse,
    })
  }
  const shiftFactor = sourceLapse / destinationLapse
  return {
    shiftFactor,
    sourceLapse,
    destinationLapse,
    sourceKillingFactor: sourceLapse,
    destinationKillingFactor: destinationLapse,
    gravitationalRedshift: 1 / shiftFactor - 1,
  }
}

/**
 * Compute differential gravitational frequency shift across a coordinate displacement Δx using
 * local ADM lapse α and spatial gradient dAlpha = (∂₁α, ∂₂α, ∂₃α):
 *   g = exp(−Δx · ∇(ln α)) = exp(−(Δx · ∂α) / α).
 */
export function computeDifferentialLapseShift(
  lapse: number,
  dAlpha: readonly [number, number, number] | Float64Array,
  displacement: readonly [number, number, number],
): GravitationalShiftResult {
  if (!(Number.isFinite(lapse) && lapse > 0)) {
    throw new SpectralShiftError('invalid-metric', 'Lapse must be finite and positive', {lapse})
  }
  if (dAlpha.length < 3) {
    throw new SpectralShiftError('invalid-input', 'dAlpha must contain 3 spatial partial derivatives')
  }
  const dot =
    dAlpha[0]! * displacement[0]! + dAlpha[1]! * displacement[1]! + dAlpha[2]! * displacement[2]!
  if (!Number.isFinite(dot)) {
    throw new SpectralShiftError('invalid-input', 'dAlpha and displacement must be finite')
  }
  const dLnAlpha = dot / lapse
  const shiftFactor = Math.exp(-dLnAlpha)
  const destinationLapse = lapse * Math.exp(dLnAlpha)
  return {
    shiftFactor,
    sourceLapse: lapse,
    destinationLapse,
    sourceKillingFactor: lapse,
    destinationKillingFactor: destinationLapse,
    gravitationalRedshift: 1 / shiftFactor - 1,
  }
}

/**
 * Compute exact gravitational + frame-dragging frequency shift in a general stationary 3+1 spacetime
 * (`KerrFluidMetricSample`) between two Eulerian normal observers conserving the Killing energy
 * E_∞ = −k_t = ν_Eul (α − β̂ · n̂), where β̂ = L^T β in the Eulerian orthonormal triad (`kerrRadiationFrame`):
 *   g = (α_src − β̂_src · n̂_src) / (α_dst − β̂_dst · n̂_dst).
 * Throws `SpectralShiftError('ergosphere-sign-flip')` if either observer measures non-positive Killing energy.
 */
export function computeStationaryMetricShift(
  sourceMetric: Readonly<KerrFluidMetricSample>,
  destinationMetric: Readonly<KerrFluidMetricSample>,
  sourceDirection: SpectralDirection,
  destinationDirection: SpectralDirection = sourceDirection,
): GravitationalShiftResult {
  if (!isValidKerrFluidMetricSample(sourceMetric) || !isValidKerrFluidMetricSample(destinationMetric)) {
    throw new SpectralShiftError('invalid-metric', 'Source and destination metrics must be valid KerrFluidMetricSample objects')
  }
  const nSrc = normalizeDirection(sourceDirection, 'sourceDirection')
  const nDst = normalizeDirection(destinationDirection, 'destinationDirection')
  const fSrc = kerrRadiationFrame(sourceMetric)
  const fDst = kerrRadiationFrame(destinationMetric)
  const [bsx, bsy, bsz] = fSrc.toLocalVector(sourceMetric.beta1, sourceMetric.beta2, sourceMetric.beta3)
  const [bdx, bdy, bdz] = fDst.toLocalVector(destinationMetric.beta1, destinationMetric.beta2, destinationMetric.beta3)
  const kSrc = sourceMetric.alpha - (bsx * nSrc.nx + bsy * nSrc.ny + bsz * nSrc.nz)
  const kDst = destinationMetric.alpha - (bdx * nDst.nx + bdy * nDst.ny + bdz * nDst.nz)
  if (!(kSrc > 0 && kDst > 0)) {
    throw new SpectralShiftError(
      'ergosphere-sign-flip',
      'Stationary metric shift requires positive Killing energy (α − β̂ · n̂ > 0) at both endpoints',
      {sourceKillingFactor: kSrc, destinationKillingFactor: kDst},
    )
  }
  const shiftFactor = kSrc / kDst
  return {
    shiftFactor,
    sourceLapse: sourceMetric.alpha,
    destinationLapse: destinationMetric.alpha,
    sourceKillingFactor: kSrc,
    destinationKillingFactor: kDst,
    gravitationalRedshift: 1 / shiftFactor - 1,
  }
}

/**
 * Remap a multigroup radiation spectrum across a gravitational potential difference specified by
 * scalar lapses, differential lapse gradient, or full stationary `KerrFluidMetricSample` metrics.
 */
export function remapGravitationalShift(options: GravitationalRemapOptions): GravitationalRemapResult {
  const modes = (options.lapse ? 1 : 0) + (options.differential ? 1 : 0) + (options.metric ? 1 : 0)
  if (modes !== 1) {
    throw new SpectralShiftError('invalid-input', 'Specify exactly one of lapse, differential, or metric')
  }
  const shift = options.lapse
    ? computeLapseShift(options.lapse.sourceLapse, options.lapse.destinationLapse)
    : options.differential
      ? computeDifferentialLapseShift(
          options.differential.lapse,
          options.differential.dAlpha,
          options.differential.displacement,
        )
      : computeStationaryMetricShift(
          options.metric!.sourceMetric,
          options.metric!.destinationMetric,
          options.metric!.sourceDirection,
          options.metric!.destinationDirection,
        )

  const res = remapSpectralSpectrum({
    sourceGrid: options.sourceGrid,
    targetGrid: options.targetGrid,
    shiftFactor: shift.shiftFactor,
    numberDilation: 1,
    conserve: options.conserve,
    bandEnergies: options.bandEnergies,
    bandPhotonNumbers: options.bandPhotonNumbers,
    reconstruction: options.reconstruction,
    boundaries: options.boundaries,
    planckConstant: options.planckConstant,
  })
  return {
    ...res,
    shift,
    gravitationalWorkEnergy: res.budget.shiftWorkEnergy,
  }
}

// ---------------------------------------------------------------------------
// Capability 5: Cosmological FLRW Spectral Evolution
// ---------------------------------------------------------------------------

/**
 * Compute exact FLRW cosmological spectral shift & volume-dilation factors between scale factors a_src and a_dst:
 *   g = a_src / a_dst = (1 + z_dst) / (1 + z_src),
 *   N_phys' / N_phys = g³,   E_phys' / E_phys = g⁴.
 */
export function computeCosmologicalShift(sourceScaleFactor: number, destinationScaleFactor: number): CosmologicalShiftResult {
  if (
    !(
      Number.isFinite(sourceScaleFactor) &&
      sourceScaleFactor > 0 &&
      Number.isFinite(destinationScaleFactor) &&
      destinationScaleFactor > 0
    )
  ) {
    throw new SpectralShiftError('invalid-input', 'Cosmological scale factors must be finite and strictly positive', {
      sourceScaleFactor,
      destinationScaleFactor,
    })
  }
  const shiftFactor = sourceScaleFactor / destinationScaleFactor
  const g2 = shiftFactor * shiftFactor
  return {
    sourceScaleFactor,
    destinationScaleFactor,
    shiftFactor,
    relativeRedshift: destinationScaleFactor / sourceScaleFactor - 1,
    physicalNumberFactor: g2 * shiftFactor,
    physicalEnergyFactor: g2 * g2,
  }
}

function resolveScaleFactorSequence(options: CosmologicalEvolutionOptions): Float64Array {
  const provided =
    (options.scaleFactors ? 1 : 0) + (options.redshifts ? 1 : 0) + (options.conformalW ? 1 : 0)
  if (provided !== 1) {
    throw new SpectralShiftError('invalid-input', 'Specify exactly one of scaleFactors, redshifts, or conformalW')
  }
  if (options.scaleFactors) {
    const src = options.scaleFactors
    if (src.length < 2) {
      throw new SpectralShiftError('invalid-input', 'scaleFactors requires at least 2 entries [a0, a1, ...]')
    }
    const out = new Float64Array(src.length)
    for (let i = 0; i < src.length; i++) {
      const a = src[i]!
      if (!(Number.isFinite(a) && a > 0)) {
        throw new SpectralShiftError('invalid-input', 'All scaleFactors must be finite and strictly positive', {index: i, value: a})
      }
      out[i] = a
    }
    return out
  }
  if (options.redshifts) {
    const src = options.redshifts
    if (src.length < 2) {
      throw new SpectralShiftError('invalid-input', 'redshifts requires at least 2 entries [z0, z1, ...]')
    }
    const out = new Float64Array(src.length)
    for (let i = 0; i < src.length; i++) {
      const z = src[i]!
      if (!(Number.isFinite(z) && z > -1)) {
        throw new SpectralShiftError('invalid-input', 'All redshifts must be finite and strictly greater than -1', {
          index: i,
          value: z,
        })
      }
      out[i] = 1 / (1 + z)
    }
    return out
  }
  const src = options.conformalW!
  if (src.length < 2) {
    throw new SpectralShiftError('invalid-input', 'conformalW requires at least 2 entries [W0, W1, ...]')
  }
  const out = new Float64Array(src.length)
  for (let i = 0; i < src.length; i++) {
    const w = src[i]!
    if (!(Number.isFinite(w) && w > 0)) {
      throw new SpectralShiftError('invalid-input', 'All BSSN conformal factors W = 1/a must be finite and positive', {
        index: i,
        value: w,
      })
    }
    out[i] = 1 / w
  }
  return out
}

/**
 * Evolve a multigroup radiation spectrum across homogeneous isotropic FLRW cosmological expansion
 * (or contraction) along a single step [a0, a1] or multi-step trajectory [a0, a1, ..., a_K].
 *
 * - In `'physical'` frame (default): N_phys ∝ a⁻³, E_phys ∝ a⁻⁴ (includes 3D spatial dilution g³).
 * - In `'comoving'` frame: a³ N_phys is conserved (V_N = 1) and a³ E_phys scales by g = a0/a1.
 * Tracks exact comoving photon number, conformal invariant a⁴ E_phys, and adiabatic expansion work ∫ p d(a³).
 */
export function evolveCosmologicalSpectrum(options: CosmologicalEvolutionOptions): CosmologicalEvolutionResult {
  const {
    sourceGrid,
    targetGrid = sourceGrid,
    frame = 'physical',
    planckConstant = PLANCK_CONSTANT_JS,
  } = options

  const scales = resolveScaleFactorSequence(options)
  const a0 = scales[0]!
  const aFinal = scales[scales.length - 1]!
  const totalShift = computeCosmologicalShift(a0, aFinal)

  let curE = options.bandEnergies
  let curN = options.bandPhotonNumbers
  let curGrid = sourceGrid
  const stepBudgets: SpectralBudget[] = []
  let lastRes = null as ReturnType<typeof remapSpectralSpectrum> | null

  let cumEscLowN = 0
  let cumEscLowE = 0
  let cumEscHighN = 0
  let cumEscHighE = 0
  let cumInLowN = 0
  let cumInLowE = 0
  let cumInHighN = 0
  let cumInHighE = 0
  let cumClampLowN = 0
  let cumClampLowE = 0
  let cumClampHighN = 0
  let cumClampHighE = 0

  for (let k = 0; k < scales.length - 1; k++) {
    const stepShift = computeCosmologicalShift(scales[k]!, scales[k + 1]!)
    const stepDstGrid = k === scales.length - 2 ? targetGrid : sourceGrid
    const numberDilation = frame === 'physical' ? stepShift.physicalNumberFactor : 1
    const res = remapSpectralSpectrum({
      sourceGrid: curGrid,
      targetGrid: stepDstGrid,
      shiftFactor: stepShift.shiftFactor,
      numberDilation,
      conserve: k === 0 ? options.conserve : lastRes!.conserve,
      bandEnergies: curE,
      bandPhotonNumbers: curN,
      reconstruction: options.reconstruction,
      boundaries: options.boundaries,
      planckConstant,
    })
    stepBudgets.push(res.budget)
    // Scale previously accumulated physical boundary fluxes to the new scale factor so the multi-step
    // global budget closes consistently in final-epoch units!
    const carryN = numberDilation
    const carryE = stepShift.shiftFactor * numberDilation
    cumEscLowN = cumEscLowN * carryN + res.budget.lowEdge.escapedNumber
    cumEscLowE = cumEscLowE * carryE + res.budget.lowEdge.escapedEnergy
    cumEscHighN = cumEscHighN * carryN + res.budget.highEdge.escapedNumber
    cumEscHighE = cumEscHighE * carryE + res.budget.highEdge.escapedEnergy
    cumInLowN = cumInLowN * carryN + res.budget.lowEdge.inflowNumber
    cumInLowE = cumInLowE * carryE + res.budget.lowEdge.inflowEnergy
    cumInHighN = cumInHighN * carryN + res.budget.highEdge.inflowNumber
    cumInHighE = cumInHighE * carryE + res.budget.highEdge.inflowEnergy
    cumClampLowN = cumClampLowN * carryN + res.budget.lowEdge.clampedNumber
    cumClampLowE = cumClampLowE * carryE + res.budget.lowEdge.clampedEnergy
    cumClampHighN = cumClampHighN * carryN + res.budget.highEdge.clampedNumber
    cumClampHighE = cumClampHighE * carryE + res.budget.highEdge.clampedEnergy

    lastRes = res
    curE = res.bandEnergies
    curN = res.bandPhotonNumbers
    curGrid = res.grid
  }

  const finalRes = lastRes!
  const before = stepBudgets[0]!.before
  const after = finalRes.budget.after
  const totalNumberDilation = frame === 'physical' ? totalShift.physicalNumberFactor : 1
  const budget =
    stepBudgets.length === 1
      ? finalRes.budget
      : computeSpectralBudget({
          shiftFactor: totalShift.shiftFactor,
          numberDilation: totalNumberDilation,
          before,
          after,
          lowEdge: {
            escapedNumber: cumEscLowN,
            escapedEnergy: cumEscLowE,
            inflowNumber: cumInLowN,
            inflowEnergy: cumInLowE,
            clampedNumber: cumClampLowN,
            clampedEnergy: cumClampLowE,
          },
          highEdge: {
            escapedNumber: cumEscHighN,
            escapedEnergy: cumEscHighE,
            inflowNumber: cumInHighN,
            inflowEnergy: cumInHighE,
            clampedNumber: cumClampHighN,
            clampedEnergy: cumClampHighE,
          },
        })

  const a0Cubed = a0 * a0 * a0
  const aFinalCubed = aFinal * aFinal * aFinal
  const comovingNumberBefore = frame === 'physical' ? a0Cubed * before.totalNumber : before.totalNumber
  const comovingNumberAfter = frame === 'physical' ? aFinalCubed * after.totalNumber : after.totalNumber
  const comovingEnergyBefore = frame === 'physical' ? a0Cubed * before.totalEnergy : before.totalEnergy
  const comovingEnergyAfter = frame === 'physical' ? aFinalCubed * after.totalEnergy : after.totalEnergy
  const conformalEnergyBefore = a0 * comovingEnergyBefore
  const conformalEnergyAfter = aFinal * comovingEnergyAfter
  // Adiabatic expansion work ∫ p d(a³) = a0³ E_phys,0 − a1³ E_phys,1 (positive for expansion a1 > a0)
  // excluding boundary losses by evaluating against expected (1 − g) a0³ E_phys,0:
  const comovingAdiabaticWork = comovingEnergyBefore * (1 - totalShift.shiftFactor)

  return {
    ...finalRes,
    budget,
    frame,
    shift: totalShift,
    comovingNumberBefore,
    comovingNumberAfter,
    conformalEnergyBefore,
    conformalEnergyAfter,
    comovingAdiabaticWork,
    stepBudgets,
  }
}
