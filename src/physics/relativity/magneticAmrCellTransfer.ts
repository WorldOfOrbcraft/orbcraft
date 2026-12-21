// Building Block 2: Conservative cell-centered state prolongation, restriction, and staggered-to-cell B sync.

import {createKerrFluidMetricSample} from './kerrFluidMetric'
import {KerrFluidError, recoverPrimitive3DInto} from './kerrFluidPhysics'
import type {KerrFluidConserved, KerrFluidEos, KerrFluidPrimitive} from './kerrFluidPhysics'
import {AMR_METRIC_STRIDE, readAmrMetric} from './magneticAmrTopology'
import type {AmrMetricCache3D, AmrPatchGeometry} from './magneticAmrTopology'

export type AmrSlopeMode = 'constant' | 'minmod' | 'mc'

export function amrSlope(mode: AmrSlopeMode, vm: number, v0: number, vp: number): number {
  if (mode === 'constant') return 0
  const dl = v0 - vm, dr = vp - v0
  if (dl * dr <= 0) return 0
  if (mode === 'minmod') return Math.abs(dl) < Math.abs(dr) ? dl : dr
  const m = Math.min(2 * Math.abs(dl), 2 * Math.abs(dr), 0.5 * Math.abs(dl + dr))
  return dl > 0 ? m : -m
}

/**
 * Exact coordinate-volume conservative restriction from a fine patch to its overlapping coarse patch.
 * Preserves ∑ Q_fine ΔV_fine = ∑ Q_coarse ΔV_coarse identically to machine precision.
 */
export function restrictFluidCells3D(
  coarseQ: readonly Float64Array[],
  coarseGeom: AmrPatchGeometry,
  fineQ: readonly Float64Array[],
  fineGeom: AmrPatchGeometry,
  numVars = 5,
): number {
  if (fineGeom.level !== coarseGeom.level + 1) {
    throw new KerrFluidError('invalid-input', 'Restriction requires fine level = coarse level + 1')
  }
  const cng = coarseGeom.ng, fng = fineGeom.ng
  const [cn1, cn2, cn3] = coarseGeom.cells
  const pi0 = fineGeom.box.i0 >> 1, pi1 = fineGeom.box.i1 >> 1
  const pj0 = fineGeom.box.j0 >> 1, pj1 = fineGeom.box.j1 >> 1
  const pk0 = fineGeom.box.k0 >> 1, pk1 = fineGeom.box.k1 >> 1

  let restricted = 0
  for (let pi = pi0; pi < pi1; pi++) {
    const ci = pi - coarseGeom.box.i0
    if (ci < 0 || ci >= cn1) continue
    const fiBase = (pi - pi0) * 2 + fng
    for (let pj = pj0; pj < pj1; pj++) {
      const cj = pj - coarseGeom.box.j0
      if (cj < 0 || cj >= cn2) continue
      const fjBase = (pj - pj0) * 2 + fng
      for (let pk = pk0; pk < pk1; pk++) {
        const ck = pk - coarseGeom.box.k0
        if (ck < 0 || ck >= cn3) continue
        const fkBase = (pk - pk0) * 2 + fng
        const cc = coarseGeom.cellIdx(ci + cng, cj + cng, ck + cng)

        const c000 = fineGeom.cellIdx(fiBase, fjBase, fkBase)
        const c100 = fineGeom.cellIdx(fiBase + 1, fjBase, fkBase)
        const c010 = fineGeom.cellIdx(fiBase, fjBase + 1, fkBase)
        const c110 = fineGeom.cellIdx(fiBase + 1, fjBase + 1, fkBase)
        const c001 = fineGeom.cellIdx(fiBase, fjBase, fkBase + 1)
        const c101 = fineGeom.cellIdx(fiBase + 1, fjBase, fkBase + 1)
        const c011 = fineGeom.cellIdx(fiBase, fjBase + 1, fkBase + 1)
        const c111 = fineGeom.cellIdx(fiBase + 1, fjBase + 1, fkBase + 1)

        for (let m = 0; m < numVars; m++) {
          const fq = fineQ[m]!
          coarseQ[m]![cc] = 0.125 * (
            fq[c000]! + fq[c100]! + fq[c010]! + fq[c110]!
            + fq[c001]! + fq[c101]! + fq[c011]! + fq[c111]!
          )
        }
        restricted++
      }
    }
  }
  return restricted
}

export interface CellProlongationOptions {
  slopeMode?: AmrSlopeMode
  numVars?: number
  /** Optional physical realizability limiter using fine cell metrics, EOS and fine cell-centered B. */
  realizability?: {
    fineMetric: AmrMetricCache3D
    eos: KerrFluidEos
    finePhi1?: Float64Array
    finePhi2?: Float64Array
    finePhi3?: Float64Array
  }
  /** Optional index bounds in fineGeom (including ghost indices, e.g. [0..nx-1]) to write. Defaults to interior. */
  targetFineRange?: {
    i0: number
    i1: number
    j0: number
    j1: number
    k0: number
    k1: number
  }
  /** Skip writing cells inside fineGeom's interior [fng, fng+n). Useful when filling only ghost halos. */
  skipFineInterior?: boolean
}

export interface CellProlongationReport {
  cellsWritten: number
  slopeDampedParents: number
  /** Constant injection was used, but at least one target child still failed admissibility. */
  unrealizableParents: number
}

/**
 * Slope-limited conservative prolongation of densitized conserved states Q from `coarseGeom` into `fineGeom`.
 * Guarantees ∑_{child} Q_child / 8 = Q_parent for every complete 2×2×2 parent group regardless of slope damping.
 */
export function prolongateFluidCells3D(
  coarseQ: readonly Float64Array[],
  coarseGeom: AmrPatchGeometry,
  fineQ: readonly Float64Array[],
  fineGeom: AmrPatchGeometry,
  options: CellProlongationOptions = {},
): CellProlongationReport {
  if (fineGeom.level !== coarseGeom.level + 1) {
    throw new KerrFluidError('invalid-input', 'Prolongation requires fine level = coarse level + 1')
  }
  const mode = options.slopeMode ?? 'mc'
  const numVars = options.numVars ?? 5
  const cng = coarseGeom.ng, fng = fineGeom.ng
  const tr = options.targetFineRange ?? {
    i0: fng,
    i1: fng + fineGeom.cells[0],
    j0: fng,
    j1: fng + fineGeom.cells[1],
    k0: fng,
    k1: fng + fineGeom.cells[2],
  }

  const gScratch = createKerrFluidMetricSample()
  const uScratch: KerrFluidConserved = {D: 0, s1: 0, s2: 0, s3: 0, e: 0, b1: 0, b2: 0, b3: 0}
  const pScratch: KerrFluidPrimitive = {rho: 1, p: 1, v1: 0, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}
  const real = options.realizability

  // Convert fine index fi (relative to fineGeom with fng) -> global fine index -> global coarse parent index -> local coarse index (with cng)
  const globalFineI0 = fineGeom.box.i0 - fng
  const globalFineJ0 = fineGeom.box.j0 - fng
  const globalFineK0 = fineGeom.box.k0 - fng

  const piMin = Math.floor((globalFineI0 + tr.i0) / 2)
  const piMax = Math.floor((globalFineI0 + tr.i1 - 1) / 2)
  const pjMin = Math.floor((globalFineJ0 + tr.j0) / 2)
  const pjMax = Math.floor((globalFineJ0 + tr.j1 - 1) / 2)
  const pkMin = Math.floor((globalFineK0 + tr.k0) / 2)
  const pkMax = Math.floor((globalFineK0 + tr.k1 - 1) / 2)

  const slopes1 = new Float64Array(numVars)
  const slopes2 = new Float64Array(numVars)
  const slopes3 = new Float64Array(numVars)
  const childVals = new Float64Array(8 * numVars)

  let cellsWritten = 0
  let slopeDampedParents = 0
  let unrealizableParents = 0
  const skipInt = options.skipFineInterior ?? false
  const [fn1, fn2, fn3] = fineGeom.cells
  const isTarget = (fi: number, fj: number, fk: number) => {
    if (fi < tr.i0 || fi >= tr.i1 || fj < tr.j0 || fj >= tr.j1 || fk < tr.k0 || fk >= tr.k1) return false
    return !skipInt || fi < fng || fi >= fng + fn1 || fj < fng || fj >= fng + fn2 || fk < fng || fk >= fng + fn3
  }

  for (let pi = piMin; pi <= piMax; pi++) {
    const ci = pi - coarseGeom.box.i0 + cng
    if (ci < 0 || ci >= coarseGeom.nx1) continue
    for (let pj = pjMin; pj <= pjMax; pj++) {
      const cj = pj - coarseGeom.box.j0 + cng
      if (cj < 0 || cj >= coarseGeom.nx2) continue
      for (let pk = pkMin; pk <= pkMax; pk++) {
        const ck = pk - coarseGeom.box.k0 + cng
        if (ck < 0 || ck >= coarseGeom.nx3) continue

        const cc = coarseGeom.cellIdx(ci, cj, ck)
        const has1 = ci >= 1 && ci + 1 < coarseGeom.nx1
        const has2 = cj >= 1 && cj + 1 < coarseGeom.nx2
        const has3 = ck >= 1 && ck + 1 < coarseGeom.nx3

        for (let m = 0; m < numVars; m++) {
          const cq = coarseQ[m]!
          const v0 = cq[cc]!
          slopes1[m] = has1 ? amrSlope(mode, cq[coarseGeom.cellIdx(ci - 1, cj, ck)]!, v0, cq[coarseGeom.cellIdx(ci + 1, cj, ck)]!) : 0
          slopes2[m] = has2 ? amrSlope(mode, cq[coarseGeom.cellIdx(ci, cj - 1, ck)]!, v0, cq[coarseGeom.cellIdx(ci, cj + 1, ck)]!) : 0
          slopes3[m] = has3 ? amrSlope(mode, cq[coarseGeom.cellIdx(ci, cj, ck - 1)]!, v0, cq[coarseGeom.cellIdx(ci, cj, ck + 1)]!) : 0
        }

        const tryTheta = (theta: number): boolean => {
          let idx = 0
          let admissible = true
          for (let a = 0; a < 2; a++) {
            const s1 = (2 * a - 1) * 0.25 * theta
            const fi = 2 * pi + a - globalFineI0
            for (let b = 0; b < 2; b++) {
              const s2 = (2 * b - 1) * 0.25 * theta
              const fj = 2 * pj + b - globalFineJ0
              for (let c = 0; c < 2; c++) {
                const s3 = (2 * c - 1) * 0.25 * theta
                const fk = 2 * pk + c - globalFineK0
                const base = idx++ * numVars
                if (!isTarget(fi, fj, fk)) continue
                for (let m = 0; m < numVars; m++) {
                  childVals[base + m] = coarseQ[m]![cc]! + s1 * slopes1[m]! + s2 * slopes2[m]! + s3 * slopes3[m]!
                }
                if (!(childVals[base]! > 0)) admissible = false
                if (real && admissible) {
                  const fc = fineGeom.cellIdx(fi, fj, fk)
                  const sg = real.fineMetric.cellSqrtGamma(fc)
                  readAmrMetric(real.fineMetric.cellMet, fc * AMR_METRIC_STRIDE, gScratch)
                  uScratch.D = childVals[base]! / sg
                  uScratch.s1 = childVals[base + 1]! / sg
                  uScratch.s2 = childVals[base + 2]! / sg
                  uScratch.s3 = childVals[base + 3]! / sg
                  uScratch.e = childVals[base + 4]! / sg
                  if (real.finePhi1 && real.finePhi2 && real.finePhi3) {
                    uScratch.b1 = 0.5 * (real.finePhi1[fineGeom.f1Idx(fi, fj, fk)]! + real.finePhi1[fineGeom.f1Idx(fi + 1, fj, fk)]!) / sg
                    uScratch.b2 = 0.5 * (real.finePhi2[fineGeom.f2Idx(fi, fj, fk)]! + real.finePhi2[fineGeom.f2Idx(fi, fj + 1, fk)]!) / sg
                    uScratch.b3 = 0.5 * (real.finePhi3[fineGeom.f3Idx(fi, fj, fk)]! + real.finePhi3[fineGeom.f3Idx(fi, fj, fk + 1)]!) / sg
                  } else if (numVars >= 8) {
                    uScratch.b1 = childVals[base + 5]! / sg
                    uScratch.b2 = childVals[base + 6]! / sg
                    uScratch.b3 = childVals[base + 7]! / sg
                  } else {
                    uScratch.b1 = fineQ[5]![fc]! / sg
                    uScratch.b2 = fineQ[6]![fc]! / sg
                    uScratch.b3 = fineQ[7]![fc]! / sg
                  }
                  const status = recoverPrimitive3DInto(uScratch, gScratch, real.eos, pScratch)
                  if (!status.ok) admissible = false
                }
              }
            }
          }
          return admissible
        }

        if (!tryTheta(1)) {
          slopeDampedParents++
          if (!tryTheta(0.5) && !tryTheta(0.25) && !tryTheta(0.125) && !tryTheta(0)) {
            unrealizableParents++
          }
        }

        let idx = 0
        for (let a = 0; a < 2; a++) {
          const fi = 2 * pi + a - globalFineI0
          for (let b = 0; b < 2; b++) {
            const fj = 2 * pj + b - globalFineJ0
            for (let c = 0; c < 2; c++) {
              const fk = 2 * pk + c - globalFineK0
              if (isTarget(fi, fj, fk)) {
                const fc = fineGeom.cellIdx(fi, fj, fk)
                const base = idx * numVars
                for (let m = 0; m < numVars; m++) fineQ[m]![fc] = childVals[base + m]!
                cellsWritten++
              }
              idx++
            }
          }
        }
      }
    }
  }

  return {cellsWritten, slopeDampedParents, unrealizableParents}
}

/** Synchronize cell-centered √γ B^d (`q[5..7]`) from staggered face fluxes `phi1..3` over interior cells. */
export function syncCellMagneticFromFaces3D(
  phi1: Float64Array,
  phi2: Float64Array,
  phi3: Float64Array,
  q: readonly Float64Array[],
  geom: AmrPatchGeometry,
  includeOneGhostLayer = false,
): void {
  const {ng, cells: [n1, n2, n3]} = geom
  const pad = includeOneGhostLayer ? 1 : 0
  for (let i = ng - pad; i < ng + n1 + pad; i++) {
    for (let j = ng - pad; j < ng + n2 + pad; j++) {
      for (let k = ng - pad; k < ng + n3 + pad; k++) {
        const c = geom.cellIdx(i, j, k)
        q[5]![c] = 0.5 * (phi1[geom.f1Idx(i, j, k)]! + phi1[geom.f1Idx(i + 1, j, k)]!)
        q[6]![c] = 0.5 * (phi2[geom.f2Idx(i, j, k)]! + phi2[geom.f2Idx(i, j + 1, k)]!)
        q[7]![c] = 0.5 * (phi3[geom.f3Idx(i, j, k)]! + phi3[geom.f3Idx(i, j, k + 1)]!)
      }
    }
  }
}

/** Integrate densitized conserved variables ∑ Q_m ΔV over interior cells, optionally skipping covered cells. */
export function computeCellConservationTotals3D(
  q: readonly Float64Array[],
  geom: AmrPatchGeometry,
  coveredMask?: Uint8Array,
): Float64Array {
  const nv = Math.min(8, q.length)
  const totals = new Float64Array(8)
  const {ng, cells: [n1, n2, n3], dV} = geom
  for (let i = 0; i < n1; i++) {
    for (let j = 0; j < n2; j++) {
      for (let k = 0; k < n3; k++) {
        if (coveredMask && coveredMask[(i * n2 + j) * n3 + k]!) continue
        const c = geom.cellIdx(i + ng, j + ng, k + ng)
        for (let m = 0; m < nv; m++) totals[m]! += q[m]![c]!
      }
    }
  }
  for (let m = 0; m < nv; m++) totals[m]! *= dV
  return totals
}
