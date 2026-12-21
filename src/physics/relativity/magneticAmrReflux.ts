// Building Block 5: Berger–Colella conservative hydrodynamic flux reflux register across coarse-fine faces.

import {KerrFluidError} from './kerrFluidPhysics'
import type {AmrPatchGeometry, CoarseFineFacePair} from './magneticAmrTopology'

export interface FluxRefluxReport {
  facesRefluxed: number
  maxNormalizedDelta: number
  netApplied: Float64Array
}

/**
 * Accumulates coarse-step and subcycled fine-step fluxes across coarse-fine interface faces
 * and applies conservative reflux corrections δQ_C = ∓ (∫ F_F − ∫ F_C) / ΔV_C to adjacent uncovered coarse cells.
 */
export class AmrFluxRefluxRegister3D {
  readonly numVars: number
  private readonly deltaFlux: Float64Array

  constructor(
    readonly faces: readonly CoarseFineFacePair[],
    numVars = 5,
  ) {
    if (!Number.isInteger(numVars) || numVars < 1 || numVars > 8) {
      throw new KerrFluidError('invalid-input', 'Flux reflux numVars must be an integer in [1, 8]', {numVars})
    }
    this.numVars = numVars
    this.deltaFlux = new Float64Array(faces.length * numVars)
  }

  reset(): void {
    this.deltaFlux.fill(0)
  }

  /** Record the coarse face flux integrated over weight*dt (e.g. RK stage weight * dtCoarse). */
  recordCoarseFlux(
    faceIndex: number,
    weightDt: number,
    coarseArea: number,
    fluxArray: Float64Array,
    fluxOffset: number,
  ): void {
    const base = faceIndex * this.numVars
    const fac = weightDt * coarseArea
    for (let m = 0; m < this.numVars; m++) {
      this.deltaFlux[base + m]! -= fac * fluxArray[fluxOffset + m]!
    }
  }

  /** Accumulate one fine sub-face flux integrated over weight*dtFine. */
  accumulateFineFlux(
    faceIndex: number,
    weightDt: number,
    fineArea: number,
    fluxArray: Float64Array,
    fluxOffset: number,
  ): void {
    const base = faceIndex * this.numVars
    const fac = weightDt * fineArea
    for (let m = 0; m < this.numVars; m++) {
      this.deltaFlux[base + m]! += fac * fluxArray[fluxOffset + m]!
    }
  }

  /** Read accumulated flux discrepancy (∫ F_fine − ∫ F_coarse) for a given face and variable. */
  mismatch(faceIndex: number, varIndex: number): number {
    return this.deltaFlux[faceIndex * this.numVars + varIndex]!
  }

  /**
   * Apply conservative reflux corrections to all adjacent uncovered coarse cells and zero the register.
   * Returns total volume-integrated correction per variable (which matches ∑ −normalSign · δF).
   */
  applyReflux(
    coarseQByPatch: readonly (readonly Float64Array[])[],
    coarseGeoms: readonly AmrPatchGeometry[],
  ): FluxRefluxReport {
    const netApplied = new Float64Array(this.numVars)
    let maxNormalizedDelta = 0
    for (let f = 0; f < this.faces.length; f++) {
      const pair = this.faces[f]!
      const cGeom = coarseGeoms[pair.coarsePatchIndex]!
      const cQ = coarseQByPatch[pair.coarsePatchIndex]!
      const [ci, cj, ck] = pair.coarseCell
      const cc = cGeom.cellIdx(ci + cGeom.ng, cj + cGeom.ng, ck + cGeom.ng)
      const invDV = 1 / cGeom.dV
      const sign = -pair.normalSign
      const base = f * this.numVars
      for (let m = 0; m < this.numVars; m++) {
        const dF = this.deltaFlux[base + m]!
        const dq = sign * dF * invDV
        cQ[m]![cc]! += dq
        netApplied[m]! += sign * dF
        const scale = Math.max(Math.abs(cQ[m]![cc]!), 1e-16)
        maxNormalizedDelta = Math.max(maxNormalizedDelta, Math.abs(dq) / scale)
      }
    }
    this.reset()
    return {
      facesRefluxed: this.faces.length,
      maxNormalizedDelta,
      netApplied,
    }
  }
}
