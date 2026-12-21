// Shared staggered grid. Bind each solver's buffers once, including live metric arrays.
// No field copies or per-stage context construction.
import type {KerrFluidPrimitive} from './kerrFluidPhysics'
import type {KerrFluidBoundary, KerrFluidDivergenceControl, KerrFluidFieldName} from './kerrFluidSolver'

export const NV = 8, NG = 2, METRIC_STRIDE = 11

function slopeOf(mode: 'constant' | 'minmod' | 'mc', vm: number, v0: number, vp: number): number {
  if (mode === 'constant') return 0
  const dl = v0 - vm, dr = vp - v0
  if (dl * dr <= 0) return 0
  if (mode === 'minmod') return Math.abs(dl) < Math.abs(dr) ? dl : dr
  const m = Math.min(2 * Math.abs(dl), 2 * Math.abs(dr), 0.5 * Math.abs(dl + dr))
  return dl > 0 ? m : -m
}

type Axis = {low: KerrFluidBoundary; high: KerrFluidBoundary}
interface GridBuffers {
  Q: Float64Array[]
  dV: number
  Phi1: Float64Array
  Phi2: Float64Array
  Phi3: Float64Array
  divergenceControl: KerrFluidDivergenceControl
  bcs: [Axis, Axis, Axis]
  P: Float64Array[]
  reconstruction: 'constant' | 'minmod' | 'mc'
  riemann: 'hll' | 'llf'
  dx: readonly [number, number, number]
  n1: number
  n2: number
  n3: number
  nx1: number
  nx2: number
  nx3: number
  totalCells: number
  cellMet: Float64Array
  f1Met: Float64Array
  f2Met: Float64Array
  f3Met: Float64Array
  x1c: Float64Array
  x2c: Float64Array
  x3c: Float64Array
  x1f: Float64Array
  x2f: Float64Array
  x3f: Float64Array
  vc1: Float64Array
  vc2: Float64Array
  vc3: Float64Array
  f1Flux: Float64Array
  f2Flux: Float64Array
  f3Flux: Float64Array
  f1SL: Float64Array
  f2SL: Float64Array
  f3SL: Float64Array
  f1SR: Float64Array
  f2SR: Float64Array
  f3SR: Float64Array
  emf1: Float64Array
  emf2: Float64Array
  emf3: Float64Array
  stageBoundary: Float64Array
}

export function bindFluidGrid(grid: GridBuffers) {
  const {nx2, nx3} = grid
  function idx(i: number, j: number, k: number) { return (i * nx2 + j) * nx3 + k }
  function f2Idx(i: number, j: number, k: number) { return (i * (nx2 + 1) + j) * nx3 + k }
  function f3Idx(i: number, j: number, k: number) { return (i * nx2 + j) * (nx3 + 1) + k }

  function syncCellBFromFaces(phi1: Float64Array, phi2: Float64Array, phi3: Float64Array, q: Float64Array[]): void {
    for (let i = NG; i < NG + grid.n1; i++) {
      for (let j = NG; j < NG + grid.n2; j++) {
        for (let k = NG; k < NG + grid.n3; k++) {
          const c = idx(i, j, k)
          q[5]![c] = 0.5 * (phi1[idx(i, j, k)]! + phi1[idx(i + 1, j, k)]!)
          q[6]![c] = 0.5 * (phi2[f2Idx(i, j, k)]! + phi2[f2Idx(i, j + 1, k)]!)
          q[7]![c] = 0.5 * (phi3[f3Idx(i, j, k)]! + phi3[f3Idx(i, j, k + 1)]!)
        }
      }
    }
  }

  function fillGhostFaces(phi1: Float64Array, phi2: Float64Array, phi3: Float64Array): void {
    const {n1, n2, n3, nx1, nx2, nx3} = grid
    const [b1, b2, b3] = grid.bcs

    // Fill Phi1 ghost regions: periodic wraps, outflow/reflecting/fixed extrapolate from interior or ghost state.
    // Axis 1 normal faces for Phi1 (i < NG or i > NG + n1)
    for (let j = NG; j < NG + n2; j++) {
      for (let k = NG; k < NG + n3; k++) {
        for (let m = 0; m < NG; m++) {
          const iLo = m, iHi = NG + n1 + 1 + m
          if (b1.low.kind === 'periodic') {
            phi1[idx(iLo, j, k)] = phi1[idx(iLo + n1, j, k)]!
            phi1[idx(iHi, j, k)] = phi1[idx(iHi - n1, j, k)]!
          } else {
            if (b1.low.kind === 'fixed') {
              const s = b1.low.state(grid.x1f[iLo]!, grid.x2c[j]!, grid.x3c[k]!)
              phi1[idx(iLo, j, k)] = s.b1 !== undefined ? grid.f1Met[idx(NG, j, k) * METRIC_STRIDE + 10]! * s.b1 : phi1[idx(NG, j, k)]!
            } else {
              phi1[idx(iLo, j, k)] = b1.low.kind === 'reflecting' ? -phi1[idx(2 * NG - iLo, j, k)]! : phi1[idx(NG, j, k)]!
            }
            if (b1.high.kind === 'fixed') {
              const s = b1.high.state(grid.x1f[iHi]!, grid.x2c[j]!, grid.x3c[k]!)
              phi1[idx(iHi, j, k)] = s.b1 !== undefined ? grid.f1Met[idx(NG + n1, j, k) * METRIC_STRIDE + 10]! * s.b1 : phi1[idx(NG + n1, j, k)]!
            } else {
              phi1[idx(iHi, j, k)] = b1.high.kind === 'reflecting' ? -phi1[idx(2 * (NG + n1) - iHi, j, k)]! : phi1[idx(NG + n1, j, k)]!
            }
          }
        }
      }
    }
    // Axis 2 normal faces for Phi2
    for (let i = NG; i < NG + n1; i++) {
      for (let k = NG; k < NG + n3; k++) {
        for (let m = 0; m < NG; m++) {
          const jLo = m, jHi = NG + n2 + 1 + m
          if (b2.low.kind === 'periodic') {
            phi2[f2Idx(i, jLo, k)] = phi2[f2Idx(i, jLo + n2, k)]!
            phi2[f2Idx(i, jHi, k)] = phi2[f2Idx(i, jHi - n2, k)]!
          } else {
            if (b2.low.kind === 'fixed') {
              const s = b2.low.state(grid.x1c[i]!, grid.x2f[jLo]!, grid.x3c[k]!)
              phi2[f2Idx(i, jLo, k)] = s.b2 !== undefined ? grid.f2Met[f2Idx(i, NG, k) * METRIC_STRIDE + 10]! * s.b2 : phi2[f2Idx(i, NG, k)]!
            } else {
              phi2[f2Idx(i, jLo, k)] = b2.low.kind === 'reflecting' ? -phi2[f2Idx(i, 2 * NG - jLo, k)]! : phi2[f2Idx(i, NG, k)]!
            }
            if (b2.high.kind === 'fixed') {
              const s = b2.high.state(grid.x1c[i]!, grid.x2f[jHi]!, grid.x3c[k]!)
              phi2[f2Idx(i, jHi, k)] = s.b2 !== undefined ? grid.f2Met[f2Idx(i, NG + n2, k) * METRIC_STRIDE + 10]! * s.b2 : phi2[f2Idx(i, NG + n2, k)]!
            } else {
              phi2[f2Idx(i, jHi, k)] = b2.high.kind === 'reflecting' ? -phi2[f2Idx(i, 2 * (NG + n2) - jHi, k)]! : phi2[f2Idx(i, NG + n2, k)]!
            }
          }
        }
      }
    }
    // Axis 3 normal faces for Phi3
    for (let i = NG; i < NG + n1; i++) {
      for (let j = NG; j < NG + n2; j++) {
        for (let m = 0; m < NG; m++) {
          const kLo = m, kHi = NG + n3 + 1 + m
          if (b3.low.kind === 'periodic') {
            phi3[f3Idx(i, j, kLo)] = phi3[f3Idx(i, j, kLo + n3)]!
            phi3[f3Idx(i, j, kHi)] = phi3[f3Idx(i, j, kHi - n3)]!
          } else {
            if (b3.low.kind === 'fixed') {
              const s = b3.low.state(grid.x1c[i]!, grid.x2c[j]!, grid.x3f[kLo]!)
              phi3[f3Idx(i, j, kLo)] = s.b3 !== undefined ? grid.f3Met[f3Idx(i, j, NG) * METRIC_STRIDE + 10]! * s.b3 : phi3[f3Idx(i, j, NG)]!
            } else {
              phi3[f3Idx(i, j, kLo)] = b3.low.kind === 'reflecting' ? -phi3[f3Idx(i, j, 2 * NG - kLo)]! : phi3[f3Idx(i, j, NG)]!
            }
            if (b3.high.kind === 'fixed') {
              const s = b3.high.state(grid.x1c[i]!, grid.x2c[j]!, grid.x3f[kHi]!)
              phi3[f3Idx(i, j, kHi)] = s.b3 !== undefined ? grid.f3Met[f3Idx(i, j, NG + n3) * METRIC_STRIDE + 10]! * s.b3 : phi3[f3Idx(i, j, NG + n3)]!
            } else {
              phi3[f3Idx(i, j, kHi)] = b3.high.kind === 'reflecting' ? -phi3[f3Idx(i, j, 2 * (NG + n3) - kHi)]! : phi3[f3Idx(i, j, NG + n3)]!
            }
          }
        }
      }
    }

    // Transverse ghost sweeps for Phi1 along axis 2 then axis 3.
    for (let i = 0; i <= nx1; i++) {
      const in1 = i >= NG && i <= NG + n1
      for (let k = NG; k < NG + n3; k++) {
        for (let m = 0; m < NG; m++) {
          const jLo = m, jHi = NG + n2 + m
          if (b2.low.kind === 'periodic') {
            phi1[idx(i, jLo, k)] = phi1[idx(i, jLo + n2, k)]!
            phi1[idx(i, jHi, k)] = phi1[idx(i, jHi - n2, k)]!
          } else {
            if (in1 && b2.low.kind === 'fixed') {
              const s = b2.low.state(grid.x1f[i]!, grid.x2c[jLo]!, grid.x3c[k]!)
              const f = idx(i, jLo, k)
              phi1[f] = s.b1 !== undefined ? grid.f1Met[f * METRIC_STRIDE + 10]! * s.b1 : phi1[idx(i, NG, k)]!
            } else {
              phi1[idx(i, jLo, k)] = phi1[idx(i, NG, k)]!
            }
            if (in1 && b2.high.kind === 'fixed') {
              const s = b2.high.state(grid.x1f[i]!, grid.x2c[jHi]!, grid.x3c[k]!)
              const f = idx(i, jHi, k)
              phi1[f] = s.b1 !== undefined ? grid.f1Met[f * METRIC_STRIDE + 10]! * s.b1 : phi1[idx(i, NG + n2 - 1, k)]!
            } else {
              phi1[idx(i, jHi, k)] = phi1[idx(i, NG + n2 - 1, k)]!
            }
          }
        }
      }
      for (let j = 0; j < nx2; j++) {
        for (let m = 0; m < NG; m++) {
          const kLo = m, kHi = NG + n3 + m
          if (b3.low.kind === 'periodic') {
            phi1[idx(i, j, kLo)] = phi1[idx(i, j, kLo + n3)]!
            phi1[idx(i, j, kHi)] = phi1[idx(i, j, kHi - n3)]!
          } else {
            if (in1 && b3.low.kind === 'fixed') {
              const s = b3.low.state(grid.x1f[i]!, grid.x2c[j]!, grid.x3c[kLo]!)
              const f = idx(i, j, kLo)
              phi1[f] = s.b1 !== undefined ? grid.f1Met[f * METRIC_STRIDE + 10]! * s.b1 : phi1[idx(i, j, NG)]!
            } else {
              phi1[idx(i, j, kLo)] = phi1[idx(i, j, NG)]!
            }
            if (in1 && b3.high.kind === 'fixed') {
              const s = b3.high.state(grid.x1f[i]!, grid.x2c[j]!, grid.x3c[kHi]!)
              const f = idx(i, j, kHi)
              phi1[f] = s.b1 !== undefined ? grid.f1Met[f * METRIC_STRIDE + 10]! * s.b1 : phi1[idx(i, j, NG + n3 - 1)]!
            } else {
              phi1[idx(i, j, kHi)] = phi1[idx(i, j, NG + n3 - 1)]!
            }
          }
        }
      }
    }

    // Transverse ghost sweeps for Phi2 along axis 1 then axis 3.
    for (let j = 0; j <= nx2; j++) {
      const in2 = j >= NG && j <= NG + n2
      for (let k = NG; k < NG + n3; k++) {
        for (let m = 0; m < NG; m++) {
          const iLo = m, iHi = NG + n1 + m
          if (b1.low.kind === 'periodic') {
            phi2[f2Idx(iLo, j, k)] = phi2[f2Idx(iLo + n1, j, k)]!
            phi2[f2Idx(iHi, j, k)] = phi2[f2Idx(iHi - n1, j, k)]!
          } else {
            if (in2 && b1.low.kind === 'fixed') {
              const s = b1.low.state(grid.x1c[iLo]!, grid.x2f[j]!, grid.x3c[k]!)
              const f = f2Idx(iLo, j, k)
              phi2[f] = s.b2 !== undefined ? grid.f2Met[f * METRIC_STRIDE + 10]! * s.b2 : phi2[f2Idx(NG, j, k)]!
            } else {
              phi2[f2Idx(iLo, j, k)] = phi2[f2Idx(NG, j, k)]!
            }
            if (in2 && b1.high.kind === 'fixed') {
              const s = b1.high.state(grid.x1c[iHi]!, grid.x2f[j]!, grid.x3c[k]!)
              const f = f2Idx(iHi, j, k)
              phi2[f] = s.b2 !== undefined ? grid.f2Met[f * METRIC_STRIDE + 10]! * s.b2 : phi2[f2Idx(NG + n1 - 1, j, k)]!
            } else {
              phi2[f2Idx(iHi, j, k)] = phi2[f2Idx(NG + n1 - 1, j, k)]!
            }
          }
        }
      }
      for (let i = 0; i < nx1; i++) {
        for (let m = 0; m < NG; m++) {
          const kLo = m, kHi = NG + n3 + m
          if (b3.low.kind === 'periodic') {
            phi2[f2Idx(i, j, kLo)] = phi2[f2Idx(i, j, kLo + n3)]!
            phi2[f2Idx(i, j, kHi)] = phi2[f2Idx(i, j, kHi - n3)]!
          } else {
            if (in2 && b3.low.kind === 'fixed') {
              const s = b3.low.state(grid.x1c[i]!, grid.x2f[j]!, grid.x3c[kLo]!)
              const f = f2Idx(i, j, kLo)
              phi2[f] = s.b2 !== undefined ? grid.f2Met[f * METRIC_STRIDE + 10]! * s.b2 : phi2[f2Idx(i, j, NG)]!
            } else {
              phi2[f2Idx(i, j, kLo)] = phi2[f2Idx(i, j, NG)]!
            }
            if (in2 && b3.high.kind === 'fixed') {
              const s = b3.high.state(grid.x1c[i]!, grid.x2f[j]!, grid.x3c[kHi]!)
              const f = f2Idx(i, j, kHi)
              phi2[f] = s.b2 !== undefined ? grid.f2Met[f * METRIC_STRIDE + 10]! * s.b2 : phi2[f2Idx(i, j, NG + n3 - 1)]!
            } else {
              phi2[f2Idx(i, j, kHi)] = phi2[f2Idx(i, j, NG + n3 - 1)]!
            }
          }
        }
      }
    }

    // Transverse ghost sweeps for Phi3 along axis 1 then axis 2.
    for (let k = 0; k <= nx3; k++) {
      const in3 = k >= NG && k <= NG + n3
      for (let j = NG; j < NG + n2; j++) {
        for (let m = 0; m < NG; m++) {
          const iLo = m, iHi = NG + n1 + m
          if (b1.low.kind === 'periodic') {
            phi3[f3Idx(iLo, j, k)] = phi3[f3Idx(iLo + n1, j, k)]!
            phi3[f3Idx(iHi, j, k)] = phi3[f3Idx(iHi - n1, j, k)]!
          } else {
            if (in3 && b1.low.kind === 'fixed') {
              const s = b1.low.state(grid.x1c[iLo]!, grid.x2c[j]!, grid.x3f[k]!)
              const f = f3Idx(iLo, j, k)
              phi3[f] = s.b3 !== undefined ? grid.f3Met[f * METRIC_STRIDE + 10]! * s.b3 : phi3[f3Idx(NG, j, k)]!
            } else {
              phi3[f3Idx(iLo, j, k)] = phi3[f3Idx(NG, j, k)]!
            }
            if (in3 && b1.high.kind === 'fixed') {
              const s = b1.high.state(grid.x1c[iHi]!, grid.x2c[j]!, grid.x3f[k]!)
              const f = f3Idx(iHi, j, k)
              phi3[f] = s.b3 !== undefined ? grid.f3Met[f * METRIC_STRIDE + 10]! * s.b3 : phi3[f3Idx(NG + n1 - 1, j, k)]!
            } else {
              phi3[f3Idx(iHi, j, k)] = phi3[f3Idx(NG + n1 - 1, j, k)]!
            }
          }
        }
      }
      for (let i = 0; i < nx1; i++) {
        for (let m = 0; m < NG; m++) {
          const jLo = m, jHi = NG + n2 + m
          if (b2.low.kind === 'periodic') {
            phi3[f3Idx(i, jLo, k)] = phi3[f3Idx(i, jLo + n2, k)]!
            phi3[f3Idx(i, jHi, k)] = phi3[f3Idx(i, jHi - n2, k)]!
          } else {
            if (in3 && b2.low.kind === 'fixed') {
              const s = b2.low.state(grid.x1c[i]!, grid.x2c[jLo]!, grid.x3f[k]!)
              const f = f3Idx(i, jLo, k)
              phi3[f] = s.b3 !== undefined ? grid.f3Met[f * METRIC_STRIDE + 10]! * s.b3 : phi3[f3Idx(i, NG, k)]!
            } else {
              phi3[f3Idx(i, jLo, k)] = phi3[f3Idx(i, NG, k)]!
            }
            if (in3 && b2.high.kind === 'fixed') {
              const s = b2.high.state(grid.x1c[i]!, grid.x2c[jHi]!, grid.x3f[k]!)
              const f = f3Idx(i, jHi, k)
              phi3[f] = s.b3 !== undefined ? grid.f3Met[f * METRIC_STRIDE + 10]! * s.b3 : phi3[f3Idx(i, NG + n2 - 1, k)]!
            } else {
              phi3[f3Idx(i, jHi, k)] = phi3[f3Idx(i, NG + n2 - 1, k)]!
            }
          }
        }
      }
    }
  }

  function fillGhostPrimitives(): void {
    const {n1, n2, n3, nx1, nx2, nx3, P} = grid
    const [b1, b2, b3] = grid.bcs
    const applyFixed = (c: number, i: number, j: number, k: number, bc: Extract<KerrFluidBoundary, {kind: 'fixed'}>, srcCell: number) => {
      const s = bc.state(grid.x1c[i]!, grid.x2c[j]!, grid.x3c[k]!)
      P[0]![c] = s.rho; P[1]![c] = s.p; P[2]![c] = s.v1; P[3]![c] = s.v2; P[4]![c] = s.v3
      P[5]![c] = s.b1 ?? P[5]![srcCell]!
      P[6]![c] = s.b2 ?? P[6]![srcCell]!
      P[7]![c] = s.b3 ?? P[7]![srcCell]!
    }

    // Sweep axis 1
    for (let j = NG; j < NG + n2; j++) {
      for (let k = NG; k < NG + n3; k++) {
        for (let m = 0; m < NG; m++) {
          const iLo = m, iHi = NG + n1 + m
          const cLo = idx(iLo, j, k), cHi = idx(iHi, j, k)
          if (b1.low.kind === 'periodic') {
            const sLo = idx(iLo + n1, j, k), sHi = idx(iHi - n1, j, k)
            for (let v = 0; v < NV; v++) { P[v]![cLo] = P[v]![sLo]!; P[v]![cHi] = P[v]![sHi]! }
          } else {
            const sLo = idx(NG, j, k), sHi = idx(NG + n1 - 1, j, k)
            if (b1.low.kind === 'fixed') applyFixed(cLo, iLo, j, k, b1.low, sLo)
            else if (b1.low.kind === 'reflecting') {
              const mir = idx(2 * NG - 1 - iLo, j, k)
              for (let v = 0; v < NV; v++) P[v]![cLo] = (v === 2 || v === 5) ? -P[v]![mir]! : P[v]![mir]!
            } else {
              for (let v = 0; v < NV; v++) P[v]![cLo] = P[v]![sLo]!
            }
            if (b1.high.kind === 'fixed') applyFixed(cHi, iHi, j, k, b1.high, sHi)
            else if (b1.high.kind === 'reflecting') {
              const mir = idx(2 * (NG + n1) - 1 - iHi, j, k)
              for (let v = 0; v < NV; v++) P[v]![cHi] = (v === 2 || v === 5) ? -P[v]![mir]! : P[v]![mir]!
            } else {
              for (let v = 0; v < NV; v++) P[v]![cHi] = P[v]![sHi]!
            }
          }
        }
      }
    }

    // Sweep axis 2 (covers axis-1 ghost strips too)
    for (let i = 0; i < nx1; i++) {
      for (let k = NG; k < NG + n3; k++) {
        for (let m = 0; m < NG; m++) {
          const jLo = m, jHi = NG + n2 + m
          const cLo = idx(i, jLo, k), cHi = idx(i, jHi, k)
          if (b2.low.kind === 'periodic') {
            const sLo = idx(i, jLo + n2, k), sHi = idx(i, jHi - n2, k)
            for (let v = 0; v < NV; v++) { P[v]![cLo] = P[v]![sLo]!; P[v]![cHi] = P[v]![sHi]! }
          } else {
            const sLo = idx(i, NG, k), sHi = idx(i, NG + n2 - 1, k)
            if (b2.low.kind === 'fixed') applyFixed(cLo, i, jLo, k, b2.low, sLo)
            else if (b2.low.kind === 'reflecting') {
              const mir = idx(i, 2 * NG - 1 - jLo, k)
              for (let v = 0; v < NV; v++) P[v]![cLo] = (v === 3 || v === 6) ? -P[v]![mir]! : P[v]![mir]!
            } else {
              for (let v = 0; v < NV; v++) P[v]![cLo] = P[v]![sLo]!
            }
            if (b2.high.kind === 'fixed') applyFixed(cHi, i, jHi, k, b2.high, sHi)
            else if (b2.high.kind === 'reflecting') {
              const mir = idx(i, 2 * (NG + n2) - 1 - jHi, k)
              for (let v = 0; v < NV; v++) P[v]![cHi] = (v === 3 || v === 6) ? -P[v]![mir]! : P[v]![mir]!
            } else {
              for (let v = 0; v < NV; v++) P[v]![cHi] = P[v]![sHi]!
            }
          }
        }
      }
    }

    // Sweep axis 3 (completes full 3D halo)
    for (let i = 0; i < nx1; i++) {
      for (let j = 0; j < nx2; j++) {
        for (let m = 0; m < NG; m++) {
          const kLo = m, kHi = NG + n3 + m
          const cLo = idx(i, j, kLo), cHi = idx(i, j, kHi)
          if (b3.low.kind === 'periodic') {
            const sLo = idx(i, j, kLo + n3), sHi = idx(i, j, kHi - n3)
            for (let v = 0; v < NV; v++) { P[v]![cLo] = P[v]![sLo]!; P[v]![cHi] = P[v]![sHi]! }
          } else {
            const sLo = idx(i, j, NG), sHi = idx(i, j, NG + n3 - 1)
            if (b3.low.kind === 'fixed') applyFixed(cLo, i, j, kLo, b3.low, sLo)
            else if (b3.low.kind === 'reflecting') {
              const mir = idx(i, j, 2 * NG - 1 - kLo)
              for (let v = 0; v < NV; v++) P[v]![cLo] = (v === 4 || v === 7) ? -P[v]![mir]! : P[v]![mir]!
            } else {
              for (let v = 0; v < NV; v++) P[v]![cLo] = P[v]![sLo]!
            }
            if (b3.high.kind === 'fixed') applyFixed(cHi, i, j, kHi, b3.high, sHi)
            else if (b3.high.kind === 'reflecting') {
              const mir = idx(i, j, 2 * (NG + n3) - 1 - kHi)
              for (let v = 0; v < NV; v++) P[v]![cHi] = (v === 4 || v === 7) ? -P[v]![mir]! : P[v]![mir]!
            } else {
              for (let v = 0; v < NV; v++) P[v]![cHi] = P[v]![sHi]!
            }
          }
        }
      }
    }

    // Update coordinate transport velocities v_c^d = α v^d − β^d across all cells (for UCT).
    for (let c = 0; c < grid.totalCells; c++) {
      const m = c * METRIC_STRIDE, a = grid.cellMet[m]!
      grid.vc1[c] = a * P[2]![c]! - grid.cellMet[m + 1]!
      grid.vc2[c] = a * P[3]![c]! - grid.cellMet[m + 2]!
      grid.vc3[c] = a * P[4]![c]! - grid.cellMet[m + 3]!
    }
  }

  function computeFluxCtEmfs(): void {
    const {n1, n2, n3} = grid
    for (let i = NG; i <= NG + n1; i++) {
      for (let j = NG; j <= NG + n2; j++) {
        for (let k = NG; k < NG + n3; k++) {
          grid.emf3[idx(i, j, k)] = 0.25 * (
            -grid.f1Flux[idx(i, j - 1, k) * NV + 6]! - grid.f1Flux[idx(i, j, k) * NV + 6]!
            + grid.f2Flux[f2Idx(i - 1, j, k) * NV + 5]! + grid.f2Flux[f2Idx(i, j, k) * NV + 5]!
          )
        }
      }
    }
    for (let i = NG; i <= NG + n1; i++) {
      for (let j = NG; j < NG + n2; j++) {
        for (let k = NG; k <= NG + n3; k++) {
          grid.emf2[idx(i, j, k)] = 0.25 * (
            grid.f1Flux[idx(i, j, k - 1) * NV + 7]! + grid.f1Flux[idx(i, j, k) * NV + 7]!
            - grid.f3Flux[f3Idx(i - 1, j, k) * NV + 5]! - grid.f3Flux[f3Idx(i, j, k) * NV + 5]!
          )
        }
      }
    }
    for (let i = NG; i < NG + n1; i++) {
      for (let j = NG; j <= NG + n2; j++) {
        for (let k = NG; k <= NG + n3; k++) {
          grid.emf1[idx(i, j, k)] = 0.25 * (
            -grid.f2Flux[f2Idx(i, j, k - 1) * NV + 7]! - grid.f2Flux[f2Idx(i, j, k) * NV + 7]!
            + grid.f3Flux[f3Idx(i, j - 1, k) * NV + 6]! + grid.f3Flux[f3Idx(i, j, k) * NV + 6]!
          )
        }
      }
    }
  }

  function computeUctEmfs(phi1: Float64Array, phi2: Float64Array, phi3: Float64Array): void {
    const {n1, n2, n3, nx2, nx3, riemann, reconstruction: mode, vc1, vc2, vc3} = grid
    const s1 = nx2 * nx3, s2 = nx3, s3 = 1
    const f1s2 = nx3, f1s3 = 1
    const f2s1 = (nx2 + 1) * nx3, f2s3 = 1
    const f3s1 = nx2 * (nx3 + 1), f3s2 = nx3 + 1

    const uct = (
      ap: number, am: number, bp: number, bm: number,
      baD: number, baU: number, bbL: number, bbR: number,
      vaSW: number, vbSW: number, vaSE: number, vbSE: number,
      vaNW: number, vbNW: number, vaNE: number, vbNE: number,
    ) => {
      const da = ap + am, db = bp + bm
      if (!(da > 0 && db > 0)) return 0
      const eSW = baD * vbSW - bbL * vaSW
      const eSE = baD * vbSE - bbR * vaSE
      const eNW = baU * vbNW - bbL * vaNW
      const eNE = baU * vbNE - bbR * vaNE
      return (ap * bp * eSW + am * bp * eSE + ap * bm * eNW + am * bm * eNE) / (da * db)
        + (ap * am / da) * (bbR - bbL)
        - (bp * bm / db) * (baU - baD)
    }

    const speeds = (sL0: number, sR0: number, sL1: number, sR1: number): [number, number] => {
      if (riemann === 'llf') {
        const a = Math.max(Math.abs(sL0), Math.abs(sR0), Math.abs(sL1), Math.abs(sR1))
        return [a, a]
      }
      return [Math.max(0, sR0, sR1), Math.max(0, -sL0, -sL1)]
    }

    // Edge E_3 along x3: (a, b) = (1, 2)
    for (let i = NG; i <= NG + n1; i++) {
      for (let j = NG; j <= NG + n2; j++) {
        for (let k = NG; k < NG + n3; k++) {
          const f1D = idx(i, j - 1, k), f1U = idx(i, j, k)
          const f2L = f2Idx(i - 1, j, k), f2R = f2Idx(i, j, k)
          const [ap, am] = speeds(grid.f1SL[f1D]!, grid.f1SR[f1D]!, grid.f1SL[f1U]!, grid.f1SR[f1U]!)
          const [bp, bm] = speeds(grid.f2SL[f2L]!, grid.f2SR[f2L]!, grid.f2SL[f2R]!, grid.f2SR[f2R]!)

          const b1D = phi1[f1D]! + 0.5 * slopeOf(mode, phi1[f1D - f1s2]!, phi1[f1D]!, phi1[f1U]!)
          const b1U = phi1[f1U]! - 0.5 * slopeOf(mode, phi1[f1D]!, phi1[f1U]!, phi1[f1U + f1s2]!)
          const b2L = phi2[f2L]! + 0.5 * slopeOf(mode, phi2[f2L - f2s1]!, phi2[f2L]!, phi2[f2R]!)
          const b2R = phi2[f2R]! - 0.5 * slopeOf(mode, phi2[f2L]!, phi2[f2R]!, phi2[f2R + f2s1]!)

          const cSW = idx(i - 1, j - 1, k), cSE = idx(i, j - 1, k)
          const cNW = idx(i - 1, j, k), cNE = idx(i, j, k)
          const v1SW = vc1[cSW]! + 0.5 * slopeOf(mode, vc1[cSW - s1]!, vc1[cSW]!, vc1[cSE]!) + 0.5 * slopeOf(mode, vc1[cSW - s2]!, vc1[cSW]!, vc1[cNW]!)
          const v2SW = vc2[cSW]! + 0.5 * slopeOf(mode, vc2[cSW - s1]!, vc2[cSW]!, vc2[cSE]!) + 0.5 * slopeOf(mode, vc2[cSW - s2]!, vc2[cSW]!, vc2[cNW]!)
          const v1SE = vc1[cSE]! - 0.5 * slopeOf(mode, vc1[cSW]!, vc1[cSE]!, vc1[cSE + s1]!) + 0.5 * slopeOf(mode, vc1[cSE - s2]!, vc1[cSE]!, vc1[cNE]!)
          const v2SE = vc2[cSE]! - 0.5 * slopeOf(mode, vc2[cSW]!, vc2[cSE]!, vc2[cSE + s1]!) + 0.5 * slopeOf(mode, vc2[cSE - s2]!, vc2[cSE]!, vc2[cNE]!)
          const v1NW = vc1[cNW]! + 0.5 * slopeOf(mode, vc1[cNW - s1]!, vc1[cNW]!, vc1[cNE]!) - 0.5 * slopeOf(mode, vc1[cSW]!, vc1[cNW]!, vc1[cNW + s2]!)
          const v2NW = vc2[cNW]! + 0.5 * slopeOf(mode, vc2[cNW - s1]!, vc2[cNW]!, vc2[cNE]!) - 0.5 * slopeOf(mode, vc2[cSW]!, vc2[cNW]!, vc2[cNW + s2]!)
          const v1NE = vc1[cNE]! - 0.5 * slopeOf(mode, vc1[cNW]!, vc1[cNE]!, vc1[cNE + s1]!) - 0.5 * slopeOf(mode, vc1[cSE]!, vc1[cNE]!, vc1[cNE + s2]!)
          const v2NE = vc2[cNE]! - 0.5 * slopeOf(mode, vc2[cNW]!, vc2[cNE]!, vc2[cNE + s1]!) - 0.5 * slopeOf(mode, vc2[cSE]!, vc2[cNE]!, vc2[cNE + s2]!)

          grid.emf3[idx(i, j, k)] = uct(ap, am, bp, bm, b1D, b1U, b2L, b2R, v1SW, v2SW, v1SE, v2SE, v1NW, v2NW, v1NE, v2NE)
        }
      }
    }

    // Edge E_1 along x1: (a, b) = (2, 3)
    for (let i = NG; i < NG + n1; i++) {
      for (let j = NG; j <= NG + n2; j++) {
        for (let k = NG; k <= NG + n3; k++) {
          const f2D = f2Idx(i, j, k - 1), f2U = f2Idx(i, j, k)
          const f3L = f3Idx(i, j - 1, k), f3R = f3Idx(i, j, k)
          const [ap, am] = speeds(grid.f2SL[f2D]!, grid.f2SR[f2D]!, grid.f2SL[f2U]!, grid.f2SR[f2U]!)
          const [bp, bm] = speeds(grid.f3SL[f3L]!, grid.f3SR[f3L]!, grid.f3SL[f3R]!, grid.f3SR[f3R]!)

          const b2D = phi2[f2D]! + 0.5 * slopeOf(mode, phi2[f2D - f2s3]!, phi2[f2D]!, phi2[f2U]!)
          const b2U = phi2[f2U]! - 0.5 * slopeOf(mode, phi2[f2D]!, phi2[f2U]!, phi2[f2U + f2s3]!)
          const b3L = phi3[f3L]! + 0.5 * slopeOf(mode, phi3[f3L - f3s2]!, phi3[f3L]!, phi3[f3R]!)
          const b3R = phi3[f3R]! - 0.5 * slopeOf(mode, phi3[f3L]!, phi3[f3R]!, phi3[f3R + f3s2]!)

          const cSW = idx(i, j - 1, k - 1), cSE = idx(i, j, k - 1)
          const cNW = idx(i, j - 1, k), cNE = idx(i, j, k)
          const v2SW = vc2[cSW]! + 0.5 * slopeOf(mode, vc2[cSW - s2]!, vc2[cSW]!, vc2[cSE]!) + 0.5 * slopeOf(mode, vc2[cSW - s3]!, vc2[cSW]!, vc2[cNW]!)
          const v3SW = vc3[cSW]! + 0.5 * slopeOf(mode, vc3[cSW - s2]!, vc3[cSW]!, vc3[cSE]!) + 0.5 * slopeOf(mode, vc3[cSW - s3]!, vc3[cSW]!, vc3[cNW]!)
          const v2SE = vc2[cSE]! - 0.5 * slopeOf(mode, vc2[cSW]!, vc2[cSE]!, vc2[cSE + s2]!) + 0.5 * slopeOf(mode, vc2[cSE - s3]!, vc2[cSE]!, vc2[cNE]!)
          const v3SE = vc3[cSE]! - 0.5 * slopeOf(mode, vc3[cSW]!, vc3[cSE]!, vc3[cSE + s2]!) + 0.5 * slopeOf(mode, vc3[cSE - s3]!, vc3[cSE]!, vc3[cNE]!)
          const v2NW = vc2[cNW]! + 0.5 * slopeOf(mode, vc2[cNW - s2]!, vc2[cNW]!, vc2[cNE]!) - 0.5 * slopeOf(mode, vc2[cSW]!, vc2[cNW]!, vc2[cNW + s3]!)
          const v3NW = vc3[cNW]! + 0.5 * slopeOf(mode, vc3[cNW - s2]!, vc3[cNW]!, vc3[cNE]!) - 0.5 * slopeOf(mode, vc3[cSW]!, vc3[cNW]!, vc3[cNW + s3]!)
          const v2NE = vc2[cNE]! - 0.5 * slopeOf(mode, vc2[cNW]!, vc2[cNE]!, vc2[cNE + s2]!) - 0.5 * slopeOf(mode, vc2[cSE]!, vc2[cNE]!, vc2[cNE + s3]!)
          const v3NE = vc3[cNE]! - 0.5 * slopeOf(mode, vc3[cNW]!, vc3[cNE]!, vc3[cNE + s2]!) - 0.5 * slopeOf(mode, vc3[cSE]!, vc3[cNE]!, vc3[cNE + s3]!)

          grid.emf1[idx(i, j, k)] = uct(ap, am, bp, bm, b2D, b2U, b3L, b3R, v2SW, v3SW, v2SE, v3SE, v2NW, v3NW, v2NE, v3NE)
        }
      }
    }

    // Edge E_2 along x2: (a, b) = (3, 1)
    for (let i = NG; i <= NG + n1; i++) {
      for (let j = NG; j < NG + n2; j++) {
        for (let k = NG; k <= NG + n3; k++) {
          const f3D = f3Idx(i - 1, j, k), f3U = f3Idx(i, j, k)
          const f1L = idx(i, j, k - 1), f1R = idx(i, j, k)
          const [ap, am] = speeds(grid.f3SL[f3D]!, grid.f3SR[f3D]!, grid.f3SL[f3U]!, grid.f3SR[f3U]!)
          const [bp, bm] = speeds(grid.f1SL[f1L]!, grid.f1SR[f1L]!, grid.f1SL[f1R]!, grid.f1SR[f1R]!)

          const b3D = phi3[f3D]! + 0.5 * slopeOf(mode, phi3[f3D - f3s1]!, phi3[f3D]!, phi3[f3U]!)
          const b3U = phi3[f3U]! - 0.5 * slopeOf(mode, phi3[f3D]!, phi3[f3U]!, phi3[f3U + f3s1]!)
          const b1L = phi1[f1L]! + 0.5 * slopeOf(mode, phi1[f1L - f1s3]!, phi1[f1L]!, phi1[f1R]!)
          const b1R = phi1[f1R]! - 0.5 * slopeOf(mode, phi1[f1L]!, phi1[f1R]!, phi1[f1R + f1s3]!)

          const cSW = idx(i - 1, j, k - 1), cSE = idx(i - 1, j, k)
          const cNW = idx(i, j, k - 1), cNE = idx(i, j, k)
          const v3SW = vc3[cSW]! + 0.5 * slopeOf(mode, vc3[cSW - s3]!, vc3[cSW]!, vc3[cSE]!) + 0.5 * slopeOf(mode, vc3[cSW - s1]!, vc3[cSW]!, vc3[cNW]!)
          const v1SW = vc1[cSW]! + 0.5 * slopeOf(mode, vc1[cSW - s3]!, vc1[cSW]!, vc1[cSE]!) + 0.5 * slopeOf(mode, vc1[cSW - s1]!, vc1[cSW]!, vc1[cNW]!)
          const v3SE = vc3[cSE]! - 0.5 * slopeOf(mode, vc3[cSW]!, vc3[cSE]!, vc3[cSE + s3]!) + 0.5 * slopeOf(mode, vc3[cSE - s1]!, vc3[cSE]!, vc3[cNE]!)
          const v1SE = vc1[cSE]! - 0.5 * slopeOf(mode, vc1[cSW]!, vc1[cSE]!, vc1[cSE + s3]!) + 0.5 * slopeOf(mode, vc1[cSE - s1]!, vc1[cSE]!, vc1[cNE]!)
          const v3NW = vc3[cNW]! + 0.5 * slopeOf(mode, vc3[cNW - s3]!, vc3[cNW]!, vc3[cNE]!) - 0.5 * slopeOf(mode, vc3[cSW]!, vc3[cNW]!, vc3[cNW + s1]!)
          const v1NW = vc1[cNW]! + 0.5 * slopeOf(mode, vc1[cNW - s3]!, vc1[cNW]!, vc1[cNE]!) - 0.5 * slopeOf(mode, vc1[cSW]!, vc1[cNW]!, vc1[cNW + s1]!)
          const v3NE = vc3[cNE]! - 0.5 * slopeOf(mode, vc3[cNW]!, vc3[cNE]!, vc3[cNE + s3]!) - 0.5 * slopeOf(mode, vc3[cSE]!, vc3[cNE]!, vc3[cNE + s1]!)
          const v1NE = vc1[cNE]! - 0.5 * slopeOf(mode, vc1[cNW]!, vc1[cNE]!, vc1[cNE + s3]!) - 0.5 * slopeOf(mode, vc1[cSE]!, vc1[cNE]!, vc1[cNE + s1]!)

          grid.emf2[idx(i, j, k)] = uct(ap, am, bp, bm, b3D, b3U, b1L, b1R, v3SW, v1SW, v3SE, v1SE, v3NW, v1NW, v3NE, v1NE)
        }
      }
    }
  }

  function accumulateMagneticBoundaryBudget(): void {
    const {n1, n2, n3} = grid
    const [dx1, dx2, dx3] = grid.dx
    let b5 = 0
    for (let i = NG; i <= NG + n1; i++) {
      const w = (i === NG || i === NG + n1) ? 0.5 : 1
      let s = 0
      for (let k = NG; k < NG + n3; k++) s += (grid.emf3[idx(i, NG + n2, k)]! - grid.emf3[idx(i, NG, k)]!) * dx3
      for (let j = NG; j < NG + n2; j++) s -= (grid.emf2[idx(i, j, NG + n3)]! - grid.emf2[idx(i, j, NG)]!) * dx2
      b5 += w * dx1 * s
    }
    let b6 = 0
    for (let j = NG; j <= NG + n2; j++) {
      const w = (j === NG || j === NG + n2) ? 0.5 : 1
      let s = 0
      for (let k = NG; k < NG + n3; k++) s -= (grid.emf3[idx(NG + n1, j, k)]! - grid.emf3[idx(NG, j, k)]!) * dx3
      for (let i = NG; i < NG + n1; i++) s += (grid.emf1[idx(i, j, NG + n3)]! - grid.emf1[idx(i, j, NG)]!) * dx1
      b6 += w * dx2 * s
    }
    let b7 = 0
    for (let k = NG; k <= NG + n3; k++) {
      const w = (k === NG || k === NG + n3) ? 0.5 : 1
      let s = 0
      for (let j = NG; j < NG + n2; j++) s += (grid.emf2[idx(NG + n1, j, k)]! - grid.emf2[idx(NG, j, k)]!) * dx2
      for (let i = NG; i < NG + n1; i++) s -= (grid.emf1[idx(i, NG + n2, k)]! - grid.emf1[idx(i, NG, k)]!) * dx1
      b7 += w * dx3 * s
    }
    grid.stageBoundary[5] = b5
    grid.stageBoundary[6] = b6
    grid.stageBoundary[7] = b7
  }

  function field(name: KerrFluidFieldName): Float64Array {
    const names: KerrFluidFieldName[] = ['rho', 'p', 'v1', 'v2', 'v3', 'b1', 'b2', 'b3']
    const src = grid.P[names.indexOf(name)]!
    const out = new Float64Array(grid.n1 * grid.n2 * grid.n3)
    let p = 0
    for (let i = NG; i < NG + grid.n1; i++) {
      for (let j = NG; j < NG + grid.n2; j++) {
        for (let k = NG; k < NG + grid.n3; k++) {
          out[p++] = src[idx(i, j, k)]!
        }
      }
    }
    return out
  }

  function cellDivergenceB(i: number, j: number, k: number): number {
    const ii = i + NG, jj = j + NG, kk = k + NG
    const [dx1, dx2, dx3] = grid.dx
    if (grid.divergenceControl !== 'none') {
      return (
        (grid.Phi1[idx(ii + 1, jj, kk)]! - grid.Phi1[idx(ii, jj, kk)]!) / dx1
        + (grid.Phi2[f2Idx(ii, jj + 1, kk)]! - grid.Phi2[f2Idx(ii, jj, kk)]!) / dx2
        + (grid.Phi3[f3Idx(ii, jj, kk + 1)]! - grid.Phi3[f3Idx(ii, jj, kk)]!) / dx3
      )
    }
    // Cell-centered 2nd-order central divergence when divergenceControl === 'none'.
    const q5 = grid.Q[5]!, q6 = grid.Q[6]!, q7 = grid.Q[7]!
    const d1 = ii === NG
      ? (q5[idx(ii + 1, jj, kk)]! - q5[idx(ii, jj, kk)]!) / dx1
      : ii === NG + grid.n1 - 1
        ? (q5[idx(ii, jj, kk)]! - q5[idx(ii - 1, jj, kk)]!) / dx1
        : 0.5 * (q5[idx(ii + 1, jj, kk)]! - q5[idx(ii - 1, jj, kk)]!) / dx1
    const d2 = jj === NG
      ? (q6[idx(ii, jj + 1, kk)]! - q6[idx(ii, jj, kk)]!) / dx2
      : jj === NG + grid.n2 - 1
        ? (q6[idx(ii, jj, kk)]! - q6[idx(ii, jj - 1, kk)]!) / dx2
        : 0.5 * (q6[idx(ii, jj + 1, kk)]! - q6[idx(ii, jj - 1, kk)]!) / dx2
    const d3 = kk === NG
      ? (q7[idx(ii, jj, kk + 1)]! - q7[idx(ii, jj, kk)]!) / dx3
      : kk === NG + grid.n3 - 1
        ? (q7[idx(ii, jj, kk)]! - q7[idx(ii, jj, kk - 1)]!) / dx3
        : 0.5 * (q7[idx(ii, jj, kk + 1)]! - q7[idx(ii, jj, kk - 1)]!) / dx3
    return d1 + d2 + d3
  }

  function fillPrimitiveStruct(i: number, j: number, k: number, step: number, sign: number, out: KerrFluidPrimitive): void {
    const c = idx(i, j, k), P = grid.P, mode = grid.reconstruction
    const rec = (arr: Float64Array) =>
      sign === 0 ? arr[c]! : arr[c]! + sign * 0.5 * slopeOf(mode, arr[c - step]!, arr[c]!, arr[c + step]!)
    out.rho = rec(P[0]!); out.p = rec(P[1]!)
    out.v1 = rec(P[2]!); out.v2 = rec(P[3]!); out.v3 = rec(P[4]!)
    out.b1 = rec(P[5]!); out.b2 = rec(P[6]!); out.b3 = rec(P[7]!)
  }

  // One streaming pass instead of eight totals plus ten separate norm scans.
  // Keep the summation order of each component unchanged.
  const norms = new Float64Array(NV)
  function totalsArray(withNorms = false): Float64Array {
    const t = new Float64Array(NV)
    const {n1,n2,n3,Q,dV} = grid
    for (let m = 0; m < NV; m++) {
      const qm = Q[m]!
      let sum = 0, absolute = 0
      for (let i = NG; i < NG + n1; i++) {
        for (let j = NG; j < NG + n2; j++) {
          const start = idx(i, j, NG)
          for (let k = start; k < start + n3; k++) {
            const value = qm[k]!
            sum += value
            if (withNorms) absolute += Math.abs(value)
          }
        }
      }
      t[m] = sum * dV
      norms[m] = absolute * dV
    }
    return t
  }

  return {
    field, cellDivergenceB, fillPrimitiveStruct, totalsArray, norms,
    syncCellBFromFaces,
    fillGhostFaces,
    fillGhostPrimitives,
    computeFluxCtEmfs,
    computeUctEmfs,
    accumulateMagneticBoundaryBudget,
  }
}
