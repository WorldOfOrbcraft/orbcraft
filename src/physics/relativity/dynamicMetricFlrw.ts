// Analytic spatially flat FLRW expanding-universe prescribed dynamic metrics,
// exact BSSN-W slice generators, and conservative GRMHD/radiation verification checks.

import {idealGasEos3D} from './kerrFluidPhysics'
import {constantOpacityModel} from './radM1Source'
import {allocateSpacetimeFields, initMinkowski} from './spacetimeInitialData'
import {FIELD_K, FIELD_W, type SpacetimeGrid} from './spacetimeTypes'
import {createBssnSliceInterpolator} from './dynamicMetricBssn'
import {DynamicMetricGrmhd3D, DynamicMetricRadGrmhd3D} from './dynamicMetricSolver'
import {
  DynamicMetricError,
  type BssnSliceSnapshot,
  type DynamicMetricProvider,
} from './dynamicMetricTypes'

export type FlrwExpansionSpec =
  | {readonly kind: 'dust'; readonly hubble0: number; readonly initialScale?: number}
  | {readonly kind: 'radiation'; readonly hubble0: number; readonly initialScale?: number}
  | {readonly kind: 'power-law'; readonly hubble0: number; readonly power: number; readonly initialScale?: number}
  | {readonly kind: 'de-sitter'; readonly hubble0: number; readonly initialScale?: number}
  | {readonly kind: 'custom'; readonly scaleFactor: (t: number) => number; readonly scaleFactorRate: (t: number) => number}

/** Evaluate exact FLRW scale factor a(t), expansion rate da/dt, and Hubble parameter H(t) = (da/dt)/a. */
export function flrwScaleFactor(
  spec: FlrwExpansionSpec,
  t: number,
): {readonly a: number; readonly adot: number; readonly hubble: number} {
  if (!Number.isFinite(t)) {
    throw new DynamicMetricError('invalid-input', 'FLRW time t must be finite', {t})
  }
  if (spec.kind === 'custom') {
    const a = spec.scaleFactor(t)
    const adot = spec.scaleFactorRate(t)
    if (!(a > 0 && Number.isFinite(a) && Number.isFinite(adot))) {
      throw new DynamicMetricError('invalid-metric', `Invalid custom FLRW scale factor at t=${t}`, {t, a, adot})
    }
    return {a, adot, hubble: adot / a}
  }
  const a0 = spec.initialScale ?? 1
  if (!(a0 > 0 && Number.isFinite(a0) && Number.isFinite(spec.hubble0))) {
    throw new DynamicMetricError('invalid-input', 'FLRW initialScale must be positive and hubble0 finite')
  }
  if (spec.kind === 'de-sitter') {
    const a = a0 * Math.exp(spec.hubble0 * t)
    const adot = spec.hubble0 * a
    return {a, adot, hubble: spec.hubble0}
  }
  const p = spec.kind === 'dust' ? 1.5 : spec.kind === 'radiation' ? 2 : spec.power
  if (!(p > 0 && Number.isFinite(p))) {
    throw new DynamicMetricError('invalid-input', `FLRW power-law exponent must be positive (got ${p})`)
  }
  const base = 1 + p * spec.hubble0 * t
  if (!(base > 0)) {
    throw new DynamicMetricError('invalid-metric', `FLRW scale factor reached singularity at t=${t}`, {t, base})
  }
  const a = a0 * Math.pow(base, 1 / p)
  const adot = a0 * spec.hubble0 * Math.pow(base, 1 / p - 1)
  return {a, adot, hubble: adot / a}
}

/**
 * Capability 10a: Analytic spatially flat FLRW `DynamicMetricProvider`:
 *   ds² = −dt² + a(t)² (dx² + dy² + dz²),
 * with exact ∂_t γ_{ij} = 2 a(t) ȧ(t) δ_{ij} and vanishing spatial derivatives.
 */
export function createFlrwDynamicMetric(spec: FlrwExpansionSpec, name?: string): DynamicMetricProvider {
  return {
    name: name ?? `flrw(${spec.kind})`,
    sampleAt(t, _x1, _x2, _x3, out) {
      const {a, adot} = flrwScaleFactor(spec, t)
      const a2 = a * a
      const dtA2 = 2 * a * adot
      out.alpha = 1
      out.beta1 = 0; out.beta2 = 0; out.beta3 = 0
      out.g11 = a2; out.g12 = 0; out.g13 = 0
      out.g22 = a2; out.g23 = 0; out.g33 = a2
      out.dAlpha.fill(0)
      out.dBeta.fill(0)
      out.dGamma.fill(0)
      out.dtAlpha = 0
      out.dtBeta1 = 0; out.dtBeta2 = 0; out.dtBeta3 = 0
      out.dtG11 = dtA2; out.dtG12 = 0; out.dtG13 = 0
      out.dtG22 = dtA2; out.dtG23 = 0; out.dtG33 = dtA2
      return out
    },
  }
}

/**
 * Capability 10b: Generate exact BSSN-W 24-field snapshots on `grid` for a flat FLRW
 * expansion history at the requested ordered `times` (W = 1/a, K = -3 H, α = 1, γ̃ = δ).
 */
export function generateFlrwBssnSlices(
  grid: SpacetimeGrid,
  spec: FlrwExpansionSpec,
  times: readonly number[],
): BssnSliceSnapshot[] {
  if (times.length === 0) {
    throw new DynamicMetricError('invalid-input', 'At least one slice time is required')
  }
  const snapshots: BssnSliceSnapshot[] = []
  for (let idx = 0; idx < times.length; idx++) {
    const t = times[idx]!
    if (idx > 0 && !(t > times[idx - 1]!)) {
      throw new DynamicMetricError('invalid-input', 'Slice times must be strictly increasing')
    }
    const {a, hubble} = flrwScaleFactor(spec, t)
    const fields = allocateSpacetimeFields(grid.totalPoints)
    initMinkowski(grid, fields)
    fields[FIELD_W]!.fill(1 / a)
    fields[FIELD_K]!.fill(-3 * hubble)
    snapshots.push({time: t, fields})
  }
  return snapshots
}

export interface ExpandingUniverseCheckOptions {
  readonly expansion: FlrwExpansionSpec
  readonly tEnd: number
  readonly steps?: number
  readonly gamma?: number
  readonly rho0?: number
  readonly p0?: number
  readonly b0?: readonly [number, number, number]
  readonly radiationEnergy0?: number
  readonly cells?: [number, number, number]
  readonly integrator?: 'euler' | 'rk2' | 'rk3'
  readonly useBssnSlices?: boolean
  readonly bssnSliceCount?: number
  readonly bssnGrid?: SpacetimeGrid
}

export interface ExpandingUniverseVerification {
  readonly scaleRatio: number
  readonly density: number
  readonly exactDensity: number
  readonly densityRelativeError: number
  readonly pressure: number
  readonly exactPressure: number
  readonly pressureRelativeError: number
  readonly b2: number
  readonly exactB2: number
  readonly b2RelativeError: number
  readonly radiationEnergy: number
  readonly exactRadiationEnergy: number
  readonly radiationRelativeError: number
  readonly fluidEnergyBudgetResidual: number
  readonly radiationBudgetResidual: number
}

/**
 * Capability 10c: Evolve homogeneous magnetized fluid (and optional M1 radiation) on
 * an expanding FLRW universe using either the analytic metric or interpolated BSSN slices,
 * and verify exact analytic scaling laws:
 *   ρ ∝ a^-3,  p ∝ a^-3Γ,  b² ∝ a^-4,  E_rad ∝ a^-4,
 * alongside machine-precision energy budget conservation.
 */
export function verifyExpandingUniverseEvolution(
  options: ExpandingUniverseCheckOptions,
): ExpandingUniverseVerification {
  const {
    expansion,
    tEnd,
    steps = 40,
    gamma = 4 / 3,
    rho0 = 1.0,
    p0 = 0.25,
    b0 = [0.1, -0.05, 0.08] as const,
    radiationEnergy0 = 0,
    cells = [4, 4, 4] as [number, number, number],
    integrator = 'rk3',
    useBssnSlices = false,
    bssnSliceCount = 9,
    bssnGrid,
  } = options
  if (!(tEnd > 0 && Number.isInteger(steps) && steps > 0)) {
    throw new DynamicMetricError('invalid-input', 'tEnd must be positive and steps a positive integer')
  }

  let provider: DynamicMetricProvider
  if (useBssnSlices) {
    if (!bssnGrid) {
      throw new DynamicMetricError('invalid-input', 'bssnGrid is required when useBssnSlices is true')
    }
    const times: number[] = []
    for (let i = 0; i < bssnSliceCount; i++) {
      times.push((i / (bssnSliceCount - 1)) * tEnd)
    }
    const slices = generateFlrwBssnSlices(bssnGrid, expansion, times)
    provider = createBssnSliceInterpolator(bssnGrid, slices, {
      boundary: 'periodic',
      gauge: {slicing: 'static', shift: 'zero'},
      temporalMode: 'hermite',
    })
  } else {
    provider = createFlrwDynamicMetric(expansion)
  }

  const eos = idealGasEos3D(gamma)
  const periodicAxis = {low: {kind: 'periodic' as const}, high: {kind: 'periodic' as const}}
  const fluid = new DynamicMetricGrmhd3D({
    metric: provider,
    eos,
    domain: {x1: [0, 1], x2: [0, 1], x3: [0, 1]},
    cells,
    boundary: {x1: periodicAxis, x2: periodicAxis, x3: periodicAxis},
    integrator,
  })
  fluid.initialize(() => ({
    rho: rho0,
    p: p0,
    v1: 0,
    v2: 0,
    v3: 0,
    b1: b0[0],
    b2: b0[1],
    b3: b0[2],
  }))

  let rad: DynamicMetricRadGrmhd3D | undefined
  if (radiationEnergy0 > 0) {
    const zeroOpacity = constantOpacityModel({kappaA: 0, kappaS: 0, radiationConstant: 1})
    rad = new DynamicMetricRadGrmhd3D(
      fluid,
      zeroOpacity,
      () => ({E: radiationEnergy0, fx: 0, fy: 0, fz: 0}),
      [true, true, true],
      {},
      {integrator},
    )
  }

  const dt = tEnd / steps
  for (let s = 0; s < steps; s++) {
    if (rad) rad.step(dt)
    else fluid.step(dt)
  }

  const a0 = flrwScaleFactor(expansion, 0).a
  const aEnd = flrwScaleFactor(expansion, tEnd).a
  const scaleRatio = aEnd / a0

  const prim = fluid.primitive(0, 0, 0)
  const exactDensity = rho0 * Math.pow(scaleRatio, -3)
  const exactPressure = p0 * Math.pow(scaleRatio, -3 * gamma)

  const b2Init = a0 * a0 * (b0[0] * b0[0] + b0[1] * b0[1] + b0[2] * b0[2])
  const b2 = aEnd * aEnd * (prim.b1 * prim.b1 + prim.b2 * prim.b2 + prim.b3 * prim.b3)
  const exactB2 = b2Init * Math.pow(scaleRatio, -4)

  const fluidDiag = fluid.diagnostics()
  const radE = rad ? rad.radiation(0, 0, 0).eK : 0
  const exactRadiationEnergy = radiationEnergy0 > 0 ? radiationEnergy0 * Math.pow(scaleRatio, -4) : 0
  const radBudget = rad ? rad.energyBudget() : undefined

  return {
    scaleRatio,
    density: prim.rho,
    exactDensity,
    densityRelativeError: Math.abs(prim.rho - exactDensity) / exactDensity,
    pressure: prim.p,
    exactPressure,
    pressureRelativeError: Math.abs(prim.p - exactPressure) / exactPressure,
    b2,
    exactB2,
    b2RelativeError: b2Init > 0 ? Math.abs(b2 - exactB2) / exactB2 : 0,
    radiationEnergy: radE,
    exactRadiationEnergy,
    radiationRelativeError: radiationEnergy0 > 0 ? Math.abs(radE - exactRadiationEnergy) / exactRadiationEnergy : 0,
    fluidEnergyBudgetResidual: Math.abs(fluidDiag.budgetResidual[4]!),
    radiationBudgetResidual: radBudget ? Math.abs(radBudget.residual) / Math.max(radBudget.initial, 1e-30) : 0,
  }
}
