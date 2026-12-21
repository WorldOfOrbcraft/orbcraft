import type {KerrFluidMetricSample} from './kerrFluidMetric'
import {kerrRadiationFrame} from './kerrRadiationFrame'
import {m1PressureTensor} from './radM1Closure'
import type {RadM1Closure, RadM1Conserved} from './radM1Types'

/** Grey moment fluxes and stationary geometric source per unit proper volume. */
export function evaluateKerrRadiation(
  radiation: Readonly<RadM1Conserved>,
  g: Readonly<KerrFluidMetricSample>,
  closure: RadM1Closure = 'levermore',
): {
  fluxes: [RadM1Conserved, RadM1Conserved, RadM1Conserved]
  source: RadM1Conserved
  speeds: [number, number, number]
} {
  const frame = kerrRadiationFrame(g)
  const {alpha, dAlpha, dBeta, dGamma} = g
  const beta = [g.beta1, g.beta2, g.beta3] as const
  const covector = [radiation.fx, radiation.fy, radiation.fz] as const
  const E = (radiation.eK + beta[0] * covector[0] + beta[1] * covector[1] + beta[2] * covector[2]) / alpha
  const [fx, fy, fz] = frame.toLocalCovector(...covector)
  const localFlux = frame.fromLocalVector(fx, fy, fz)
  const P = m1PressureTensor({E, fx, fy, fz},closure)
  // At the streaming limit P = n ⊗ F. Divide first so an axis-aligned
  // beam transports energy and longitudinal momentum bit-for-bit alike.
  if (closure !== 'eddington' && Math.hypot(fx,fy,fz) === E) {
    P.pxx = (fx/E)*fx
    P.pxy = (fx/E)*fy
    P.pxz = (fx/E)*fz
    P.pyy = (fy/E)*fy
    P.pyz = (fy/E)*fz
    P.pzz = (fz/E)*fz
  }
  const coordinateRows = [
    frame.toLocalCovector(1, 0, 0),
    frame.toLocalCovector(0, 1, 0),
    frame.toLocalCovector(0, 0, 1),
  ] as const
  // Each row transforms the first pressure index to a coordinate vector index.
  const localPressureRows = coordinateRows.map(([x, y, z]) => [
    x * P.pxx + y * P.pxy + z * P.pxz,
    x * P.pxy + y * P.pyy + z * P.pyz,
    x * P.pxz + y * P.pyz + z * P.pzz,
  ] as const)
  const upperPressure = localPressureRows.map(row => frame.fromLocalVector(...row))

  function flux(dir: 0 | 1 | 2): RadM1Conserved {
    const [px, py, pz] = frame.fromLocalCovector(...localPressureRows[dir]!)
    const fx = alpha * px - beta[dir] * covector[0]
    const fy = alpha * py - beta[dir] * covector[1]
    const fz = alpha * pz - beta[dir] * covector[2]
    return {
      eK: alpha * (alpha * localFlux[dir] - beta[dir] * E) - beta[0] * fx - beta[1] * fy - beta[2] * fz,
      fx, fy, fz,
    }
  }

  // Expanding (α/2) R^{μν} ∂_i g_{μν} in ADM variables cancels all undifferentiated shifts.
  function momentumSource(dir: 0 | 1 | 2): number {
    const db = 3 * dir
    const dg = 6 * dir
    const [p1, p2, p3] = upperPressure
    const pressureContraction =
      p1![0] * dGamma[dg]! + p2![1] * dGamma[dg + 3]! + p3![2] * dGamma[dg + 5]!
      + 2 * (p1![1] * dGamma[dg + 1]! + p1![2] * dGamma[dg + 2]! + p2![2] * dGamma[dg + 4]!)
    return -E * dAlpha[dir]! + covector[0] * dBeta[db]! + covector[1] * dBeta[db + 1]!
      + covector[2] * dBeta[db + 2]! + 0.5 * alpha * pressureContraction
  }

  function speed(dir: 0 | 1 | 2): number {
    return Math.abs(beta[dir]) + alpha * Math.hypot(...coordinateRows[dir])
  }

  return {
    fluxes: [flux(0), flux(1), flux(2)],
    source: {eK: 0, fx: momentumSource(0), fy: momentumSource(1), fz: momentumSource(2)},
    speeds: [speed(0), speed(1), speed(2)],
  }
}
