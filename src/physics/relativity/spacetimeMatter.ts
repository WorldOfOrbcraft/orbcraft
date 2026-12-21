import {createKerrFluidMetricSample, isValidKerrFluidMetricSample, type KerrFluidMetricSample} from './kerrFluidMetric'
import {evaluateKerrFluid, KerrFluidWork, type KerrFluidEos, type KerrFluidPrimitive} from './kerrFluidPhysics'
import {kerrRadiationFrame} from './kerrRadiationFrame'
import {m1PressureTensor} from './radM1Closure'
import type {RadM1Closure, RadM1Moments} from './radM1Types'
import {
  FIELD_ALPHA, FIELD_BETAX, FIELD_GXX, FIELD_W, SpacetimeError,
  type SpacetimeMatterPoint, type SpacetimeMatterProjections,
} from './spacetimeTypes'

export interface KerrFluidRadiationMatterInput {
  /** Physical metric of the same spatial chart and slice as the BSSN cell. */
  readonly metric: Readonly<KerrFluidMetricSample>
  readonly fluid?: Readonly<KerrFluidPrimitive>
  readonly eos?: KerrFluidEos
  /** Undensitized Eulerian orthonormal moments in the Kerr radiation triad. */
  readonly radiation?: Readonly<RadM1Moments>
  readonly closure?: RadM1Closure
}

/**
 * Sample the physical metric values for local stress-energy projection.
 * This projection-only sample leaves the metric derivatives zero.
 */
export function sampleSpacetimeMatterMetric(
  {fields, index}: SpacetimeMatterPoint,
  out = createKerrFluidMetricSample(),
): KerrFluidMetricSample {
  const W = fields[FIELD_W]![index]!
  if (!(W > 0 && Number.isFinite(W))) throw new SpacetimeError('metric-degenerate', 'Matter projection requires positive finite W', {index, W})
  const invW2 = 1 / (W * W)
  out.alpha = fields[FIELD_ALPHA]![index]!
  out.beta1 = fields[FIELD_BETAX]![index]!
  out.beta2 = fields[FIELD_BETAX + 1]![index]!
  out.beta3 = fields[FIELD_BETAX + 2]![index]!
  out.g11 = invW2 * fields[FIELD_GXX]![index]!
  out.g12 = invW2 * fields[FIELD_GXX + 1]![index]!
  out.g13 = invW2 * fields[FIELD_GXX + 2]![index]!
  out.g22 = invW2 * fields[FIELD_GXX + 3]![index]!
  out.g23 = invW2 * fields[FIELD_GXX + 4]![index]!
  out.g33 = invW2 * fields[FIELD_GXX + 5]![index]!
  out.dAlpha.fill(0)
  out.dBeta.fill(0)
  out.dGamma.fill(0)
  return out
}

/** Sum the normal energy, covariant momentum and covariant spatial stress of GRMHD and M1 radiation. */
export function projectKerrFluidRadiationMatter(
  {metric, fluid, eos, radiation, closure}: KerrFluidRadiationMatterInput,
  work = new KerrFluidWork(),
): SpacetimeMatterProjections {
  if (!isValidKerrFluidMetricSample(metric)) throw new SpacetimeError('metric-degenerate', 'Invalid matter projection metric')
  const {g11, g12, g13, g22, g23, g33} = metric
  let energy = 0
  const momentum: [number, number, number] = [0, 0, 0]
  const stress: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0]

  if (fluid) {
    if (!eos || !Number.isFinite(eos.gamma) || eos.gamma <= 1 || !evaluateKerrFluid(fluid, metric, eos, work)) {
      throw new SpacetimeError('invalid-input', 'Matter projection requires admissible fluid primitives and an ideal-gas EOS')
    }
    const {v1, v2, v3, b1, b2, b3} = fluid
    const v = [g11 * v1 + g12 * v2 + g13 * v3, g12 * v1 + g22 * v2 + g23 * v3, g13 * v1 + g23 * v2 + g33 * v3]
    const B = [g11 * b1 + g12 * b2 + g13 * b3, g12 * b1 + g22 * b2 + g23 * b3, g13 * b1 + g23 * b2 + g33 * b3]
    const normalB = work.W * work.vDotB
    const spatialB = B.map((component, i) => component / work.W + normalB * v[i]!)
    const inertia = (work.rhoh + work.b2) * work.W * work.W
    const gamma = [g11, g12, g13, g22, g23, g33]
    energy += inertia - work.pTotal - normalB * normalB
    let component = 0
    for (let i = 0; i < 3; i++) {
      momentum[i] = inertia * v[i]! - normalB * spatialB[i]!
      for (let j = i; j < 3; j++) {
        stress[component] = inertia * v[i]! * v[j]! + work.pTotal * gamma[component]! - spatialB[i]! * spatialB[j]!
        component++
      }
    }
  }

  if (radiation) {
    const pressure = m1PressureTensor(radiation, closure)
    const frame = kerrRadiationFrame(metric)
    const flux = frame.fromLocalCovector(radiation.fx, radiation.fy, radiation.fz)
    const columns = [frame.fromLocalCovector(1, 0, 0), frame.fromLocalCovector(0, 1, 0), frame.fromLocalCovector(0, 0, 1)]
    const tensor = [
      [pressure.pxx, pressure.pxy, pressure.pxz],
      [pressure.pxy, pressure.pyy, pressure.pyz],
      [pressure.pxz, pressure.pyz, pressure.pzz],
    ]
    energy += radiation.E
    let component = 0
    for (let i = 0; i < 3; i++) {
      momentum[i] += flux[i]!
      for (let j = i; j < 3; j++) {
        let covariant = 0
        for (let a = 0; a < 3; a++) {
          for (let b = 0; b < 3; b++) covariant += columns[a]![i]! * tensor[a]![b]! * columns[b]![j]!
        }
        stress[component++]! += covariant
      }
    }
  }

  if (!Number.isFinite(energy) || !momentum.every(Number.isFinite) || !stress.every(Number.isFinite)) {
    throw new SpacetimeError('non-finite', 'Matter stress-energy projection overflowed')
  }
  return {energy, momentum, stress}
}
