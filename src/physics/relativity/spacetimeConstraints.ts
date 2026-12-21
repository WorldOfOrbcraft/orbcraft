// Constraint diagnostics (Hamiltonian H, Momentum M_i, BSSN det/trace/Gamma constraints),
// puncture-masked norms and trilinear field sampling for 3D BSSN evolution.

import {
  FIELD_ALPHA,
  FIELD_AXX,
  FIELD_BETAX,
  FIELD_GAMMAX,
  FIELD_GXX,
  FIELD_K,
  FIELD_W,
  evaluateSpacetimeMatter,
  type SpacetimeBoundaryKind,
  type SpacetimeDiagnostics,
  type SpacetimeGrid,
  type SpacetimeMatterSource,
  type SpacetimeOrder,
  type SpacetimePuncture,
  type SpacetimePunctureDiagnostic,
  type SpacetimeSample,
} from './spacetimeTypes'
import {
  SYM3,
  SpacetimeWork,
  boundaryLayerWidth,
  bssnD1Centered,
  computePhysicalRicciBssnAt,
  symmetric3Det,
  symmetric3Invert,
} from './spacetimeBssn'
import {gridCoordX, gridCoordY, gridCoordZ} from './spacetimeInitialData'

/** Trilinear interpolation of a grid field at (x, y, z), clamped to cell-centre box. */
export function sampleFieldAt(grid: SpacetimeGrid, field: Float64Array, x: number, y: number, z: number): number {
  const {nx, ny, nz, dx, dy, dz, xMin, yMin, zMin} = grid
  const fx = Math.min(Math.max((x - xMin) / dx - 0.5, 0), nx - 1.000000000001)
  const fy = Math.min(Math.max((y - yMin) / dy - 0.5, 0), ny - 1.000000000001)
  const fz = Math.min(Math.max((z - zMin) / dz - 0.5, 0), nz - 1.000000000001)
  const i0 = Math.floor(fx), j0 = Math.floor(fy), k0 = Math.floor(fz)
  const i1 = Math.min(i0 + 1, nx - 1), j1 = Math.min(j0 + 1, ny - 1), k1 = Math.min(k0 + 1, nz - 1)
  const tx = fx - i0, ty = fy - j0, tz = fz - k0
  const idx = (i: number, j: number, k: number) => (k * ny + j) * nx + i
  const c000 = field[idx(i0, j0, k0)]!, c100 = field[idx(i1, j0, k0)]!
  const c010 = field[idx(i0, j1, k0)]!, c110 = field[idx(i1, j1, k0)]!
  const c001 = field[idx(i0, j0, k1)]!, c101 = field[idx(i1, j0, k1)]!
  const c011 = field[idx(i0, j1, k1)]!, c111 = field[idx(i1, j1, k1)]!
  const c00 = c000 * (1 - tx) + c100 * tx
  const c10 = c010 * (1 - tx) + c110 * tx
  const c01 = c001 * (1 - tx) + c101 * tx
  const c11 = c011 * (1 - tx) + c111 * tx
  const c0 = c00 * (1 - ty) + c10 * ty
  const c1 = c01 * (1 - ty) + c11 * ty
  return c0 * (1 - tz) + c1 * tz
}

export function sampleSpacetimeAt(grid: SpacetimeGrid, fields: readonly Float64Array[], x: number, y: number, z: number): SpacetimeSample {
  const s = (idx: number) => sampleFieldAt(grid, fields[idx]!, x, y, z)
  return {
    x, y, z,
    W: s(FIELD_W),
    alpha: s(FIELD_ALPHA),
    K: s(FIELD_K),
    beta: [s(FIELD_BETAX), s(FIELD_BETAX + 1), s(FIELD_BETAX + 2)],
    gtilde: [s(FIELD_GXX), s(FIELD_GXX + 1), s(FIELD_GXX + 2), s(FIELD_GXX + 3), s(FIELD_GXX + 4), s(FIELD_GXX + 5)],
    Atilde: [s(FIELD_AXX), s(FIELD_AXX + 1), s(FIELD_AXX + 2), s(FIELD_AXX + 3), s(FIELD_AXX + 4), s(FIELD_AXX + 5)],
    Gamma: [s(FIELD_GAMMAX), s(FIELD_GAMMAX + 1), s(FIELD_GAMMAX + 2)],
  }
}

export interface DiagnosticOptions {
  readonly time: number
  readonly matterSource?: SpacetimeMatterSource
  readonly steps: number
  readonly lastDt: number
  readonly courant: number
  readonly maxWaveSpeed: number
  readonly rawMinW: number
  readonly floorClamps: number
  readonly order: SpacetimeOrder
  readonly boundary: SpacetimeBoundaryKind
  readonly conformalFloor: number
  readonly punctures: readonly SpacetimePuncture[]
  readonly trackedPositions: readonly (readonly [number, number, number])[]
  readonly punctureMaskRadius: number
  readonly diagnosticMargin: number
}

export function computeSpacetimeDiagnostics(
  grid: SpacetimeGrid,
  fields: readonly Float64Array[],
  opt: DiagnosticOptions,
  work: SpacetimeWork = new SpacetimeWork(),
): SpacetimeDiagnostics {
  const {nx, ny, nz, dx, dy, dz, totalPoints} = grid
  const sx = 1, sy = nx, sz = nx * ny
  const invDx = 1 / dx, invDy = 1 / dy, invDz = 1 / dz
  const periodic = opt.boundary === 'periodic'
  const bw = boundaryLayerWidth(opt.order, opt.boundary)
  const maskR2 = opt.punctureMaskRadius * opt.punctureMaskRadius

  const Wf = fields[FIELD_W]!, Kf = fields[FIELD_K]!, af = fields[FIELD_ALPHA]!
  const bx = fields[FIELD_BETAX]!, by = fields[FIELD_BETAX + 1]!, bz = fields[FIELD_BETAX + 2]!

  let minLapse = Infinity, maxLapse = -Infinity
  let minW = Infinity, maxW = -Infinity
  let maxKAbs = 0, maxBeta = 0, maxA2 = 0
  let detGammaErrorLinf = 0, traceAErrorLinf = 0
  const inv = work.gInv

  for (let p = 0; p < totalPoints; p++) {
    const a = af[p]!, W = Wf[p]!, K = Kf[p]!
    minLapse = Math.min(minLapse, a)
    maxLapse = Math.max(maxLapse, a)
    minW = Math.min(minW, W)
    maxW = Math.max(maxW, W)
    maxKAbs = Math.max(maxKAbs, Math.abs(K))
    maxBeta = Math.max(maxBeta, Math.hypot(bx[p]!, by[p]!, bz[p]!))

    const g00 = fields[FIELD_GXX]![p]!, g01 = fields[FIELD_GXX + 1]![p]!, g02 = fields[FIELD_GXX + 2]![p]!
    const g11 = fields[FIELD_GXX + 3]![p]!, g12 = fields[FIELD_GXX + 4]![p]!, g22 = fields[FIELD_GXX + 5]![p]!
    const det = symmetric3Det(g00, g01, g02, g11, g12, g22)
    detGammaErrorLinf = Math.max(detGammaErrorLinf, Math.abs(det - 1))

    if (symmetric3Invert(g00, g01, g02, g11, g12, g22, inv, 1e-30) > 0) {
      const a00 = fields[FIELD_AXX]![p]!, a01 = fields[FIELD_AXX + 1]![p]!, a02 = fields[FIELD_AXX + 2]![p]!
      const a11 = fields[FIELD_AXX + 3]![p]!, a12 = fields[FIELD_AXX + 4]![p]!, a22 = fields[FIELD_AXX + 5]![p]!
      const tr = inv[0]! * a00 + inv[3]! * a11 + inv[5]! * a22 + 2 * (inv[1]! * a01 + inv[2]! * a02 + inv[4]! * a12)
      traceAErrorLinf = Math.max(traceAErrorLinf, Math.abs(tr))
    }
  }

  let hSum = 0, hLinf = 0, hMaskSum = 0, hMaskLinf = 0
  let mSum = 0, mLinf = 0, mMaskSum = 0, mMaskLinf = 0
  let gamSum = 0
  let evaluatedPoints = 0, maskedPoints = 0
  const dA = [new Float64Array(6), new Float64Array(6), new Float64Array(6)]

  const kStart = bw, kEnd = nz - bw
  const jStart = bw, jEnd = ny - bw
  const iStart = bw, iEnd = nx - bw
  const margin = opt.diagnosticMargin
  const xLo = grid.xMin + margin, xHi = grid.xMax - margin
  const yLo = grid.yMin + margin, yHi = grid.yMax - margin
  const zLo = grid.zMin + margin, zHi = grid.zMax - margin

  for (let k = kStart; k < kEnd; k++) {
    const z = gridCoordZ(grid, k)
    const zInMargin = margin <= 0 || (z >= zLo && z <= zHi)
    for (let j = jStart; j < jEnd; j++) {
      const y = gridCoordY(grid, j)
      const yInMargin = margin <= 0 || (y >= yLo && y <= yHi)
      for (let i = iStart; i < iEnd; i++) {
        const x = gridCoordX(grid, i)
        const inInteriorBox = zInMargin && yInMargin && (margin <= 0 || (x >= xLo && x <= xHi))
        const p = (k * ny + j) * nx + i
        const matter = opt.matterSource && evaluateSpacetimeMatter(opt.matterSource, {
          time: opt.time, grid, fields, index: p, x, y, z,
        })
        const {ricciScalar} = computePhysicalRicciBssnAt(grid, fields, i, j, k, opt.order, opt.boundary, opt.conformalFloor, work)

        const {gInv, A, Aup, dg, dW, dK, GamU} = work
        for (let m = 0; m < 6; m++) {
          const arr = fields[FIELD_AXX + m]!
          A[m] = arr[p]!
          dA[0]![m] = bssnD1Centered(arr, i, nx, sx, invDx, opt.order, periodic, p)
          dA[1]![m] = bssnD1Centered(arr, j, ny, sy, invDy, opt.order, periodic, p)
          dA[2]![m] = bssnD1Centered(arr, k, nz, sz, invDz, opt.order, periodic, p)
        }
        dK[0] = bssnD1Centered(Kf, i, nx, sx, invDx, opt.order, periodic, p)
        dK[1] = bssnD1Centered(Kf, j, ny, sy, invDy, opt.order, periodic, p)
        dK[2] = bssnD1Centered(Kf, k, nz, sz, invDz, opt.order, periodic, p)

        let A2 = 0
        for (let a = 0; a < 3; a++) {
          for (let b = a; b < 3; b++) {
            let s = 0
            for (let l = 0; l < 3; l++) {
              const gAl = gInv[SYM3[a]![l]!]!
              for (let m = 0; m < 3; m++) s += gAl * gInv[SYM3[b]![m]!]! * A[SYM3[l]![m]!]!
            }
            const sab = SYM3[a]![b]!
            Aup[sab] = s
            A2 += (a === b ? 1 : 2) * A[sab]! * s
          }
        }
        maxA2 = Math.max(maxA2, Math.sqrt(Math.max(A2, 0)))

        const K = Kf[p]!
        const H = ricciScalar + (2 / 3) * K * K - A2 - (matter ? 16 * Math.PI * matter.energy : 0)
        const absH = Math.abs(H)
        hSum += H * H
        hLinf = Math.max(hLinf, absH)

        const Wsafe = Math.max(Wf[p]!, opt.conformalFloor)
        // partial_j gtilde^{jk} = -sum_{m,l} gInv[j,m] * gInv[k,l] * dg[j][m,l]
        const dgInvDiv = [0, 0, 0]
        for (let kIdx = 0; kIdx < 3; kIdx++) {
          let s = 0
          for (let jIdx = 0; jIdx < 3; jIdx++) {
            for (let mIdx = 0; mIdx < 3; mIdx++) {
              const gjm = gInv[SYM3[jIdx]![mIdx]!]!
              for (let lIdx = 0; lIdx < 3; lIdx++) {
                s -= gjm * gInv[SYM3[kIdx]![lIdx]!]! * dg[jIdx]![SYM3[mIdx]![lIdx]!]!
              }
            }
          }
          dgInvDiv[kIdx] = s
        }

        // Momentum constraint M_c = Dtilde_j A_c^j - (2/3) d_c K - (3/W) A_c^j d_j W - 8π S_c
        // and Gamma constraint G^c = Gamma^c + partial_j gtilde^{cj}
        let m2 = 0
        let gam2 = 0
        for (let c = 0; c < 3; c++) {
          let mc = -(2 / 3) * dK[c]!
          for (let kIdx = 0; kIdx < 3; kIdx++) {
            mc += dgInvDiv[kIdx]! * A[SYM3[c]![kIdx]!]!
          }
          for (let jIdx = 0; jIdx < 3; jIdx++) {
            for (let kIdx = 0; kIdx < 3; kIdx++) {
              const gjk = gInv[SYM3[jIdx]![kIdx]!]!
              mc += gjk * dA[jIdx]![SYM3[c]![kIdx]!]!
              mc -= (3 / Wsafe) * gjk * A[SYM3[c]![kIdx]!]! * dW[jIdx]!
              for (let lIdx = 0; lIdx < 3; lIdx++) {
                mc -= GamU[(kIdx * 3 + jIdx) * 3 + c]! * gInv[SYM3[jIdx]![lIdx]!]! * A[SYM3[kIdx]![lIdx]!]!
              }
            }
          }
          if (matter) mc -= 8 * Math.PI * matter.momentum[c]!
          m2 += mc * mc
          const gc = fields[FIELD_GAMMAX + c]![p]! + dgInvDiv[c]!
          gam2 += gc * gc
        }

        const mMag = Math.sqrt(m2)
        mSum += m2
        mLinf = Math.max(mLinf, mMag)
        gamSum += gam2
        evaluatedPoints++

        let nearPuncture = false
        for (let a = 0; a < opt.trackedPositions.length; a++) {
          const tp = opt.trackedPositions[a]!
          const dxp = x - tp[0], dyp = y - tp[1], dzp = z - tp[2]
          if (dxp * dxp + dyp * dyp + dzp * dzp < maskR2) {
            nearPuncture = true
            break
          }
        }
        if (!nearPuncture && inInteriorBox) {
          hMaskSum += H * H
          hMaskLinf = Math.max(hMaskLinf, absH)
          mMaskSum += m2
          mMaskLinf = Math.max(mMaskLinf, mMag)
          maskedPoints++
        }
      }
    }
  }

  const punctureDiagnostics: SpacetimePunctureDiagnostic[] = opt.punctures.map((pu, idx) => {
    const pos = opt.trackedPositions[idx] ?? pu.position
    return {
      index: idx,
      mass: pu.mass,
      position: [pos[0], pos[1], pos[2]],
      W: sampleFieldAt(grid, Wf, pos[0], pos[1], pos[2]),
      alpha: sampleFieldAt(grid, af, pos[0], pos[1], pos[2]),
      beta: [
        sampleFieldAt(grid, bx, pos[0], pos[1], pos[2]),
        sampleFieldAt(grid, by, pos[0], pos[1], pos[2]),
        sampleFieldAt(grid, bz, pos[0], pos[1], pos[2]),
      ],
    }
  })

  const invEval = evaluatedPoints > 0 ? 1 / evaluatedPoints : 0
  const invMask = maskedPoints > 0 ? 1 / maskedPoints : 0

  return {
    time: opt.time,
    steps: opt.steps,
    lastDt: opt.lastDt,
    courant: opt.courant,
    maxWaveSpeed: opt.maxWaveSpeed,
    hamiltonianL2: Math.sqrt(hSum * invEval),
    hamiltonianLinf: hLinf,
    hamiltonianMaskedL2: Math.sqrt(hMaskSum * invMask),
    hamiltonianMaskedLinf: hMaskLinf,
    momentumL2: Math.sqrt(mSum * invEval),
    momentumLinf: mLinf,
    momentumMaskedL2: Math.sqrt(mMaskSum * invMask),
    momentumMaskedLinf: mMaskLinf,
    detGammaErrorLinf,
    traceAErrorLinf,
    gammaConstraintL2: Math.sqrt(gamSum * invEval),
    minLapse,
    maxLapse,
    minW,
    rawMinW: opt.rawMinW,
    maxW,
    maxKAbs,
    maxBeta,
    maxA2,
    floorClamps: opt.floorClamps,
    evaluatedPoints,
    maskedPoints,
    punctures: punctureDiagnostics,
  }
}
