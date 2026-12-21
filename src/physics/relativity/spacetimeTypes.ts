// Shared types, capability declarations, field layout and error codes for direct 3D Cartesian vacuum BSSN evolution.
//
// Geometric units G = c = 1 throughout. Coordinates are 3D Cartesian (x, y, z) on a uniform cell-centred grid.
// All evolved fields live in 24 Float64Array buffers (binary64, zero external dependencies).

export type SpacetimeErrorCode =
  | 'invalid-input'
  | 'cfl-violation'
  | 'non-finite'
  | 'metric-degenerate'
  | 'gauge-blowup'
  | 'lapse-collapse'
  | 'constraint-blowup'
  | 'step-budget'

export class SpacetimeError extends Error {
  constructor(
    readonly code: SpacetimeErrorCode,
    message: string,
    readonly detail?: Readonly<Record<string, number | string>>,
  ) {
    super(message)
    this.name = 'SpacetimeError'
  }
}

/** Fixed index order of the 24 evolved BSSN-W moving-puncture fields. */
export const SPACETIME_FIELD_NAMES = [
  'W',
  'gxx', 'gxy', 'gxz', 'gyy', 'gyz', 'gzz',
  'K',
  'Axx', 'Axy', 'Axz', 'Ayy', 'Ayz', 'Azz',
  'Gammax', 'Gammay', 'Gammaz',
  'alpha',
  'betax', 'betay', 'betaz',
  'Bx', 'By', 'Bz',
] as const

export type SpacetimeFieldName = typeof SPACETIME_FIELD_NAMES[number]
export const SPACETIME_NUM_FIELDS = SPACETIME_FIELD_NAMES.length

export const FIELD_W = 0
export const FIELD_GXX = 1
export const FIELD_GXY = 2
export const FIELD_GXZ = 3
export const FIELD_GYY = 4
export const FIELD_GYZ = 5
export const FIELD_GZZ = 6
export const FIELD_K = 7
export const FIELD_AXX = 8
export const FIELD_AXY = 9
export const FIELD_AXZ = 10
export const FIELD_AYY = 11
export const FIELD_AYZ = 12
export const FIELD_AZZ = 13
export const FIELD_GAMMAX = 14
export const FIELD_GAMMAY = 15
export const FIELD_GAMMAZ = 16
export const FIELD_ALPHA = 17
export const FIELD_BETAX = 18
export const FIELD_BETAY = 19
export const FIELD_BETAZ = 20
export const FIELD_BX = 21
export const FIELD_BY = 22
export const FIELD_BZ = 23

/**
 * Honest capability declaration for direct 3D Cartesian vacuum BSSN evolution.
 * Direct Einstein PDE evolution on a uniform grid with vacuum or prescribed matter.
 * See NR_PLAYBACK_CAPABILITIES in ./merger.ts for catalog waveform playback.
 */
export const SPACETIME_EVOLUTION_CAPABILITIES = Object.freeze({
  evolvesSpacetime: true,
  vacuumEinstein3D: true,
  formulation: 'bssn-moving-puncture-w' as const,
  gridType: 'uniform-3d-cartesian' as const,
  initialDataKinds: Object.freeze(['minkowski', 'flat-flrw', 'perturbed-flat', 'gauge-wave', 'brill-lindquist', 'bowen-york', 'mapped'] as const),
  supportsAdaptiveMeshRefinement: false,
  supportsBowenYorkMomentumOrSpin: true,
  supportsMatterSources: true,
  extractsConvergedMergerWaveforms: false,
  replacesNrCatalogMerger: false,
})

export type SpacetimeBoundaryKind = 'sommerfeld' | 'periodic'
export type SpacetimeOrder = 2 | 4
export type SpacetimeSlicingKind = '1+log' | 'harmonic' | 'static'
export type SpacetimeShiftKind = 'gamma-driver' | 'zero'

export interface SpacetimeGridBounds {
  readonly xMin: number
  readonly xMax: number
  readonly yMin: number
  readonly yMax: number
  readonly zMin: number
  readonly zMax: number
}

export interface SpacetimeGridSpec {
  /** Number of cell centres along x (and y, z when omitted). */
  readonly nx: number
  readonly ny?: number
  readonly nz?: number
  /** Symmetric half-extent L for [-L, L]^3 (default 4). Ignored if `bounds` is supplied. */
  readonly halfExtent?: number
  readonly bounds?: SpacetimeGridBounds
}

export interface SpacetimeGrid extends SpacetimeGridBounds {
  readonly nx: number
  readonly ny: number
  readonly nz: number
  readonly totalPoints: number
  readonly dx: number
  readonly dy: number
  readonly dz: number
  readonly dxMin: number
  readonly center: readonly [number, number, number]
}

export interface SpacetimePuncture {
  /** Bare puncture mass m_a > 0 (geometric units, G = c = 1). */
  readonly mass: number
  readonly position: readonly [number, number, number]
}

export type SpacetimeInitialDataSpec =
  | import('./bowenYork').BowenYorkInitialDataSpec
  | { readonly kind: 'minkowski' }
  | { readonly kind: 'mapped', readonly admMass: number, readonly sample: (grid: SpacetimeGrid) => readonly Float64Array[] }
  | { readonly kind: 'flat-flrw', readonly dust: number, readonly radiation: number }
  | {
      readonly kind: 'perturbed-flat'
      /** Amplitude of the smooth metric/lapse perturbation (typically 1e-4..1e-2). */
      readonly amplitude?: number
      /** Gaussian width sigma for localized pulse, or 'periodic-mode' for periodic sine mode. Default 'gaussian'. */
      readonly profile?: 'gaussian' | 'periodic-mode'
      /** Gaussian 1/e radius sigma (default 1.2). */
      readonly width?: number
      /** Mode integers for periodic-mode (default [1, 1, 1]). */
      readonly waveNumbers?: readonly [number, number, number]
      /** Also perturb initial lapse alpha = 1 + alphaAmplitude * profile (default 0). */
      readonly lapseAmplitude?: number
    }
  | {
      /** Apples-with-Apples nonlinear 3D-grid gauge wave: exact Minkowski in periodic coordinates (Alcubierre et al. 2004). */
      readonly kind: 'gauge-wave'
      /** Wave amplitude A with |A| < 1 (default 0.05). */
      readonly amplitude?: number
      /** Wavelength L (default domain xMax - xMin). */
      readonly wavelength?: number
      /** Propagation axis: 'x' | 'y' | 'z' (default 'x'). */
      readonly axis?: 'x' | 'y' | 'z'
    }
  | {
      readonly kind: 'brill-lindquist'
      readonly punctures: readonly SpacetimePuncture[]
      /** Initial lapse: 'pre-collapsed' (alpha = W = psi^-2, default) or 'unit' (alpha = 1). */
      readonly lapse?: 'pre-collapsed' | 'unit'
    }

export interface SpacetimeGaugeOptions {
  /** Slicing condition: '1+log' (default), 'harmonic', or 'static'. */
  readonly slicing?: SpacetimeSlicingKind
  /** Shift condition: 'gamma-driver' (default) or 'zero'. */
  readonly shift?: SpacetimeShiftKind
  /** Gamma-driver damping parameter eta (units 1/M, default 1.0). */
  readonly eta?: number
  /** Advect alpha, beta^i, B^i along beta^k (van Meter et al. 2006, default true). */
  readonly advectGauge?: boolean
}

export interface SpacetimeGuardOptions {
  /** Safe positive floor on W used in divisions (default 1e-6). */
  readonly conformalFloor?: number
  /** Soft lower clamp applied to W after each committed step (default 1e-8). */
  readonly conformalClamp?: number
  /** Upper bound on W before aborting as gauge/conformal blowup (default 10). */
  readonly maxConformalW?: number
  /** Soft lower clamp on lapse alpha after each step (default 1e-10). */
  readonly lapseFloor?: number
  /** Optional hard abort if min(alpha) drops below this value (default 0 = disabled). */
  readonly minLapseAbort?: number
  /** Upper bound on lapse alpha before aborting (default 10). */
  readonly maxLapse?: number
  /** Upper bound on |beta| before aborting (default 10). */
  readonly maxShift?: number
  /** Minimum allowed conformal metric determinant before aborting (default 1e-6). */
  readonly minMetricDet?: number
  /** Maximum Courant factor allowed on explicit `step(dt)` calls (default 0.6). */
  readonly cflMax?: number
  /** Optional hard abort if Hamiltonian L2 exceeds this threshold (default Infinity). */
  readonly maxConstraintL2?: number
}

/** Undensitized Eulerian stress-energy projections in the BSSN Cartesian chart, G=c=1. */
export interface SpacetimeMatterProjections {
  readonly energy: number
  readonly momentum: readonly [number, number, number]
  readonly stress: readonly [number, number, number, number, number, number]
}

export interface SpacetimeMatterPoint {
  readonly time: number
  readonly grid: SpacetimeGrid
  /** Current RK stage or diagnostic snapshot, indexed by FIELD_* constants. */
  readonly fields: readonly ArrayLike<number>[]
  readonly index: number
  readonly x: number
  readonly y: number
  readonly z: number
}

/** A pointwise, side-effect-free source. Undefined denotes a vacuum cell. */
export type SpacetimeMatterSource = (point: SpacetimeMatterPoint) => SpacetimeMatterProjections | undefined

/** @internal */
export function evaluateSpacetimeMatter(source: SpacetimeMatterSource, point: SpacetimeMatterPoint): SpacetimeMatterProjections | undefined {
  const matter = source(point)
  if (matter === undefined) return undefined
  const {energy, momentum, stress} = matter
  if (!Number.isFinite(energy) ||
      !Number.isFinite(momentum?.[0]) || !Number.isFinite(momentum?.[1]) || !Number.isFinite(momentum?.[2]) ||
      !Number.isFinite(stress?.[0]) || !Number.isFinite(stress?.[1]) || !Number.isFinite(stress?.[2]) ||
      !Number.isFinite(stress?.[3]) || !Number.isFinite(stress?.[4]) || !Number.isFinite(stress?.[5])) {
    throw new SpacetimeError('non-finite', `Invalid matter at grid index ${point.index}`, {index: point.index, time: point.time})
  }
  return matter
}

export interface SpacetimeEvolutionOptions {
  readonly grid: SpacetimeGridSpec
  readonly initialData: SpacetimeInitialDataSpec
  readonly matterSource?: SpacetimeMatterSource
  /** Spatial finite-difference order: 2 or 4 (default 4). */
  readonly order?: SpacetimeOrder
  /** Outer boundary condition: 'sommerfeld' (default) or 'periodic'. */
  readonly boundary?: SpacetimeBoundaryKind
  readonly gauge?: SpacetimeGaugeOptions
  readonly guards?: SpacetimeGuardOptions
  /** CFL number for `stableStep()` (default 0.25). */
  readonly cfl?: number
  /** Kreiss-Oliger dissipation coefficient (default 0.1 for order 4, 0.05 for order 2). */
  readonly koEpsilon?: number
  /** Enforce det(tilde gamma) = 1 and tr(tilde A) = 0 after each RK4 step (default true). */
  readonly enforceAlgebraicConstraints?: boolean
  /** Radius around each puncture excluded from masked constraint norms (default 2 * dxMin, or user value). */
  readonly punctureMaskRadius?: number
  /** Physical outer margin excluded from masked constraint norms (e.g. to keep a fixed interior box across resolutions). Default 0. */
  readonly diagnosticMargin?: number
}

export interface SpacetimePunctureSummary {
  readonly mass: number
  /** Brill-Lindquist interaction-corrected individual ADM scale: m_a (1 + sum_{b != a} m_b / (2 r_ab)). */
  readonly interactionMass: number
  readonly initialPosition: readonly [number, number, number]
}

export interface SpacetimeInitialDataSummary {
  readonly bowenYork?: import('./bowenYork').BowenYorkDiagnostic
  readonly kind: SpacetimeInitialDataSpec['kind']
  readonly admMass: number
  readonly punctures: readonly SpacetimePunctureSummary[]
  /** Coordinate separation when there are exactly two punctures. */
  readonly separation?: number
}

export interface SpacetimePunctureDiagnostic {
  readonly index: number
  readonly mass: number
  readonly position: readonly [number, number, number]
  readonly W: number
  readonly alpha: number
  readonly beta: readonly [number, number, number]
}

export interface SpacetimeDiagnostics {
  readonly time: number
  readonly steps: number
  readonly lastDt: number
  readonly courant: number
  readonly maxWaveSpeed: number
  readonly hamiltonianL2: number
  readonly hamiltonianLinf: number
  readonly hamiltonianMaskedL2: number
  readonly hamiltonianMaskedLinf: number
  readonly momentumL2: number
  readonly momentumLinf: number
  readonly momentumMaskedL2: number
  readonly momentumMaskedLinf: number
  readonly detGammaErrorLinf: number
  readonly traceAErrorLinf: number
  readonly gammaConstraintL2: number
  readonly minLapse: number
  readonly maxLapse: number
  readonly minW: number
  readonly rawMinW: number
  readonly maxW: number
  readonly maxKAbs: number
  readonly maxBeta: number
  readonly maxA2: number
  readonly floorClamps: number
  readonly evaluatedPoints: number
  readonly maskedPoints: number
  readonly punctures: readonly SpacetimePunctureDiagnostic[]
}

export interface SpacetimeSample {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly W: number
  readonly alpha: number
  readonly K: number
  readonly beta: readonly [number, number, number]
  readonly gtilde: readonly [number, number, number, number, number, number]
  readonly Atilde: readonly [number, number, number, number, number, number]
  readonly Gamma: readonly [number, number, number]
}

export interface SpacetimeResolutionEntry {
  readonly nx: number
  readonly ny: number
  readonly nz: number
  readonly dx: number
  readonly steps: number
  readonly time: number
  readonly initial: SpacetimeDiagnostics
  readonly final: SpacetimeDiagnostics
}

export interface SpacetimeConvergenceRate {
  readonly coarseNx: number
  readonly fineNx: number
  readonly refinementRatio: number
  readonly hamiltonianMaskedL2Order: number
  readonly hamiltonianL2Order: number
  readonly momentumMaskedL2Order: number
  readonly gammaConstraintL2Order: number
}

export interface SpacetimeResolutionStudy {
  readonly entries: readonly SpacetimeResolutionEntry[]
  readonly rates: readonly SpacetimeConvergenceRate[]
}
