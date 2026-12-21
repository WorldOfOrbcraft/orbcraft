import {writeMetric, readMetric, writeSpatialDerivs, readSpatialDerivs} from './fluidMetricStorage'
export {writeMetric, readMetric, writeSpatialDerivs, readSpatialDerivs}
import {METRIC_STRIDE, NG, NV, type bindFluidGrid} from './fluidGrid3D'
import type {KerrFluidMetricSample} from './kerrFluidMetric'
import {
  KerrFluidWork, evaluateKerrFluid, packConserved3D, packFlux3D, recoverPrimitive3DInto, wavespeedsFromWork3D,
  type KerrFluidConserved, type KerrFluidEos, type KerrFluidPrimitive,
} from './kerrFluidPhysics'
import type {KerrFluidPrimitiveInput} from './kerrFluidSolver'

const NQ = 5

export const makeArrays = (count: number, len: number) => Array.from({length: count}, () => new Float64Array(len))

export function hllFlux(
  riemann: 'hll' | 'llf',
  sL: number,
  sR: number,
  uL: Float64Array,
  uR: Float64Array,
  fL: Float64Array,
  fR: Float64Array,
  sg: number,
  out: Float64Array,
  outBase: number,
): void {
  if (riemann === 'llf') {
    const a = Math.max(Math.abs(sL), Math.abs(sR))
    for (let k = 0; k < NV; k++) {
      out[outBase + k] = sg * (0.5 * (fL[k]! + fR[k]!) - 0.5 * a * (uR[k]! - uL[k]!))
    }
    return
  }
  if (sL >= 0) {
    for (let k = 0; k < NV; k++) out[outBase + k] = sg * fL[k]!
  } else if (sR <= 0) {
    for (let k = 0; k < NV; k++) out[outBase + k] = sg * fR[k]!
  } else {
    const inv = 1 / (sR - sL), srsl = sL * sR
    for (let k = 0; k < NV; k++) {
      out[outBase + k] = sg * (sR * fL[k]! - sL * fR[k]! + srsl * (uR[k]! - uL[k]!)) * inv
    }
  }
}

type FluidKernelError = new (
  code: 'invalid-state' | 'recovery-failed',
  message: string,
  detail?: Record<string, number | string>,
) => Error

interface FluidRecoveryStats {
  floorCells: number
  recoveryFailures: number
  maxIterations: number
}

/** Uniform-grid operations shared by stationary and stage-sampled metrics. */
export function bindFluidTransport(
  grid: Parameters<typeof bindFluidGrid>[0],
  gridOps: ReturnType<typeof bindFluidGrid>,
  g: KerrFluidMetricSample,
  w: KerrFluidWork,
  pc: KerrFluidPrimitive,
  cc: KerrFluidConserved,
  eos: KerrFluidEos,
  floors: {density: number, pressure: number} | undefined,
  FluidError: FluidKernelError,
) {
  const {
    Q, P, Phi1, Phi2, Phi3, n1, n2, n3, nx2, nx3, totalCells, dx, dV, cellMet,
    x1c, x2c, x3c, x1f, x2f, x3f, f1Met, f2Met, f3Met,
    f1Flux, f2Flux, f3Flux, f1SL, f2SL, f3SL, f1SR, f2SR, f3SR, emf1, emf2, emf3,
    divergenceControl, riemann,
  } = grid
  const wr = new KerrFluidWork()
  const pl: KerrFluidPrimitive = {rho: 1, p: 1, v1: 0, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}
  const pr: KerrFluidPrimitive = {...pl}
  const uL = new Float64Array(NV), uR = new Float64Array(NV)
  const fL = new Float64Array(NV), fR = new Float64Array(NV)
  const pk = new Float64Array(NV)
  const idx = (i: number, j: number, k: number) => (i * nx2 + j) * nx3 + k
  const f2Idx = (i: number, j: number, k: number) => (i * (nx2 + 1) + j) * nx3 + k
  const f3Idx = (i: number, j: number, k: number) => (i * nx2 + j) * (nx3 + 1) + k

  function initialize(fn: (x1: number, x2: number, x3: number) => KerrFluidPrimitiveInput): void {
    const u = pk
    for (let c1 = 0; c1 < n1; c1++) {
      const i = c1 + NG, x1 = x1c[i]!
      for (let c2 = 0; c2 < n2; c2++) {
        const j = c2 + NG, x2 = x2c[j]!
        for (let c3 = 0; c3 < n3; c3++) {
          const k = c3 + NG, x3 = x3c[k]!
          const c = idx(i, j, k)
          const s = fn(x1, x2, x3)
          const b1 = s.b1 ?? 0, b2 = s.b2 ?? 0, b3 = s.b3 ?? 0
          const p: KerrFluidPrimitive = {rho: s.rho, p: s.p, v1: s.v1, v2: s.v2, v3: s.v3, b1, b2, b3}
          readMetric(cellMet, c * METRIC_STRIDE, g)
          if (!evaluateKerrFluid(p, g, eos, w)) {
            throw new FluidError('invalid-state', `Invalid initial state at (${x1}, ${x2}, ${x3})`, {x1, x2, x3})
          }
          const sg = cellMet[c * METRIC_STRIDE + 10]!
          packConserved3D(w, p, g, u)
          for (let m = 0; m < NV; m++) Q[m]![c] = sg * u[m]!
          P[0]![c] = p.rho; P[1]![c] = p.p
          P[2]![c] = p.v1; P[3]![c] = p.v2; P[4]![c] = p.v3
          P[5]![c] = b1; P[6]![c] = b2; P[7]![c] = b3
        }
      }
    }

    if (divergenceControl !== 'none') {
      for (let i = NG; i <= NG + n1; i++) {
        for (let j = NG; j < NG + n2; j++) {
          for (let k = NG; k < NG + n3; k++) {
            const f = idx(i, j, k), sg = f1Met[f * METRIC_STRIDE + 10]!
            const s = fn(x1f[i]!, x2c[j]!, x3c[k]!)
            Phi1[f] = sg * (s.b1 ?? 0)
          }
        }
      }
      for (let i = NG; i < NG + n1; i++) {
        for (let j = NG; j <= NG + n2; j++) {
          for (let k = NG; k < NG + n3; k++) {
            const f = f2Idx(i, j, k), sg = f2Met[f * METRIC_STRIDE + 10]!
            const s = fn(x1c[i]!, x2f[j]!, x3c[k]!)
            Phi2[f] = sg * (s.b2 ?? 0)
          }
        }
      }
      for (let i = NG; i < NG + n1; i++) {
        for (let j = NG; j < NG + n2; j++) {
          for (let k = NG; k <= NG + n3; k++) {
            const f = f3Idx(i, j, k), sg = f3Met[f * METRIC_STRIDE + 10]!
            const s = fn(x1c[i]!, x2c[j]!, x3f[k]!)
            Phi3[f] = sg * (s.b3 ?? 0)
          }
        }
      }
      gridOps.syncCellBFromFaces(Phi1, Phi2, Phi3, Q)
      repackFluidFromPrimitives(fn)
    }

  }

  function repackFluidFromPrimitives(fn: (x1: number, x2: number, x3: number) => KerrFluidPrimitiveInput): void {
    const u = pk
    for (let i = NG; i < NG + n1; i++) {
      for (let j = NG; j < NG + n2; j++) {
        for (let k = NG; k < NG + n3; k++) {
          const c = idx(i, j, k), sg = cellMet[c * METRIC_STRIDE + 10]!
          const s = fn(x1c[i]!, x2c[j]!, x3c[k]!)
          const p: KerrFluidPrimitive = {
            rho: s.rho, p: s.p, v1: s.v1, v2: s.v2, v3: s.v3,
            b1: Q[5]![c]! / sg, b2: Q[6]![c]! / sg, b3: Q[7]![c]! / sg,
          }
          readMetric(cellMet, c * METRIC_STRIDE, g)
          if (!evaluateKerrFluid(p, g, eos, w)) {
            throw new FluidError('invalid-state', `Invalid initial state after face-averaged B at (${x1c[i]}, ${x2c[j]}, ${x3c[k]})`)
          }
          packConserved3D(w, p, g, u)
          for (let m = 0; m < NQ; m++) Q[m]![c] = sg * u[m]!
          P[5]![c] = p.b1; P[6]![c] = p.b2; P[7]![c] = p.b3
        }
      }
    }
  }

  /** Initialize fluid + magnetic field from edge vector potential √γ B^i = ε^{ijk} ∂_j A_k. */
  function initializeWithVectorPotential(
    fluidFn: (x1: number, x2: number, x3: number) => Omit<KerrFluidPrimitiveInput, 'b1' | 'b2' | 'b3'>,
    vectorPotentialFn: (x1: number, x2: number, x3: number) => readonly [number, number, number],
  ): void {
    const [dx1, dx2, dx3] = dx
    const a1 = new Float64Array(totalCells)
    const a2 = new Float64Array(totalCells)
    const a3 = new Float64Array(totalCells)
    for (let i = NG; i <= NG + n1; i++) {
      for (let j = NG; j <= NG + n2; j++) {
        for (let k = NG; k <= NG + n3; k++) {
          const c = idx(i, j, k)
          if (i < NG + n1) a1[c] = vectorPotentialFn(x1c[i]!, x2f[j]!, x3f[k]!)[0]
          if (j < NG + n2) a2[c] = vectorPotentialFn(x1f[i]!, x2c[j]!, x3f[k]!)[1]
          if (k < NG + n3) a3[c] = vectorPotentialFn(x1f[i]!, x2f[j]!, x3c[k]!)[2]
        }
      }
    }

    for (let i = NG; i <= NG + n1; i++) {
      for (let j = NG; j < NG + n2; j++) {
        for (let k = NG; k < NG + n3; k++) {
          const f = idx(i, j, k)
          const d2A3 = (a3[idx(i, j + 1, k)]! - a3[idx(i, j, k)]!) / dx2
          const d3A2 = (a2[idx(i, j, k + 1)]! - a2[idx(i, j, k)]!) / dx3
          Phi1[f] = d2A3 - d3A2
        }
      }
    }
    for (let i = NG; i < NG + n1; i++) {
      for (let j = NG; j <= NG + n2; j++) {
        for (let k = NG; k < NG + n3; k++) {
          const f = f2Idx(i, j, k)
          const d3A1 = (a1[idx(i, j, k + 1)]! - a1[idx(i, j, k)]!) / dx3
          const d1A3 = (a3[idx(i + 1, j, k)]! - a3[idx(i, j, k)]!) / dx1
          Phi2[f] = d3A1 - d1A3
        }
      }
    }
    for (let i = NG; i < NG + n1; i++) {
      for (let j = NG; j < NG + n2; j++) {
        for (let k = NG; k <= NG + n3; k++) {
          const f = f3Idx(i, j, k)
          const d1A2 = (a2[idx(i + 1, j, k)]! - a2[idx(i, j, k)]!) / dx1
          const d2A1 = (a1[idx(i, j + 1, k)]! - a1[idx(i, j, k)]!) / dx2
          Phi3[f] = d1A2 - d2A1
        }
      }
    }

    gridOps.syncCellBFromFaces(Phi1, Phi2, Phi3, Q)
    const u = pk
    for (let i = NG; i < NG + n1; i++) {
      for (let j = NG; j < NG + n2; j++) {
        for (let k = NG; k < NG + n3; k++) {
          const c = idx(i, j, k), sg = cellMet[c * METRIC_STRIDE + 10]!
          const s = fluidFn(x1c[i]!, x2c[j]!, x3c[k]!)
          const p: KerrFluidPrimitive = {
            rho: s.rho, p: s.p, v1: s.v1, v2: s.v2, v3: s.v3,
            b1: Q[5]![c]! / sg, b2: Q[6]![c]! / sg, b3: Q[7]![c]! / sg,
          }
          readMetric(cellMet, c * METRIC_STRIDE, g)
          if (!evaluateKerrFluid(p, g, eos, w)) {
            throw new FluidError('invalid-state', `Invalid initial state at (${x1c[i]}, ${x2c[j]}, ${x3c[k]})`)
          }
          packConserved3D(w, p, g, u)
          for (let m = 0; m < NQ; m++) Q[m]![c] = sg * u[m]!
          P[0]![c] = p.rho; P[1]![c] = p.p
          P[2]![c] = p.v1; P[3]![c] = p.v2; P[4]![c] = p.v3
          P[5]![c] = p.b1; P[6]![c] = p.b2; P[7]![c] = p.b3
        }
      }
    }
  }

  function recoverAll(q: Float64Array[], commit: boolean, stats: FluidRecoveryStats, floorChange: Float64Array): void {
    const u = cc, f = floors, prim = pc
    for (let i = NG; i < NG + n1; i++) {
      for (let j = NG; j < NG + n2; j++) {
        for (let k = NG; k < NG + n3; k++) {
          const c = idx(i, j, k), sg = cellMet[c * METRIC_STRIDE + 10]!
          readMetric(cellMet, c * METRIC_STRIDE, g)
          u.D = q[0]![c]! / sg; u.s1 = q[1]![c]! / sg; u.s2 = q[2]![c]! / sg; u.s3 = q[3]![c]! / sg
          u.e = q[4]![c]! / sg; u.b1 = q[5]![c]! / sg; u.b2 = q[6]![c]! / sg; u.b3 = q[7]![c]! / sg

          const r = recoverPrimitive3DInto(u, g, eos, prim)
          let changed = false
          if (r.ok) {
            if (commit && r.iterations > stats.maxIterations) stats.maxIterations = r.iterations
            if (f && (prim.rho < f.density || prim.p < f.pressure)) {
              if (prim.rho < f.density) prim.rho = f.density
              if (prim.p < f.pressure) prim.p = f.pressure
              changed = true
            }
          } else if (f) {
            // Floors preserve the constrained magnetic field.
            prim.rho = f.density; prim.p = f.pressure
            prim.v1 = 0; prim.v2 = 0; prim.v3 = 0
            prim.b1 = u.b1; prim.b2 = u.b2; prim.b3 = u.b3
            changed = true
            if (commit) stats.recoveryFailures++
          } else {
            throw new FluidError(
              'recovery-failed',
              `Primitive recovery failed in cell (${i - NG}, ${j - NG}, ${k - NG}): ${r.detail}`,
              {i: i - NG, j: j - NG, k: k - NG},
            )
          }

          P[0]![c] = prim.rho; P[1]![c] = prim.p
          P[2]![c] = prim.v1; P[3]![c] = prim.v2; P[4]![c] = prim.v3
          P[5]![c] = prim.b1; P[6]![c] = prim.b2; P[7]![c] = prim.b3

          if (changed && commit) {
            if (!evaluateKerrFluid(prim, g, eos, w)) {
              throw new FluidError('invalid-state', 'Floored state is invalid', {i: i - NG, j: j - NG, k: k - NG})
            }
            packConserved3D(w, prim, g, pk)
            for (let m = 0; m < NQ; m++) {
              const nv = sg * pk[m]!
              floorChange[m]! += (nv - q[m]![c]!) * dV
              q[m]![c] = nv
            }
            stats.floorCells++
          }
        }
      }
    }
  }

  function computeFaceFlux(
    dir: 0 | 1 | 2,
    i: number, j: number, k: number,
    step: number,
    fMet: Float64Array,
    fIdx: number,
    normalPhi: number,
    outFlux: Float64Array,
    outSL: Float64Array,
    outSR: Float64Array,
  ): void {
    const wl = w
    const iL = i - Number(dir === 0), jL = j - Number(dir === 1), kL = k - Number(dir === 2)
    readMetric(fMet, fIdx * METRIC_STRIDE, g)
    const sg = fMet[fIdx * METRIC_STRIDE + 10]!

    gridOps.fillPrimitiveStruct(iL, jL, kL, step, 1, pl)
    gridOps.fillPrimitiveStruct(i, j, k, step, -1, pr)
    if (divergenceControl !== 'none') {
      const bn = normalPhi / sg
      if (dir === 0) { pl.b1 = bn; pr.b1 = bn }
      else if (dir === 1) { pl.b2 = bn; pr.b2 = bn }
      else { pl.b3 = bn; pr.b3 = bn }
    }

    if (!evaluateKerrFluid(pl, g, eos, wl)) {
      gridOps.fillPrimitiveStruct(iL, jL, kL, step, 0, pl)
      if (divergenceControl !== 'none') {
        const bn = normalPhi / sg
        if (dir === 0) pl.b1 = bn; else if (dir === 1) pl.b2 = bn; else pl.b3 = bn
      }
      if (!evaluateKerrFluid(pl, g, eos, wl)) {
        throw new FluidError('invalid-state', `Unphysical left state at face dir=${dir}`)
      }
    }
    if (!evaluateKerrFluid(pr, g, eos, wr)) {
      gridOps.fillPrimitiveStruct(i, j, k, step, 0, pr)
      if (divergenceControl !== 'none') {
        const bn = normalPhi / sg
        if (dir === 0) pr.b1 = bn; else if (dir === 1) pr.b2 = bn; else pr.b3 = bn
      }
      if (!evaluateKerrFluid(pr, g, eos, wr)) {
        throw new FluidError('invalid-state', `Unphysical right state at face dir=${dir}`)
      }
    }

    packConserved3D(wl, pl, g, uL)
    packConserved3D(wr, pr, g, uR)
    packFlux3D(wl, pl, g, dir, fL)
    packFlux3D(wr, pr, g, dir, fR)

    const vl = wavespeedsFromWork3D(wl, g, eos, pl.p, dir)
    const vr = wavespeedsFromWork3D(wr, g, eos, pr.p, dir)
    const sL = Math.min(vl.minus, vr.minus), sR = Math.max(vl.plus, vr.plus)
    outSL[fIdx] = sL; outSR[fIdx] = sR
    hllFlux(riemann, sL, sR, uL, uR, fL, fR, sg, outFlux, fIdx * NV)
  }

  function computeFaceTransport(
    phi1: Float64Array, phi2: Float64Array, phi3: Float64Array,
    outP1: Float64Array, outP2: Float64Array, outP3: Float64Array,
  ): void {
    const [dx1, dx2, dx3] = dx
    const s1 = nx2 * nx3, s2 = nx3, s3 = 1
    for (let i = NG; i <= NG + n1; i++) {
      for (let j = NG - 1; j <= NG + n2; j++) {
        for (let k = NG - 1; k <= NG + n3; k++) {
          const fIdx = idx(i, j, k)
          computeFaceFlux(0, i, j, k, s1, f1Met, fIdx, phi1[fIdx]!, f1Flux, f1SL, f1SR)
        }
      }
    }
    for (let i = NG - 1; i <= NG + n1; i++) {
      for (let j = NG; j <= NG + n2; j++) {
        for (let k = NG - 1; k <= NG + n3; k++) {
          const fIdx = f2Idx(i, j, k)
          computeFaceFlux(1, i, j, k, s2, f2Met, fIdx, phi2[fIdx]!, f2Flux, f2SL, f2SR)
        }
      }
    }
    for (let i = NG - 1; i <= NG + n1; i++) {
      for (let j = NG - 1; j <= NG + n2; j++) {
        for (let k = NG; k <= NG + n3; k++) {
          const fIdx = f3Idx(i, j, k)
          computeFaceFlux(2, i, j, k, s3, f3Met, fIdx, phi3[fIdx]!, f3Flux, f3SL, f3SR)
        }
      }
    }

    if (divergenceControl === 'uct') {
      gridOps.computeUctEmfs(phi1, phi2, phi3)
    } else if (divergenceControl === 'flux-ct') {
      gridOps.computeFluxCtEmfs()
    }

    if (divergenceControl !== 'none') {
      for (let i = NG; i <= NG + n1; i++) {
        for (let j = NG; j < NG + n2; j++) {
          for (let k = NG; k < NG + n3; k++) {
            const f = idx(i, j, k)
            outP1[f] =
              -(emf3[idx(i, j + 1, k)]! - emf3[idx(i, j, k)]!) / dx2
              + (emf2[idx(i, j, k + 1)]! - emf2[idx(i, j, k)]!) / dx3
          }
        }
      }
      for (let i = NG; i < NG + n1; i++) {
        for (let j = NG; j <= NG + n2; j++) {
          for (let k = NG; k < NG + n3; k++) {
            const f = f2Idx(i, j, k)
            outP2[f] =
              (emf3[idx(i + 1, j, k)]! - emf3[idx(i, j, k)]!) / dx1
              - (emf1[idx(i, j, k + 1)]! - emf1[idx(i, j, k)]!) / dx3
          }
        }
      }
      for (let i = NG; i < NG + n1; i++) {
        for (let j = NG; j < NG + n2; j++) {
          for (let k = NG; k <= NG + n3; k++) {
            const f = f3Idx(i, j, k)
            outP3[f] =
              -(emf2[idx(i + 1, j, k)]! - emf2[idx(i, j, k)]!) / dx1
              + (emf1[idx(i, j + 1, k)]! - emf1[idx(i, j, k)]!) / dx2
          }
        }
      }
    }
  }

  function cellSignalRate(): number {
    const p = pc
    const [dx1, dx2, dx3] = dx
    let maxRate = 0
    for (let i = NG; i < NG + n1; i++) {
      for (let j = NG; j < NG + n2; j++) {
        for (let k = NG; k < NG + n3; k++) {
          const c = idx(i, j, k)
          readMetric(cellMet, c * METRIC_STRIDE, g)
          p.rho = P[0]![c]!; p.p = P[1]![c]!
          p.v1 = P[2]![c]!; p.v2 = P[3]![c]!; p.v3 = P[4]![c]!
          p.b1 = P[5]![c]!; p.b2 = P[6]![c]!; p.b3 = P[7]![c]!
          if (!evaluateKerrFluid(p, g, eos, w)) continue
          const v1 = wavespeedsFromWork3D(w, g, eos, p.p, 0)
          const v2 = wavespeedsFromWork3D(w, g, eos, p.p, 1)
          const v3 = wavespeedsFromWork3D(w, g, eos, p.p, 2)
          const rate =
            Math.max(Math.abs(v1.minus), Math.abs(v1.plus)) / dx1
            + Math.max(Math.abs(v2.minus), Math.abs(v2.plus)) / dx2
            + Math.max(Math.abs(v3.minus), Math.abs(v3.plus)) / dx3
          if (rate > maxRate) maxRate = rate
        }
      }
    }
    return maxRate
  }

  return {initialize, initializeWithVectorPotential, recoverAll, computeFaceTransport, cellSignalRate}
}
