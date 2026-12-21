// 3D Cartesian BSSN-OK moving-puncture RHS evaluation (W-formulation), finite-difference stencils,
// Kreiss-Oliger dissipation, Sommerfeld/periodic boundary conditions and algebraic constraint enforcement.
//
// References:
//  - M. Shibata & T. Nakamura, Phys. Rev. D 52, 5428 (1995): BSSN formulation.
//  - T. W. Baumgarte & S. L. Shapiro, Phys. Rev. D 59, 024007 (1998): BSSN-OK formulation.
//  - P. Marronetti et al., Phys. Rev. D 77, 064010 (2008), arXiv:0709.2160: W = gamma^(-1/6) moving punctures.
//  - M. Campanelli et al., Phys. Rev. Lett. 96, 111101 (2006); J. G. Baker et al., Phys. Rev. Lett. 96, 111102 (2006).
//  - J. R. van Meter et al., Phys. Rev. D 73, 124011 (2006), arXiv:gr-qc/0605030: advected Gamma-driver shift.
//  - M. Alcubierre, Introduction to 3+1 Numerical Relativity (Oxford, 2008): Sommerfeld BCs & Kreiss-Oliger dissipation.

import {
  FIELD_ALPHA,
  FIELD_AXX,
  FIELD_BETAX,
  FIELD_BX,
  FIELD_GAMMAX,
  FIELD_GXX,
  FIELD_K,
  FIELD_W,
  SPACETIME_NUM_FIELDS,
  SpacetimeError,
  evaluateSpacetimeMatter,
  type SpacetimeBoundaryKind,
  type SpacetimeGaugeOptions,
  type SpacetimeGrid,
  type SpacetimeGuardOptions,
  type SpacetimeMatterSource,
  type SpacetimeOrder,
} from './spacetimeTypes'
import {gridCoordX, gridCoordY, gridCoordZ} from './spacetimeInitialData'

/** Symmetric 3x3 index table: (a, b) -> [0..5] = [xx, xy, xz, yy, yz, zz]. */
export const SYM3: readonly (readonly [number, number, number])[] = [
  [0, 1, 2],
  [1, 3, 4],
  [2, 4, 5],
]

const ASYMPTOTIC_INF = new Float64Array(SPACETIME_NUM_FIELDS)
ASYMPTOTIC_INF[FIELD_W] = 1
ASYMPTOTIC_INF[FIELD_GXX] = 1
ASYMPTOTIC_INF[FIELD_GXX + 3] = 1
ASYMPTOTIC_INF[FIELD_GXX + 5] = 1
ASYMPTOTIC_INF[FIELD_ALPHA] = 1

const SOMMERFELD_SPEED = new Float64Array(SPACETIME_NUM_FIELDS)
SOMMERFELD_SPEED.fill(1)
SOMMERFELD_SPEED[FIELD_ALPHA] = Math.SQRT2

/** Determinant of a symmetric 3x3 matrix [xx, xy, xz, yy, yz, zz]. */
export function symmetric3Det(g00: number, g01: number, g02: number, g11: number, g12: number, g22: number): number {
  const c00 = g11 * g22 - g12 * g12
  const c01 = g02 * g12 - g01 * g22
  const c02 = g01 * g12 - g02 * g11
  return g00 * c00 + g01 * c01 + g02 * c02
}

/** Check Sylvester positive-definiteness and invert symmetric 3x3 matrix into `inv[0..5]`. Returns determinant or <= 0 if invalid. */
export function symmetric3Invert(
  g00: number, g01: number, g02: number, g11: number, g12: number, g22: number,
  inv: Float64Array,
  minDet: number,
): number {
  if (!(g00 > 0) || !(g00 * g11 - g01 * g01 > 0)) return -1
  const c00 = g11 * g22 - g12 * g12
  const c01 = g02 * g12 - g01 * g22
  const c02 = g01 * g12 - g02 * g11
  const det = g00 * c00 + g01 * c01 + g02 * c02
  if (!(det > minDet) || !Number.isFinite(det)) return -1
  const id = 1 / det
  inv[0] = c00 * id
  inv[1] = c01 * id
  inv[2] = c02 * id
  inv[3] = (g00 * g22 - g02 * g02) * id
  inv[4] = (g01 * g02 - g00 * g12) * id
  inv[5] = (g00 * g11 - g01 * g01) * id
  return det
}

function wrap(i: number, n: number): number {
  const m = i % n
  return m < 0 ? m + n : m
}

/** Boundary layer width for Sommerfeld outer BCs (0 for periodic). */
export function boundaryLayerWidth(order: SpacetimeOrder, boundary: SpacetimeBoundaryKind): number {
  if (boundary === 'periodic') return 0
  return order === 4 ? 3 : 2
}

/**
 * Reusable scratch buffers for zero-allocation RHS and constraint evaluation.
 */
export class SpacetimeWork {
  readonly gInv = new Float64Array(6)
  readonly g = new Float64Array(6)
  readonly A = new Float64Array(6)
  readonly Aup = new Float64Array(6)
  readonly AA = new Float64Array(6)
  readonly dg = [new Float64Array(6), new Float64Array(6), new Float64Array(6)]
  readonly d2g = [
    new Float64Array(6), new Float64Array(6), new Float64Array(6),
    new Float64Array(6), new Float64Array(6), new Float64Array(6),
  ]
  readonly dW = new Float64Array(3)
  readonly d2W = new Float64Array(6)
  readonly da = new Float64Array(3)
  readonly d2a = new Float64Array(6)
  readonly dK = new Float64Array(3)
  readonly dGamma = [new Float64Array(3), new Float64Array(3), new Float64Array(3)]
  readonly dBeta = [new Float64Array(3), new Float64Array(3), new Float64Array(3)]
  readonly d2Beta = [
    new Float64Array(3), new Float64Array(3), new Float64Array(3),
    new Float64Array(3), new Float64Array(3), new Float64Array(3),
  ]
  readonly GamL = new Float64Array(27)
  readonly GamU = new Float64Array(27)
  readonly Rtilde = new Float64Array(6)
  readonly DDW = new Float64Array(6)
  readonly DDa = new Float64Array(6)
  readonly Xij = new Float64Array(6)
  readonly d0Gamma = new Float64Array(3)
  readonly gamBuf = new Float64Array(3)
  readonly bBuf = new Float64Array(3)
}

/** Compute 1st derivative along stride `s` at index `p` using centered stencil. */
function d1Centered(
  f: Float64Array, i: number, n: number, s: number, invDx: number, order: SpacetimeOrder, periodic: boolean, p: number,
): number {
  if (order === 2) {
    if (!periodic) return 0.5 * invDx * (f[p + s]! - f[p - s]!)
    const im = (i === 0 ? n - 1 : i - 1) - i
    const ip = (i === n - 1 ? 0 : i + 1) - i
    return 0.5 * invDx * (f[p + ip * s]! - f[p + im * s]!)
  }
  if (!periodic) {
    return (invDx / 12) * (f[p - 2 * s]! - 8 * f[p - s]! + 8 * f[p + s]! - f[p + 2 * s]!)
  }
  const im2 = (wrap(i - 2, n) - i) * s
  const im1 = (wrap(i - 1, n) - i) * s
  const ip1 = (wrap(i + 1, n) - i) * s
  const ip2 = (wrap(i + 2, n) - i) * s
  return (invDx / 12) * (f[p + im2]! - 8 * f[p + im1]! + 8 * f[p + ip1]! - f[p + ip2]!)
}

/** Compute pure 2nd derivative along stride `s` at index `p`. */
function d2Pure(
  f: Float64Array, i: number, n: number, s: number, invDx2: number, order: SpacetimeOrder, periodic: boolean, p: number,
): number {
  if (order === 2) {
    if (!periodic) return invDx2 * (f[p - s]! - 2 * f[p]! + f[p + s]!)
    const im = (wrap(i - 1, n) - i) * s
    const ip = (wrap(i + 1, n) - i) * s
    return invDx2 * (f[p + im]! - 2 * f[p]! + f[p + ip]!)
  }
  if (!periodic) {
    return (invDx2 / 12) * (-f[p - 2 * s]! + 16 * f[p - s]! - 30 * f[p]! + 16 * f[p + s]! - f[p + 2 * s]!)
  }
  const im2 = (wrap(i - 2, n) - i) * s
  const im1 = (wrap(i - 1, n) - i) * s
  const ip1 = (wrap(i + 1, n) - i) * s
  const ip2 = (wrap(i + 2, n) - i) * s
  return (invDx2 / 12) * (-f[p + im2]! + 16 * f[p + im1]! - 30 * f[p]! + 16 * f[p + ip1]! - f[p + ip2]!)
}

/** Compute mixed 2nd derivative along axes `(a, b)` at `(iA, iB)`. */
function d2Mixed(
  f: Float64Array,
  iA: number, nA: number, sA: number, invDxA: number,
  iB: number, nB: number, sB: number, invDxB: number,
  order: SpacetimeOrder, periodic: boolean, p: number,
): number {
  if (order === 2) {
    if (!periodic) {
      return 0.25 * invDxA * invDxB * (f[p + sA + sB]! - f[p + sA - sB]! - f[p - sA + sB]! + f[p - sA - sB]!)
    }
    const am = (wrap(iA - 1, nA) - iA) * sA
    const ap = (wrap(iA + 1, nA) - iA) * sA
    const bm = (wrap(iB - 1, nB) - iB) * sB
    const bp = (wrap(iB + 1, nB) - iB) * sB
    return 0.25 * invDxA * invDxB * (f[p + ap + bp]! - f[p + ap + bm]! - f[p + am + bp]! + f[p + am + bm]!)
  }
  if (!periodic) {
    const sB2 = 2 * sB, sA2 = 2 * sA
    const r0 = f[p - sA2 - sB2]! - 8 * f[p - sA2 - sB]! + 8 * f[p - sA2 + sB]! - f[p - sA2 + sB2]!
    const r1 = f[p - sA - sB2]! - 8 * f[p - sA - sB]! + 8 * f[p - sA + sB]! - f[p - sA + sB2]!
    const r2 = f[p + sA - sB2]! - 8 * f[p + sA - sB]! + 8 * f[p + sA + sB]! - f[p + sA + sB2]!
    const r3 = f[p + sA2 - sB2]! - 8 * f[p + sA2 - sB]! + 8 * f[p + sA2 + sB]! - f[p + sA2 + sB2]!
    return (r0 - 8 * r1 + 8 * r2 - r3) * (invDxA * invDxB / 144)
  }
  const da0 = (wrap(iA - 2, nA) - iA) * sA
  const da1 = (wrap(iA - 1, nA) - iA) * sA
  const da2 = (wrap(iA + 1, nA) - iA) * sA
  const da3 = (wrap(iA + 2, nA) - iA) * sA
  const bm2 = (wrap(iB - 2, nB) - iB) * sB
  const bm1 = (wrap(iB - 1, nB) - iB) * sB
  const bp1 = (wrap(iB + 1, nB) - iB) * sB
  const bp2 = (wrap(iB + 2, nB) - iB) * sB
  const r0 = f[p + da0 + bm2]! - 8 * f[p + da0 + bm1]! + 8 * f[p + da0 + bp1]! - f[p + da0 + bp2]!
  const r1 = f[p + da1 + bm2]! - 8 * f[p + da1 + bm1]! + 8 * f[p + da1 + bp1]! - f[p + da1 + bp2]!
  const r2 = f[p + da2 + bm2]! - 8 * f[p + da2 + bm1]! + 8 * f[p + da2 + bp1]! - f[p + da2 + bp2]!
  const r3 = f[p + da3 + bm2]! - 8 * f[p + da3 + bm1]! + 8 * f[p + da3 + bp1]! - f[p + da3 + bp2]!
  return (r0 - 8 * r1 + 8 * r2 - r3) * (invDxA * invDxB / 144)
}

/** Lop-sided upwind 1st derivative along `s` for shift advection beta * d_x f. */
function d1Upwind(
  f: Float64Array, i: number, n: number, s: number, invDx: number, beta: number, order: SpacetimeOrder, periodic: boolean, p: number,
): number {
  if (beta === 0) return 0
  if (order === 2) {
    if (beta > 0) {
      if (!periodic) return 0.5 * invDx * (-3 * f[p]! + 4 * f[p + s]! - f[p + 2 * s]!)
      const ip1 = (wrap(i + 1, n) - i) * s
      const ip2 = (wrap(i + 2, n) - i) * s
      return 0.5 * invDx * (-3 * f[p]! + 4 * f[p + ip1]! - f[p + ip2]!)
    }
    if (!periodic) return 0.5 * invDx * (f[p - 2 * s]! - 4 * f[p - s]! + 3 * f[p]!)
    const im2 = (wrap(i - 2, n) - i) * s
    const im1 = (wrap(i - 1, n) - i) * s
    return 0.5 * invDx * (f[p + im2]! - 4 * f[p + im1]! + 3 * f[p]!)
  }
  if (beta > 0) {
    if (!periodic) {
      return (invDx / 12) * (-3 * f[p - s]! - 10 * f[p]! + 18 * f[p + s]! - 6 * f[p + 2 * s]! + f[p + 3 * s]!)
    }
    const im1 = (wrap(i - 1, n) - i) * s
    const ip1 = (wrap(i + 1, n) - i) * s
    const ip2 = (wrap(i + 2, n) - i) * s
    const ip3 = (wrap(i + 3, n) - i) * s
    return (invDx / 12) * (-3 * f[p + im1]! - 10 * f[p]! + 18 * f[p + ip1]! - 6 * f[p + ip2]! + f[p + ip3]!)
  }
  if (!periodic) {
    return (invDx / 12) * (-f[p - 3 * s]! + 6 * f[p - 2 * s]! - 18 * f[p - s]! + 10 * f[p]! + 3 * f[p + s]!)
  }
  const im3 = (wrap(i - 3, n) - i) * s
  const im2 = (wrap(i - 2, n) - i) * s
  const im1 = (wrap(i - 1, n) - i) * s
  const ip1 = (wrap(i + 1, n) - i) * s
  return (invDx / 12) * (-f[p + im3]! + 6 * f[p + im2]! - 18 * f[p + im1]! + 10 * f[p]! + 3 * f[p + ip1]!)
}

function advect3(
  arr: Float64Array,
  i: number, j: number, k: number,
  nx: number, ny: number, nz: number,
  sx: number, sy: number, sz: number,
  invDx: number, invDy: number, invDz: number,
  b0: number, b1: number, b2: number,
  order: SpacetimeOrder, periodic: boolean, p: number,
): number {
  let s = 0
  if (b0 !== 0) s += b0 * d1Upwind(arr, i, nx, sx, invDx, b0, order, periodic, p)
  if (b1 !== 0) s += b1 * d1Upwind(arr, j, ny, sy, invDy, b1, order, periodic, p)
  if (b2 !== 0) s += b2 * d1Upwind(arr, k, nz, sz, invDz, b2, order, periodic, p)
  return s
}

function koAxis2(f: Float64Array, idx: number, n: number, s: number, invD: number, periodic: boolean, p: number): number {
  if (!periodic) return -invD * (f[p - 2 * s]! - 4 * f[p - s]! + 6 * f[p]! - 4 * f[p + s]! + f[p + 2 * s]!) / 16
  const im2 = (wrap(idx - 2, n) - idx) * s
  const im1 = (wrap(idx - 1, n) - idx) * s
  const ip1 = (wrap(idx + 1, n) - idx) * s
  const ip2 = (wrap(idx + 2, n) - idx) * s
  return -invD * (f[p + im2]! - 4 * f[p + im1]! + 6 * f[p]! - 4 * f[p + ip1]! + f[p + ip2]!) / 16
}

function koAxis4(f: Float64Array, idx: number, n: number, s: number, invD: number, periodic: boolean, p: number): number {
  if (!periodic) {
    return invD * (f[p - 3 * s]! - 6 * f[p - 2 * s]! + 15 * f[p - s]! - 20 * f[p]! + 15 * f[p + s]! - 6 * f[p + 2 * s]! + f[p + 3 * s]!) / 64
  }
  const im3 = (wrap(idx - 3, n) - idx) * s
  const im2 = (wrap(idx - 2, n) - idx) * s
  const im1 = (wrap(idx - 1, n) - idx) * s
  const ip1 = (wrap(idx + 1, n) - idx) * s
  const ip2 = (wrap(idx + 2, n) - idx) * s
  const ip3 = (wrap(idx + 3, n) - idx) * s
  return invD * (f[p + im3]! - 6 * f[p + im2]! + 15 * f[p + im1]! - 20 * f[p]! + 15 * f[p + ip1]! - 6 * f[p + ip2]! + f[p + ip3]!) / 64
}

/** Kreiss-Oliger dissipation operator summed over x, y, z. */
function kreissOliger(
  f: Float64Array, i: number, j: number, k: number,
  nx: number, ny: number, nz: number, sx: number, sy: number, sz: number,
  invDx: number, invDy: number, invDz: number,
  eps: number, order: SpacetimeOrder, periodic: boolean, p: number,
): number {
  if (eps === 0) return 0
  if (order === 2) {
    return eps * (koAxis2(f, i, nx, sx, invDx, periodic, p) + koAxis2(f, j, ny, sy, invDy, periodic, p) + koAxis2(f, k, nz, sz, invDz, periodic, p))
  }
  return eps * (koAxis4(f, i, nx, sx, invDx, periodic, p) + koAxis4(f, j, ny, sy, invDy, periodic, p) + koAxis4(f, k, nz, sz, invDz, periodic, p))
}

/** 2nd-order one-sided or centered derivative for Sommerfeld boundary points. */
function d1Boundary(f: Float64Array, idx: number, n: number, s: number, invD: number, p: number): number {
  if (idx === 0) return 0.5 * invD * (-3 * f[p]! + 4 * f[p + s]! - f[p + 2 * s]!)
  if (idx === n - 1) return 0.5 * invD * (f[p - 2 * s]! - 4 * f[p - s]! + 3 * f[p]!)
  return 0.5 * invD * (f[p + s]! - f[p - s]!)
}

export interface BssnRhsParams {
  readonly order: SpacetimeOrder
  readonly boundary: SpacetimeBoundaryKind
  readonly koEpsilon: number
  readonly gauge: Required<SpacetimeGaugeOptions>
  readonly guards: Required<SpacetimeGuardOptions>
  readonly matterSource?: SpacetimeMatterSource
  readonly time?: number
}

export interface BssnRhsStatus {
  readonly maxWaveSpeed: number
  readonly minDet: number
}

/**
 * Evaluate BSSN-W right-hand side for all 24 fields into `rhs`.
 * Throws SpacetimeError on non-finite values, degenerate metric, or gauge blowup.
 */
export function computeBssnRhs(
  grid: SpacetimeGrid,
  fields: readonly Float64Array[],
  rhs: readonly Float64Array[],
  params: BssnRhsParams,
  work: SpacetimeWork,
): BssnRhsStatus {
  const {nx, ny, nz, dx, dy, dz} = grid
  const sx = 1, sy = nx, sz = nx * ny
  const invDx = 1 / dx, invDy = 1 / dy, invDz = 1 / dz
  const invDx2 = invDx * invDx, invDy2 = invDy * invDy, invDz2 = invDz * invDz
  const {order, boundary, koEpsilon, gauge, guards, matterSource, time = 0} = params
  const periodic = boundary === 'periodic'
  const bw = boundaryLayerWidth(order, boundary)
  const [cx, cy, cz] = grid.center
  const zeroShift = gauge.shift === 'zero'

  const Wf = fields[FIELD_W]!, Kf = fields[FIELD_K]!, af = fields[FIELD_ALPHA]!
  const gxx = fields[FIELD_GXX]!, gxy = fields[FIELD_GXX + 1]!, gxz = fields[FIELD_GXX + 2]!
  const gyy = fields[FIELD_GXX + 3]!, gyz = fields[FIELD_GXX + 4]!, gzz = fields[FIELD_GXX + 5]!
  const Axx = fields[FIELD_AXX]!, Axy = fields[FIELD_AXX + 1]!, Axz = fields[FIELD_AXX + 2]!
  const Ayy = fields[FIELD_AXX + 3]!, Ayz = fields[FIELD_AXX + 4]!, Azz = fields[FIELD_AXX + 5]!
  const Gx = fields[FIELD_GAMMAX]!, Gy = fields[FIELD_GAMMAX + 1]!, Gz = fields[FIELD_GAMMAX + 2]!
  const bx = fields[FIELD_BETAX]!, by = fields[FIELD_BETAX + 1]!, bz = fields[FIELD_BETAX + 2]!
  const Bx = fields[FIELD_BX]!, By = fields[FIELD_BX + 1]!, Bz = fields[FIELD_BX + 2]!

  let maxWaveSpeed = 0
  let minDet = Infinity

  const {
    gInv, g, A, Aup, AA, dg, d2g, dW, d2W, da, d2a, dK,
    dGamma, dBeta, d2Beta, GamL, GamU, Rtilde, DDW, DDa, Xij, d0Gamma, gamBuf, bBuf,
  } = work

  for (let k = 0; k < nz; k++) {
    const zRel = gridCoordZ(grid, k) - cz
    const kBound = !periodic && (k < bw || k >= nz - bw)
    for (let j = 0; j < ny; j++) {
      const yRel = gridCoordY(grid, j) - cy
      const jBound = !periodic && (j < bw || j >= ny - bw)
      for (let i = 0; i < nx; i++) {
        const p = (k * ny + j) * nx + i
        const W = Wf[p]!, alpha = af[p]!
        const b0 = bx[p]!, b1 = by[p]!, b2 = bz[p]!
        const g00 = gxx[p]!, g01 = gxy[p]!, g02 = gxz[p]!, g11 = gyy[p]!, g12 = gyz[p]!, g22 = gzz[p]!

        if (!Number.isFinite(W + alpha + Kf[p]! + b0 + b1 + b2 + g00 + g01 + g02 + g11 + g12 + g22)) {
          throw new SpacetimeError('non-finite', `Non-finite state encountered at (${i}, ${j}, ${k})`, {i, j, k})
        }
        if (W > guards.maxConformalW || alpha > guards.maxLapse || Math.hypot(b0, b1, b2) > guards.maxShift) {
          throw new SpacetimeError('gauge-blowup', `Field bound exceeded at (${i}, ${j}, ${k}): W=${W}, alpha=${alpha}`, {i, j, k, W, alpha})
        }
        const det = symmetric3Invert(g00, g01, g02, g11, g12, g22, gInv, guards.minMetricDet)
        if (det <= 0) {
          throw new SpacetimeError('metric-degenerate', `Conformal metric not positive definite at (${i}, ${j}, ${k})`, {i, j, k})
        }
        if (det < minDet) minDet = det

        const Wsafe = Math.max(W, guards.conformalFloor)
        const alphaSafe = Math.max(alpha, 0)
        const gSpeed = Math.max(Math.SQRT2 * Math.sqrt(alphaSafe), 1) * Wsafe
        const vx = Math.abs(b0) + gSpeed * Math.sqrt(Math.max(gInv[0]!, 0))
        const vy = Math.abs(b1) + gSpeed * Math.sqrt(Math.max(gInv[3]!, 0))
        const vz = Math.abs(b2) + gSpeed * Math.sqrt(Math.max(gInv[5]!, 0))
        maxWaveSpeed = Math.max(maxWaveSpeed, vx, vy, vz)

        const iBound = !periodic && (i < bw || i >= nx - bw)
        if (iBound || jBound || kBound) {
          const xRel = gridCoordX(grid, i) - cx
          const r = Math.hypot(xRel, yRel, zRel)
          const invR = r > 0 ? 1 / r : 0
          for (let f = 0; f < SPACETIME_NUM_FIELDS; f++) {
            const arr = fields[f]!
            const dfx = d1Boundary(arr, i, nx, sx, invDx, p)
            const dfy = d1Boundary(arr, j, ny, sy, invDy, p)
            const dfz = d1Boundary(arr, k, nz, sz, invDz, p)
            rhs[f]![p] = -SOMMERFELD_SPEED[f]! * invR * (xRel * dfx + yRel * dfy + zRel * dfz + (arr[p]! - ASYMPTOTIC_INF[f]!))
          }
          continue
        }

        // ---- Interior BSSN RHS ----
        g[0] = g00; g[1] = g01; g[2] = g02; g[3] = g11; g[4] = g12; g[5] = g22
        A[0] = Axx[p]!; A[1] = Axy[p]!; A[2] = Axz[p]!; A[3] = Ayy[p]!; A[4] = Ayz[p]!; A[5] = Azz[p]!
        const K = Kf[p]!
        gamBuf[0] = Gx[p]!; gamBuf[1] = Gy[p]!; gamBuf[2] = Gz[p]!
        bBuf[0] = Bx[p]!; bBuf[1] = By[p]!; bBuf[2] = Bz[p]!

        for (let m = 0; m < 6; m++) {
          const arr = fields[FIELD_GXX + m]!
          dg[0]![m] = d1Centered(arr, i, nx, sx, invDx, order, periodic, p)
          dg[1]![m] = d1Centered(arr, j, ny, sy, invDy, order, periodic, p)
          dg[2]![m] = d1Centered(arr, k, nz, sz, invDz, order, periodic, p)

          d2g[0]![m] = d2Pure(arr, i, nx, sx, invDx2, order, periodic, p)
          d2g[3]![m] = d2Pure(arr, j, ny, sy, invDy2, order, periodic, p)
          d2g[5]![m] = d2Pure(arr, k, nz, sz, invDz2, order, periodic, p)
          d2g[1]![m] = d2Mixed(arr, i, nx, sx, invDx, j, ny, sy, invDy, order, periodic, p)
          d2g[2]![m] = d2Mixed(arr, i, nx, sx, invDx, k, nz, sz, invDz, order, periodic, p)
          d2g[4]![m] = d2Mixed(arr, j, ny, sy, invDy, k, nz, sz, invDz, order, periodic, p)
        }

        dW[0] = d1Centered(Wf, i, nx, sx, invDx, order, periodic, p)
        dW[1] = d1Centered(Wf, j, ny, sy, invDy, order, periodic, p)
        dW[2] = d1Centered(Wf, k, nz, sz, invDz, order, periodic, p)
        d2W[0] = d2Pure(Wf, i, nx, sx, invDx2, order, periodic, p)
        d2W[3] = d2Pure(Wf, j, ny, sy, invDy2, order, periodic, p)
        d2W[5] = d2Pure(Wf, k, nz, sz, invDz2, order, periodic, p)
        d2W[1] = d2Mixed(Wf, i, nx, sx, invDx, j, ny, sy, invDy, order, periodic, p)
        d2W[2] = d2Mixed(Wf, i, nx, sx, invDx, k, nz, sz, invDz, order, periodic, p)
        d2W[4] = d2Mixed(Wf, j, ny, sy, invDy, k, nz, sz, invDz, order, periodic, p)

        da[0] = d1Centered(af, i, nx, sx, invDx, order, periodic, p)
        da[1] = d1Centered(af, j, ny, sy, invDy, order, periodic, p)
        da[2] = d1Centered(af, k, nz, sz, invDz, order, periodic, p)
        d2a[0] = d2Pure(af, i, nx, sx, invDx2, order, periodic, p)
        d2a[3] = d2Pure(af, j, ny, sy, invDy2, order, periodic, p)
        d2a[5] = d2Pure(af, k, nz, sz, invDz2, order, periodic, p)
        d2a[1] = d2Mixed(af, i, nx, sx, invDx, j, ny, sy, invDy, order, periodic, p)
        d2a[2] = d2Mixed(af, i, nx, sx, invDx, k, nz, sz, invDz, order, periodic, p)
        d2a[4] = d2Mixed(af, j, ny, sy, invDy, k, nz, sz, invDz, order, periodic, p)

        dK[0] = d1Centered(Kf, i, nx, sx, invDx, order, periodic, p)
        dK[1] = d1Centered(Kf, j, ny, sy, invDy, order, periodic, p)
        dK[2] = d1Centered(Kf, k, nz, sz, invDz, order, periodic, p)

        for (let c = 0; c < 3; c++) {
          const garr = fields[FIELD_GAMMAX + c]!
          dGamma[0]![c] = d1Centered(garr, i, nx, sx, invDx, order, periodic, p)
          dGamma[1]![c] = d1Centered(garr, j, ny, sy, invDy, order, periodic, p)
          dGamma[2]![c] = d1Centered(garr, k, nz, sz, invDz, order, periodic, p)

          if (zeroShift && b0 === 0 && b1 === 0 && b2 === 0) {
            dBeta[0]![c] = 0; dBeta[1]![c] = 0; dBeta[2]![c] = 0
            for (let m = 0; m < 6; m++) d2Beta[m]![c] = 0
          } else {
            const barr = fields[FIELD_BETAX + c]!
            dBeta[0]![c] = d1Centered(barr, i, nx, sx, invDx, order, periodic, p)
            dBeta[1]![c] = d1Centered(barr, j, ny, sy, invDy, order, periodic, p)
            dBeta[2]![c] = d1Centered(barr, k, nz, sz, invDz, order, periodic, p)

            d2Beta[0]![c] = d2Pure(barr, i, nx, sx, invDx2, order, periodic, p)
            d2Beta[3]![c] = d2Pure(barr, j, ny, sy, invDy2, order, periodic, p)
            d2Beta[5]![c] = d2Pure(barr, k, nz, sz, invDz2, order, periodic, p)
            d2Beta[1]![c] = d2Mixed(barr, i, nx, sx, invDx, j, ny, sy, invDy, order, periodic, p)
            d2Beta[2]![c] = d2Mixed(barr, i, nx, sx, invDx, k, nz, sz, invDz, order, periodic, p)
            d2Beta[4]![c] = d2Mixed(barr, j, ny, sy, invDy, k, nz, sz, invDz, order, periodic, p)
          }
        }

        // Conformal Christoffel symbols GamL[k,i,j] and GamU[k,i,j]
        for (let c = 0; c < 3; c++) {
          for (let a = 0; a < 3; a++) {
            for (let b = a; b < 3; b++) {
              const val = 0.5 * (dg[a]![SYM3[b]![c]!]! + dg[b]![SYM3[a]![c]!]! - dg[c]![SYM3[a]![b]!]!)
              GamL[(c * 3 + a) * 3 + b] = val
              GamL[(c * 3 + b) * 3 + a] = val
            }
          }
        }
        for (let c = 0; c < 3; c++) {
          const gC0 = gInv[SYM3[c]![0]!]!, gC1 = gInv[SYM3[c]![1]!]!, gC2 = gInv[SYM3[c]![2]!]!
          for (let a = 0; a < 3; a++) {
            for (let b = a; b < 3; b++) {
              const s = gC0 * GamL[a * 3 + b]! + gC1 * GamL[(3 + a) * 3 + b]! + gC2 * GamL[(6 + a) * 3 + b]!
              GamU[(c * 3 + a) * 3 + b] = s
              GamU[(c * 3 + b) * 3 + a] = s
            }
          }
        }

        // Conformal Ricci tensor Rtilde_ij (6 symmetric components)
        const gi00 = gInv[0]!, gi01 = gInv[1]!, gi02 = gInv[2]!, gi11 = gInv[3]!, gi12 = gInv[4]!, gi22 = gInv[5]!
        for (let a = 0; a < 3; a++) {
          for (let b = a; b < 3; b++) {
            const sab = SYM3[a]![b]!
            const lap =
              gi00 * d2g[0]![sab]! + gi11 * d2g[3]![sab]! + gi22 * d2g[5]![sab]! +
              2 * (gi01 * d2g[1]![sab]! + gi02 * d2g[2]![sab]! + gi12 * d2g[4]![sab]!)

            let symGd = 0, gamQuad1 = 0
            for (let c = 0; c < 3; c++) {
              symGd += 0.5 * (g[SYM3[c]![a]!]! * dGamma[b]![c]! + g[SYM3[c]![b]!]! * dGamma[a]![c]!)
              gamQuad1 += 0.5 * gamBuf[c]! * (GamL[(a * 3 + b) * 3 + c]! + GamL[(b * 3 + a) * 3 + c]!)
            }

            let quad2 = 0
            for (let l = 0; l < 3; l++) {
              for (let m = 0; m < 3; m++) {
                const glm = gInv[SYM3[l]![m]!]!
                let inner = 0
                for (let c = 0; c < 3; c++) {
                  inner +=
                    GamU[(c * 3 + l) * 3 + a]! * GamL[(b * 3 + c) * 3 + m]! +
                    GamU[(c * 3 + l) * 3 + b]! * GamL[(a * 3 + c) * 3 + m]! +
                    GamU[(c * 3 + a) * 3 + m]! * GamL[(c * 3 + l) * 3 + b]!
                }
                quad2 += glm * inner
              }
            }
            Rtilde[sab] = -0.5 * lap + symGd + gamQuad1 + quad2
          }
        }

        // Covariant Hessians DDW_ij and DDa_ij
        for (let a = 0; a < 3; a++) {
          for (let b = a; b < 3; b++) {
            const sab = SYM3[a]![b]!
            const g0 = GamU[a * 3 + b]!, g1 = GamU[(3 + a) * 3 + b]!, g2 = GamU[(6 + a) * 3 + b]!
            DDW[sab] = d2W[sab]! - (g0 * dW[0]! + g1 * dW[1]! + g2 * dW[2]!)
            DDa[sab] = d2a[sab]! - (g0 * da[0]! + g1 * da[1]! + g2 * da[2]!)
          }
        }

        // Raised A^{ij}, A_{ik} A^k_j, and A_{ij} A^{ij}
        for (let a = 0; a < 3; a++) {
          for (let b = a; b < 3; b++) {
            let s = 0
            for (let l = 0; l < 3; l++) {
              const gAl = gInv[SYM3[a]![l]!]!
              s += gAl * (gInv[SYM3[b]![0]!]! * A[SYM3[l]![0]!]! + gInv[SYM3[b]![1]!]! * A[SYM3[l]![1]!]! + gInv[SYM3[b]![2]!]! * A[SYM3[l]![2]!]!)
            }
            Aup[SYM3[a]![b]!] = s
          }
        }
        let A2 = 0
        for (let a = 0; a < 3; a++) {
          for (let b = a; b < 3; b++) {
            let s = 0
            for (let l = 0; l < 3; l++) {
              const aAl = A[SYM3[a]![l]!]!
              s += aAl * (gInv[SYM3[l]![0]!]! * A[SYM3[0]![b]!]! + gInv[SYM3[l]![1]!]! * A[SYM3[1]![b]!]! + gInv[SYM3[l]![2]!]! * A[SYM3[2]![b]!]!)
            }
            const sab = SYM3[a]![b]!
            AA[sab] = s
            A2 += (a === b ? 1 : 2) * A[sab]! * Aup[sab]!
          }
        }

        const divBeta = dBeta[0]![0]! + dBeta[1]![1]! + dBeta[2]![2]!

        // 1. d_t W
        rhs[FIELD_W]![p] =
          (1 / 3) * W * (alpha * K - divBeta) +
          advect3(Wf, i, j, k, nx, ny, nz, sx, sy, sz, invDx, invDy, invDz, b0, b1, b2, order, periodic, p) +
          kreissOliger(Wf, i, j, k, nx, ny, nz, sx, sy, sz, invDx, invDy, invDz, koEpsilon, order, periodic, p)

        // 2. d_t gtilde_ij
        for (let a = 0; a < 3; a++) {
          for (let b = a; b < 3; b++) {
            const sab = SYM3[a]![b]!
            const lie =
              g[SYM3[a]![0]!]! * dBeta[b]![0]! + g[SYM3[b]![0]!]! * dBeta[a]![0]! +
              g[SYM3[a]![1]!]! * dBeta[b]![1]! + g[SYM3[b]![1]!]! * dBeta[a]![1]! +
              g[SYM3[a]![2]!]! * dBeta[b]![2]! + g[SYM3[b]![2]!]! * dBeta[a]![2]!
            const gArr = fields[FIELD_GXX + sab]!
            rhs[FIELD_GXX + sab]![p] =
              -2 * alpha * A[sab]! +
              advect3(gArr, i, j, k, nx, ny, nz, sx, sy, sz, invDx, invDy, invDz, b0, b1, b2, order, periodic, p) +
              lie -
              (2 / 3) * g[sab]! * divBeta +
              kreissOliger(gArr, i, j, k, nx, ny, nz, sx, sy, sz, invDx, invDy, invDz, koEpsilon, order, periodic, p)
          }
        }

        // 3. d_t K
        let lapA = 0, dWdA = 0
        for (let a = 0; a < 3; a++) {
          for (let b = a; b < 3; b++) {
            const wgt = a === b ? 1 : 2
            const sab = SYM3[a]![b]!
            lapA += wgt * gInv[sab]! * DDa[sab]!
            dWdA += gInv[sab]! * (a === b ? dW[a]! * da[b]! : dW[a]! * da[b]! + dW[b]! * da[a]!)
          }
        }
        const physLapA = W * W * lapA - W * dWdA
        rhs[FIELD_K]![p] =
          -physLapA +
          alpha * (A2 + (1 / 3) * K * K) +
          advect3(Kf, i, j, k, nx, ny, nz, sx, sy, sz, invDx, invDy, invDz, b0, b1, b2, order, periodic, p) +
          kreissOliger(Kf, i, j, k, nx, ny, nz, sx, sy, sz, invDx, invDy, invDz, koEpsilon, order, periodic, p)

        const matter = matterSource && evaluateSpacetimeMatter(matterSource, {
          time, grid, fields, index: p, x: gridCoordX(grid, i), y: gridCoordY(grid, j), z: gridCoordZ(grid, k),
        })
        const stressScale = matter ? W * W * alpha * (8 * Math.PI) : 0

        // 4. d_t Atilde_ij
        let trX = 0
        let trStress = 0
        for (let a = 0; a < 3; a++) {
          for (let b = a; b < 3; b++) {
            const sab = SYM3[a]![b]!
            const val =
              -W * W * DDa[sab]! -
              W * (dW[a]! * da[b]! + dW[b]! * da[a]!) +
              alpha * (W * W * Rtilde[sab]! + W * DDW[sab]!)
            const weightedInv = (a === b ? 1 : 2) * gInv[sab]!
            Xij[sab] = matter ? val - stressScale * matter.stress[sab]! : val
            trX += weightedInv * Xij[sab]!
            if (matter) trStress += weightedInv * matter.stress[sab]!
          }
        }
        if (matter) rhs[FIELD_K]![p] = rhs[FIELD_K]![p]! + 4 * Math.PI * alpha * (matter.energy + W * W * trStress)
        for (let a = 0; a < 3; a++) {
          for (let b = a; b < 3; b++) {
            const sab = SYM3[a]![b]!
            const tfX = Xij[sab]! - (1 / 3) * g[sab]! * trX
            const lie =
              A[SYM3[a]![0]!]! * dBeta[b]![0]! + A[SYM3[b]![0]!]! * dBeta[a]![0]! +
              A[SYM3[a]![1]!]! * dBeta[b]![1]! + A[SYM3[b]![1]!]! * dBeta[a]![1]! +
              A[SYM3[a]![2]!]! * dBeta[b]![2]! + A[SYM3[b]![2]!]! * dBeta[a]![2]!
            const aArr = fields[FIELD_AXX + sab]!
            rhs[FIELD_AXX + sab]![p] =
              tfX +
              alpha * (K * A[sab]! - 2 * AA[sab]!) +
              advect3(aArr, i, j, k, nx, ny, nz, sx, sy, sz, invDx, invDy, invDz, b0, b1, b2, order, periodic, p) +
              lie -
              (2 / 3) * A[sab]! * divBeta +
              kreissOliger(aArr, i, j, k, nx, ny, nz, sx, sy, sz, invDx, invDy, invDz, koEpsilon, order, periodic, p)
          }
        }

        // 5. d_t Gamma^i
        for (let c = 0; c < 3; c++) {
          let Ada = 0, GA = 0, gDK = 0, AdW = 0, GdB = 0, gD2B = 0, gLapB = 0, raisedMomentum = 0
          for (let a = 0; a < 3; a++) {
            const Aca = Aup[SYM3[c]![a]!]!
            const gca = gInv[SYM3[c]![a]!]!
            if (matter) raisedMomentum += gca * matter.momentum[a]!
            Ada += Aca * da[a]!
            gDK += gca * dK[a]!
            AdW += Aca * dW[a]!
            GdB += gamBuf[a]! * dBeta[a]![c]!
            for (let b = 0; b < 3; b++) {
              GA += GamU[(c * 3 + a) * 3 + b]! * Aup[SYM3[a]![b]!]!
              gD2B += gca * d2Beta[SYM3[a]![b]!]![b]!
              gLapB += gInv[SYM3[a]![b]!]! * d2Beta[SYM3[a]![b]!]![c]!
            }
          }
          const d0 =
            -2 * Ada +
            2 * alpha * (GA - (2 / 3) * gDK - (3 / Wsafe) * AdW) -
            GdB +
            (2 / 3) * gamBuf[c]! * divBeta +
            (1 / 3) * gD2B +
            gLapB -
            (matter ? 16 * Math.PI * alpha * raisedMomentum : 0)
          d0Gamma[c] = d0
          const garr = fields[FIELD_GAMMAX + c]!
          rhs[FIELD_GAMMAX + c]![p] =
            d0 +
            advect3(garr, i, j, k, nx, ny, nz, sx, sy, sz, invDx, invDy, invDz, b0, b1, b2, order, periodic, p) +
            kreissOliger(garr, i, j, k, nx, ny, nz, sx, sy, sz, invDx, invDy, invDz, koEpsilon, order, periodic, p)
        }

        // 6. Slicing: d_t alpha
        const alphaAdv = gauge.advectGauge ? advect3(af, i, j, k, nx, ny, nz, sx, sy, sz, invDx, invDy, invDz, b0, b1, b2, order, periodic, p) : 0
        const alphaKo = kreissOliger(af, i, j, k, nx, ny, nz, sx, sy, sz, invDx, invDy, invDz, koEpsilon, order, periodic, p)
        if (gauge.slicing === '1+log') {
          rhs[FIELD_ALPHA]![p] = -2 * alpha * K + alphaAdv + alphaKo
        } else if (gauge.slicing === 'harmonic') {
          rhs[FIELD_ALPHA]![p] = -alpha * alpha * K + alphaAdv + alphaKo
        } else {
          rhs[FIELD_ALPHA]![p] = 0
        }

        // 7. Shift: d_t beta^i, d_t B^i
        if (!zeroShift) {
          for (let c = 0; c < 3; c++) {
            const barr = fields[FIELD_BETAX + c]!
            const Barr = fields[FIELD_BX + c]!
            const bAdv = gauge.advectGauge ? advect3(barr, i, j, k, nx, ny, nz, sx, sy, sz, invDx, invDy, invDz, b0, b1, b2, order, periodic, p) : 0
            const BAdv = gauge.advectGauge ? advect3(Barr, i, j, k, nx, ny, nz, sx, sy, sz, invDx, invDy, invDz, b0, b1, b2, order, periodic, p) : 0
            const bKo = kreissOliger(barr, i, j, k, nx, ny, nz, sx, sy, sz, invDx, invDy, invDz, koEpsilon, order, periodic, p)
            const BKo = kreissOliger(Barr, i, j, k, nx, ny, nz, sx, sy, sz, invDx, invDy, invDz, koEpsilon, order, periodic, p)
            rhs[FIELD_BETAX + c]![p] = 0.75 * bBuf[c]! + bAdv + bKo
            rhs[FIELD_BX + c]![p] =
              (gauge.advectGauge ? d0Gamma[c]! : rhs[FIELD_GAMMAX + c]![p]!) -
              gauge.eta * bBuf[c]! +
              BAdv +
              BKo
          }
        } else {
          rhs[FIELD_BETAX]![p] = 0; rhs[FIELD_BETAX + 1]![p] = 0; rhs[FIELD_BETAX + 2]![p] = 0
          rhs[FIELD_BX]![p] = 0; rhs[FIELD_BX + 1]![p] = 0; rhs[FIELD_BX + 2]![p] = 0
        }
      }
    }
  }

  return {maxWaveSpeed, minDet}
}

/**
 * Enforce BSSN algebraic constraints pointwise:
 *  1. det(tilde gamma_ij) = 1 via tilde gamma_ij <- det^(-1/3) tilde gamma_ij
 *  2. tr(tilde A_ij) = 0 via tilde A_ij <- tilde A_ij - (1/3) tilde gamma_ij (tilde gamma^{kl} tilde A_{kl})
 * Also applies soft lower clamps on W and alpha, returning the number of clamped values.
 */
export function enforceAlgebraicAndFloors(
  grid: SpacetimeGrid,
  fields: readonly Float64Array[],
  guards: Required<SpacetimeGuardOptions>,
  enforceAlgebraic: boolean,
): {floorClamps: number; rawMinW: number; minW: number; minLapse: number; minDet: number} {
  const N = grid.totalPoints
  const Wf = fields[FIELD_W]!, af = fields[FIELD_ALPHA]!
  const gxx = fields[FIELD_GXX]!, gxy = fields[FIELD_GXX + 1]!, gxz = fields[FIELD_GXX + 2]!
  const gyy = fields[FIELD_GXX + 3]!, gyz = fields[FIELD_GXX + 4]!, gzz = fields[FIELD_GXX + 5]!
  const Axx = fields[FIELD_AXX]!, Axy = fields[FIELD_AXX + 1]!, Axz = fields[FIELD_AXX + 2]!
  const Ayy = fields[FIELD_AXX + 3]!, Ayz = fields[FIELD_AXX + 4]!, Azz = fields[FIELD_AXX + 5]!
  const bx = fields[FIELD_BETAX]!, by = fields[FIELD_BETAX + 1]!, bz = fields[FIELD_BETAX + 2]!
  const inv = new Float64Array(6)

  let floorClamps = 0
  let rawMinW = Infinity
  let minW = Infinity
  let minLapse = Infinity
  let minDet = Infinity

  for (let p = 0; p < N; p++) {
    let W = Wf[p]!, a = af[p]!
    const bMag = Math.hypot(bx[p]!, by[p]!, bz[p]!)
    if (!Number.isFinite(W + a + bMag)) {
      throw new SpacetimeError('non-finite', `Non-finite state after step at grid index ${p}`, {index: p})
    }
    rawMinW = Math.min(rawMinW, W)
    if (W < guards.conformalClamp) {
      W = guards.conformalClamp
      Wf[p] = W
      floorClamps++
    }
    if (a < guards.lapseFloor) {
      a = guards.lapseFloor
      af[p] = a
      floorClamps++
    }
    if (W > guards.maxConformalW || a > guards.maxLapse || bMag > guards.maxShift) {
      throw new SpacetimeError('gauge-blowup', `Post-step field bound exceeded at index ${p}: W=${W}, alpha=${a}, |beta|=${bMag}`, {index: p, W, alpha: a, beta: bMag})
    }
    if (guards.minLapseAbort > 0 && a < guards.minLapseAbort) {
      throw new SpacetimeError('lapse-collapse', `Lapse collapsed below minLapseAbort=${guards.minLapseAbort} at index ${p}`, {index: p, alpha: a})
    }
    minW = Math.min(minW, W)
    minLapse = Math.min(minLapse, a)

    let g00 = gxx[p]!, g01 = gxy[p]!, g02 = gxz[p]!, g11 = gyy[p]!, g12 = gyz[p]!, g22 = gzz[p]!
    const det = symmetric3Invert(g00, g01, g02, g11, g12, g22, inv, guards.minMetricDet)
    if (det <= 0) {
      throw new SpacetimeError('metric-degenerate', `Conformal metric became non-positive-definite at index ${p}`, {index: p})
    }
    minDet = Math.min(minDet, det)

    if (enforceAlgebraic) {
      const s = Math.pow(det, -1 / 3)
      const sinv = 1 / s
      g00 *= s; g01 *= s; g02 *= s; g11 *= s; g12 *= s; g22 *= s
      gxx[p] = g00; gxy[p] = g01; gxz[p] = g02; gyy[p] = g11; gyz[p] = g12; gzz[p] = g22
      for (let m = 0; m < 6; m++) inv[m] = inv[m]! * sinv

      const a00 = Axx[p]!, a01 = Axy[p]!, a02 = Axz[p]!, a11 = Ayy[p]!, a12 = Ayz[p]!, a22 = Azz[p]!
      const tr = inv[0]! * a00 + inv[3]! * a11 + inv[5]! * a22 + 2 * (inv[1]! * a01 + inv[2]! * a02 + inv[4]! * a12)
      const thirdTr = tr / 3
      Axx[p] = a00 - thirdTr * g00
      Axy[p] = a01 - thirdTr * g01
      Axz[p] = a02 - thirdTr * g02
      Ayy[p] = a11 - thirdTr * g11
      Ayz[p] = a12 - thirdTr * g12
      Azz[p] = a22 - thirdTr * g22
    }
  }

  return {floorClamps, rawMinW, minW, minLapse, minDet}
}

/**
 * Compute physical 3-Ricci scalar R via BSSN decomposition at one interior grid point (i, j, k).
 * Also returns the full physical 3-Ricci tensor R_ij = Rtilde_ij + R^W_ij for independent ADM cross-checks.
 */
export function computePhysicalRicciBssnAt(
  grid: SpacetimeGrid,
  fields: readonly Float64Array[],
  i: number, j: number, k: number,
  order: SpacetimeOrder,
  boundary: SpacetimeBoundaryKind,
  conformalFloor: number,
  work: SpacetimeWork,
): {ricciScalar: number; ricciTensor: Float64Array; Rtilde: Float64Array} {
  const {nx, ny, nz, dx, dy, dz} = grid
  const sx = 1, sy = nx, sz = nx * ny
  const invDx = 1 / dx, invDy = 1 / dy, invDz = 1 / dz
  const invDx2 = invDx * invDx, invDy2 = invDy * invDy, invDz2 = invDz * invDz
  const periodic = boundary === 'periodic'
  const p = (k * ny + j) * nx + i

  const Wf = fields[FIELD_W]!
  const W = Wf[p]!, Wsafe = Math.max(W, conformalFloor)
  const {gInv, g, dg, d2g, dW, d2W, GamL, GamU, Rtilde, DDW, gamBuf} = work
  for (let m = 0; m < 6; m++) g[m] = fields[FIELD_GXX + m]![p]!
  symmetric3Invert(g[0]!, g[1]!, g[2]!, g[3]!, g[4]!, g[5]!, gInv, 1e-30)

  for (let m = 0; m < 6; m++) {
    const arr = fields[FIELD_GXX + m]!
    dg[0]![m] = d1Centered(arr, i, nx, sx, invDx, order, periodic, p)
    dg[1]![m] = d1Centered(arr, j, ny, sy, invDy, order, periodic, p)
    dg[2]![m] = d1Centered(arr, k, nz, sz, invDz, order, periodic, p)
    d2g[0]![m] = d2Pure(arr, i, nx, sx, invDx2, order, periodic, p)
    d2g[3]![m] = d2Pure(arr, j, ny, sy, invDy2, order, periodic, p)
    d2g[5]![m] = d2Pure(arr, k, nz, sz, invDz2, order, periodic, p)
    d2g[1]![m] = d2Mixed(arr, i, nx, sx, invDx, j, ny, sy, invDy, order, periodic, p)
    d2g[2]![m] = d2Mixed(arr, i, nx, sx, invDx, k, nz, sz, invDz, order, periodic, p)
    d2g[4]![m] = d2Mixed(arr, j, ny, sy, invDy, k, nz, sz, invDz, order, periodic, p)
  }

  dW[0] = d1Centered(Wf, i, nx, sx, invDx, order, periodic, p)
  dW[1] = d1Centered(Wf, j, ny, sy, invDy, order, periodic, p)
  dW[2] = d1Centered(Wf, k, nz, sz, invDz, order, periodic, p)
  d2W[0] = d2Pure(Wf, i, nx, sx, invDx2, order, periodic, p)
  d2W[3] = d2Pure(Wf, j, ny, sy, invDy2, order, periodic, p)
  d2W[5] = d2Pure(Wf, k, nz, sz, invDz2, order, periodic, p)
  d2W[1] = d2Mixed(Wf, i, nx, sx, invDx, j, ny, sy, invDy, order, periodic, p)
  d2W[2] = d2Mixed(Wf, i, nx, sx, invDx, k, nz, sz, invDz, order, periodic, p)
  d2W[4] = d2Mixed(Wf, j, ny, sy, invDy, k, nz, sz, invDz, order, periodic, p)

  gamBuf[0] = fields[FIELD_GAMMAX]![p]!
  gamBuf[1] = fields[FIELD_GAMMAX + 1]![p]!
  gamBuf[2] = fields[FIELD_GAMMAX + 2]![p]!
  const dGam = work.dGamma
  for (let c = 0; c < 3; c++) {
    const garr = fields[FIELD_GAMMAX + c]!
    dGam[0]![c] = d1Centered(garr, i, nx, sx, invDx, order, periodic, p)
    dGam[1]![c] = d1Centered(garr, j, ny, sy, invDy, order, periodic, p)
    dGam[2]![c] = d1Centered(garr, k, nz, sz, invDz, order, periodic, p)
  }

  for (let c = 0; c < 3; c++) {
    for (let a = 0; a < 3; a++) {
      for (let b = a; b < 3; b++) {
        const val = 0.5 * (dg[a]![SYM3[b]![c]!]! + dg[b]![SYM3[a]![c]!]! - dg[c]![SYM3[a]![b]!]!)
        GamL[(c * 3 + a) * 3 + b] = val
        GamL[(c * 3 + b) * 3 + a] = val
      }
    }
  }
  for (let c = 0; c < 3; c++) {
    const gC0 = gInv[SYM3[c]![0]!]!, gC1 = gInv[SYM3[c]![1]!]!, gC2 = gInv[SYM3[c]![2]!]!
    for (let a = 0; a < 3; a++) {
      for (let b = a; b < 3; b++) {
        const s = gC0 * GamL[a * 3 + b]! + gC1 * GamL[(3 + a) * 3 + b]! + gC2 * GamL[(6 + a) * 3 + b]!
        GamU[(c * 3 + a) * 3 + b] = s
        GamU[(c * 3 + b) * 3 + a] = s
      }
    }
  }

  for (let a = 0; a < 3; a++) {
    for (let b = a; b < 3; b++) {
      const sab = SYM3[a]![b]!
      let lap = 0
      for (let l = 0; l < 3; l++) for (let m = 0; m < 3; m++) lap += gInv[SYM3[l]![m]!]! * d2g[SYM3[l]![m]!]![sab]!
      let symGd = 0, gamQuad1 = 0
      for (let c = 0; c < 3; c++) {
        symGd += 0.5 * (g[SYM3[c]![a]!]! * dGam[b]![c]! + g[SYM3[c]![b]!]! * dGam[a]![c]!)
        gamQuad1 += 0.5 * gamBuf[c]! * (GamL[(a * 3 + b) * 3 + c]! + GamL[(b * 3 + a) * 3 + c]!)
      }
      let quad2 = 0
      for (let l = 0; l < 3; l++) for (let m = 0; m < 3; m++) {
        const glm = gInv[SYM3[l]![m]!]!
        let inner = 0
        for (let c = 0; c < 3; c++) {
          inner += GamU[(c * 3 + l) * 3 + a]! * GamL[(b * 3 + c) * 3 + m]! +
            GamU[(c * 3 + l) * 3 + b]! * GamL[(a * 3 + c) * 3 + m]! +
            GamU[(c * 3 + a) * 3 + m]! * GamL[(c * 3 + l) * 3 + b]!
        }
        quad2 += glm * inner
      }
      Rtilde[sab] = -0.5 * lap + symGd + gamQuad1 + quad2
    }
  }

  let lapW = 0, dW2 = 0, trRtilde = 0
  for (let a = 0; a < 3; a++) {
    for (let b = a; b < 3; b++) {
      const sab = SYM3[a]![b]!
      let gdw = 0
      for (let c = 0; c < 3; c++) gdw += GamU[(c * 3 + a) * 3 + b]! * dW[c]!
      DDW[sab] = d2W[sab]! - gdw
      const wgt = a === b ? 1 : 2
      lapW += wgt * gInv[sab]! * DDW[sab]!
      dW2 += wgt * gInv[sab]! * dW[a]! * dW[b]!
      trRtilde += wgt * gInv[sab]! * Rtilde[sab]!
    }
  }

  const R = W * W * trRtilde + 4 * W * lapW - 6 * dW2
  const ricciTensor = new Float64Array(6)
  for (let m = 0; m < 6; m++) {
    ricciTensor[m] = Rtilde[m]! + DDW[m]! / Wsafe + g[m]! * (lapW / Wsafe - 2 * dW2 / (Wsafe * Wsafe))
  }
  return {ricciScalar: R, ricciTensor, Rtilde: Rtilde.slice()}
}

export {d1Centered as bssnD1Centered}
