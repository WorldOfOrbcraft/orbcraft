// Building Block 7: Berger–Oliger time subcycling schedule and divergence-preserving temporal interpolation.

import {KerrFluidError} from './kerrFluidPhysics'

export interface AmrSubcyclePlan {
  readonly substeps: number
  readonly dtFine: number
  readonly coarseTimeStart: number
  readonly coarseTimeEnd: number
  readonly substepStarts: readonly number[]
}

/**
 * Plan integer subcycle count r >= minRatio such that dtFine = coarseDt / r <= fineMaxDt.
 */
export function planSubcycleSteps(
  coarseTime: number,
  coarseDt: number,
  fineMaxDt: number,
  minRatio = 2,
  maxSubsteps = 1024,
): AmrSubcyclePlan {
  if (!(Number.isFinite(coarseDt) && coarseDt > 0)) {
    throw new KerrFluidError('invalid-input', 'coarseDt must be positive and finite', {coarseDt})
  }
  if (!(Number.isFinite(fineMaxDt) && fineMaxDt > 0)) {
    throw new KerrFluidError('invalid-input', 'fineMaxDt must be positive and finite', {fineMaxDt})
  }
  if (!Number.isInteger(minRatio) || minRatio < 1) {
    throw new KerrFluidError('invalid-input', 'minRatio must be an integer >= 1', {minRatio})
  }
  const raw = Math.ceil((coarseDt * (1 - 1e-12)) / fineMaxDt)
  const substeps = Math.max(minRatio, raw)
  if (substeps > maxSubsteps) {
    throw new KerrFluidError('step-budget', `Subcycle ratio ${substeps} exceeds maxSubsteps ${maxSubsteps}`, {
      substeps,
      maxSubsteps,
    })
  }
  const dtFine = coarseDt / substeps
  const substepStarts: number[] = []
  for (let s = 0; s < substeps; s++) substepStarts.push(coarseTime + s * dtFine)
  return {
    substeps,
    dtFine,
    coarseTimeStart: coarseTime,
    coarseTimeEnd: coarseTime + coarseDt,
    substepStarts,
  }
}

/**
 * Temporal linear interpolation of coarse conserved arrays Q(θ) = (1 − θ) Q_start + θ Q_end
 * for θ ∈ [0, 1] during fine substeps.
 */
export function interpolateConservedInTime3D(
  qStart: readonly Float64Array[],
  qEnd: readonly Float64Array[],
  theta: number,
  out: readonly Float64Array[],
  numVars = 8,
): void {
  if (!(theta >= -1e-13 && theta <= 1 + 1e-13)) {
    throw new KerrFluidError('invalid-input', `Temporal interpolation parameter θ = ${theta} outside [0, 1]`, {theta})
  }
  const t = Math.min(1, Math.max(0, theta))
  const w0 = 1 - t
  for (let m = 0; m < numVars; m++) {
    const a = qStart[m]!, b = qEnd[m]!, o = out[m]!
    for (let i = 0; i < o.length; i++) {
      o[i] = w0 * a[i]! + t * b[i]!
    }
  }
}

/**
 * Divergence-preserving temporal interpolation of staggered face fluxes Φ(θ) = (1 − θ) Φ_start + θ Φ_end.
 * Because ∇· is linear, any convex combination of two divergence-free states is identically divergence-free.
 */
export function interpolateFacesInTime3D(
  phiStart1: Float64Array,
  phiStart2: Float64Array,
  phiStart3: Float64Array,
  phiEnd1: Float64Array,
  phiEnd2: Float64Array,
  phiEnd3: Float64Array,
  theta: number,
  out1: Float64Array,
  out2: Float64Array,
  out3: Float64Array,
): void {
  if (!(theta >= -1e-13 && theta <= 1 + 1e-13)) {
    throw new KerrFluidError('invalid-input', `Temporal interpolation parameter θ = ${theta} outside [0, 1]`, {theta})
  }
  const t = Math.min(1, Math.max(0, theta))
  const w0 = 1 - t
  for (let i = 0; i < out1.length; i++) out1[i] = w0 * phiStart1[i]! + t * phiEnd1[i]!
  for (let i = 0; i < out2.length; i++) out2[i] = w0 * phiStart2[i]! + t * phiEnd2[i]!
  for (let i = 0; i < out3.length; i++) out3[i] = w0 * phiStart3[i]! + t * phiEnd3[i]!
}

/** Per-level time and substep counter bookkeeping for recursive Berger–Oliger AMR hierarchies. */
export class AmrSubcycleClock {
  readonly levelTime: Float64Array
  readonly levelSteps: Int32Array

  constructor(maxLevels: number) {
    if (!Number.isInteger(maxLevels) || maxLevels < 1) {
      throw new KerrFluidError('invalid-input', 'maxLevels must be an integer >= 1', {maxLevels})
    }
    this.levelTime = new Float64Array(maxLevels)
    this.levelSteps = new Int32Array(maxLevels)
  }

  advanceLevel(level: number, dt: number): void {
    this.levelTime[level]! += dt
    this.levelSteps[level]! += 1
  }

  maxTimeSkew(levels: number): number {
    let minT = Infinity, maxT = -Infinity
    for (let l = 0; l < levels; l++) {
      const t = this.levelTime[l]!
      if (t < minT) minT = t
      if (t > maxT) maxT = t
    }
    return maxT - minT
  }
}
