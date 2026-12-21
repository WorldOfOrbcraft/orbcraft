// Building Block 3: Divergence-preserving staggered face flux refinement (Balsara 2001 / Tóth & Roe 2002).

import {KerrFluidError} from './kerrFluidPhysics'
import {amrSlope} from './magneticAmrCellTransfer'
import type {AmrSlopeMode} from './magneticAmrCellTransfer'
import type {AmrPatchGeometry, AmrPoint3D} from './magneticAmrTopology'

/** 2×2 quadrant fluxes on one coarse face: [q00, q10, q01, q11] ordered by (u in {0,1}, v in {0,1}). */
export type FaceQuadrants4 = readonly [number, number, number, number]

export interface OuterFineFaceCube {
  readonly x1Low: FaceQuadrants4
  readonly x1High: FaceQuadrants4
  readonly x2Low: FaceQuadrants4
  readonly x2High: FaceQuadrants4
  readonly x3Low: FaceQuadrants4
  readonly x3High: FaceQuadrants4
}

export interface InteriorFineFaceCube {
  readonly x1Mid: readonly [number, number, number, number]
  readonly x2Mid: readonly [number, number, number, number]
  readonly x3Mid: readonly [number, number, number, number]
}

/**
 * Slope-limited 1-to-4 transverse face prolongation of a coarse staggered face flux Φ_C.
 * Returns [q00, q10, q01, q11] whose arithmetic mean equals `phi0` identically.
 */
export function prolongateOuterFaceFlux2D(
  phi0: number,
  phiUm: number,
  phiUp: number,
  phiVm: number,
  phiVp: number,
  mode: AmrSlopeMode = 'mc',
): FaceQuadrants4 {
  const su = 0.5 * amrSlope(mode, phiUm, phi0, phiUp)
  const sv = 0.5 * amrSlope(mode, phiVm, phi0, phiVp)
  return [
    phi0 - 0.5 * su - 0.5 * sv,
    phi0 + 0.5 * su - 0.5 * sv,
    phi0 - 0.5 * su + 0.5 * sv,
    phi0 + 0.5 * su + 0.5 * sv,
  ]
}

/**
 * Balsara (2001, JCP 174, 614) 3D divergence-preserving reconstruction of the 12 internal fine staggered
 * face fluxes inside a 2×2×2 child block given the 24 outer fine face fluxes and fine cell spacing `fineDx`.
 * Each child receives one eighth of the net boundary flux of the parent. Since its
 * volume is also one eighth, its divergence density equals the parent's up to roundoff.
 * The reconstruction preserves uniform and linear divergence-free fields.
 */
export function reconstructInteriorFineFacesBalsara3D(
  outer: OuterFineFaceCube,
  fineDx: AmrPoint3D,
): InteriorFineFaceCube {
  const [h1, h2, h3] = fineDx
  if (!(h1 > 0 && h2 > 0 && h3 > 0 && Number.isFinite(h1 + h2 + h3))) {
    throw new KerrFluidError('invalid-input', 'Fine cell spacings must be positive and finite')
  }
  const a1 = h2 * h3
  const a2 = h1 * h3
  const a3 = h1 * h2

  // Normalized area-weighted fluxes ψ^d = A_{F,d} Φ^d so discrete divergence is pure difference sum.
  const d1 = new Float64Array(4)
  const d2 = new Float64Array(4)
  const d3 = new Float64Array(4)
  for (let idx = 0; idx < 4; idx++) {
    d1[idx] = a1 * (outer.x1High[idx]! - outer.x1Low[idx]!)
    d2[idx] = a2 * (outer.x2High[idx]! - outer.x2Low[idx]!)
    d3[idx] = a3 * (outer.x3High[idx]! - outer.x3Low[idx]!)
  }

  // Signs for quadrant index idx = u + 2 * v:
  // idx=0: (-1,-1), idx=1: (+1,-1), idx=2: (-1,+1), idx=3: (+1,+1)
  const su = [-1, 1, -1, 1] as const
  const sv = [-1, -1, 1, 1] as const

  let a12 = 0, a13 = 0, a123 = 0
  let b12 = 0, b23 = 0, b123 = 0
  let c13 = 0, c23 = 0, c123 = 0
  for (let idx = 0; idx < 4; idx++) {
    const sA = su[idx]!, sB = sv[idx]!, sAB = sA * sB
    const v1 = d1[idx]!, v2 = d2[idx]!, v3 = d3[idx]!
    a12 += sA * v1; a13 += sB * v1; a123 += sAB * v1
    b12 += sA * v2; b23 += sB * v2; b123 += sAB * v2
    c13 += sA * v3; c23 += sB * v3; c123 += sAB * v3
  }
  a12 *= 0.25; a13 *= 0.25; a123 *= 0.5
  b12 *= 0.25; b23 *= 0.25; b123 *= 0.5
  c13 *= 0.25; c23 *= 0.25; c123 *= 0.5

  const a11 = -0.5 * (b12 + c13)
  const b22 = -0.5 * (a12 + c23)
  const c33 = -0.5 * (a13 + b23)

  const a112 = -0.25 * c123, b122 = a112
  const a113 = -0.25 * b123, c133 = a113
  const b223 = -0.25 * a123, c233 = b223

  const x1Mid: [number, number, number, number] = [0, 0, 0, 0]
  const x2Mid: [number, number, number, number] = [0, 0, 0, 0]
  const x3Mid: [number, number, number, number] = [0, 0, 0, 0]

  for (let idx = 0; idx < 4; idx++) {
    const sA = su[idx]!, sB = sv[idx]!
    x1Mid[idx] = 0.5 * (outer.x1Low[idx]! + outer.x1High[idx]!) - (a11 + 0.5 * sA * a112 + 0.5 * sB * a113) / a1
    x2Mid[idx] = 0.5 * (outer.x2Low[idx]! + outer.x2High[idx]!) - (b22 + 0.5 * sA * b122 + 0.5 * sB * b223) / a2
    x3Mid[idx] = 0.5 * (outer.x3Low[idx]! + outer.x3High[idx]!) - (c33 + 0.5 * sA * c133 + 0.5 * sB * c233) / a3
  }

  return {x1Mid, x2Mid, x3Mid}
}

export interface StaggeredFaceProlongationOptions {
  slopeMode?: AmrSlopeMode
  /**
   * Optional fine-cell index range (inclusive-exclusive, in fineGeom coordinates including ghosts)
   * whose outer and internal faces should NOT be overwritten if they already belong to an existing fine interior.
   * When filling ghost halos around an existing fine patch, pass `preserveFineInterior: true` so the fine
   * patch's boundary and interior faces remain untouched and supply exact outer-face boundary constraints.
   */
  preserveFineInterior?: boolean
  /**
   * Optional coarse parent cell box [pi0, pi1) × [pj0, pj1) × [pk0, pk1) in global coarse indices.
   * Defaults to all coarse parents covering fineGeom (including ghost parents when `includeGhostParents` is true).
   */
  parentRange?: {
    pi0: number; pi1: number
    pj0: number; pj1: number
    pk0: number; pk1: number
  }
  includeGhostParents?: boolean
}

/**
 * Prolongate coarse staggered face magnetic fluxes Φ^d = √γ B^d from `coarseGeom` to `fineGeom`
 * using slope-limited outer face prolongation + Balsara (2001) divergence-free interior reconstruction.
 */
export function prolongateStaggeredPatch3D(
  cPhi1: Float64Array,
  cPhi2: Float64Array,
  cPhi3: Float64Array,
  coarseGeom: AmrPatchGeometry,
  fPhi1: Float64Array,
  fPhi2: Float64Array,
  fPhi3: Float64Array,
  fineGeom: AmrPatchGeometry,
  options: StaggeredFaceProlongationOptions = {},
): number {
  if (fineGeom.level !== coarseGeom.level + 1) {
    throw new KerrFluidError('invalid-input', 'Face prolongation requires fine level = coarse level + 1')
  }
  const mode = options.slopeMode ?? 'mc'
  const preserve = options.preserveFineInterior ?? false
  const cng = coarseGeom.ng, fng = fineGeom.ng
  const [fn1, fn2, fn3] = fineGeom.cells

  const globalFineI0 = fineGeom.box.i0 - fng
  const globalFineJ0 = fineGeom.box.j0 - fng
  const globalFineK0 = fineGeom.box.k0 - fng

  const pad = options.includeGhostParents ? Math.ceil(fng / 2) : 0
  const pr = options.parentRange ?? {
    pi0: (fineGeom.box.i0 >> 1) - pad,
    pi1: (fineGeom.box.i1 >> 1) + pad,
    pj0: (fineGeom.box.j0 >> 1) - pad,
    pj1: (fineGeom.box.j1 >> 1) + pad,
    pk0: (fineGeom.box.k0 >> 1) - pad,
    pk1: (fineGeom.box.k1 >> 1) + pad,
  }

  const isPreservedF1 = (fi: number, fj: number, fk: number) =>
    preserve && fi >= fng && fi <= fng + fn1 && fj >= fng && fj < fng + fn2 && fk >= fng && fk < fng + fn3
  const isPreservedF2 = (fi: number, fj: number, fk: number) =>
    preserve && fi >= fng && fi < fng + fn1 && fj >= fng && fj <= fng + fn2 && fk >= fng && fk < fng + fn3
  const isPreservedF3 = (fi: number, fj: number, fk: number) =>
    preserve && fi >= fng && fi < fng + fn1 && fj >= fng && fj < fng + fn2 && fk >= fng && fk <= fng + fn3

  const prolongF1Face = (ci: number, cj: number, ck: number): FaceQuadrants4 => {
    const phi0 = cPhi1[coarseGeom.f1Idx(ci, cj, ck)]!
    const phiUm = cj >= 1 ? cPhi1[coarseGeom.f1Idx(ci, cj - 1, ck)]! : phi0
    const phiUp = cj + 1 < coarseGeom.nx2 ? cPhi1[coarseGeom.f1Idx(ci, cj + 1, ck)]! : phi0
    const phiVm = ck >= 1 ? cPhi1[coarseGeom.f1Idx(ci, cj, ck - 1)]! : phi0
    const phiVp = ck + 1 < coarseGeom.nx3 ? cPhi1[coarseGeom.f1Idx(ci, cj, ck + 1)]! : phi0
    return prolongateOuterFaceFlux2D(phi0, phiUm, phiUp, phiVm, phiVp, mode)
  }

  const prolongF2Face = (ci: number, cj: number, ck: number): FaceQuadrants4 => {
    const phi0 = cPhi2[coarseGeom.f2Idx(ci, cj, ck)]!
    const phiUm = ci >= 1 ? cPhi2[coarseGeom.f2Idx(ci - 1, cj, ck)]! : phi0
    const phiUp = ci + 1 < coarseGeom.nx1 ? cPhi2[coarseGeom.f2Idx(ci + 1, cj, ck)]! : phi0
    const phiVm = ck >= 1 ? cPhi2[coarseGeom.f2Idx(ci, cj, ck - 1)]! : phi0
    const phiVp = ck + 1 < coarseGeom.nx3 ? cPhi2[coarseGeom.f2Idx(ci, cj, ck + 1)]! : phi0
    return prolongateOuterFaceFlux2D(phi0, phiUm, phiUp, phiVm, phiVp, mode)
  }

  const prolongF3Face = (ci: number, cj: number, ck: number): FaceQuadrants4 => {
    const phi0 = cPhi3[coarseGeom.f3Idx(ci, cj, ck)]!
    const phiUm = ci >= 1 ? cPhi3[coarseGeom.f3Idx(ci - 1, cj, ck)]! : phi0
    const phiUp = ci + 1 < coarseGeom.nx1 ? cPhi3[coarseGeom.f3Idx(ci + 1, cj, ck)]! : phi0
    const phiVm = cj >= 1 ? cPhi3[coarseGeom.f3Idx(ci, cj - 1, ck)]! : phi0
    const phiVp = cj + 1 < coarseGeom.nx2 ? cPhi3[coarseGeom.f3Idx(ci, cj + 1, ck)]! : phi0
    return prolongateOuterFaceFlux2D(phi0, phiUm, phiUp, phiVm, phiVp, mode)
  }

  const readOrProlongF1 = (ci: number, cj: number, ck: number, fi: number, fjBase: number, fkBase: number): FaceQuadrants4 => {
    if (
      fi >= 0 && fi <= fineGeom.nx1
      && fjBase >= 0 && fjBase + 1 < fineGeom.nx2
      && fkBase >= 0 && fkBase + 1 < fineGeom.nx3
      && isPreservedF1(fi, fjBase, fkBase)
    ) {
      return [
        fPhi1[fineGeom.f1Idx(fi, fjBase, fkBase)]!,
        fPhi1[fineGeom.f1Idx(fi, fjBase + 1, fkBase)]!,
        fPhi1[fineGeom.f1Idx(fi, fjBase, fkBase + 1)]!,
        fPhi1[fineGeom.f1Idx(fi, fjBase + 1, fkBase + 1)]!,
      ]
    }
    const q = prolongF1Face(ci, cj, ck)
    if (fi >= 0 && fi <= fineGeom.nx1) {
      const pairs = [[0, 0], [1, 0], [0, 1], [1, 1]] as const
      for (let idx = 0; idx < 4; idx++) {
        const fj = fjBase + pairs[idx]![0], fk = fkBase + pairs[idx]![1]
        if (fj >= 0 && fj < fineGeom.nx2 && fk >= 0 && fk < fineGeom.nx3 && !isPreservedF1(fi, fj, fk)) {
          fPhi1[fineGeom.f1Idx(fi, fj, fk)] = q[idx]!
        }
      }
    }
    return q
  }

  const readOrProlongF2 = (ci: number, cj: number, ck: number, fiBase: number, fj: number, fkBase: number): FaceQuadrants4 => {
    if (
      fiBase >= 0 && fiBase + 1 < fineGeom.nx1
      && fj >= 0 && fj <= fineGeom.nx2
      && fkBase >= 0 && fkBase + 1 < fineGeom.nx3
      && isPreservedF2(fiBase, fj, fkBase)
    ) {
      return [
        fPhi2[fineGeom.f2Idx(fiBase, fj, fkBase)]!,
        fPhi2[fineGeom.f2Idx(fiBase + 1, fj, fkBase)]!,
        fPhi2[fineGeom.f2Idx(fiBase, fj, fkBase + 1)]!,
        fPhi2[fineGeom.f2Idx(fiBase + 1, fj, fkBase + 1)]!,
      ]
    }
    const q = prolongF2Face(ci, cj, ck)
    if (fj >= 0 && fj <= fineGeom.nx2) {
      const pairs = [[0, 0], [1, 0], [0, 1], [1, 1]] as const
      for (let idx = 0; idx < 4; idx++) {
        const fi = fiBase + pairs[idx]![0], fk = fkBase + pairs[idx]![1]
        if (fi >= 0 && fi < fineGeom.nx1 && fk >= 0 && fk < fineGeom.nx3 && !isPreservedF2(fi, fj, fk)) {
          fPhi2[fineGeom.f2Idx(fi, fj, fk)] = q[idx]!
        }
      }
    }
    return q
  }

  const readOrProlongF3 = (ci: number, cj: number, ck: number, fiBase: number, fjBase: number, fk: number): FaceQuadrants4 => {
    if (
      fiBase >= 0 && fiBase + 1 < fineGeom.nx1
      && fjBase >= 0 && fjBase + 1 < fineGeom.nx2
      && fk >= 0 && fk <= fineGeom.nx3
      && isPreservedF3(fiBase, fjBase, fk)
    ) {
      return [
        fPhi3[fineGeom.f3Idx(fiBase, fjBase, fk)]!,
        fPhi3[fineGeom.f3Idx(fiBase + 1, fjBase, fk)]!,
        fPhi3[fineGeom.f3Idx(fiBase, fjBase + 1, fk)]!,
        fPhi3[fineGeom.f3Idx(fiBase + 1, fjBase + 1, fk)]!,
      ]
    }
    const q = prolongF3Face(ci, cj, ck)
    if (fk >= 0 && fk <= fineGeom.nx3) {
      const pairs = [[0, 0], [1, 0], [0, 1], [1, 1]] as const
      for (let idx = 0; idx < 4; idx++) {
        const fi = fiBase + pairs[idx]![0], fj = fjBase + pairs[idx]![1]
        if (fi >= 0 && fi < fineGeom.nx1 && fj >= 0 && fj < fineGeom.nx2 && !isPreservedF3(fi, fj, fk)) {
          fPhi3[fineGeom.f3Idx(fi, fj, fk)] = q[idx]!
        }
      }
    }
    return q
  }

  let prolongedParents = 0
  for (let pi = pr.pi0; pi < pr.pi1; pi++) {
    const ci = pi - coarseGeom.box.i0 + cng
    if (ci < 0 || ci >= coarseGeom.nx1) continue
    const fiBase = 2 * pi - globalFineI0
    for (let pj = pr.pj0; pj < pr.pj1; pj++) {
      const cj = pj - coarseGeom.box.j0 + cng
      if (cj < 0 || cj >= coarseGeom.nx2) continue
      const fjBase = 2 * pj - globalFineJ0
      for (let pk = pr.pk0; pk < pr.pk1; pk++) {
        const ck = pk - coarseGeom.box.k0 + cng
        if (ck < 0 || ck >= coarseGeom.nx3) continue
        const fkBase = 2 * pk - globalFineK0

        // Skip coarse parents already completely inside the preserved fine interior.
        if (
          preserve
          && fiBase >= fng && fiBase + 2 <= fng + fn1
          && fjBase >= fng && fjBase + 2 <= fng + fn2
          && fkBase >= fng && fkBase + 2 <= fng + fn3
        ) {
          continue
        }

        const x1Low = readOrProlongF1(ci, cj, ck, fiBase, fjBase, fkBase)
        const x1High = readOrProlongF1(ci + 1, cj, ck, fiBase + 2, fjBase, fkBase)
        const x2Low = readOrProlongF2(ci, cj, ck, fiBase, fjBase, fkBase)
        const x2High = readOrProlongF2(ci, cj + 1, ck, fiBase, fjBase + 2, fkBase)
        const x3Low = readOrProlongF3(ci, cj, ck, fiBase, fjBase, fkBase)
        const x3High = readOrProlongF3(ci, cj, ck + 1, fiBase, fjBase, fkBase + 2)

        const interior = reconstructInteriorFineFacesBalsara3D(
          {x1Low, x1High, x2Low, x2High, x3Low, x3High},
          fineGeom.dx,
        )

        const pairs = [[0, 0], [1, 0], [0, 1], [1, 1]] as const
        const fiMid = fiBase + 1
        if (fiMid >= 0 && fiMid <= fineGeom.nx1) {
          for (let idx = 0; idx < 4; idx++) {
            const fj = fjBase + pairs[idx]![0], fk = fkBase + pairs[idx]![1]
            if (fj >= 0 && fj < fineGeom.nx2 && fk >= 0 && fk < fineGeom.nx3 && !isPreservedF1(fiMid, fj, fk)) {
              fPhi1[fineGeom.f1Idx(fiMid, fj, fk)] = interior.x1Mid[idx]!
            }
          }
        }
        const fjMid = fjBase + 1
        if (fjMid >= 0 && fjMid <= fineGeom.nx2) {
          for (let idx = 0; idx < 4; idx++) {
            const fi = fiBase + pairs[idx]![0], fk = fkBase + pairs[idx]![1]
            if (fi >= 0 && fi < fineGeom.nx1 && fk >= 0 && fk < fineGeom.nx3 && !isPreservedF2(fi, fjMid, fk)) {
              fPhi2[fineGeom.f2Idx(fi, fjMid, fk)] = interior.x2Mid[idx]!
            }
          }
        }
        const fkMid = fkBase + 1
        if (fkMid >= 0 && fkMid <= fineGeom.nx3) {
          for (let idx = 0; idx < 4; idx++) {
            const fi = fiBase + pairs[idx]![0], fj = fjBase + pairs[idx]![1]
            if (fi >= 0 && fi < fineGeom.nx1 && fj >= 0 && fj < fineGeom.nx2 && !isPreservedF3(fi, fj, fkMid)) {
              fPhi3[fineGeom.f3Idx(fi, fj, fkMid)] = interior.x3Mid[idx]!
            }
          }
        }
        prolongedParents++
      }
    }
  }
  return prolongedParents
}
