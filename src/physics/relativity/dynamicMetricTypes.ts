// Shared types, error codes, capability declarations and metric sample extensions
// for GRMHD and grey M1 radiation on prescribed time-dependent 3+1 metrics and BSSN slices.
//
// Geometric units G = c = 1, metric signature (-, +, +, +), Heaviside-Lorentz EM units.

import {createKerrFluidMetricSample, isValidKerrFluidMetricSample} from './kerrFluidMetric'
import type {KerrFluidMetric, KerrFluidMetricSample} from './kerrFluidMetric'
import type {SpacetimeBoundaryKind, SpacetimeGaugeOptions, SpacetimeGrid, SpacetimeOrder} from './spacetimeTypes'

export type DynamicMetricErrorCode =
  | 'invalid-input'
  | 'invalid-metric'
  | 'invalid-state'
  | 'recovery-failed'
  | 'cfl-violation'
  | 'step-budget'
  | 'grid-mismatch'
  | 'non-realizable'

export class DynamicMetricError extends Error {
  constructor(
    readonly code: DynamicMetricErrorCode,
    message: string,
    readonly detail?: Readonly<Record<string, number | string>>,
  ) {
    super(message)
    this.name = 'DynamicMetricError'
  }
}

/**
 * Honest capability declaration for dynamic-metric GRMHD and M1 radiation.
 * Evolves conservative fluid + M1 radiation on prescribed time-dependent 3+1 slices
 * (analytic metrics or interpolated BSSN-W snapshots) and projects fluid+radiation
 * stress-energy for BSSN matter sources. Does NOT claim self-consistent two-way
 * Einstein+GRMHD constraint-solved evolution or AMR.
 */
export const DYNAMIC_METRIC_CAPABILITIES = Object.freeze({
  evolvesFluidOnDynamicSlices: true,
  evolvesRadiationOnDynamicSlices: true,
  supportsBssnSliceInterpolation: true,
  supportsTimeDependentMetricWork: true,
  supportsConstrainedTransport: true,
  supportsFluidRadiationStressCoupling: true,
  supportsAnalyticFlrwVerification: true,
  supportsSelfConsistentTwoWayBackreaction: false,
  supportsAdaptiveMeshRefinement: false,
  supportsDynamicConstraintInitialData: false,
})

/**
 * Time-dependent 3+1 ADM metric sample extending `KerrFluidMetricSample` with
 * coordinate time derivatives ∂_t α, ∂_t β^i, and ∂_t γ_{ij}.
 * Spatial symmetric 3x3 packing matches `KerrFluidMetricSample`: [11, 12, 13, 22, 23, 33].
 */
export interface DynamicMetricSample extends KerrFluidMetricSample {
  dtAlpha: number
  dtBeta1: number
  dtBeta2: number
  dtBeta3: number
  dtG11: number
  dtG12: number
  dtG13: number
  dtG22: number
  dtG23: number
  dtG33: number
}

export function createDynamicMetricSample(): DynamicMetricSample {
  return {
    ...createKerrFluidMetricSample(),
    dtAlpha: 0,
    dtBeta1: 0,
    dtBeta2: 0,
    dtBeta3: 0,
    dtG11: 0,
    dtG12: 0,
    dtG13: 0,
    dtG22: 0,
    dtG23: 0,
    dtG33: 0,
  }
}

export function copyDynamicMetricSample(src: Readonly<DynamicMetricSample>): DynamicMetricSample {
  return {
    alpha: src.alpha,
    beta1: src.beta1,
    beta2: src.beta2,
    beta3: src.beta3,
    g11: src.g11,
    g12: src.g12,
    g13: src.g13,
    g22: src.g22,
    g23: src.g23,
    g33: src.g33,
    dAlpha: src.dAlpha.slice(),
    dBeta: src.dBeta.slice(),
    dGamma: src.dGamma.slice(),
    dtAlpha: src.dtAlpha,
    dtBeta1: src.dtBeta1,
    dtBeta2: src.dtBeta2,
    dtBeta3: src.dtBeta3,
    dtG11: src.dtG11,
    dtG12: src.dtG12,
    dtG13: src.dtG13,
    dtG22: src.dtG22,
    dtG23: src.dtG23,
    dtG33: src.dtG33,
  }
}

export function isValidDynamicMetricSample(g: Readonly<DynamicMetricSample>): boolean {
  if (!isValidKerrFluidMetricSample(g)) return false
  return Number.isFinite(
    g.dtAlpha + g.dtBeta1 + g.dtBeta2 + g.dtBeta3 +
    g.dtG11 + g.dtG12 + g.dtG13 + g.dtG22 + g.dtG23 + g.dtG33,
  )
}

/** Prescribed time-dependent 3+1 spacetime metric provider. */
export interface DynamicMetricProvider {
  readonly name: string
  /** Fill `out` with metric values, spatial derivatives and time derivatives at (t, x1, x2, x3). Must not retain `out`. */
  sampleAt(t: number, x1: number, x2: number, x3: number, out: DynamicMetricSample): DynamicMetricSample
}

/** Wrap any stationary `KerrFluidMetric` as a `DynamicMetricProvider` with zero time derivatives. */
export function wrapStationaryMetric(metric: KerrFluidMetric): DynamicMetricProvider {
  return {
    name: metric.name,
    sampleAt(_t, x1, x2, x3, out) {
      metric.sample(x1, x2, x3, out)
      out.dtAlpha = 0
      out.dtBeta1 = 0
      out.dtBeta2 = 0
      out.dtBeta3 = 0
      out.dtG11 = 0
      out.dtG12 = 0
      out.dtG13 = 0
      out.dtG22 = 0
      out.dtG23 = 0
      out.dtG33 = 0
      return out
    },
  }
}

/** Pointwise physical 3+1 ADM quantities reconstructed from a BSSN-W grid point. */
export interface BssnPhysicalPoint {
  readonly metric: DynamicMetricSample
  sqrtGamma: number
  /** Physical inverse spatial metric γ^{ij} packed as [11, 12, 13, 22, 23, 33]. */
  readonly invGamma: Float64Array
  /** Physical extrinsic curvature K_{ij} packed as [11, 12, 13, 22, 23, 33]. */
  readonly extrinsicCurvature: Float64Array
  traceK: number
  conformalW: number
}

export function createBssnPhysicalPoint(): BssnPhysicalPoint {
  return {
    metric: createDynamicMetricSample(),
    sqrtGamma: 1,
    invGamma: new Float64Array([1, 0, 0, 1, 0, 1]),
    extrinsicCurvature: new Float64Array(6),
    traceK: 0,
    conformalW: 1,
  }
}

export interface BssnDerivativeOptions {
  /** Spatial finite-difference order: 2 or 4 (default 4). */
  readonly order?: SpacetimeOrder
  /** Outer boundary condition: 'sommerfeld' (default) or 'periodic'. */
  readonly boundary?: SpacetimeBoundaryKind
  /** BSSN gauge options used when reconstructing ∂_t α and ∂_t β^i from a single slice. */
  readonly gauge?: SpacetimeGaugeOptions
  /** Safe positive floor on W (default 1e-12). */
  readonly conformalFloor?: number
}

export interface BssnSliceSnapshot {
  readonly time: number
  readonly fields: readonly Float64Array[]
}

export interface BssnSliceInterpolatorOptions extends BssnDerivativeOptions {
  readonly name?: string
  /** Temporal interpolation mode across slices: 'linear' or 'hermite' (default 'hermite' when >=2 slices). */
  readonly temporalMode?: 'linear' | 'hermite'
  /** Allow evaluating slightly outside [t_min, t_max] by clamping time (default false). */
  readonly clampTime?: boolean
}

export interface DynamicGridMapping {
  readonly spacetimeGrid: SpacetimeGrid
  readonly fluidCells: readonly [number, number, number]
  readonly domain: {
    readonly x1: readonly [number, number]
    readonly x2: readonly [number, number]
    readonly x3: readonly [number, number]
  }
  readonly exactMatch: boolean
  readonly ghostLayers: number
  /** For each interior fluid flat index (i * n2 + j) * n3 + k, the matching SpacetimeGrid index or -1. */
  readonly fluidToSpacetimeIndex: Int32Array
}
