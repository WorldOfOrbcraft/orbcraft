// Building Block 6: Constrained-Transport edge EMF curl correction register (Balsara 2001 / Athena++).

import type {AmrPatchGeometry, CoarseFineEdgePair} from './magneticAmrTopology'

export interface CurlRefluxReport {
  edgesProcessed: number
  uncoveredFacesCorrected: number
  maxDeltaPhi: number
}

/**
 * Accumulates coarse-step and time-and-space averaged fine-step edge EMFs on shared coarse-fine edges,
 * then applies the discrete curl correction ∇_C × (∫ E_F dt − ∫ E_C dt) exclusively to uncovered coarse
 * faces bordering each shared edge so discrete ∇_C·Φ_C = 0 holds everywhere on the coarse grid.
 */
export class AmrCurlRefluxRegister3D {
  private readonly deltaEmfIntegral: Float64Array

  constructor(readonly edges: readonly CoarseFineEdgePair[]) {
    this.deltaEmfIntegral = new Float64Array(edges.length)
  }

  reset(): void {
    this.deltaEmfIntegral.fill(0)
  }

  /** Record coarse edge EMF weighted by stageWeight * dtCoarse. */
  recordCoarseEmf(edgeIndex: number, weightDt: number, coarseEmf: number): void {
    this.deltaEmfIntegral[edgeIndex]! -= weightDt * coarseEmf
  }

  /** Accumulate averaged fine sub-edge EMFs weighted by stageWeight * dtFine. */
  accumulateFineEmf(edgeIndex: number, weightDt: number, fineEmf0: number, fineEmf1: number): void {
    this.deltaEmfIntegral[edgeIndex]! += weightDt * 0.5 * (fineEmf0 + fineEmf1)
  }

  /** Return accumulated time-integrated EMF mismatch ∫(E_F − E_C) dt for edge `edgeIndex`. */
  mismatch(edgeIndex: number): number {
    return this.deltaEmfIntegral[edgeIndex]!
  }

  /**
   * Apply discrete curl correction to all uncovered coarse faces bordering coarse-fine edges,
   * then zero the register.
   */
  applyCurlCorrection(
    coarsePhi1ByPatch: readonly Float64Array[],
    coarsePhi2ByPatch: readonly Float64Array[],
    coarsePhi3ByPatch: readonly Float64Array[],
    coarseGeoms: readonly AmrPatchGeometry[],
  ): CurlRefluxReport {
    let uncoveredFacesCorrected = 0
    let maxDeltaPhi = 0

    for (let e = 0; e < this.edges.length; e++) {
      const pair = this.edges[e]!
      const dI = this.deltaEmfIntegral[e]!
      if (dI === 0) continue

      const cGeom = coarseGeoms[pair.coarsePatchIndex]!
      const cng = cGeom.ng
      const phi1 = coarsePhi1ByPatch[pair.coarsePatchIndex]!
      const phi2 = coarsePhi2ByPatch[pair.coarsePatchIndex]!
      const phi3 = coarsePhi3ByPatch[pair.coarsePatchIndex]!

      for (const ref of pair.coarseFaces) {
        if (ref.covered) continue
        const [fi, fj, fk] = ref.face
        const dPhi = ref.curlSign * dI / cGeom.dx[ref.denomAxis]!
        if (ref.axis === 0) {
          phi1[cGeom.f1Idx(fi + cng, fj + cng, fk + cng)]! += dPhi
        } else if (ref.axis === 1) {
          phi2[cGeom.f2Idx(fi + cng, fj + cng, fk + cng)]! += dPhi
        } else {
          phi3[cGeom.f3Idx(fi + cng, fj + cng, fk + cng)]! += dPhi
        }
        maxDeltaPhi = Math.max(maxDeltaPhi, Math.abs(dPhi))
        uncoveredFacesCorrected++
      }
    }

    this.reset()
    return {
      edgesProcessed: this.edges.length,
      uncoveredFacesCorrected,
      maxDeltaPhi,
    }
  }
}
