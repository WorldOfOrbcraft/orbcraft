// Building Block 8: Guarded Cholesky/Brent physical primitive recovery and divergence-safe AMR floors.

import {createKerrFluidMetricSample} from './kerrFluidMetric'
import {
  evaluateKerrFluid,
  KerrFluidError,
  KerrFluidWork,
  packConserved3D,
  recoverPrimitive3DInto,
} from './kerrFluidPhysics'
import type {
  KerrFluidConserved,
  KerrFluidEos,
  KerrFluidPrimitive,
  KerrFluidRecoveryOptions,
} from './kerrFluidPhysics'
import type {AmrMetricCache3D, AmrPatchGeometry} from './magneticAmrTopology'

export interface AmrFloorPolicy {
  readonly density: number
  readonly pressure: number
  /** Optional Lorentz factor cap (> 1). Velocity is rescaled while keeping B untouched. */
  readonly maxLorentz?: number
}

export interface AmrPatchRecoveryOptions {
  floors?: AmrFloorPolicy
  /** When true, floored states repack Q[0..4] and accumulate floorChange. */
  commit?: boolean
  recoveryOptions?: KerrFluidRecoveryOptions
  /** Optional mask of covered coarse cells so floorChange only tracks active leaf cells. */
  coveredMask?: Uint8Array
}

export interface AmrRecoveryReport {
  recoveredCells: number
  floorCells: number
  recoveryFailures: number
  maxIterations: number
  /** Volume-integrated conserved variable change due to floors over active cells [D, S1, S2, S3, e]. */
  floorChange: Float64Array
}

/**
 * Recover physical primitives P[0..7] from densitized conserved variables Q[0..7] across an AMR patch.
 * Reuses `recoverPrimitive3DInto`, `evaluateKerrFluid`, and `packConserved3D`.
 * Floors NEVER alter B^i so discrete ∇·(√γ B) = 0 is strictly preserved.
 */
export function recoverPatchPrimitives3D(
  q: readonly Float64Array[],
  p: readonly Float64Array[],
  geom: AmrPatchGeometry,
  metricCache: AmrMetricCache3D,
  eos: KerrFluidEos,
  options: AmrPatchRecoveryOptions = {},
): AmrRecoveryReport {
  const floors = options.floors
  if (floors) {
    if (!(floors.density > 0 && floors.pressure > 0 && Number.isFinite(floors.density + floors.pressure))) {
      throw new KerrFluidError('invalid-input', 'Atmosphere floors must be positive and finite')
    }
    if (floors.maxLorentz !== undefined && !(Number.isFinite(floors.maxLorentz) && floors.maxLorentz > 1)) {
      throw new KerrFluidError('invalid-input', 'maxLorentz floor cap must be finite and > 1')
    }
  }
  const commit = options.commit ?? true
  const mask = options.coveredMask
  const {ng, cells: [n1, n2, n3], dV} = geom

  const g = createKerrFluidMetricSample()
  const w = new KerrFluidWork()
  const u: KerrFluidConserved = {D: 0, s1: 0, s2: 0, s3: 0, e: 0, b1: 0, b2: 0, b3: 0}
  const prim: KerrFluidPrimitive = {rho: 1, p: 1, v1: 0, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}
  const pk = new Float64Array(8)
  const floorChange = new Float64Array(5)

  let recoveredCells = 0
  let floorCells = 0
  let recoveryFailures = 0
  let maxIterations = 0

  for (let i = 0; i < n1; i++) {
    const ii = i + ng
    for (let j = 0; j < n2; j++) {
      const jj = j + ng
      for (let k = 0; k < n3; k++) {
        const kk = k + ng
        const c = geom.cellIdx(ii, jj, kk)
        const sg = metricCache.cellSqrtGamma(c)
        metricCache.readCellMetric(c, g, false)

        u.D = q[0]![c]! / sg
        u.s1 = q[1]![c]! / sg
        u.s2 = q[2]![c]! / sg
        u.s3 = q[3]![c]! / sg
        u.e = q[4]![c]! / sg
        u.b1 = q[5]![c]! / sg
        u.b2 = q[6]![c]! / sg
        u.b3 = q[7]![c]! / sg

        const isLeaf = !mask || mask[(i * n2 + j) * n3 + k]! === 0
        const r = recoverPrimitive3DInto(u, g, eos, prim, options.recoveryOptions)
        let changed = false

        if (r.ok) {
          recoveredCells++
          if (r.iterations > maxIterations) maxIterations = r.iterations
          if (floors) {
            if (prim.rho < floors.density) { prim.rho = floors.density; changed = true }
            if (prim.p < floors.pressure) { prim.p = floors.pressure; changed = true }
            if (floors.maxLorentz !== undefined && evaluateKerrFluid(prim, g, eos, w) && w.W > floors.maxLorentz) {
              const v2Cur = 1 - 1 / (w.W * w.W)
              const v2Max = 1 - 1 / (floors.maxLorentz * floors.maxLorentz)
              const scale = Math.sqrt(v2Max / Math.max(v2Cur, 1e-30))
              prim.v1 *= scale; prim.v2 *= scale; prim.v3 *= scale
              changed = true
            }
          }
        } else if (floors) {
          // Keep B unchanged when flooring so discrete ∇·(√γ B) = 0 is never violated.
          prim.rho = floors.density
          prim.p = floors.pressure
          prim.v1 = 0; prim.v2 = 0; prim.v3 = 0
          prim.b1 = u.b1; prim.b2 = u.b2; prim.b3 = u.b3
          changed = true
          if (isLeaf) recoveryFailures++
        } else {
          throw new KerrFluidError(
            'recovery-failed',
            `Primitive recovery failed in AMR cell (${i}, ${j}, ${k}) on level ${geom.level}: ${r.detail}`,
            {level: geom.level, i, j, k},
          )
        }

        p[0]![c] = prim.rho; p[1]![c] = prim.p
        p[2]![c] = prim.v1; p[3]![c] = prim.v2; p[4]![c] = prim.v3
        p[5]![c] = prim.b1; p[6]![c] = prim.b2; p[7]![c] = prim.b3

        if (changed && commit) {
          if (!evaluateKerrFluid(prim, g, eos, w)) {
            throw new KerrFluidError('invalid-state', `Floored AMR state is invalid at (${i}, ${j}, ${k})`, {
              level: geom.level, i, j, k,
            })
          }
          packConserved3D(w, prim, g, pk)
          for (let m = 0; m < 5; m++) {
            const nv = sg * pk[m]!
            if (isLeaf) floorChange[m]! += (nv - q[m]![c]!) * dV
            q[m]![c] = nv
          }
          if (isLeaf) floorCells++
        }
      }
    }
  }

  return {
    recoveredCells,
    floorCells,
    recoveryFailures,
    maxIterations,
    floorChange,
  }
}
