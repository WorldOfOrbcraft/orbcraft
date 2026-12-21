// Shared types, contracts and error hierarchy for relativistic multigroup spectral redistribution.
//
// Coordinates and units:
//   • Frequencies ν are strictly positive SI frequencies in Hz; logarithmic frequency is u = ln(ν / 1 Hz).
//   • Band energies E_i are bin-integrated radiation energy densities (SI J m^-3 by default, or caller code
//     energy density units when using RadM1ThermalModel.radiationConstant).
//   • Band photon numbers N_i are bin-integrated photon number densities consistent with N_ν = E_ν / (h ν).
//   • Velocities v are orthonormal subluminal 3-velocities in units of c (|v| < 1), matching radM1Types.ts.
//   • Metrics match KerrFluidMetricSample from kerrFluidMetric.ts (3+1 ADM split, signature −+++, c = 1).

import type {KerrFluidMetricSample} from './kerrFluidMetric'
import type {RadM1Closure, RadM1Moments, RadM1Velocity} from './radM1Types'
import type {RadiationBand} from './radiationBands'

export type SpectralShiftErrorCode =
  | 'invalid-grid'
  | 'invalid-input'
  | 'invalid-shift'
  | 'invalid-state'
  | 'invalid-metric'
  | 'non-realizable'
  | 'ergosphere-sign-flip'

export class SpectralShiftError extends RangeError {
  constructor(
    readonly code: SpectralShiftErrorCode,
    message: string,
    readonly detail?: Record<string, number | string>,
  ) {
    super(message)
    this.name = 'SpectralShiftError'
  }
}

/** Strictly increasing positive finite frequency-bin mesh with precomputed log-frequency geometry. */
export interface SpectralGrid {
  /** Number of frequency groups G ≥ 1. */
  readonly count: number
  /** Strictly increasing finite positive bin edges ν_0 < ν_1 < ... < ν_G in Hz (length G + 1). */
  readonly edgesHz: Float64Array
  /** Log-frequency edges u_i = ln(ν_i) (length G + 1). */
  readonly logEdges: Float64Array
  /** Log-frequency widths Δu_i = ln(ν_{i+1} / ν_i) > 0 (length G). */
  readonly logWidths: Float64Array
  /** Log-frequency cell centers u_{c,i} = (u_i + u_{i+1}) / 2 (length G). */
  readonly logCenters: Float64Array
  /** Geometric-mean bin centers √(ν_i ν_{i+1}) in Hz (length G). */
  readonly geometricCentersHz: Float64Array
  /** Logarithmic-mean bin frequencies (ν_{i+1} − ν_i) / ln(ν_{i+1} / ν_i) in Hz (length G). */
  readonly logMeanHz: Float64Array
  /** Linear bin widths Δν_i = ν_{i+1} − ν_i in Hz (length G). */
  readonly widthsHz: Float64Array
  /** True when all Δu_i agree within 1e-12 relative tolerance. */
  readonly isUniformLog: boolean
}

/** Sub-grid reconstruction scheme in logarithmic frequency u = ln ν. */
export type SpectralReconstructionMethod = 'pcm' | 'plm-minmod' | 'plm-mc' | 'ppm'

/** Primary conserved density quantity for finite-volume spectral remap.
 *  - `'energy'`: reconstructs Ẽ(u) = ν E_ν directly (exact conservation of input band energies + consistent N).
 *  - `'photon-number'`: reconstructs ñ(u) = ν n_ν directly (exact conservation of input photon numbers + consistent E).
 *  - `'dual-moment'`: solves the exact positivity-constrained linear ñ_i(u) matching both N_i and E_i per bin. */
export type SpectralConservationMode = 'energy' | 'photon-number' | 'dual-moment'

/** Piecewise polynomial coefficients on each cell i in normalized coordinate ξ = (u − u_i) / Δu_i ∈ [0, 1]:
 *  f̃_i(ξ) = c0[i] + c1[i] ξ + c2[i] ξ² ≥ 0. */
export interface SpectralReconstruction {
  readonly grid: SpectralGrid
  readonly method: SpectralReconstructionMethod
  readonly cellAverages: Float64Array
  readonly c0: Float64Array
  readonly c1: Float64Array
  readonly c2: Float64Array
  readonly leftValues: Float64Array
  readonly rightValues: Float64Array
}

/** Analytic tail model used when boundary mode is `'extrapolate-tail'`. */
export type SpectralTailModel =
  | {
      readonly kind: 'power-law'
      /** Specific-energy spectral index p in E_ν ∝ ν^p (so Ẽ(u) = ν E_ν ∝ ν^{p+1}, ñ(u) = ν n_ν ∝ ν^p).
       *  Example: Rayleigh–Jeans has spectralIndex = 2; optically thin synchrotron has spectralIndex = -(p_e - 1)/2. */
      readonly spectralIndex: number
      /** Optional anchor value at the window edge: Ẽ(u_edge) in energy mode, or ñ(u_edge) in number mode.
       *  When omitted, continuity with the reconstructed edge cell value is used. */
      readonly edgeDensity?: number
    }
  | {
      readonly kind: 'planck'
      /** Blackbody temperature in kelvin (> 0). */
      readonly temperatureK: number
      /** Radiation constant a_R in the caller's energy-density units per K^4. Defaults to SI a_R = 4σ/c. */
      readonly radiationConstant?: number
    }

/** Boundary treatment at one edge (lower or upper) of a finite frequency window. */
export type SpectralBoundaryCondition =
  | { readonly kind: 'outflow' }
  | { readonly kind: 'clamp' }
  | { readonly kind: 'extrapolate-tail'; readonly tail: SpectralTailModel }

export interface SpectralBoundaryPair {
  readonly low: SpectralBoundaryCondition
  readonly high: SpectralBoundaryCondition
}

/** Fluxes crossing one edge (low or high) of the finite frequency window. */
export interface SpectralWindowEdgeFlux {
  /** Photon number density that exited the window past this edge (scaled by spatial dilation if applicable). */
  readonly escapedNumber: number
  /** Shifted radiation energy density that exited the window past this edge. */
  readonly escapedEnergy: number
  /** Photon number density that entered the window from an analytic tail across this edge. */
  readonly inflowNumber: number
  /** Shifted radiation energy density that entered the window from an analytic tail across this edge. */
  readonly inflowEnergy: number
  /** Photon number density piled up into the edge bin when boundary kind is `'clamp'`. */
  readonly clampedNumber: number
  /** Shifted radiation energy density piled up into the edge bin when boundary kind is `'clamp'`. */
  readonly clampedEnergy: number
}

/** Integrated spectral diagnostics for a multigroup spectrum on a finite frequency window. */
export interface SpectralMomentsSummary {
  /** Total in-window photon number density N = Σ N_i. */
  readonly totalNumber: number
  /** Total in-window radiation energy density E = Σ E_i. */
  readonly totalEnergy: number
  /** Mean photon energy ⟨hν⟩ = E / N in energy-per-photon units (0 when N = 0). */
  readonly meanPhotonEnergy: number
  /** Mean photon frequency ⟨ν⟩ = (E / N) / h in Hz (0 when N = 0). */
  readonly meanFrequencyHz: number
  /** Effective Planck spectral temperature T_eff = ⟨hν⟩ / (2.7011780329… k_B) in K (0 when N = 0). */
  readonly effectiveTemperatureK: number
}

/** Closed photon-number and radiation-energy conservation budget for a spectral redistribution step. */
export interface SpectralBudget {
  /** Multiplicative frequency shift g = ν' / ν (effective mean shift for multi-angle / multi-group ops). */
  readonly shiftFactor: number
  /** Spatial/phase-space photon-number dilation factor V_N (1 for pure remap; (a0/a1)^3 for physical FLRW). */
  readonly numberDilation: number
  /** Total energy scaling factor V_E = g · V_N for an unbounded window. */
  readonly energyDilation: number
  readonly before: SpectralMomentsSummary
  readonly after: SpectralMomentsSummary
  readonly lowEdge: SpectralWindowEdgeFlux
  readonly highEdge: SpectralWindowEdgeFlux
  /** Energy change attributable to frequency shift work: (g − 1) · V_N · E_before. */
  readonly shiftWorkEnergy: number
  /** Energy change attributable to spatial volume dilation: (V_N − 1) · E_before. */
  readonly dilationEnergy: number
  /** Discrete photon-number conservation residual:
   *  (N_after + N_esc,low + N_esc,high − N_in,low − N_in,high) − V_N · N_before. */
  readonly numberResidual: number
  /** Relative photon-number residual |numberResidual| / max(V_N · N_before, N_after, 1e-300). */
  readonly relativeNumberResidual: number
  /** Discrete radiation-energy conservation residual:
   *  (E_after + E_esc,low + E_esc,high − E_in,low − E_in,high) − V_E · E_before. */
  readonly energyResidual: number
  /** Relative energy residual |energyResidual| / max(V_E · E_before, E_after, 1e-300). */
  readonly relativeEnergyResidual: number
}

export interface RemapSpectralOptions {
  readonly sourceGrid: SpectralGrid
  /** Optional target grid for cross-grid conservative regridding. Defaults to `sourceGrid`. */
  readonly targetGrid?: SpectralGrid
  /** Multiplicative frequency shift factor g = ν' / ν > 0. */
  readonly shiftFactor: number
  /** Conservation mode. Default `'energy'` if only `bandEnergies` given, `'photon-number'` if only
   *  `bandPhotonNumbers` given, or `'dual-moment'` if both are provided. */
  readonly conserve?: SpectralConservationMode
  /** Input band-integrated radiation energy densities (length sourceGrid.count). */
  readonly bandEnergies?: ArrayLike<number>
  /** Input band-integrated photon number densities (length sourceGrid.count). */
  readonly bandPhotonNumbers?: ArrayLike<number>
  /** Sub-grid reconstruction method in u = ln ν. Default `'plm-mc'`. */
  readonly reconstruction?: SpectralReconstructionMethod
  /** Finite frequency-window boundary conditions. Default outflow on both edges. */
  readonly boundaries?: Partial<SpectralBoundaryPair>
  /** Optional spatial/phase-space photon-number dilation factor V_N > 0 (default 1). */
  readonly numberDilation?: number
  /** Optional override for Planck constant h in caller energy·s units. Defaults to SI PLANCK_CONSTANT_JS. */
  readonly planckConstant?: number
}

export interface RemapSpectralResult {
  readonly grid: SpectralGrid
  readonly conserve: SpectralConservationMode
  readonly reconstruction: SpectralReconstructionMethod
  readonly bandEnergies: Float64Array
  readonly bandPhotonNumbers: Float64Array
  readonly budget: SpectralBudget
}

/** Unit 3-direction in an orthonormal frame. */
export interface SpectralDirection {
  readonly nx: number
  readonly ny: number
  readonly nz: number
}

export interface DopplerShiftResult {
  /** Multiplicative shift factor g = ν_dst / ν_src > 0. */
  readonly shiftFactor: number
  /** Bulk speed β = |v| ∈ [0, 1). */
  readonly speed: number
  /** Lorentz factor W = (1 − β²)^(-1/2). */
  readonly lorentz: number
  /** Cosine of angle between velocity and photon propagation direction in the source frame. */
  readonly cosAngle: number
  /** Aberrated unit propagation direction in the destination frame. */
  readonly destinationDirection: SpectralDirection
}

export interface DopplerRemapOptions {
  readonly sourceGrid: SpectralGrid
  readonly targetGrid?: SpectralGrid
  /** Orthonormal 3-velocity of the target frame relative to the source frame (for `'eulerian-to-comoving'`,
   *  this is the fluid velocity +v; for `'comoving-to-eulerian'`, the fluid velocity +v in the Eulerian frame). */
  readonly velocity: RadM1Velocity
  /** Frame transform direction. Default `'eulerian-to-comoving'`. */
  readonly direction?: 'eulerian-to-comoving' | 'comoving-to-eulerian'
  /** Angular model:
   *  - `'beam'`: directed ray along `rayDirection` with exact single shift g = [W(1 − v·n̂)]^{±1}.
   *  - `'m1-angle-averaged'`: Gauss–Legendre angular quadrature over the Levermore M1 isotropic rest frame,
   *    capturing physical relativistic Doppler line broadening.
   *  - `'m1-mean'`: single effective shift g_eff = (E'/E) / (N'/N) from M1 moment boost. */
  readonly angularModel?: 'beam' | 'm1-angle-averaged' | 'm1-mean'
  /** Propagation direction (required for `'beam'`). */
  readonly rayDirection?: SpectralDirection
  /** Reduced flux vector f = F / E in the source frame (|f| < 1) for M1 models. Default isotropic (0, 0, 0). */
  readonly reducedFlux?: { readonly fx: number; readonly fy: number; readonly fz: number }
  /** Number of polar Gauss–Legendre quadrature nodes for `'m1-angle-averaged'`. Default 24. */
  readonly polarNodes?: number
  /** Number of azimuthal quadrature nodes on [0, π] when v and f are non-collinear. Default 12. */
  readonly azimuthalNodes?: number
  readonly conserve?: SpectralConservationMode
  readonly bandEnergies?: ArrayLike<number>
  readonly bandPhotonNumbers?: ArrayLike<number>
  readonly reconstruction?: SpectralReconstructionMethod
  readonly boundaries?: Partial<SpectralBoundaryPair>
  readonly planckConstant?: number
}

export interface DopplerRemapResult extends RemapSpectralResult {
  readonly lorentz: number
  readonly speed: number
  /** Minimum and maximum Doppler shift factors across the angular quadrature (equal for beam/mean). */
  readonly minShiftFactor: number
  readonly maxShiftFactor: number
  /** Exact M1 photon-number boost factor N' / N. */
  readonly numberBoost: number
  /** Exact M1 radiation-energy boost factor E' / E. */
  readonly energyBoost: number
}

export interface GravitationalShiftResult {
  /** Multiplicative shift factor g = ν_dst / ν_src > 0. */
  readonly shiftFactor: number
  /** Source lapse α_src. */
  readonly sourceLapse: number
  /** Destination lapse α_dst. */
  readonly destinationLapse: number
  /** Source Killing-energy ratio (α − β̂·n̂)_src (equals α_src when β = 0). */
  readonly sourceKillingFactor: number
  /** Destination Killing-energy ratio (α − β̂·n̂)_dst (equals α_dst when β = 0). */
  readonly destinationKillingFactor: number
  /** Fractional gravitational redshift z_grav = 1/g − 1. */
  readonly gravitationalRedshift: number
}

export interface GravitationalRemapOptions {
  readonly sourceGrid: SpectralGrid
  readonly targetGrid?: SpectralGrid
  /** Specify either scalar lapse pair `{sourceLapse, destinationLapse}`, differential `{sourceLapse, dAlpha, displacement}`,
   *  or full stationary metric samples `{sourceMetric, destinationMetric, sourceDirection, destinationDirection?}`. */
  readonly lapse?: { readonly sourceLapse: number; readonly destinationLapse: number }
  readonly differential?: {
    readonly lapse: number
    readonly dAlpha: readonly [number, number, number] | Float64Array
    readonly displacement: readonly [number, number, number]
  }
  readonly metric?: {
    readonly sourceMetric: Readonly<KerrFluidMetricSample>
    readonly destinationMetric: Readonly<KerrFluidMetricSample>
    readonly sourceDirection: SpectralDirection
    readonly destinationDirection?: SpectralDirection
  }
  readonly conserve?: SpectralConservationMode
  readonly bandEnergies?: ArrayLike<number>
  readonly bandPhotonNumbers?: ArrayLike<number>
  readonly reconstruction?: SpectralReconstructionMethod
  readonly boundaries?: Partial<SpectralBoundaryPair>
  readonly planckConstant?: number
}

export interface GravitationalRemapResult extends RemapSpectralResult {
  readonly shift: GravitationalShiftResult
  /** Gravitational work per unit volume: (g − 1) · E_before (negative for climb out of potential well). */
  readonly gravitationalWorkEnergy: number
}

export interface CosmologicalShiftResult {
  readonly sourceScaleFactor: number
  readonly destinationScaleFactor: number
  /** Shift factor g = a_src / a_dst = (1 + z_dst) / (1 + z_src). */
  readonly shiftFactor: number
  /** Relative redshift z_rel = a_dst / a_src − 1. */
  readonly relativeRedshift: number
  /** Physical photon-number density scaling g^3 = (a_src / a_dst)^3. */
  readonly physicalNumberFactor: number
  /** Physical radiation-energy density scaling g^4 = (a_src / a_dst)^4. */
  readonly physicalEnergyFactor: number
}

export interface CosmologicalEvolutionOptions {
  readonly sourceGrid: SpectralGrid
  readonly targetGrid?: SpectralGrid
  /** Monotonic or arbitrary sequence of positive scale factors a(t_k) > 0, length ≥ 2.
   *  For a single step pass [a0, a1]. Alternatively pass `redshifts` (z > −1, a = 1/(1+z))
   *  or BSSN conformal factors `conformalW` (W = 1/a > 0, matching spacetime.ts flat-FLRW). */
  readonly scaleFactors?: ArrayLike<number>
  readonly redshifts?: ArrayLike<number>
  readonly conformalW?: ArrayLike<number>
  /** Representation of input/output arrays:
   *  - `'physical'`: physical densities (N ∝ a^{-3}, E ∝ a^{-4}). Default.
   *  - `'comoving'`: comoving densities a³ N (conserved) and a³ E (scales as a^{-1}). */
  readonly frame?: 'physical' | 'comoving'
  readonly conserve?: SpectralConservationMode
  readonly bandEnergies?: ArrayLike<number>
  readonly bandPhotonNumbers?: ArrayLike<number>
  readonly reconstruction?: SpectralReconstructionMethod
  readonly boundaries?: Partial<SpectralBoundaryPair>
  readonly planckConstant?: number
}

export interface CosmologicalEvolutionResult extends RemapSpectralResult {
  readonly frame: 'physical' | 'comoving'
  readonly shift: CosmologicalShiftResult
  /** Comoving photon number density a³ N at the final scale factor. */
  readonly comovingNumberAfter: number
  /** Comoving photon number density a³ N at the initial scale factor. */
  readonly comovingNumberBefore: number
  /** Conformal radiation invariant a⁴ E_phys at initial and final scale factors. */
  readonly conformalEnergyBefore: number
  readonly conformalEnergyAfter: number
  /** Cumulative adiabatic expansion work ∫ p d(a³) = (a_src³ E_src − a_dst³ E_dst) in comoving energy units
   *  (positive when expanding a_dst > a_src, representing radiation energy lost to Hubble expansion). */
  readonly comovingAdiabaticWork: number
  /** Per-step budgets when length(scaleFactors) > 2. */
  readonly stepBudgets: readonly SpectralBudget[]
}

export interface PlanckProjectionResult {
  readonly grid: SpectralGrid
  readonly temperatureK: number
  readonly radiationConstant: number
  readonly bandEnergies: Float64Array
  readonly bandPhotonNumbers: Float64Array
  readonly bandEnergyFractions: Float64Array
  readonly bandNumberFractions: Float64Array
  readonly bolometricEnergy: number
  readonly bolometricNumber: number
  readonly inWindowEnergyFraction: number
  readonly inWindowNumberFraction: number
}

export interface WindowTruncationEstimate {
  readonly lowerHz: number
  readonly upperHz: number
  readonly shiftFactor: number
  readonly beforeInWindowEnergyFraction: number
  readonly beforeLowTailEnergyFraction: number
  readonly beforeHighTailEnergyFraction: number
  readonly afterInWindowEnergyFraction: number
  readonly afterLowTailEnergyFraction: number
  readonly afterHighTailEnergyFraction: number
  readonly beforeInWindowNumberFraction: number
  readonly afterInWindowNumberFraction: number
}

export interface MultigroupMomentRemapOptions {
  readonly sourceGrid: SpectralGrid
  readonly targetGrid?: SpectralGrid
  /** Realizable orthonormal M1 moments per frequency bin (E ≥ 0, |F| ≤ E). */
  readonly moments: readonly RadM1Moments[]
  /** Uniform multiplicative shift g > 0 (used when `boostVelocity` is omitted, or multiplied onto boost). */
  readonly shiftFactor?: number
  /** Optional Lorentz boost orthonormal 3-velocity applied to every group's M1 stress-energy tensor
   *  before per-group frequency remap. */
  readonly boostVelocity?: RadM1Velocity
  /** Boost direction when `boostVelocity` is provided. Default `'eulerian-to-comoving'`. */
  readonly boostDirection?: 'eulerian-to-comoving' | 'comoving-to-eulerian'
  /** M1 closure used for Lorentz boost and stress diagnostics. Default `'levermore'`. */
  readonly closure?: RadM1Closure
  /** Reconstruction scheme for Ẽ(u). Default `'plm-mc'`. */
  readonly reconstruction?: SpectralReconstructionMethod
  /** Window boundary conditions (`'outflow'` or `'clamp'`). Default outflow on both edges. */
  readonly boundaries?: {
    readonly low?: { readonly kind: 'outflow' } | { readonly kind: 'clamp' }
    readonly high?: { readonly kind: 'outflow' } | { readonly kind: 'clamp' }
  }
  readonly numberDilation?: number
  readonly planckConstant?: number
}

export interface MultigroupMomentRemapResult {
  readonly grid: SpectralGrid
  readonly moments: RadM1Moments[]
  readonly bandEnergies: Float64Array
  readonly bandPhotonNumbers: Float64Array
  /** Effective shift factor applied to each source group. */
  readonly groupShiftFactors: Float64Array
  /** Maximum reduced flux factor max_j(|F'_j| / E'_j) over non-empty target bins (always ≤ 1). */
  readonly maxFluxFactor: number
  /** True iff every target bin satisfies E'_j ≥ 0 and |F'_j| ≤ E'_j. */
  readonly allRealizable: boolean
  /** Grey-summed moments before and after remap (plus escaped boundary moments). */
  readonly totalBefore: RadM1Moments
  readonly totalBoosted: RadM1Moments
  readonly totalAfter: RadM1Moments
  readonly escapedLow: RadM1Moments
  readonly escapedHigh: RadM1Moments
  /** Relative conservation error of total grey energy and 3-flux (after + escaped vs boosted). */
  readonly energyConservationError: number
  readonly fluxConservationError: number
  readonly budget: SpectralBudget
}

/** One physical stage in a heterogeneous spectral shift chain. */
export type SpectralShiftStage =
  | {
      readonly kind: 'factor'
      readonly label?: string
      readonly shiftFactor: number
      readonly numberDilation?: number
    }
  | {
      readonly kind: 'doppler'
      readonly label?: string
      readonly velocity: RadM1Velocity
      readonly direction?: 'eulerian-to-comoving' | 'comoving-to-eulerian'
      readonly rayDirection: SpectralDirection
      readonly includeNumberBoost?: boolean
    }
  | {
      readonly kind: 'lapse'
      readonly label?: string
      readonly sourceLapse: number
      readonly destinationLapse: number
    }
  | {
      readonly kind: 'metric'
      readonly label?: string
      readonly sourceMetric: Readonly<KerrFluidMetricSample>
      readonly destinationMetric: Readonly<KerrFluidMetricSample>
      readonly sourceDirection: SpectralDirection
      readonly destinationDirection?: SpectralDirection
    }
  | {
      readonly kind: 'cosmological'
      readonly label?: string
      readonly sourceScaleFactor: number
      readonly destinationScaleFactor: number
      readonly frame?: 'physical' | 'comoving'
    }

export interface EvaluatedShiftStage {
  readonly index: number
  readonly kind: SpectralShiftStage['kind']
  readonly label: string
  readonly shiftFactor: number
  readonly logShift: number
  readonly numberDilation: number
  readonly energyDilation: number
}

export interface ComposedShiftChain {
  readonly stages: readonly EvaluatedShiftStage[]
  readonly totalLogShift: number
  readonly totalShiftFactor: number
  readonly totalNumberDilation: number
  readonly totalEnergyDilation: number
}

export interface ApplyShiftChainOptions {
  readonly sourceGrid: SpectralGrid
  readonly targetGrid?: SpectralGrid
  readonly stages: readonly SpectralShiftStage[]
  /** Execution strategy:
   *  - `'composed'`: collapses all stages algebraically into a single conservative remap (zero intermediate diffusion).
   *  - `'sequential'`: applies each stage remap in order, recording per-stage budgets and intermediate window losses.
   *  - `'compare'`: runs both `'composed'` and `'sequential'` and quantifies the operator-splitting discrepancy. */
  readonly mode?: 'composed' | 'sequential' | 'compare'
  readonly conserve?: SpectralConservationMode
  readonly bandEnergies?: ArrayLike<number>
  readonly bandPhotonNumbers?: ArrayLike<number>
  readonly reconstruction?: SpectralReconstructionMethod
  readonly boundaries?: Partial<SpectralBoundaryPair>
  readonly planckConstant?: number
}

export interface ChainSplittingComparison {
  readonly energyL1Difference: number
  readonly energyL2Difference: number
  readonly energyLinfDifference: number
  readonly relativeEnergyL1Difference: number
  /** Extra energy lost through finite window boundaries in sequential vs composed execution. */
  readonly extraEscapedEnergy: number
  readonly extraEscapedNumber: number
}

export interface ApplyShiftChainResult {
  readonly composedChain: ComposedShiftChain
  readonly mode: 'composed' | 'sequential' | 'compare'
  /** Primary output (composed result for `'composed'` and `'compare'`, sequential result for `'sequential'`). */
  readonly result: RemapSpectralResult
  /** Populated when mode is `'sequential'` or `'compare'`. */
  readonly sequentialResult?: RemapSpectralResult
  readonly stageBudgets?: readonly SpectralBudget[]
  /** Populated when mode is `'compare'`. */
  readonly splittingComparison?: ChainSplittingComparison
}

export interface SpectralDriftOptions {
  readonly grid: SpectralGrid
  /** Initial band-integrated energy densities (length grid.count). */
  readonly initialEnergies: ArrayLike<number>
  /** Total evolution duration ΔT ≥ 0 (in time units consistent with driftRate and opacity). */
  readonly duration: number
  /** Number of time steps ≥ 1. */
  readonly steps: number
  /** Continuous log-frequency drift rate du/dt = d(ln ν)/dt (constant or time-dependent callback).
   *  Example: −H for cosmological Hubble expansion; −n̂·∇(ln α) for gravitational climb. */
  readonly driftRate: number | ((time: number) => number)
  /** Optional spatial photon-number dilation rate d(ln V_N)/dt (e.g. −3H for physical FLRW). Default 0. */
  readonly numberDilationRate?: number | ((time: number) => number)
  /** Optional multigroup thermal bands matching grid edges for coupled emission/absorption relaxation. */
  readonly bands?: readonly RadiationBand[]
  /** Gas mass density ρ and temperature T(t) in K (required when `bands` is provided). */
  readonly matterDensity?: number
  readonly matterTemperatureK?: number | ((time: number) => number)
  /** Operator-splitting scheme. Default `'strang'` (2nd-order). */
  readonly splitting?: 'strang' | 'lie'
  readonly reconstruction?: SpectralReconstructionMethod
  readonly boundaries?: Partial<SpectralBoundaryPair>
  readonly planckConstant?: number
}

export interface SpectralDriftResult {
  readonly grid: SpectralGrid
  readonly splitting: 'strang' | 'lie'
  readonly steps: number
  readonly elapsed: number
  readonly totalLogShift: number
  readonly totalShiftFactor: number
  readonly bandEnergies: Float64Array
  readonly bandPhotonNumbers: Float64Array
  readonly initialEnergy: number
  readonly finalEnergy: number
  readonly initialNumber: number
  readonly finalNumber: number
  /** Cumulative energy added to radiation by frequency-shift drift work. */
  readonly shiftWorkEnergy: number
  /** Cumulative energy change from spatial volume dilation. */
  readonly dilationEnergy: number
  /** Cumulative energy transferred from thermal matter/sources into radiation. */
  readonly sourceEnergyAdded: number
  /** Cumulative photon number transferred from thermal matter/sources into radiation. */
  readonly sourceNumberAdded: number
  readonly escapedLowEnergy: number
  readonly escapedHighEnergy: number
  readonly inflowLowEnergy: number
  readonly inflowHighEnergy: number
  readonly escapedLowNumber: number
  readonly escapedHighNumber: number
  readonly inflowLowNumber: number
  readonly inflowHighNumber: number
  /** Closed global energy residual:
   *  (final + escLow + escHigh − inLow − inHigh) − (initial + shiftWork + dilation + sourceAdded). */
  readonly energyResidual: number
  readonly relativeEnergyResidual: number
}
