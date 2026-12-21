// Relativistic multigroup spectral redistribution: conservative log-frequency finite-volume remap,
// high-order slope-limited reconstruction, relativistic Doppler & M1 angular broadening, gravitational
// lapse & stationary-metric redshift, cosmological FLRW evolution, dual photon-number & energy
// budgeting, finite-window boundary conditions, realizability-preserving M1 moment remap, heterogeneous
// shift chain composition & splitting analysis, and Strang-split continuous drift-relaxation evolution.
//
// See docs/relativity/spectralShift.md for the numbered capability summary, assumptions, and limits.

export * from './spectralShiftTypes'
export {preparePcmEnergyShift} from './spectralShiftPlan'
export {
  APERY_ZETA3,
  PLANCK_MEAN_ENERGY_KT,
  RADIATION_CONSTANT_JM3K4,
  createSpectralGrid,
  estimateWindowTruncation,
  evaluateReconstruction,
  logFrequencyEdges,
  planckPhotonNumberFraction,
  projectPlanckSpectrum,
  reconstructSpectralProfile,
} from './spectralShiftReconstruction'
export {
  computeSpectralBudget,
  computeSpectralMoments,
  remapSpectralSpectrum,
} from './spectralShiftRemap'
export {
  computeCosmologicalShift,
  computeDifferentialLapseShift,
  computeDopplerShift,
  computeLapseShift,
  computeRelativeDopplerShift,
  computeStationaryMetricShift,
  evolveCosmologicalSpectrum,
  remapDopplerSpectrum,
  remapGravitationalShift,
} from './spectralShiftPhysics'
export {
  applyShiftChain,
  composeShiftChain,
  evolveSpectralDrift,
  invertShiftChain,
  remapMultigroupMoments,
} from './spectralShiftMoments'
