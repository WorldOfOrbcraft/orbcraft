// Building Block 9: Multi-physics GRMHD error tagging (Löhner, current shear, σ, W) and 2:1 box clustering.

import {createKerrFluidMetricSample} from './kerrFluidMetric'
import {evaluateKerrFluid, KerrFluidError, KerrFluidWork} from './kerrFluidPhysics'
import type {KerrFluidEos, KerrFluidPrimitive} from './kerrFluidPhysics'
import {createAmrBox3D} from './magneticAmrTopology'
import type {AmrBox3D, AmrCellTriplet, AmrMetricCache3D, AmrPatchGeometry} from './magneticAmrTopology'

export type AmrTagDecision = 'refine' | 'coarsen' | 'keep'

export interface AmrTaggingCriteria {
  refineAbove?: number
  coarsenBelow?: number
  lohnerFilter?: number
  weights?: {
    density?: number
    pressure?: number
    magneticEnergy?: number
    currentShear?: number
  }
  /** Optional physical magnetization σ = b²/(ρh) threshold triggering refinement. */
  sigmaThreshold?: number
  /** Optional Lorentz factor W threshold triggering refinement. */
  lorentzThreshold?: number
  /** Safety halo radius in cells around tagged cells, default 1. */
  bufferCells?: number
}

export interface AmrErrorTagReport {
  readonly indicators: Float64Array
  readonly decisions: AmrTagDecision[]
  readonly taggedMask: Uint8Array
  readonly maxIndicator: number
  readonly refineCount: number
  readonly coarsenCount: number
}

/**
 * Evaluate multi-physics GRMHD error indicators over interior cells of a patch:
 * Löhner (1987) normalized 2nd-derivative indicators on (ρ, p, b²), discrete current shear |∇×B|Δx/|B|,
 * and optional magnetization σ and Lorentz factor W thresholds, with hysteresis.
 */
export function computeGrmhdErrorIndicators3D(
  p: readonly Float64Array[],
  geom: AmrPatchGeometry,
  metricCache: AmrMetricCache3D,
  eos: KerrFluidEos,
  criteria: AmrTaggingCriteria = {},
): AmrErrorTagReport {
  const refineAbove = criteria.refineAbove ?? 0.25
  const coarsenBelow = criteria.coarsenBelow ?? 0.05
  if (!(coarsenBelow >= 0 && coarsenBelow < refineAbove && refineAbove <= 10)) {
    throw new KerrFluidError('invalid-input', 'Tagging requires 0 <= coarsenBelow < refineAbove <= 10')
  }
  const epsL = criteria.lohnerFilter ?? 0.05
  const wRho = criteria.weights?.density ?? 1
  const wP = criteria.weights?.pressure ?? 1
  const wB2 = criteria.weights?.magneticEnergy ?? 1
  const wCurl = criteria.weights?.currentShear ?? 0.5
  const sigmaThresh = criteria.sigmaThreshold ?? Infinity
  const lorentzThresh = criteria.lorentzThreshold ?? Infinity

  const {ng, nx1, nx2, nx3, cells: [n1, n2, n3], dx: [dx1, dx2, dx3], totalCells} = geom
  const b2Arr = new Float64Array(totalCells)
  const wArr = new Float64Array(totalCells)
  const sigmaArr = new Float64Array(totalCells)

  const g = createKerrFluidMetricSample()
  const work = new KerrFluidWork()
  const prim: KerrFluidPrimitive = {rho: 1, p: 1, v1: 0, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}

  // Evaluate b², W, σ on interior + 1 ghost layer for 3D stencil.
  for (let i = ng - 1; i <= ng + n1; i++) {
    for (let j = ng - 1; j <= ng + n2; j++) {
      for (let k = ng - 1; k <= ng + n3; k++) {
        const c = geom.cellIdx(i, j, k)
        metricCache.readCellMetric(c, g, false)
        prim.rho = p[0]![c]!; prim.p = p[1]![c]!
        prim.v1 = p[2]![c]!; prim.v2 = p[3]![c]!; prim.v3 = p[4]![c]!
        prim.b1 = p[5]![c]!; prim.b2 = p[6]![c]!; prim.b3 = p[7]![c]!
        if (evaluateKerrFluid(prim, g, eos, work)) {
          b2Arr[c] = work.b2
          wArr[c] = work.W
          sigmaArr[c] = work.b2 / Math.max(work.rhoh, 1e-30)
        }
      }
    }
  }

  const lohner = (arr: Float64Array, i: number, j: number, k: number): number => {
    const c = geom.cellIdx(i, j, k)
    const v0 = arr[c]!
    const s1 = nx2 * nx3, s2 = nx3, s3 = 1
    let num = 0, den = 0
    for (const step of [s1, s2, s3]) {
      const vm = arr[c - step]!, vp = arr[c + step]!
      const d2 = vp - 2 * v0 + vm
      const d1 = Math.abs(vp - v0) + Math.abs(v0 - vm) + epsL * (Math.abs(vp) + 2 * Math.abs(v0) + Math.abs(vm))
      num += d2 * d2
      den += d1 * d1
    }
    return den > 1e-30 ? Math.sqrt(num / den) : 0
  }

  const count = n1 * n2 * n3
  const indicators = new Float64Array(count)
  const decisions: AmrTagDecision[] = new Array(count)
  const taggedMask = new Uint8Array(count)

  let maxIndicator = 0
  let refineCount = 0
  let coarsenCount = 0
  const s1 = nx2 * nx3, s2 = nx3, s3 = 1

  for (let i = 0; i < n1; i++) {
    const ii = i + ng
    for (let j = 0; j < n2; j++) {
      const jj = j + ng
      for (let k = 0; k < n3; k++) {
        const kk = k + ng
        const c = geom.cellIdx(ii, jj, kk)
        const lRho = wRho * lohner(p[0]!, ii, jj, kk)
        const lP = wP * lohner(p[1]!, ii, jj, kk)
        const lB2 = wB2 * lohner(b2Arr, ii, jj, kk)

        // Discrete coordinate curl |∇×B| scaled by cell spacing and field magnitude
        const db3d2 = 0.5 * (p[7]![c + s2]! - p[7]![c - s2]!) / dx2
        const db2d3 = 0.5 * (p[6]![c + s3]! - p[6]![c - s3]!) / dx3
        const db1d3 = 0.5 * (p[5]![c + s3]! - p[5]![c - s3]!) / dx3
        const db3d1 = 0.5 * (p[7]![c + s1]! - p[7]![c - s1]!) / dx1
        const db2d1 = 0.5 * (p[6]![c + s1]! - p[6]![c - s1]!) / dx1
        const db1d2 = 0.5 * (p[5]![c + s2]! - p[5]![c - s2]!) / dx2
        const j1 = (db3d2 - db2d3) * Math.min(dx2, dx3)
        const j2 = (db1d3 - db3d1) * Math.min(dx1, dx3)
        const j3 = (db2d1 - db1d2) * Math.min(dx1, dx2)
        const bMag = Math.hypot(p[5]![c]!, p[6]![c]!, p[7]![c]!)
        const curlScore = bMag > 1e-12 ? wCurl * Math.hypot(j1, j2, j3) / (bMag + epsL * (1 + bMag)) : 0

        let score = Math.max(lRho, lP, lB2, curlScore)
        if (sigmaArr[c]! > sigmaThresh || wArr[c]! > lorentzThresh) {
          score = Math.max(score, refineAbove + 1e-6)
        }

        const outIdx = (i * n2 + j) * n3 + k
        indicators[outIdx] = score
        if (score > maxIndicator) maxIndicator = score

        if (score > refineAbove) {
          decisions[outIdx] = 'refine'
          taggedMask[outIdx] = 1
          refineCount++
        } else if (score < coarsenBelow) {
          decisions[outIdx] = 'coarsen'
          coarsenCount++
        } else {
          decisions[outIdx] = 'keep'
        }
      }
    }
  }

  return {indicators, decisions, taggedMask, maxIndicator, refineCount, coarsenCount}
}

/**
 * Dilate tagged cells on `parentGeom` by `bufferCells`, optionally restrict to 2:1 nested parent coverage,
 * and partition into non-overlapping refined `AmrBox3D` boxes at `parentGeom.level + 1`.
 */
export function planRefinedBoxesFromTags3D(
  taggedMask: Uint8Array,
  parentGeom: AmrPatchGeometry,
  periodic: readonly [boolean, boolean, boolean] = [false, false, false],
  options: {
    bufferCells?: number
    minEfficiency?: number
    allowedParentBoxes?: readonly AmrBox3D[]
    maxBoxes?: number
  } = {},
): AmrBox3D[] {
  const [n1, n2, n3] = parentGeom.cells
  if (taggedMask.length !== n1 * n2 * n3) {
    throw new KerrFluidError('invalid-input', 'taggedMask length does not match parentGeom interior cell count')
  }
  const buf = options.bufferCells ?? 1
  const minEff = options.minEfficiency ?? 0.65
  const maxBoxes = options.maxBoxes ?? 64

  const dilated = new Uint8Array(n1 * n2 * n3)
  const wrap = (v: number, n: number, per: boolean): number | null => {
    if (v >= 0 && v < n) return v
    if (!per) return null
    return ((v % n) + n) % n
  }
  const fullAxis: readonly [boolean, boolean, boolean] = [
    n1 === parentGeom.baseCells[0] * (2 ** parentGeom.level),
    n2 === parentGeom.baseCells[1] * (2 ** parentGeom.level),
    n3 === parentGeom.baseCells[2] * (2 ** parentGeom.level),
  ]

  for (let i = 0; i < n1; i++) {
    for (let j = 0; j < n2; j++) {
      for (let k = 0; k < n3; k++) {
        if (!taggedMask[(i * n2 + j) * n3 + k]!) continue
        for (let di = -buf; di <= buf; di++) {
          const ni = fullAxis[0] ? wrap(i + di, n1, periodic[0]) : (i + di >= 0 && i + di < n1 ? i + di : null)
          if (ni === null) continue
          for (let dj = -buf; dj <= buf; dj++) {
            const nj = fullAxis[1] ? wrap(j + dj, n2, periodic[1]) : (j + dj >= 0 && j + dj < n2 ? j + dj : null)
            if (nj === null) continue
            for (let dk = -buf; dk <= buf; dk++) {
              const nk = fullAxis[2] ? wrap(k + dk, n3, periodic[2]) : (k + dk >= 0 && k + dk < n3 ? k + dk : null)
              if (nk === null) continue
              dilated[(ni * n2 + nj) * n3 + nk] = 1
            }
          }
        }
      }
    }
  }

  // Enforce 2:1 proper nesting against grandparent coverage if level >= 1
  if (options.allowedParentBoxes && parentGeom.level >= 1) {
    const allowed = options.allowedParentBoxes
    const pScale = 2 ** parentGeom.level
    const gN1 = parentGeom.baseCells[0] * pScale
    const gN2 = parentGeom.baseCells[1] * pScale
    const gN3 = parentGeom.baseCells[2] * pScale
    const isAllowed = (gi: number, gj: number, gk: number): boolean => {
      const wi = wrap(gi, gN1, periodic[0])
      const wj = wrap(gj, gN2, periodic[1])
      const wk = wrap(gk, gN3, periodic[2])
      if (wi === null || wj === null || wk === null) return true
      for (const b of allowed) {
        if (wi >= b.i0 && wi < b.i1 && wj >= b.j0 && wj < b.j1 && wk >= b.k0 && wk < b.k1) return true
      }
      return false
    }
    for (let i = 0; i < n1; i++) {
      for (let j = 0; j < n2; j++) {
        for (let k = 0; k < n3; k++) {
          if (!dilated[(i * n2 + j) * n3 + k]!) continue
          const gi = parentGeom.box.i0 + i
          const gj = parentGeom.box.j0 + j
          const gk = parentGeom.box.k0 + k
          let ok = true
          for (let di = -1; di <= 1 && ok; di++) {
            for (let dj = -1; dj <= 1 && ok; dj++) {
              for (let dk = -1; dk <= 1 && ok; dk++) {
                if (!isAllowed(gi + di, gj + dj, gk + dk)) ok = false
              }
            }
          }
          if (!ok) dilated[(i * n2 + j) * n3 + k] = 0
        }
      }
    }
  }

  // Recursive Berger–Rigoutsos bisection producing strictly disjoint tight boxes in parent-local indices
  const tighten = (i0: number, i1: number, j0: number, j1: number, k0: number, k1: number) => {
    let minI = i1, maxI = i0 - 1, minJ = j1, maxJ = j0 - 1, minK = k1, maxK = k0 - 1, count = 0
    for (let i = i0; i < i1; i++) {
      for (let j = j0; j < j1; j++) {
        for (let k = k0; k < k1; k++) {
          if (!dilated[(i * n2 + j) * n3 + k]!) continue
          if (i < minI) minI = i
          if (i > maxI) maxI = i
          if (j < minJ) minJ = j
          if (j > maxJ) maxJ = j
          if (k < minK) minK = k
          if (k > maxK) maxK = k
          count++
        }
      }
    }
    return count === 0 ? null : {i0: minI, i1: maxI + 1, j0: minJ, j1: maxJ + 1, k0: minK, k1: maxK + 1, count}
  }

  const boxes: AmrBox3D[] = []
  const queue: {i0: number; i1: number; j0: number; j1: number; k0: number; k1: number; count: number}[] = []
  const root = tighten(0, n1, 0, n2, 0, n3)
  if (root) queue.push(root)

  while (queue.length > 0) {
    const cur = queue.shift()!
    const di = cur.i1 - cur.i0, dj = cur.j1 - cur.j0, dk = cur.k1 - cur.k0
    const vol = di * dj * dk
    const eff = cur.count / vol
    if (eff >= minEff || Math.max(di, dj, dk) <= 2 || boxes.length + queue.length + 1 >= maxBoxes) {
      boxes.push(createAmrBox3D(
        2 * (parentGeom.box.i0 + cur.i0),
        2 * (parentGeom.box.i0 + cur.i1),
        2 * (parentGeom.box.j0 + cur.j0),
        2 * (parentGeom.box.j0 + cur.j1),
        2 * (parentGeom.box.k0 + cur.k0),
        2 * (parentGeom.box.k0 + cur.k1),
      ))
      continue
    }
    if (di >= dj && di >= dk) {
      const mid = cur.i0 + (di >> 1)
      const left = tighten(cur.i0, mid, cur.j0, cur.j1, cur.k0, cur.k1)
      const right = tighten(mid, cur.i1, cur.j0, cur.j1, cur.k0, cur.k1)
      if (left) queue.push(left)
      if (right) queue.push(right)
    } else if (dj >= dk) {
      const mid = cur.j0 + (dj >> 1)
      const left = tighten(cur.i0, cur.i1, cur.j0, mid, cur.k0, cur.k1)
      const right = tighten(cur.i0, cur.i1, mid, cur.j1, cur.k0, cur.k1)
      if (left) queue.push(left)
      if (right) queue.push(right)
    } else {
      const mid = cur.k0 + (dk >> 1)
      const left = tighten(cur.i0, cur.i1, cur.j0, cur.j1, cur.k0, mid)
      const right = tighten(cur.i0, cur.i1, cur.j0, cur.j1, mid, cur.k1)
      if (left) queue.push(left)
      if (right) queue.push(right)
    }
  }

  return boxes
}

/** Build a binary covered-cell mask [0/1] on `coarseGeom` from all overlapping `fineBoxes` at level+1. */
export function buildCoveredMask3D(
  coarseGeom: AmrPatchGeometry,
  fineBoxes: readonly AmrBox3D[],
): Uint8Array {
  const [cn1, cn2, cn3] = coarseGeom.cells
  const mask = new Uint8Array(cn1 * cn2 * cn3)
  for (const fb of fineBoxes) {
    const pi0 = fb.i0 >> 1, pi1 = fb.i1 >> 1
    const pj0 = fb.j0 >> 1, pj1 = fb.j1 >> 1
    const pk0 = fb.k0 >> 1, pk1 = fb.k1 >> 1
    for (let pi = pi0; pi < pi1; pi++) {
      const ci = pi - coarseGeom.box.i0
      if (ci < 0 || ci >= cn1) continue
      for (let pj = pj0; pj < pj1; pj++) {
        const cj = pj - coarseGeom.box.j0
        if (cj < 0 || cj >= cn2) continue
        for (let pk = pk0; pk < pk1; pk++) {
          const ck = pk - coarseGeom.box.k0
          if (ck < 0 || ck >= cn3) continue
          mask[(ci * cn2 + cj) * cn3 + ck] = 1
        }
      }
    }
  }
  return mask
}
