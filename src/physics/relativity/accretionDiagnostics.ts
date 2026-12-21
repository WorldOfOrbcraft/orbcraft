// Barrel export for the 10 long-run GRMHD accretion & jet-formation diagnostics on KerrFluid3D.
//
// Numbered capabilities:
//   1. measureMriQualityFactors     — MRI quality factors (Q_θ, Q_φ)
//   2. measureMagnetizationProfile  — Magnetization structure & funnel–sheath–disk regimes (σ_cold, σ_hot)
//   3. measurePlasmaBetaProfile     — Plasma beta & comoving poloidal/toroidal magnetic energy partition
//   4. measureUnboundOutflow        — Unbound outflow & Bernoulli / MHD-μ / geodesic Lorentz diagnostics
//   5. measureAccretionEfficiency   — Accretion-normalized efficiencies (η_EM, η_HD, η_tot, j_in, spin-up s)
//   6. measureAngularShellProfile   — Polar-angle shell decomposition (jet/wind/disk & EM collimation)
//   7. measureAccretionAsymmetries  — Hemispherical (N/S) & Parseval-exact azimuthal Fourier (m-mode) asymmetries
//   8. analyzeSustainedOutflow      — Sustained outflow vs. startup transient classifier (+ captureAccretionTimeSample)
//   9. measureMadState              — MAD flux saturation (φ_BH in HL & Gaussian units, magnetic barrier & BZ benchmark)
//  10. auditAccretionConservation   — Mass, energy, angular-momentum & floor-contamination conservation audit
//                                     (+ captureConservationSnapshot)

export {
  BZ_SPLIT_MONOPOLE_KAPPA,
  MAD_FLUX_THRESHOLD_GAUSSIAN,
  MAD_FLUX_THRESHOLD_HL,
  MRI_TARGET_Q_PHI,
  MRI_TARGET_Q_THETA,
  validateSphericalAccretionGrid,
  weightedQuantile,
} from './accretionDiagnosticsCore'
export type {
  HorizonShellTarget,
  QuantileSummary,
  ResolvedHorizonShell,
  SphericalAccretionDomain,
  WeightedSample,
} from './accretionDiagnosticsCore'

export {
  measureMagnetizationProfile,
  measureMriQualityFactors,
  measurePlasmaBetaProfile,
  measureUnboundOutflow,
} from './accretionDiagnosticsLocal'
export type {
  MagnetizationOptions,
  MagnetizationRadialShellSummary,
  MagnetizationRegimeSummary,
  MagnetizationReport,
  MagnetizationStats,
  MriQualityOptions,
  MriQualityReport,
  MriRadialShellSummary,
  PlasmaBetaOptions,
  PlasmaBetaRadialShellSummary,
  PlasmaBetaReport,
  UnboundCriterionSummary,
  UnboundExtractionShellSummary,
  UnboundOutflowOptions,
  UnboundOutflowReport,
} from './accretionDiagnosticsLocal'

export {
  measureAccretionAsymmetries,
  measureAccretionEfficiency,
  measureAngularShellProfile,
} from './accretionDiagnosticsShells'
export type {
  AccretionAsymmetryOptions,
  AccretionAsymmetryReport,
  AccretionEfficiencyOptions,
  AccretionEfficiencyReport,
  AngularBinSummary,
  AngularShellProfileOptions,
  AngularShellProfileReport,
  AngularShellSummary,
  AngularZoneSummary,
  AzimuthalModeEntry,
  AzimuthalSpectrumSummary,
  HemisphericalBalance,
  HorizonFluxSummary,
} from './accretionDiagnosticsShells'

export {
  analyzeSustainedOutflow,
  auditAccretionConservation,
  captureAccretionTimeSample,
  captureConservationSnapshot,
  measureMadState,
} from './accretionDiagnosticsTemporal'
export type {
  AccretionConservationAuditReport,
  AccretionConservationSnapshot,
  AccretionTimeSample,
  CaptureAccretionTimeSampleOptions,
  ConservationAuditOptions,
  IntervalConservationAudit,
  MadRegime,
  MadStateOptions,
  MadStateReport,
  OutflowPersistenceClassification,
  SustainedOutflowOptions,
  SustainedOutflowReport,
} from './accretionDiagnosticsTemporal'
