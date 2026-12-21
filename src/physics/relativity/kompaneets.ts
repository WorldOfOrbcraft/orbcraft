/**
 * Stiff, boundary-aware, stimulated-scattering, equilibrium, and coupled
 * electron-photon Kompaneets solvers complementing src/physics/relativity/compton.ts.
 */

export {
  ELECTRON_MASS_KG,
  ELECTRON_REST_ENERGY_J,
  RADIATION_CONSTANT_JM3K4,
  THOMSON_CROSS_SECTION_M2 as KOMPANEETS_THOMSON_CROSS_SECTION_M2,
  type KompaneetsGrid,
  type SpectralBoundaryPair,
  type SpectralBoundarySpec,
  type SpectralRepresentation,
} from './kompaneetsTypes'

export {
  // Capability 1: Spectral representation conversion
  convertKompaneetsSpectrum,
  type ConvertKompaneetsSpectrumOptions,
  type ConvertedKompaneetsSpectrum,
  // Capability 2: Conservative spectral moments & brightness diagnostics
  measureKompaneetsMoments,
  type MeasureKompaneetsMomentsOptions,
  type KompaneetsMoments,
  // Capability 3: Bose-Einstein / Planck / Wien equilibria & closed-cell solver
  solveBoseEinsteinEquilibrium,
  type SolveBoseEinsteinEquilibriumOptions,
  type BoseEinsteinEquilibriumResult,
  type EquilibriumDistributionKind,
} from './kompaneetsSpectra'

export {
  // Capability 4: Compton equilibrium temperature T_C solver
  solveComptonTemperature,
  type SolveComptonTemperatureOptions,
  type ComptonTemperatureResult,
  // Capability 5: Conservative spectral boundary conditions
  evaluateSpectralBoundary,
  type EvaluateSpectralBoundaryOptions,
  type SpectralBoundaryEvaluation,
  // Capability 6: Conservative Kompaneets operator & linear/stimulated decomposition
  evaluateKompaneetsTendency,
  type EvaluateKompaneetsTendencyOptions,
  type KompaneetsTendencyResult,
  // Capability 7: Stimulated-scattering dominance & induced heating diagnostics
  analyzeStimulatedScattering,
  type AnalyzeStimulatedScatteringOptions,
  type StimulatedScatteringAnalysis,
} from './kompaneetsOperator'

export {
  // Capability 8: Stiff implicit conservative Kompaneets solver (Backward Euler / TR-BDF2)
  evolveKompaneetsStiff,
  type EvolveKompaneetsStiffOptions,
  type EvolveKompaneetsStiffResult,
  type StiffKompaneetsMethod,
  // Capability 9: Coupled implicit electron-photon energy exchange solver
  evolveKompaneetsCoupled,
  type EvolveKompaneetsCoupledOptions,
  type EvolveKompaneetsCoupledResult,
  // Capability 10: Direct steady-state open/source-escape Comptonization solver
  solveKompaneetsSteadyState,
  type SolveKompaneetsSteadyStateOptions,
  type KompaneetsSteadyStateResult,
} from './kompaneetsSolver'
