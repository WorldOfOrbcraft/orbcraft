import type {KerrFluidMetricSample} from './kerrFluidMetric'
import {eulerianTau3D} from './kerrFluidPhysics'
import type {KerrFluidConserved, KerrFluidEos} from './kerrFluidPhysics'
import {kerrRadiationFrame} from './kerrRadiationFrame'
import {grmhdPrimitiveFromOrthonormal, isRealizableRadiation} from './radM1Closure'
import {solveCoupledSourceCore} from './radM1Source'
import {RadM1Error} from './radM1Types'
import type {RadM1Conserved, RadM1ImplicitOptions, RadM1ThermalModel} from './radM1Types'

/** Local backward-Euler matter and radiation exchange at a fixed metric sample.
 *  Both states are per unit proper volume. Spatial momentum and radiation flux
 *  are coordinate covectors, while the magnetic field is a coordinate vector.
 */
export function coupleKerrRadiationSource(
  matter: Readonly<KerrFluidConserved>,
  radiation: Readonly<RadM1Conserved>,
  g: Readonly<KerrFluidMetricSample>,
  eos: KerrFluidEos,
  thermal: RadM1ThermalModel,
  dtCoord: number,
  options: RadM1ImplicitOptions = {},
): {matter: KerrFluidConserved, radiation: RadM1Conserved, iterations: number, residual: number} {
  if (!(Number.isFinite(dtCoord) && dtCoord >= 0))
    throw new RadM1Error('invalid-input', 'Coordinate time step dtCoord must be finite and non-negative', {dtCoord})

  const frame = kerrRadiationFrame(g)
  const [sx, sy, sz] = frame.toLocalCovector(matter.s1, matter.s2, matter.s3)
  const [bx, by, bz] = frame.toLocalVector(matter.b1, matter.b2, matter.b3)
  const matterLocal = {D: matter.D, tau: eulerianTau3D(matter, g), sx, sy, sz, bx, by, bz}
  const recovered = grmhdPrimitiveFromOrthonormal(matterLocal, eos)
  if (!recovered.ok)
    throw new RadM1Error('invalid-state', `Could not recover Kerr fluid primitive before radiation coupling: ${recovered.detail}`)

  const shiftDot = (x: number, y: number, z: number) => g.beta1 * x + g.beta2 * y + g.beta3 * z
  const [fx, fy, fz] = frame.toLocalCovector(radiation.fx, radiation.fy, radiation.fz)
  const E = (radiation.eK + shiftDot(radiation.fx, radiation.fy, radiation.fz)) / g.alpha
  const radiationLocal = {E, fx, fy, fz}
  if (!isRealizableRadiation(radiationLocal))
    throw new RadM1Error('non-realizable', 'Initial radiation moments must satisfy E > 0 and |F| ≤ E', {E})
  if (dtCoord === 0)
    return {matter: {...matter}, radiation: {...radiation}, iterations: 0, residual: 0}

  const result = solveCoupledSourceCore(recovered.primitive, matterLocal, radiationLocal, eos, thermal, g.alpha * dtCoord, options)
  const next = result.radiation
  const {iterations, residual} = result
  if (next.E === E && next.fx === fx && next.fy === fy && next.fz === fz)
    return {matter: {...matter}, radiation: {...radiation}, iterations, residual}

  // Map the solved state directly to preserve small residual radiation
  // energies after stiff absorption. Apply the opposite coordinate increment to matter.
  const [f1, f2, f3] = frame.fromLocalCovector(next.fx, next.fy, next.fz)
  const eK = g.alpha * next.E - shiftDot(f1, f2, f3)
  const dfx = f1 - radiation.fx, dfy = f2 - radiation.fy, dfz = f3 - radiation.fz
  const deK = eK - radiation.eK
  return {
    matter: {...matter, e: matter.e - deK, s1: matter.s1 - dfx, s2: matter.s2 - dfy, s3: matter.s3 - dfz},
    radiation: {eK, fx: f1, fy: f2, fz: f3},
    iterations,
    residual,
  }
}
