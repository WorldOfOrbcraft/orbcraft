// Pointwise time-dependent metric work in conserved GRMHD and grey M1 radiation variables,
// fluid + radiation stress coupling on dynamic 3+1 slices, and BSSN matter source adapters.

import {
  evaluateKerrFluid,
  KerrFluidWork,
  recoverPrimitive3D,
  sourceFromWork3D,
  type KerrFluidConserved,
  type KerrFluidEos,
  type KerrFluidPrimitive,
} from './kerrFluidPhysics'
import {evaluateKerrRadiation} from './kerrRadiationFlux'
import {kerrRadiationFrame} from './kerrRadiationFrame'
import {coupleKerrRadiationSource} from './kerrRadiationSource'
import {m1PressureTensor} from './radM1Closure'
import type {RadM1Closure, RadM1Conserved, RadM1ImplicitOptions, RadM1Moments, RadM1ThermalModel} from './radM1Types'
import {projectKerrFluidRadiationMatter} from './spacetimeMatter'
import type {SpacetimeMatterPoint, SpacetimeMatterProjections, SpacetimeMatterSource} from './spacetimeTypes'
import {bssnPointToPhysicalMetric, transformStressEnergyChart} from './dynamicMetricBssn'
import {
  DynamicMetricError,
  createBssnPhysicalPoint,
  isValidDynamicMetricSample,
  type DynamicMetricSample,
} from './dynamicMetricTypes'

const sharedFluidWork = new KerrFluidWork()
const sharedSrc3 = new Float64Array(3)

/**
 * Capability 5a: Time-dependent metric work source in the GRMHD Killing energy equation:
 *   ∂_t(√γ e) + ∂_d(√γ f_e^d) = √γ [ s_{e,metric} − α G_t ],
 *   s_{e,metric} = −(α/2) T^{μν} ∂_t g_{μν}.
 * Uses `T^{μν}` already evaluated in `w` by `evaluateKerrFluid`.
 */
export function fluidTimeMetricWork3D(
  w: Readonly<KerrFluidWork>,
  g: Readonly<DynamicMetricSample>,
): number {
  const {
    alpha, beta1, beta2, beta3,
    g11, g12, g13, g22, g23, g33,
    dtAlpha, dtBeta1, dtBeta2, dtBeta3,
    dtG11, dtG12, dtG13, dtG22, dtG23, dtG33,
  } = g
  const T = w.T
  const T00 = T[0]!
  const T01 = T[1]!, T02 = T[2]!, T03 = T[3]!
  const T11 = T[5]!, T12 = T[6]!, T13 = T[7]!
  const T22 = T[10]!, T23 = T[11]!, T33 = T[15]!

  const dtG01 = dtG11 * beta1 + dtG12 * beta2 + dtG13 * beta3 + g11 * dtBeta1 + g12 * dtBeta2 + g13 * dtBeta3
  const dtG02 = dtG12 * beta1 + dtG22 * beta2 + dtG23 * beta3 + g12 * dtBeta1 + g22 * dtBeta2 + g23 * dtBeta3
  const dtG03 = dtG13 * beta1 + dtG23 * beta2 + dtG33 * beta3 + g13 * dtBeta1 + g23 * dtBeta2 + g33 * dtBeta3

  const dtggbb =
    dtG11 * beta1 * beta1 + dtG22 * beta2 * beta2 + dtG33 * beta3 * beta3 +
    2 * (dtG12 * beta1 * beta2 + dtG13 * beta1 * beta3 + dtG23 * beta2 * beta3)
  const gbdB =
    (g11 * beta1 + g12 * beta2 + g13 * beta3) * dtBeta1 +
    (g12 * beta1 + g22 * beta2 + g23 * beta3) * dtBeta2 +
    (g13 * beta1 + g23 * beta2 + g33 * beta3) * dtBeta3
  const dtG00 = -2 * alpha * dtAlpha + dtggbb + 2 * gbdB

  const spatial =
    T11 * dtG11 + T22 * dtG22 + T33 * dtG33 +
    2 * (T12 * dtG12 + T13 * dtG13 + T23 * dtG23)
  const timeMixed = 2 * (T01 * dtG01 + T02 * dtG02 + T03 * dtG03)

  const res = -0.5 * alpha * (T00 * dtG00 + timeMixed + spatial)
  return res === 0 ? 0 : res
}

/**
 * Capability 5b: Compute both the Killing metric work `−(α/2) T^{μν} ∂_t g_{μν}` via 3+1
 * Eulerian decomposition (E ∂_t α − S_i ∂_t β^i − (α/2) S^{ij} ∂_t γ_{ij}) and the
 * Valencia τ = E − D metric source α(S^{ij} K_{ij} − S^j ∂_j ln α).
 * Provides an independent 3+1 ADM cross-check of `fluidTimeMetricWork3D`.
 */
export function valenciaEulerianWork3D(
  w: Readonly<KerrFluidWork>,
  g: Readonly<DynamicMetricSample>,
): {
  readonly killingWork: number
  readonly valenciaWork: number
  readonly eulerianEnergy: number
  readonly spatialStress: Float64Array
} {
  const {
    alpha, beta1, beta2, beta3,
    g11, g12, g13, g22, g23, g33,
    dAlpha, dBeta, dGamma,
    dtAlpha, dtBeta1, dtBeta2, dtBeta3,
    dtG11, dtG12, dtG13, dtG22, dtG23, dtG33,
  } = g
  const T = w.T
  const T00 = T[0]!, T01 = T[1]!, T02 = T[2]!, T03 = T[3]!
  const eulerianEnergy = alpha * alpha * T00
  const s1 = alpha * w.T1[0]!, s2 = alpha * w.T2[0]!, s3 = alpha * w.T3[0]!
  const ig = w.invGamma
  const su1 = ig[0]! * s1 + ig[1]! * s2 + ig[2]! * s3
  const su2 = ig[1]! * s1 + ig[3]! * s2 + ig[4]! * s3
  const su3 = ig[2]! * s1 + ig[4]! * s2 + ig[5]! * s3

  // Contravariant spatial stress S^{ij} = T^{ij} + β^i T^{0j} + β^j T^{0i} + β^i β^j T^{00}
  const S11 = T[5]! + 2 * beta1 * T01 + beta1 * beta1 * T00
  const S12 = T[6]! + beta1 * T02 + beta2 * T01 + beta1 * beta2 * T00
  const S13 = T[7]! + beta1 * T03 + beta3 * T01 + beta1 * beta3 * T00
  const S22 = T[10]! + 2 * beta2 * T02 + beta2 * beta2 * T00
  const S23 = T[11]! + beta2 * T03 + beta3 * T02 + beta2 * beta3 * T00
  const S33 = T[15]! + 2 * beta3 * T03 + beta3 * beta3 * T00

  const killingWork =
    eulerianEnergy * dtAlpha -
    (s1 * dtBeta1 + s2 * dtBeta2 + s3 * dtBeta3) -
    0.5 * alpha * (S11 * dtG11 + S22 * dtG22 + S33 * dtG33 + 2 * (S12 * dtG12 + S13 * dtG13 + S23 * dtG23))

  // α K_{ij} = -1/2 (∂_t γ_{ij} - β^d ∂_d γ_{ij} - γ_{id} ∂_j β^d - γ_{jd} ∂_i β^d)
  const beta = [beta1, beta2, beta3]
  const gam = [
    [g11, g12, g13],
    [g12, g22, g23],
    [g13, g23, g33],
  ] as const
  const dtG = [dtG11, dtG12, dtG13, dtG22, dtG23, dtG33]
  const Svec = [S11, S12, S13, S22, S23, S33]
  let alphaSK = 0
  let sym = 0
  for (let i = 0; i < 3; i++) {
    for (let j = i; j < 3; j++) {
      let lie = 0
      for (let d = 0; d < 3; d++) {
        lie += beta[d]! * dGamma[d * 6 + sym]! + gam[i]![d]! * dBeta[j * 3 + d]! + gam[j]![d]! * dBeta[i * 3 + d]!
      }
      const aKij = -0.5 * (dtG[sym]! - lie)
      alphaSK += (i === j ? 1 : 2) * Svec[sym]! * aKij
      sym++
    }
  }
  const sGradAlpha = su1 * dAlpha[0]! + su2 * dAlpha[1]! + su3 * dAlpha[2]!
  const valenciaWork = alphaSK - sGradAlpha

  return {
    killingWork,
    valenciaWork,
    eulerianEnergy,
    spatialStress: new Float64Array(Svec),
  }
}

/**
 * Capability 5c: Complete geometric + time-dependent metric source for GRMHD primitives
 * on a `DynamicMetricSample`: [s_{S_1}, s_{S_2}, s_{S_3}] and `e = -(α/2) T^{μν} ∂_t g_{μν}`.
 */
export function fluidDynamicMetricSource3D(
  p: Readonly<KerrFluidPrimitive>,
  g: Readonly<DynamicMetricSample>,
  eos: KerrFluidEos,
  work: KerrFluidWork = sharedFluidWork,
): KerrFluidConserved {
  if (!isValidDynamicMetricSample(g)) {
    throw new DynamicMetricError('invalid-metric', 'Invalid DynamicMetricSample')
  }
  if (!evaluateKerrFluid(p, g, eos, work)) {
    throw new DynamicMetricError('invalid-state', 'Invalid fluid primitive state for dynamic metric source')
  }
  sourceFromWork3D(work, g, sharedSrc3)
  const eWork = fluidTimeMetricWork3D(work, g)
  return {
    D: 0,
    s1: sharedSrc3[0]!,
    s2: sharedSrc3[1]!,
    s3: sharedSrc3[2]!,
    e: eWork,
    b1: 0,
    b2: 0,
    b3: 0,
  }
}

/**
 * Capability 6: Evaluate grey M1 radiation fluxes, characteristic coordinate wave speeds,
 * spatial geometric momentum sources `(α/2) R^{μν} ∂_j g_{μν}`, AND time-dependent metric
 * energy work `s_{eK,metric} = −(α/2) R^{μν} ∂_t g_{μν}` on a `DynamicMetricSample`.
 */
export function evaluateDynamicKerrRadiation(
  radiation: Readonly<RadM1Conserved>,
  g: Readonly<DynamicMetricSample>,
  closure: RadM1Closure = 'levermore',
): {
  fluxes: [RadM1Conserved, RadM1Conserved, RadM1Conserved]
  source: RadM1Conserved
  speeds: [number, number, number]
} {
  if (!isValidDynamicMetricSample(g)) {
    throw new DynamicMetricError('invalid-metric', 'Invalid DynamicMetricSample for radiation evaluation')
  }
  const base = evaluateKerrRadiation(radiation, g, closure)
  const frame = kerrRadiationFrame(g)
  const E = (radiation.eK + g.beta1 * radiation.fx + g.beta2 * radiation.fy + g.beta3 * radiation.fz) / g.alpha
  const [fx, fy, fz] = frame.toLocalCovector(radiation.fx, radiation.fy, radiation.fz)
  const P = m1PressureTensor({E, fx, fy, fz}, closure)
  if (closure !== 'eddington' && Math.hypot(fx, fy, fz) === E) {
    P.pxx = (fx / E) * fx
    P.pxy = (fx / E) * fy
    P.pxz = (fx / E) * fz
    P.pyy = (fy / E) * fy
    P.pyz = (fy / E) * fz
    P.pzz = (fz / E) * fz
  }
  const coordinateRows = [
    frame.toLocalCovector(1, 0, 0),
    frame.toLocalCovector(0, 1, 0),
    frame.toLocalCovector(0, 0, 1),
  ] as const
  const upperPressure = coordinateRows.map(([x, y, z]) =>
    frame.fromLocalVector(
      x * P.pxx + y * P.pxy + z * P.pxz,
      x * P.pxy + y * P.pyy + z * P.pyz,
      x * P.pxz + y * P.pyz + z * P.pzz,
    ),
  )
  const [p1, p2, p3] = upperPressure
  const pDotDtGamma =
    p1![0] * g.dtG11 + p2![1] * g.dtG22 + p3![2] * g.dtG33 +
    2 * (p1![1] * g.dtG12 + p1![2] * g.dtG13 + p2![2] * g.dtG23)
  const eKWork =
    E * g.dtAlpha -
    (radiation.fx * g.dtBeta1 + radiation.fy * g.dtBeta2 + radiation.fz * g.dtBeta3) -
    0.5 * g.alpha * pDotDtGamma

  return {
    fluxes: base.fluxes,
    source: {
      eK: eKWork,
      fx: base.source.fx,
      fy: base.source.fy,
      fz: base.source.fz,
    },
    speeds: base.speeds,
  }
}

export interface DynamicFluidRadiationCouplingResult {
  readonly matter: KerrFluidConserved
  readonly radiation: RadM1Conserved
  readonly iterations: number
  readonly residual: number
  readonly totalEnergyError: number
  readonly totalMomentumError: number
  readonly matterProjection: SpacetimeMatterProjections
}

/**
 * Capability 7a: Stiff-safe implicit fluid + grey M1 radiation coupling on a dynamic 3+1
 * metric slice `g` over coordinate step `dtCoord` (proper step α(t) Δt), plus post-exchange
 * Eulerian stress-energy projection `(E, S_i, S_ij)` in the slice coordinate chart.
 */
export function coupleDynamicFluidRadiation(
  matter: Readonly<KerrFluidConserved>,
  radiation: Readonly<RadM1Conserved>,
  g: Readonly<DynamicMetricSample>,
  eos: KerrFluidEos,
  thermal: RadM1ThermalModel,
  dtCoord: number,
  options: RadM1ImplicitOptions = {},
): DynamicFluidRadiationCouplingResult {
  if (!isValidDynamicMetricSample(g)) {
    throw new DynamicMetricError('invalid-metric', 'Invalid DynamicMetricSample for fluid+radiation coupling')
  }
  const coupled = coupleKerrRadiationSource(matter, radiation, g, eos, thermal, dtCoord, options)

  const eBefore = matter.e + radiation.eK
  const eAfter = coupled.matter.e + coupled.radiation.eK
  const eScale = Math.max(Math.abs(eBefore), Math.abs(eAfter), 1e-30)
  const sBefore = [matter.s1 + radiation.fx, matter.s2 + radiation.fy, matter.s3 + radiation.fz]
  const sAfter = [coupled.matter.s1 + coupled.radiation.fx, coupled.matter.s2 + coupled.radiation.fy, coupled.matter.s3 + coupled.radiation.fz]
  const sScale = Math.max(
    Math.hypot(sBefore[0]!, sBefore[1]!, sBefore[2]!),
    Math.hypot(sAfter[0]!, sAfter[1]!, sAfter[2]!),
    eScale,
  )

  // Recover post-coupling fluid primitive & radiation orthonormal moments to project total T^{μν} + R^{μν}
  const frame = kerrRadiationFrame(g)
  const [fx, fy, fz] = frame.toLocalCovector(coupled.radiation.fx, coupled.radiation.fy, coupled.radiation.fz)
  const E = (coupled.radiation.eK + g.beta1 * coupled.radiation.fx + g.beta2 * coupled.radiation.fy + g.beta3 * coupled.radiation.fz) / g.alpha
  const rec = recoverPrimitive3D(coupled.matter, g, eos)
  if (!rec.ok) {
    throw new DynamicMetricError('recovery-failed', `Could not recover fluid primitive after coupling: ${rec.detail}`)
  }
  const matterProjection = projectKerrFluidRadiationMatter({
    metric: g,
    fluid: rec.primitive,
    eos,
    radiation: {E, fx, fy, fz},
    closure: options.closure,
  })

  return {
    matter: coupled.matter,
    radiation: coupled.radiation,
    iterations: coupled.iterations,
    residual: coupled.residual,
    totalEnergyError: Math.abs(eAfter - eBefore) / eScale,
    totalMomentumError: Math.hypot(sAfter[0]! - sBefore[0]!, sAfter[1]! - sBefore[1]!, sAfter[2]! - sBefore[2]!) / sScale,
    matterProjection,
  }
}

export interface DynamicMatterSourceOptions {
  readonly eos: KerrFluidEos
  readonly closure?: RadM1Closure
  readonly conformalFloor?: number
  /** Return fluid primitives and/or Eulerian orthonormal M1 moments at a BSSN cell. */
  readonly sampleState: (point: SpacetimeMatterPoint) => {
    readonly fluid?: Readonly<KerrFluidPrimitive>
    readonly radiation?: Readonly<RadM1Moments>
  } | undefined
  /** Optional spatial pullback Jacobian J[a * 3 + i] = ∂y^a / ∂x^i when fluid uses a non-Cartesian chart. */
  readonly pullbackJacobian?: (x: number, y: number, z: number) => ArrayLike<number> | undefined
}

/**
 * Capability 7b: Build a `SpacetimeMatterSource` callback for `SpacetimeEvolution3D` from
 * dynamic fluid and/or M1 radiation states. Reconstructs the physical stage metric from
 * BSSN-W fields, projects combined T^{μν} + R^{μν} via `projectKerrFluidRadiationMatter`,
 * and optionally applies a spatial chart Jacobian pullback.
 *
 * Note: This projects the supplied matter state onto BSSN's RK stages; it does not by itself
 * advance fluid PDEs inside BSSN's internal substeps.
 */
export function createDynamicMatterSource(options: DynamicMatterSourceOptions): SpacetimeMatterSource {
  const {eos, closure, sampleState, pullbackJacobian, conformalFloor = 1e-12} = options
  const pt = createBssnPhysicalPoint()
  const work = new KerrFluidWork()
  return (point: SpacetimeMatterPoint): SpacetimeMatterProjections | undefined => {
    const state = sampleState(point)
    if (!state || (!state.fluid && !state.radiation)) return undefined
    bssnPointToPhysicalMetric(point.fields, point.index, pt, conformalFloor)
    const proj = projectKerrFluidRadiationMatter({
      metric: pt.metric,
      fluid: state.fluid,
      eos,
      radiation: state.radiation,
      closure,
    }, work)
    if (pullbackJacobian) {
      const jac = pullbackJacobian(point.x, point.y, point.z)
      if (jac) return transformStressEnergyChart(proj, jac)
    }
    return proj
  }
}
