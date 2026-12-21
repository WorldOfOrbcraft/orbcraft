// Building Block 1: 3D AMR patch geometry, 2:1 proper nesting, coarse-fine face/edge topology,
// and curved-metric sampling cache reusing `KerrFluidMetric`.

import {
  copyKerrFluidMetricSample,
  createKerrFluidMetricSample,
  isValidKerrFluidMetricSample,
  sqrtGamma3D,
} from './kerrFluidMetric'
import type {KerrFluidMetric, KerrFluidMetricSample} from './kerrFluidMetric'
import {KerrFluidError} from './kerrFluidPhysics'

export type AmrAxis = 0 | 1 | 2
export type AmrPoint3D = readonly [number, number, number]
export type AmrCellTriplet = readonly [number, number, number]

/** Half-open integer cell box [i0, i1) × [j0, j1) × [k0, k1) in level-local global cell indices. */
export interface AmrBox3D {
  readonly i0: number
  readonly i1: number
  readonly j0: number
  readonly j1: number
  readonly k0: number
  readonly k1: number
}

export interface AmrDomain3D {
  readonly x1: readonly [number, number]
  readonly x2: readonly [number, number]
  readonly x3: readonly [number, number]
}

export const AMR_DEFAULT_NG = 2
export const AMR_METRIC_STRIDE = 11 // alpha, beta1..3, g11, g12, g13, g22, g23, g33, sqrtGamma
export const AMR_DERIV_STRIDE = 30 // dAlpha(3) + dBeta(9) + dGamma(18)

export interface AmrPatchGeometry {
  readonly level: number
  readonly box: AmrBox3D
  readonly baseCells: AmrCellTriplet
  readonly cells: AmrCellTriplet
  readonly ng: number
  readonly nx1: number
  readonly nx2: number
  readonly nx3: number
  readonly totalCells: number
  readonly dx: AmrPoint3D
  readonly dV: number
  readonly domain: AmrDomain3D
  readonly x1c: Float64Array
  readonly x2c: Float64Array
  readonly x3c: Float64Array
  readonly x1f: Float64Array
  readonly x2f: Float64Array
  readonly x3f: Float64Array
  cellIdx(i: number, j: number, k: number): number
  f1Idx(i: number, j: number, k: number): number
  f2Idx(i: number, j: number, k: number): number
  f3Idx(i: number, j: number, k: number): number
}

/** Coarse-fine shared face linking one uncovered coarse cell to 4 fine sub-faces of `finePatchIndex`. */
export interface CoarseFineFacePair {
  readonly axis: AmrAxis
  /** +1 if coarse cell is on the negative side of the face (its +face), -1 if on the positive side (its -face). */
  readonly normalSign: 1 | -1
  readonly coarsePatchIndex: number
  readonly finePatchIndex: number
  /** Interior cell index (0-based) of the adjacent uncovered coarse cell. */
  readonly coarseCell: AmrCellTriplet
  /** Interior face index (0..n_axis) on the coarse patch. */
  readonly coarseFace: AmrCellTriplet
  /** Four fine interior face indices (0..n_axis) on the fine patch. */
  readonly fineFaces: readonly [AmrCellTriplet, AmrCellTriplet, AmrCellTriplet, AmrCellTriplet]
}

/** Touching coarse face around a coarse-fine edge, with `covered` indicating if overwritten by restriction. */
export interface CoarseEdgeFaceRef {
  readonly axis: AmrAxis
  /** Sign (+1 or -1) of this edge's contribution in the discrete curl RHS for this face. */
  readonly curlSign: 1 | -1
  /** Transverse spacing Δx_perp dividing the EMF difference. */
  readonly denomAxis: AmrAxis
  /** Interior face index (0-based, without ng) on the coarse patch. */
  readonly face: AmrCellTriplet
  readonly covered: boolean
}

/** Coarse-fine shared edge linking a coarse edge to 2 fine sub-edges and its 4 surrounding coarse faces. */
export interface CoarseFineEdgePair {
  readonly edgeAxis: AmrAxis
  readonly coarsePatchIndex: number
  readonly finePatchIndex: number
  /** Interior coarse edge index (without ng). */
  readonly coarseEdge: AmrCellTriplet
  /** Two fine interior edge indices (without ng) along `edgeAxis`. */
  readonly fineEdges: readonly [AmrCellTriplet, AmrCellTriplet]
  /** Up to 4 coarse faces sharing this edge (within domain bounds). */
  readonly coarseFaces: readonly CoarseEdgeFaceRef[]
}

export function createAmrBox3D(
  i0: number,
  i1: number,
  j0: number,
  j1: number,
  k0: number,
  k1: number,
): AmrBox3D {
  if (
    !Number.isInteger(i0) || !Number.isInteger(i1)
    || !Number.isInteger(j0) || !Number.isInteger(j1)
    || !Number.isInteger(k0) || !Number.isInteger(k1)
    || i1 <= i0 || j1 <= j0 || k1 <= k0
  ) {
    throw new KerrFluidError('invalid-input', 'AmrBox3D bounds must be integers with lo < hi', {
      i0, i1, j0, j1, k0, k1,
    })
  }
  return {i0, i1, j0, j1, k0, k1}
}

export function boxesOverlap3D(a: AmrBox3D, b: AmrBox3D): boolean {
  return a.i0 < b.i1 && b.i0 < a.i1 && a.j0 < b.j1 && b.j0 < a.j1 && a.k0 < b.k1 && b.k0 < a.k1
}

export function boxContains3D(outer: AmrBox3D, inner: AmrBox3D): boolean {
  return (
    outer.i0 <= inner.i0 && inner.i1 <= outer.i1
    && outer.j0 <= inner.j0 && inner.j1 <= outer.j1
    && outer.k0 <= inner.k0 && inner.k1 <= outer.k1
  )
}

/** Construct coordinate geometry and flat staggered indexers for an AMR patch at refinement `level` (2^level). */
export function createPatchGeometry(
  level: number,
  box: AmrBox3D,
  domain: AmrDomain3D,
  baseCells: AmrCellTriplet,
  ng = AMR_DEFAULT_NG,
): AmrPatchGeometry {
  if (!Number.isInteger(level) || level < 0 || level > 16) {
    throw new KerrFluidError('invalid-input', 'AMR level must be an integer in [0, 16]', {level})
  }
  if (!Number.isInteger(ng) || ng < 1) {
    throw new KerrFluidError('invalid-input', 'Ghost cell layer ng must be >= 1', {ng})
  }
  const [b1, b2, b3] = baseCells
  if (!Number.isInteger(b1) || !Number.isInteger(b2) || !Number.isInteger(b3) || b1 < 4 || b2 < 4 || b3 < 4) {
    throw new KerrFluidError('invalid-input', 'Base grid must have integer cell counts >= 4 along all 3 axes')
  }
  for (const [name, [lo, hi]] of [['x1', domain.x1], ['x2', domain.x2], ['x3', domain.x3]] as const) {
    if (!(Number.isFinite(lo) && Number.isFinite(hi) && hi > lo)) {
      throw new KerrFluidError('invalid-input', `Domain ${name} must satisfy finite min < max`, {min: lo, max: hi})
    }
  }
  const scale = 2 ** level
  const max1 = b1 * scale, max2 = b2 * scale, max3 = b3 * scale
  if (
    box.i0 < 0 || box.i1 > max1 || box.j0 < 0 || box.j1 > max2 || box.k0 < 0 || box.k1 > max3
  ) {
    throw new KerrFluidError('invalid-input', 'Patch box exceeds domain index bounds for its level', {level})
  }
  if (level > 0) {
    if (
      (box.i0 & 1) !== 0 || (box.i1 & 1) !== 0
      || (box.j0 & 1) !== 0 || (box.j1 & 1) !== 0
      || (box.k0 & 1) !== 0 || (box.k1 & 1) !== 0
    ) {
      throw new KerrFluidError('invalid-input', 'Refined patch bounds must align with coarse parent faces (even indices)', {level})
    }
  }

  const n1 = box.i1 - box.i0
  const n2 = box.j1 - box.j0
  const n3 = box.k1 - box.k0
  const nx1 = n1 + 2 * ng
  const nx2 = n2 + 2 * ng
  const nx3 = n3 + 2 * ng
  const totalCells = nx1 * nx2 * nx3

  const dx1 = (domain.x1[1] - domain.x1[0]) / max1
  const dx2 = (domain.x2[1] - domain.x2[0]) / max2
  const dx3 = (domain.x3[1] - domain.x3[0]) / max3
  const dV = dx1 * dx2 * dx3

  const x1c = new Float64Array(nx1)
  const x2c = new Float64Array(nx2)
  const x3c = new Float64Array(nx3)
  for (let i = 0; i < nx1; i++) x1c[i] = domain.x1[0] + (box.i0 + i - ng + 0.5) * dx1
  for (let j = 0; j < nx2; j++) x2c[j] = domain.x2[0] + (box.j0 + j - ng + 0.5) * dx2
  for (let k = 0; k < nx3; k++) x3c[k] = domain.x3[0] + (box.k0 + k - ng + 0.5) * dx3

  const x1f = new Float64Array(nx1 + 1)
  const x2f = new Float64Array(nx2 + 1)
  const x3f = new Float64Array(nx3 + 1)
  for (let i = 0; i <= nx1; i++) x1f[i] = domain.x1[0] + (box.i0 + i - ng) * dx1
  for (let j = 0; j <= nx2; j++) x2f[j] = domain.x2[0] + (box.j0 + j - ng) * dx2
  for (let k = 0; k <= nx3; k++) x3f[k] = domain.x3[0] + (box.k0 + k - ng) * dx3

  return {
    level,
    box,
    baseCells: [b1, b2, b3],
    cells: [n1, n2, n3],
    ng,
    nx1,
    nx2,
    nx3,
    totalCells,
    dx: [dx1, dx2, dx3],
    dV,
    domain: {x1: [domain.x1[0], domain.x1[1]], x2: [domain.x2[0], domain.x2[1]], x3: [domain.x3[0], domain.x3[1]]},
    x1c,
    x2c,
    x3c,
    x1f,
    x2f,
    x3f,
    cellIdx: (i, j, k) => (i * nx2 + j) * nx3 + k,
    f1Idx: (i, j, k) => (i * nx2 + j) * nx3 + k,
    f2Idx: (i, j, k) => (i * (nx2 + 1) + j) * nx3 + k,
    f3Idx: (i, j, k) => (i * nx2 + j) * (nx3 + 1) + k,
  }
}

function wrapCoord(v: number, n: number, periodic: boolean): number | null {
  if (v >= 0 && v < n) return v
  if (!periodic) return null
  return ((v % n) + n) % n
}

/**
 * Validate non-overlapping patches per level and 2:1 proper nesting across levels.
 * Every cell on level L >= 1 must have its parent and all 1-coarse-cell neighbors covered by level L-1.
 */
export function validateProperNesting2to1(
  levelBoxes: readonly (readonly AmrBox3D[])[],
  baseCells: AmrCellTriplet,
  periodic: readonly [boolean, boolean, boolean] = [false, false, false],
): void {
  if (levelBoxes.length === 0) {
    throw new KerrFluidError('invalid-input', 'AMR hierarchy must contain at least level 0')
  }
  const [b1, b2, b3] = baseCells
  if (levelBoxes[0]!.length !== 1) {
    throw new KerrFluidError('invalid-input', 'Level 0 must consist of a single full-domain root patch')
  }
  const root = levelBoxes[0]![0]!
  if (root.i0 !== 0 || root.i1 !== b1 || root.j0 !== 0 || root.j1 !== b2 || root.k0 !== 0 || root.k1 !== b3) {
    throw new KerrFluidError('invalid-input', 'Level 0 box must cover the full base domain [0, b1) × [0, b2) × [0, b3)')
  }

  for (let l = 0; l < levelBoxes.length; l++) {
    const boxes = levelBoxes[l]!
    for (let a = 0; a < boxes.length; a++) {
      for (let b = a + 1; b < boxes.length; b++) {
        if (boxesOverlap3D(boxes[a]!, boxes[b]!)) {
          throw new KerrFluidError('invalid-input', `Overlapping patches on AMR level ${l}`, {level: l})
        }
      }
    }
    if (l === 0) continue
    const parentScale = 2 ** (l - 1)
    const pN1 = b1 * parentScale, pN2 = b2 * parentScale, pN3 = b3 * parentScale
    const parentBoxes = levelBoxes[l - 1]!
    const isCoveredOnParent = (pi: number, pj: number, pk: number): boolean => {
      const wi = wrapCoord(pi, pN1, periodic[0])
      const wj = wrapCoord(pj, pN2, periodic[1])
      const wk = wrapCoord(pk, pN3, periodic[2])
      if (wi === null || wj === null || wk === null) return true // outside non-periodic outer domain
      for (const pb of parentBoxes) {
        if (wi >= pb.i0 && wi < pb.i1 && wj >= pb.j0 && wj < pb.j1 && wk >= pb.k0 && wk < pb.k1) return true
      }
      return false
    }

    for (const box of boxes) {
      if ((box.i0 & 1) || (box.i1 & 1) || (box.j0 & 1) || (box.j1 & 1) || (box.k0 & 1) || (box.k1 & 1)) {
        throw new KerrFluidError('invalid-input', `Patch on level ${l} is not aligned to parent level ${l - 1}`, {level: l})
      }
      const pi0 = box.i0 >> 1, pi1 = box.i1 >> 1
      const pj0 = box.j0 >> 1, pj1 = box.j1 >> 1
      const pk0 = box.k0 >> 1, pk1 = box.k1 >> 1
      for (let pi = pi0 - 1; pi <= pi1; pi++) {
        for (let pj = pj0 - 1; pj <= pj1; pj++) {
          for (let pk = pk0 - 1; pk <= pk1; pk++) {
            const onInterior = pi >= pi0 && pi < pi1 && pj >= pj0 && pj < pj1 && pk >= pk0 && pk < pk1
            // Check parent containment and 1-coarse-cell nesting buffer (for l >= 2)
            if ((onInterior || l >= 2) && !isCoveredOnParent(pi, pj, pk)) {
              throw new KerrFluidError(
                'invalid-input',
                `Patch on level ${l} violates 2:1 proper nesting at parent cell (${pi}, ${pj}, ${pk})`,
                {level: l, pi, pj, pk},
              )
            }
          }
        }
      }
    }
  }
}

/**
 * Discover all coarse-fine interface faces and shared boundary edges between `coarseGeom` (level L)
 * and all `fineGeoms` (level L+1).
 */
export function discoverCoarseFineInterfaces(
  coarseGeom: AmrPatchGeometry,
  fineGeoms: readonly AmrPatchGeometry[],
  periodic: readonly [boolean, boolean, boolean] = [false, false, false],
  coarsePatchIndex = 0,
): {faces: CoarseFineFacePair[]; edges: CoarseFineEdgePair[]} {
  const [cn1, cn2, cn3] = coarseGeom.cells
  const cBox = coarseGeom.box
  const totalCoarse = cn1 * cn2 * cn3
  // owner[c] = finePatchIndex if coarse cell is covered, else -1
  const owner = new Int32Array(totalCoarse).fill(-1)
  const localI = new Int32Array(totalCoarse)
  const localJ = new Int32Array(totalCoarse)
  const localK = new Int32Array(totalCoarse)

  const cFlat = (ci: number, cj: number, ck: number) => (ci * cn2 + cj) * cn3 + ck

  for (let pIdx = 0; pIdx < fineGeoms.length; pIdx++) {
    const fg = fineGeoms[pIdx]!
    if (fg.level !== coarseGeom.level + 1) {
      throw new KerrFluidError('invalid-input', 'Fine patch must be exactly one level above coarse patch')
    }
    const pi0 = fg.box.i0 >> 1, pi1 = fg.box.i1 >> 1
    const pj0 = fg.box.j0 >> 1, pj1 = fg.box.j1 >> 1
    const pk0 = fg.box.k0 >> 1, pk1 = fg.box.k1 >> 1
    for (let pi = pi0; pi < pi1; pi++) {
      const ci = pi - cBox.i0
      if (ci < 0 || ci >= cn1) continue
      for (let pj = pj0; pj < pj1; pj++) {
        const cj = pj - cBox.j0
        if (cj < 0 || cj >= cn2) continue
        for (let pk = pk0; pk < pk1; pk++) {
          const ck = pk - cBox.k0
          if (ck < 0 || ck >= cn3) continue
          const f = cFlat(ci, cj, ck)
          owner[f] = pIdx
          localI[f] = (pi - pi0) * 2
          localJ[f] = (pj - pj0) * 2
          localK[f] = (pk - pk0) * 2
        }
      }
    }
  }

  const globalCells1 = coarseGeom.baseCells[0] * (2 ** coarseGeom.level)
  const globalCells2 = coarseGeom.baseCells[1] * (2 ** coarseGeom.level)
  const globalCells3 = coarseGeom.baseCells[2] * (2 ** coarseGeom.level)
  const coarseCoversFullAxis: readonly [boolean, boolean, boolean] = [
    cn1 === globalCells1,
    cn2 === globalCells2,
    cn3 === globalCells3,
  ]

  const resolveCoarseCell = (ci: number, cj: number, ck: number): [number, number, number] | null => {
    const ri = coarseCoversFullAxis[0] ? wrapCoord(ci, cn1, periodic[0]) : (ci >= 0 && ci < cn1 ? ci : null)
    const rj = coarseCoversFullAxis[1] ? wrapCoord(cj, cn2, periodic[1]) : (cj >= 0 && cj < cn2 ? cj : null)
    const rk = coarseCoversFullAxis[2] ? wrapCoord(ck, cn3, periodic[2]) : (ck >= 0 && ck < cn3 ? ck : null)
    if (ri === null || rj === null || rk === null) return null
    return [ri, rj, rk]
  }

  const faces: CoarseFineFacePair[] = []
  // Scan all coarse-fine faces along each axis
  for (let pIdx = 0; pIdx < fineGeoms.length; pIdx++) {
    const fg = fineGeoms[pIdx]!
    const [fn1, fn2, fn3] = fg.cells
    const pi0 = fg.box.i0 >> 1, pi1 = fg.box.i1 >> 1
    const pj0 = fg.box.j0 >> 1, pj1 = fg.box.j1 >> 1
    const pk0 = fg.box.k0 >> 1, pk1 = fg.box.k1 >> 1

    // Axis 0 faces: low face at pi0 (adjacent coarse pi0 - 1), high face at pi1 (adjacent coarse pi1)
    for (const [isHigh, piFineSide, piCoarseSide, fFaceI, cFaceOffset] of [
      [false, pi0, pi0 - 1, 0, 1],
      [true, pi1 - 1, pi1, fn1, 0],
    ] as const) {
      const ciFine = piFineSide - cBox.i0
      if (ciFine < 0 || ciFine >= cn1) continue
      for (let pj = pj0; pj < pj1; pj++) {
        const cj = pj - cBox.j0
        if (cj < 0 || cj >= cn2) continue
        for (let pk = pk0; pk < pk1; pk++) {
          const ck = pk - cBox.k0
          if (ck < 0 || ck >= cn3) continue
          const adj = resolveCoarseCell(piCoarseSide - cBox.i0, cj, ck)
          if (!adj) continue
          const [aci, acj, ack] = adj
          if (owner[cFlat(aci, acj, ack)]! >= 0) continue // fine-fine interface, not coarse-fine
          const fj = (pj - pj0) * 2
          const fk = (pk - pk0) * 2
          faces.push({
            axis: 0,
            normalSign: isHigh ? -1 : 1,
            coarsePatchIndex,
            finePatchIndex: pIdx,
            coarseCell: [aci, acj, ack],
            coarseFace: [aci + cFaceOffset, acj, ack],
            fineFaces: [
              [fFaceI, fj, fk],
              [fFaceI, fj + 1, fk],
              [fFaceI, fj, fk + 1],
              [fFaceI, fj + 1, fk + 1],
            ],
          })
        }
      }
    }

    // Axis 1 faces
    for (const [isHigh, pjFineSide, pjCoarseSide, fFaceJ, cFaceOffset] of [
      [false, pj0, pj0 - 1, 0, 1],
      [true, pj1 - 1, pj1, fn2, 0],
    ] as const) {
      const cjFine = pjFineSide - cBox.j0
      if (cjFine < 0 || cjFine >= cn2) continue
      for (let pi = pi0; pi < pi1; pi++) {
        const ci = pi - cBox.i0
        if (ci < 0 || ci >= cn1) continue
        for (let pk = pk0; pk < pk1; pk++) {
          const ck = pk - cBox.k0
          if (ck < 0 || ck >= cn3) continue
          const adj = resolveCoarseCell(ci, pjCoarseSide - cBox.j0, ck)
          if (!adj) continue
          const [aci, acj, ack] = adj
          if (owner[cFlat(aci, acj, ack)]! >= 0) continue
          const fi = (pi - pi0) * 2
          const fk = (pk - pk0) * 2
          faces.push({
            axis: 1,
            normalSign: isHigh ? -1 : 1,
            coarsePatchIndex,
            finePatchIndex: pIdx,
            coarseCell: [aci, acj, ack],
            coarseFace: [aci, acj + cFaceOffset, ack],
            fineFaces: [
              [fi, fFaceJ, fk],
              [fi + 1, fFaceJ, fk],
              [fi, fFaceJ, fk + 1],
              [fi + 1, fFaceJ, fk + 1],
            ],
          })
        }
      }
    }

    // Axis 2 faces
    for (const [isHigh, pkFineSide, pkCoarseSide, fFaceK, cFaceOffset] of [
      [false, pk0, pk0 - 1, 0, 1],
      [true, pk1 - 1, pk1, fn3, 0],
    ] as const) {
      const ckFine = pkFineSide - cBox.k0
      if (ckFine < 0 || ckFine >= cn3) continue
      for (let pi = pi0; pi < pi1; pi++) {
        const ci = pi - cBox.i0
        if (ci < 0 || ci >= cn1) continue
        for (let pj = pj0; pj < pj1; pj++) {
          const cj = pj - cBox.j0
          if (cj < 0 || cj >= cn2) continue
          const adj = resolveCoarseCell(ci, cj, pkCoarseSide - cBox.k0)
          if (!adj) continue
          const [aci, acj, ack] = adj
          if (owner[cFlat(aci, acj, ack)]! >= 0) continue
          const fi = (pi - pi0) * 2
          const fj = (pj - pj0) * 2
          faces.push({
            axis: 2,
            normalSign: isHigh ? -1 : 1,
            coarsePatchIndex,
            finePatchIndex: pIdx,
            coarseCell: [aci, acj, ack],
            coarseFace: [aci, acj, ack + cFaceOffset],
            fineFaces: [
              [fi, fj, fFaceK],
              [fi + 1, fj, fFaceK],
              [fi, fj + 1, fFaceK],
              [fi + 1, fj + 1, fFaceK],
            ],
          })
        }
      }
    }
  }

  // Scan coarse edges that border both covered and uncovered coarse cells.
  const edges: CoarseFineEdgePair[] = []
  const isCoveredCell = (ci: number, cj: number, ck: number): number => {
    const r = resolveCoarseCell(ci, cj, ck)
    if (!r) return -2 // outside non-periodic domain
    return owner[cFlat(r[0], r[1], r[2])]!
  }

  // Note: When an edge sits at the periodic seam (e.g. ie === cn1 when periodic),
  // we emit it at the canonical index ie === 0 (or both if needed; wait: on coarse grid,
  // ie === 0 and ie === cn1 represent the same periodic face/edge! Emitting for 0 <= ie <= cn1
  // when non-periodic, and 0 <= ie < cn1 when periodic? Wait: in finite-volume staggered CT,
  // both Phi1[NG] and Phi1[NG + n1] exist as boundary copies! Let's emit for 0 <= ie <= cn1
  // ONLY for edges where the coarse face index lies in [0..n], OR handle periodic seam cleanly!)
  // Let's check carefully: in `kerrFluidSolver.ts`, interior x1-faces are i = NG..NG+n1 (both endpoints!),
  // and `fillGhostFaces` wraps periodic faces. Wait: at i = NG + n1, Phi1[NG+n1] is evolved identically
  // to Phi1[NG] via periodic ghost cells/faces!
  // So if a fine patch touches i = 0 (periodic with i = n1), BOTH coarse edge i = 0 AND coarse edge i = n1
  // border the fine patch on one side and uncovered coarse cells on the other!
  // Therefore, checking 0 <= ie <= cn1 for non-periodic AND periodic ensures BOTH Phi1[NG] and Phi1[NG+n1]
  // stay consistent on the coarse grid! Wait: let's make sure the fine-edge accumulator doesn't double-count
  // if we map coarse edge -> fine edge. Each coarse edge pair carries its own (coarseEdge, fineEdges),
  // and only affects the coarse faces that actually exist in [0..cn_axis] on `coarseGeom`!

  const addFaceIfValid = (
    out: CoarseEdgeFaceRef[],
    axis: AmrAxis,
    curlSign: 1 | -1,
    denomAxis: AmrAxis,
    fi: number,
    fj: number,
    fk: number,
    cellA: readonly [number, number, number],
    cellB: readonly [number, number, number],
  ) => {
    const inRange =
      axis === 0 ? (fi >= 0 && fi <= cn1 && fj >= 0 && fj < cn2 && fk >= 0 && fk < cn3)
        : axis === 1 ? (fi >= 0 && fi < cn1 && fj >= 0 && fj <= cn2 && fk >= 0 && fk < cn3)
          : (fi >= 0 && fi < cn1 && fj >= 0 && fj < cn2 && fk >= 0 && fk <= cn3)
    if (!inRange) return
    const oA = isCoveredCell(cellA[0], cellA[1], cellA[2])
    const oB = isCoveredCell(cellB[0], cellB[1], cellB[2])
    // If neither side is an interior coarse cell, skip
    if (oA === -2 && oB === -2) return
    const covered = oA >= 0 || oB >= 0
    out.push({axis, curlSign, denomAxis, face: [fi, fj, fk], covered})
  }

  // Helper to get the fine sub-edge coordinates given a covered adjacent coarse cell (ci, cj, ck)
  const fineEdgeInOwner = (
    pIdx: number,
    edgeAxis: AmrAxis,
    ie: number,
    je: number,
    ke: number,
    cellCi: number,
    cellCj: number,
    cellCk: number,
  ): [AmrCellTriplet, AmrCellTriplet] => {
    const r = resolveCoarseCell(cellCi, cellCj, cellCk)!
    const fg = fineGeoms[pIdx]!
    const f = cFlat(r[0], r[1], r[2])
    const li = localI[f]!, lj = localJ[f]!, lk = localK[f]!
    // Offset from the covered coarse cell center to the edge:
    // If r[0] wrapped periodically, compare against wrapped edge or direct delta
    const di = cellCi === r[0] ? (ie - r[0]) : (ie > r[0] ? 1 : 0)
    const dj = cellCj === r[1] ? (je - r[1]) : (je > r[1] ? 1 : 0)
    const dk = cellCk === r[2] ? (ke - r[2]) : (ke > r[2] ? 1 : 0)
    // Wait: if cellCi was -1 (wrapped to cn1 - 1), and ie = 0, then edge is at the +face of cn1 - 1 (offset 1)!
    // If cellCi was cn1 (wrapped to 0), and ie = cn1, then edge is at the -face of 0 (offset 0)!
    const offI = cellCi < 0 ? 1 : cellCi >= cn1 ? 0 : (ie - cellCi)
    const offJ = cellCj < 0 ? 1 : cellCj >= cn2 ? 0 : (je - cellCj)
    const offK = cellCk < 0 ? 1 : cellCk >= cn3 ? 0 : (ke - cellCk)
    void di; void dj; void dk; void fg
    if (edgeAxis === 0) {
      const fi = li, fj = lj + 2 * offJ, fk = lk + 2 * offK
      return [[fi, fj, fk], [fi + 1, fj, fk]]
    }
    if (edgeAxis === 1) {
      const fi = li + 2 * offI, fj = lj, fk = lk + 2 * offK
      return [[fi, fj, fk], [fi, fj + 1, fk]]
    }
    const fi = li + 2 * offI, fj = lj + 2 * offJ, fk = lk
    return [[fi, fj, fk], [fi, fj, fk + 1]]
  }

  // Edge 3 (along x3): ie in [0..cn1], je in [0..cn2], ke in [0..cn3-1]
  for (let ie = 0; ie <= cn1; ie++) {
    for (let je = 0; je <= cn2; je++) {
      for (let ke = 0; ke < cn3; ke++) {
        const nbrs: [number, number, number][] = [
          [ie - 1, je - 1, ke],
          [ie, je - 1, ke],
          [ie - 1, je, ke],
          [ie, je, ke],
        ]
        let covIdx = -1
        let covCell: [number, number, number] | null = null
        let hasUncovered = false
        for (const nb of nbrs) {
          const o = isCoveredCell(nb[0], nb[1], nb[2])
          if (o >= 0) {
            if (covIdx < 0) { covIdx = o; covCell = nb }
          } else if (o === -1) {
            hasUncovered = true
          }
        }
        if (covIdx < 0 || !hasUncovered || !covCell) continue
        const cFaces: CoarseEdgeFaceRef[] = []
        // dPhi1/dt = -(emf3[i,j+1,k] - emf3[i,j,k])/dx2 => face (ie, je-1, ke) gets -1, face (ie, je, ke) gets +1
        addFaceIfValid(cFaces, 0, -1, 1, ie, je - 1, ke, [ie - 1, je - 1, ke], [ie, je - 1, ke])
        addFaceIfValid(cFaces, 0, 1, 1, ie, je, ke, [ie - 1, je, ke], [ie, je, ke])
        // dPhi2/dt = +(emf3[i+1,j,k] - emf3[i,j,k])/dx1 => face (ie-1, je, ke) gets +1, face (ie, je, ke) gets -1
        addFaceIfValid(cFaces, 1, 1, 0, ie - 1, je, ke, [ie - 1, je - 1, ke], [ie - 1, je, ke])
        addFaceIfValid(cFaces, 1, -1, 0, ie, je, ke, [ie, je - 1, ke], [ie, je, ke])
        if (cFaces.some(f => !f.covered)) {
          edges.push({
            edgeAxis: 2,
            coarsePatchIndex,
            finePatchIndex: covIdx,
            coarseEdge: [ie, je, ke],
            fineEdges: fineEdgeInOwner(covIdx, 2, ie, je, ke, covCell[0], covCell[1], covCell[2]),
            coarseFaces: cFaces,
          })
        }
      }
    }
  }

  // Edge 1 (along x1): ie in [0..cn1-1], je in [0..cn2], ke in [0..cn3]
  for (let ie = 0; ie < cn1; ie++) {
    for (let je = 0; je <= cn2; je++) {
      for (let ke = 0; ke <= cn3; ke++) {
        const nbrs: [number, number, number][] = [
          [ie, je - 1, ke - 1],
          [ie, je, ke - 1],
          [ie, je - 1, ke],
          [ie, je, ke],
        ]
        let covIdx = -1
        let covCell: [number, number, number] | null = null
        let hasUncovered = false
        for (const nb of nbrs) {
          const o = isCoveredCell(nb[0], nb[1], nb[2])
          if (o >= 0) {
            if (covIdx < 0) { covIdx = o; covCell = nb }
          } else if (o === -1) {
            hasUncovered = true
          }
        }
        if (covIdx < 0 || !hasUncovered || !covCell) continue
        const cFaces: CoarseEdgeFaceRef[] = []
        // dPhi2/dt = -(emf1[i,j,k+1] - emf1[i,j,k])/dx3 => face (ie, je, ke-1) gets -1, face (ie, je, ke) gets +1
        addFaceIfValid(cFaces, 1, -1, 2, ie, je, ke - 1, [ie, je - 1, ke - 1], [ie, je, ke - 1])
        addFaceIfValid(cFaces, 1, 1, 2, ie, je, ke, [ie, je - 1, ke], [ie, je, ke])
        // dPhi3/dt = +(emf1[i,j+1,k] - emf1[i,j,k])/dx2 => face (ie, je-1, ke) gets +1, face (ie, je, ke) gets -1
        addFaceIfValid(cFaces, 2, 1, 1, ie, je - 1, ke, [ie, je - 1, ke - 1], [ie, je - 1, ke])
        addFaceIfValid(cFaces, 2, -1, 1, ie, je, ke, [ie, je, ke - 1], [ie, je, ke])
        if (cFaces.some(f => !f.covered)) {
          edges.push({
            edgeAxis: 0,
            coarsePatchIndex,
            finePatchIndex: covIdx,
            coarseEdge: [ie, je, ke],
            fineEdges: fineEdgeInOwner(covIdx, 0, ie, je, ke, covCell[0], covCell[1], covCell[2]),
            coarseFaces: cFaces,
          })
        }
      }
    }
  }

  // Edge 2 (along x2): ie in [0..cn1], je in [0..cn2-1], ke in [0..cn3]
  for (let ie = 0; ie <= cn1; ie++) {
    for (let je = 0; je < cn2; je++) {
      for (let ke = 0; ke <= cn3; ke++) {
        const nbrs: [number, number, number][] = [
          [ie - 1, je, ke - 1],
          [ie - 1, je, ke],
          [ie, je, ke - 1],
          [ie, je, ke],
        ]
        let covIdx = -1
        let covCell: [number, number, number] | null = null
        let hasUncovered = false
        for (const nb of nbrs) {
          const o = isCoveredCell(nb[0], nb[1], nb[2])
          if (o >= 0) {
            if (covIdx < 0) { covIdx = o; covCell = nb }
          } else if (o === -1) {
            hasUncovered = true
          }
        }
        if (covIdx < 0 || !hasUncovered || !covCell) continue
        const cFaces: CoarseEdgeFaceRef[] = []
        // dPhi3/dt = -(emf2[i+1,j,k] - emf2[i,j,k])/dx1 => face (ie-1, je, ke) gets -1, face (ie, je, ke) gets +1
        addFaceIfValid(cFaces, 2, -1, 0, ie - 1, je, ke, [ie - 1, je, ke - 1], [ie - 1, je, ke])
        addFaceIfValid(cFaces, 2, 1, 0, ie, je, ke, [ie, je, ke - 1], [ie, je, ke])
        // dPhi1/dt = +(emf2[i,j,k+1] - emf2[i,j,k])/dx3 => face (ie, je, ke-1) gets +1, face (ie, je, ke) gets -1
        addFaceIfValid(cFaces, 0, 1, 2, ie, je, ke - 1, [ie - 1, je, ke - 1], [ie, je, ke - 1])
        addFaceIfValid(cFaces, 0, -1, 2, ie, je, ke, [ie - 1, je, ke], [ie, je, ke])
        if (cFaces.some(f => !f.covered)) {
          edges.push({
            edgeAxis: 1,
            coarsePatchIndex,
            finePatchIndex: covIdx,
            coarseEdge: [ie, je, ke],
            fineEdges: fineEdgeInOwner(covIdx, 1, ie, je, ke, covCell[0], covCell[1], covCell[2]),
            coarseFaces: cFaces,
          })
        }
      }
    }
  }

  return {faces, edges}
}

/** Packed metric + derivatives cache for all cells (including ghosts) and active faces of an AMR patch. */
export class AmrMetricCache3D {
  readonly cellMet: Float64Array
  readonly cellDerivs: Float64Array
  readonly f1Met: Float64Array
  readonly f2Met: Float64Array
  readonly f3Met: Float64Array

  constructor(readonly geom: AmrPatchGeometry, metric: KerrFluidMetric) {
    const {nx1, nx2, nx3, ng, cells: [n1, n2, n3], totalCells} = geom
    const g = createKerrFluidMetricSample()
    this.cellMet = new Float64Array(totalCells * AMR_METRIC_STRIDE)
    this.cellDerivs = new Float64Array(totalCells * AMR_DERIV_STRIDE)

    for (let i = 0; i < nx1; i++) {
      for (let j = 0; j < nx2; j++) {
        for (let k = 0; k < nx3; k++) {
          const c = geom.cellIdx(i, j, k)
          const px1 = geom.x1c[i]!, px2 = geom.x2c[j]!, px3 = geom.x3c[k]!
          metric.sample(px1, px2, px3, g)
          if (!isValidKerrFluidMetricSample(g)) {
            throw new KerrFluidError('invalid-metric', `Metric invalid at (${px1}, ${px2}, ${px3})`, {x1: px1, x2: px2, x3: px3})
          }
          writeAmrMetric(this.cellMet, c * AMR_METRIC_STRIDE, g, sqrtGamma3D(g))
          writeAmrDerivs(this.cellDerivs, c * AMR_DERIV_STRIDE, g)
        }
      }
    }

    const f1Len = (nx1 + 1) * nx2 * nx3
    const f2Len = nx1 * (nx2 + 1) * nx3
    const f3Len = nx1 * nx2 * (nx3 + 1)
    this.f1Met = new Float64Array(f1Len * AMR_METRIC_STRIDE)
    this.f2Met = new Float64Array(f2Len * AMR_METRIC_STRIDE)
    this.f3Met = new Float64Array(f3Len * AMR_METRIC_STRIDE)

    const sampleFace = (dst: Float64Array, fIdx: number, px1: number, px2: number, px3: number) => {
      metric.sample(px1, px2, px3, g)
      if (!isValidKerrFluidMetricSample(g)) {
        throw new KerrFluidError('invalid-metric', `Metric invalid at face (${px1}, ${px2}, ${px3})`, {x1: px1, x2: px2, x3: px3})
      }
      writeAmrMetric(dst, fIdx * AMR_METRIC_STRIDE, g, sqrtGamma3D(g))
    }

    for (let i = ng; i <= ng + n1; i++) {
      for (let j = 0; j < nx2; j++) {
        for (let k = 0; k < nx3; k++) {
          sampleFace(this.f1Met, geom.f1Idx(i, j, k), geom.x1f[i]!, geom.x2c[j]!, geom.x3c[k]!)
        }
      }
    }
    for (let i = 0; i < nx1; i++) {
      for (let j = ng; j <= ng + n2; j++) {
        for (let k = 0; k < nx3; k++) {
          sampleFace(this.f2Met, geom.f2Idx(i, j, k), geom.x1c[i]!, geom.x2f[j]!, geom.x3c[k]!)
        }
      }
    }
    for (let i = 0; i < nx1; i++) {
      for (let j = 0; j < nx2; j++) {
        for (let k = ng; k <= ng + n3; k++) {
          sampleFace(this.f3Met, geom.f3Idx(i, j, k), geom.x1c[i]!, geom.x2c[j]!, geom.x3f[k]!)
        }
      }
    }
  }

  cellSqrtGamma(c: number): number {
    return this.cellMet[c * AMR_METRIC_STRIDE + 10]!
  }

  readCellMetric(c: number, out: KerrFluidMetricSample, withDerivs = false): KerrFluidMetricSample {
    readAmrMetric(this.cellMet, c * AMR_METRIC_STRIDE, out)
    if (withDerivs) readAmrDerivs(this.cellDerivs, c * AMR_DERIV_STRIDE, out)
    return out
  }

  copyCellMetric(i: number, j: number, k: number): KerrFluidMetricSample {
    const c = this.geom.cellIdx(i + this.geom.ng, j + this.geom.ng, k + this.geom.ng)
    const g = createKerrFluidMetricSample()
    this.readCellMetric(c, g, true)
    return copyKerrFluidMetricSample(g)
  }
}

export function writeAmrMetric(dst: Float64Array, base: number, g: Readonly<KerrFluidMetricSample>, sg: number): void {
  dst[base] = g.alpha
  dst[base + 1] = g.beta1; dst[base + 2] = g.beta2; dst[base + 3] = g.beta3
  dst[base + 4] = g.g11; dst[base + 5] = g.g12; dst[base + 6] = g.g13
  dst[base + 7] = g.g22; dst[base + 8] = g.g23; dst[base + 9] = g.g33
  dst[base + 10] = sg
}

export function readAmrMetric(src: Float64Array, base: number, out: KerrFluidMetricSample): void {
  out.alpha = src[base]!
  out.beta1 = src[base + 1]!; out.beta2 = src[base + 2]!; out.beta3 = src[base + 3]!
  out.g11 = src[base + 4]!; out.g12 = src[base + 5]!; out.g13 = src[base + 6]!
  out.g22 = src[base + 7]!; out.g23 = src[base + 8]!; out.g33 = src[base + 9]!
}

export function writeAmrDerivs(dst: Float64Array, base: number, g: Readonly<KerrFluidMetricSample>): void {
  dst.set(g.dAlpha, base)
  dst.set(g.dBeta, base + 3)
  dst.set(g.dGamma, base + 12)
}

export function readAmrDerivs(src: Float64Array, base: number, out: KerrFluidMetricSample): void {
  for (let i = 0; i < 3; i++) out.dAlpha[i] = src[base + i]!
  for (let i = 0; i < 9; i++) out.dBeta[i] = src[base + 3 + i]!
  for (let i = 0; i < 18; i++) out.dGamma[i] = src[base + 12 + i]!
}
