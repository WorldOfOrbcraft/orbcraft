// Building Block 4: Divergence-preserving 4-to-1 staggered face flux restriction and discrete divB auditing.

import {KerrFluidError} from './kerrFluidPhysics'
import type {AmrPatchGeometry} from './magneticAmrTopology'

export interface FaceRestrictionReport {
  facesRestricted: number
  maxFaceMismatch: number
}

/**
 * Exact 4-to-1 area-weighted restriction of fine staggered face magnetic fluxes Φ^d = √γ B^d
 * onto all covered and boundary coarse faces of `coarseGeom`.
 * By Gauss's theorem on the 2×2×2 child union, (∇_C·Φ_C) = (1/8) ∑ (∇_F·Φ_F) identically.
 */
export function restrictFaceFluxes3D(
  cPhi1: Float64Array,
  cPhi2: Float64Array,
  cPhi3: Float64Array,
  coarseGeom: AmrPatchGeometry,
  fPhi1: Float64Array,
  fPhi2: Float64Array,
  fPhi3: Float64Array,
  fineGeom: AmrPatchGeometry,
): FaceRestrictionReport {
  if (fineGeom.level !== coarseGeom.level + 1) {
    throw new KerrFluidError('invalid-input', 'Face restriction requires fine level = coarse level + 1')
  }
  const cng = coarseGeom.ng, fng = fineGeom.ng
  const [cn1, cn2, cn3] = coarseGeom.cells
  const pi0 = fineGeom.box.i0 >> 1, pi1 = fineGeom.box.i1 >> 1
  const pj0 = fineGeom.box.j0 >> 1, pj1 = fineGeom.box.j1 >> 1
  const pk0 = fineGeom.box.k0 >> 1, pk1 = fineGeom.box.k1 >> 1

  let facesRestricted = 0
  let maxFaceMismatch = 0

  // x1-faces: pi in [pi0 .. pi1], pj in [pj0 .. pj1-1], pk in [pk0 .. pk1-1]
  for (let pi = pi0; pi <= pi1; pi++) {
    const ci = pi - coarseGeom.box.i0
    if (ci < 0 || ci > cn1) continue
    const fi = (pi - pi0) * 2 + fng
    for (let pj = pj0; pj < pj1; pj++) {
      const cj = pj - coarseGeom.box.j0
      if (cj < 0 || cj >= cn2) continue
      const fj = (pj - pj0) * 2 + fng
      for (let pk = pk0; pk < pk1; pk++) {
        const ck = pk - coarseGeom.box.k0
        if (ck < 0 || ck >= cn3) continue
        const fk = (pk - pk0) * 2 + fng
        const cf = coarseGeom.f1Idx(ci + cng, cj + cng, ck + cng)
        const avg = 0.25 * (
          fPhi1[fineGeom.f1Idx(fi, fj, fk)]!
          + fPhi1[fineGeom.f1Idx(fi, fj + 1, fk)]!
          + fPhi1[fineGeom.f1Idx(fi, fj, fk + 1)]!
          + fPhi1[fineGeom.f1Idx(fi, fj + 1, fk + 1)]!
        )
        maxFaceMismatch = Math.max(maxFaceMismatch, Math.abs(cPhi1[cf]! - avg))
        cPhi1[cf] = avg
        facesRestricted++
      }
    }
  }

  // x2-faces: pi in [pi0 .. pi1-1], pj in [pj0 .. pj1], pk in [pk0 .. pk1-1]
  for (let pi = pi0; pi < pi1; pi++) {
    const ci = pi - coarseGeom.box.i0
    if (ci < 0 || ci >= cn1) continue
    const fi = (pi - pi0) * 2 + fng
    for (let pj = pj0; pj <= pj1; pj++) {
      const cj = pj - coarseGeom.box.j0
      if (cj < 0 || cj > cn2) continue
      const fj = (pj - pj0) * 2 + fng
      for (let pk = pk0; pk < pk1; pk++) {
        const ck = pk - coarseGeom.box.k0
        if (ck < 0 || ck >= cn3) continue
        const fk = (pk - pk0) * 2 + fng
        const cf = coarseGeom.f2Idx(ci + cng, cj + cng, ck + cng)
        const avg = 0.25 * (
          fPhi2[fineGeom.f2Idx(fi, fj, fk)]!
          + fPhi2[fineGeom.f2Idx(fi + 1, fj, fk)]!
          + fPhi2[fineGeom.f2Idx(fi, fj, fk + 1)]!
          + fPhi2[fineGeom.f2Idx(fi + 1, fj, fk + 1)]!
        )
        maxFaceMismatch = Math.max(maxFaceMismatch, Math.abs(cPhi2[cf]! - avg))
        cPhi2[cf] = avg
        facesRestricted++
      }
    }
  }

  // x3-faces: pi in [pi0 .. pi1-1], pj in [pj0 .. pj1-1], pk in [pk0 .. pk1]
  for (let pi = pi0; pi < pi1; pi++) {
    const ci = pi - coarseGeom.box.i0
    if (ci < 0 || ci >= cn1) continue
    const fi = (pi - pi0) * 2 + fng
    for (let pj = pj0; pj < pj1; pj++) {
      const cj = pj - coarseGeom.box.j0
      if (cj < 0 || cj >= cn2) continue
      const fj = (pj - pj0) * 2 + fng
      for (let pk = pk0; pk <= pk1; pk++) {
        const ck = pk - coarseGeom.box.k0
        if (ck < 0 || ck > cn3) continue
        const fk = (pk - pk0) * 2 + fng
        const cf = coarseGeom.f3Idx(ci + cng, cj + cng, ck + cng)
        const avg = 0.25 * (
          fPhi3[fineGeom.f3Idx(fi, fj, fk)]!
          + fPhi3[fineGeom.f3Idx(fi + 1, fj, fk)]!
          + fPhi3[fineGeom.f3Idx(fi, fj + 1, fk)]!
          + fPhi3[fineGeom.f3Idx(fi + 1, fj + 1, fk)]!
        )
        maxFaceMismatch = Math.max(maxFaceMismatch, Math.abs(cPhi3[cf]! - avg))
        cPhi3[cf] = avg
        facesRestricted++
      }
    }
  }

  return {facesRestricted, maxFaceMismatch}
}

/** Discrete divergence ∇·(√γ B) at interior cell (i, j, k) from staggered face fluxes. */
export function cellDivergenceFromFaces3D(
  phi1: Float64Array,
  phi2: Float64Array,
  phi3: Float64Array,
  geom: AmrPatchGeometry,
  i: number,
  j: number,
  k: number,
): number {
  const {ng, dx: [dx1, dx2, dx3]} = geom
  const ii = i + ng, jj = j + ng, kk = k + ng
  return (
    (phi1[geom.f1Idx(ii + 1, jj, kk)]! - phi1[geom.f1Idx(ii, jj, kk)]!) / dx1
    + (phi2[geom.f2Idx(ii, jj + 1, kk)]! - phi2[geom.f2Idx(ii, jj, kk)]!) / dx2
    + (phi3[geom.f3Idx(ii, jj, kk + 1)]! - phi3[geom.f3Idx(ii, jj, kk)]!) / dx3
  )
}

export interface PatchDivergenceStats {
  maxDivB: number
  l2DivB: number
  cellCount: number
}

/** Compute max and L2 discrete ∇·(√γ B) over interior (or uncovered leaf) cells of a patch. */
export function patchDivergenceStats3D(
  phi1: Float64Array,
  phi2: Float64Array,
  phi3: Float64Array,
  geom: AmrPatchGeometry,
  coveredMask?: Uint8Array,
): PatchDivergenceStats {
  const [n1, n2, n3] = geom.cells
  let maxDivB = 0
  let sum2 = 0
  let cellCount = 0
  for (let i = 0; i < n1; i++) {
    for (let j = 0; j < n2; j++) {
      for (let k = 0; k < n3; k++) {
        if (coveredMask && coveredMask[(i * n2 + j) * n3 + k]!) continue
        const div = cellDivergenceFromFaces3D(phi1, phi2, phi3, geom, i, j, k)
        const abs = Math.abs(div)
        if (abs > maxDivB) maxDivB = abs
        sum2 += div * div
        cellCount++
      }
    }
  }
  return {
    maxDivB,
    l2DivB: cellCount > 0 ? Math.sqrt(sum2 / cellCount) : 0,
    cellCount,
  }
}
