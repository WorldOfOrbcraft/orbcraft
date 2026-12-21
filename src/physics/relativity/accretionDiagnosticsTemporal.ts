// Temporal, MAD and conservation-audit GRMHD accretion diagnostics (Capabilities 8–10):
//   8. Sustained outflow vs. startup transient classifier (time-series stationarity, duty cycles & causal propagation)
//   9. MAD magnetic flux saturation & horizon arrest (φ_BH in HL & Gaussian units, magnetic barrier & BZ benchmark)
//  10. Mass, energy, angular-momentum & floor-contamination conservation audit

import {KerrFluidError, packFlux3D} from './kerrFluidPhysics'
import type {KerrFluid3D} from './kerrFluidSolver'
import {
  BZ_SPLIT_MONOPOLE_KAPPA,
  createDiagnosticScratch,
  evaluateCellPhysics,
  MAD_FLUX_THRESHOLD_GAUSSIAN,
  polarOverlapWeight,
  resolveHorizonRadialCell,
  validateRadialCell,
  validateSphericalAccretionGrid,
} from './accretionDiagnosticsCore'
import type {HorizonShellTarget} from './accretionDiagnosticsCore'
import {measureAccretionEfficiency} from './accretionDiagnosticsShells'
import {measureUnboundOutflow} from './accretionDiagnosticsLocal'

// ============================================================================
// Capability 9: MAD Magnetic Flux Saturation & Horizon Arrest
// (Defined before Capability 8's live snapshot helper so captureAccretionTimeSample can reuse φ_BH.)
// ============================================================================

export type MadRegime = 'mad' | 'intermediate' | 'sane' | 'no-accretion'

export interface MadStateOptions extends HorizonShellTarget {
  /** Optional time-averaged reference accretion rate ⟨Ṁ_H⟩ (> 0) to smooth instantaneous Ṁ fluctuations. */
  referenceAccretionRate?: number
  /** Gaussian dimensionless MAD threshold φ_MAD (Tchekhovskoy et al. 2011). Default 50. */
  madThresholdGaussian?: number
  /** Lower Gaussian threshold separating SANE from intermediate magnetized flow. Default 15. */
  intermediateThresholdGaussian?: number
  /** Equatorial polar half-angle around θ = π/2 for magnetic-barrier pressure balance, in (0, π/2]. Default π/6. */
  equatorialHalfAngle?: number
  /** Geometric Blandford–Znajek reference factor κ (default split monopole 1/(6π)). */
  bzKappa?: number
}

export interface MadStateReport {
  time: number
  mass: number
  spin: number
  horizonRadius: number
  horizonRadialCell: number
  horizonShellRadius: number
  azimuthalCoverage: number
  hasPolarCutout: boolean
  /** One-hemisphere unsigned horizon magnetic flux Φ_BH,HL = ½ ∫ |√γ B^r| dθ dφ (Heaviside–Lorentz code units). */
  oneHemisphereFluxHl: number
  /** Equivalent Gaussian one-hemisphere flux Φ_BH,G = √(4π) Φ_BH,HL. */
  oneHemisphereFluxGaussian: number
  /** Signed net magnetic flux ∫ √γ B^r dθ dφ (≈ 0 for closed loops; non-zero for net monopole). */
  signedNetFluxHl: number
  /** Dimensionless monopole leakage |Φ_net| / (2 Φ_BH,HL) ∈ [0, 1] (0 when flux is zero). */
  monopoleLeakage: number
  /** Net horizon rest-mass accretion rate used in φ_BH (instantaneous or caller-supplied time average). */
  referenceAccretionRate: number
  /** Dimensionless horizon flux φ_BH,HL = Φ_BH,HL / √(Ṁ M²) over the simulated angular domain (NaN if Ṁ ≤ 0). */
  phiBhHl: number
  /** Gaussian dimensionless horizon flux φ_BH,G = √(4π) φ_BH,HL over the simulated angular domain (NaN if Ṁ ≤ 0). */
  phiBhGaussian: number
  /** Azimuthal-wedge-adjusted Gaussian φ_BH,G / √(Δφ / 2π) assuming azimuthal periodicity (equals phiBhGaussian when Δφ = 2π). */
  fullAzimuthPhiBhGaussian: number
  madThresholdGaussian: number
  madThresholdHl: number
  /** Ratio phiBhGaussian / madThresholdGaussian (NaN if Ṁ ≤ 0). */
  madFraction: number
  regime: MadRegime
  /** Equatorial horizon-shell ratio ∫ p_mag dA / ∫ (p_gas + p_mag + p_ram) dA ∈ [0, 1]. */
  equatorialMagneticBarrierRatio: number
  /** Ratio max_k(|Φ_k|) / mean_k(|Φ_k|) across azimuthal sectors on the horizon shell (≥ 1; spikes during flux eruptions). */
  azimuthalFluxContrast: number
  /** Force-free Blandford–Znajek reference power κ Ω_H² Φ_BH,HL² f(ω_H) in HL code units (optimal ν_F = 1/2). */
  bzReferencePowerHl: number
  /** Measured horizon-shell outward electromagnetic Poynting power. */
  horizonEmPower: number
  /** Ratio horizonEmPower / bzReferencePowerHl (NaN when bzReferencePowerHl === 0). */
  emToBzPowerRatio: number
}

/**
 * Capability 9: Measure Magnetically Arrested Disk (MAD) saturation diagnostics on the horizon shell:
 * dimensionless magnetic flux φ_BH in both Heaviside–Lorentz and Gaussian (TNM11) units, monopole leakage,
 * equatorial magnetic-to-total pressure barrier ratio, azimuthal flux-eruption contrast and BZ reference power.
 */
export function measureMadState(
  solver: KerrFluid3D,
  options: MadStateOptions,
): MadStateReport {
  const domain = validateSphericalAccretionGrid(solver)
  const resolved = resolveHorizonRadialCell(solver, options)
  const madThresholdGaussian = options.madThresholdGaussian ?? MAD_FLUX_THRESHOLD_GAUSSIAN
  const intermediateThresholdGaussian = options.intermediateThresholdGaussian ?? 15
  const equatorialHalfAngle = options.equatorialHalfAngle ?? Math.PI / 6
  const bzKappa = options.bzKappa ?? BZ_SPLIT_MONOPOLE_KAPPA

  if (!(Number.isFinite(madThresholdGaussian) && madThresholdGaussian > 0)) {
    throw new KerrFluidError('invalid-input', 'madThresholdGaussian must be finite and > 0', {madThresholdGaussian})
  }
  if (!(Number.isFinite(intermediateThresholdGaussian) && intermediateThresholdGaussian > 0 && intermediateThresholdGaussian < madThresholdGaussian)) {
    throw new KerrFluidError('invalid-input', 'Require 0 < intermediateThresholdGaussian < madThresholdGaussian', {
      intermediateThresholdGaussian, madThresholdGaussian,
    })
  }
  if (!(Number.isFinite(equatorialHalfAngle) && equatorialHalfAngle > 0 && equatorialHalfAngle <= Math.PI / 2)) {
    throw new KerrFluidError('invalid-input', 'equatorialHalfAngle must lie in (0, π/2]', {equatorialHalfAngle})
  }
  if (!(Number.isFinite(bzKappa) && bzKappa > 0)) {
    throw new KerrFluidError('invalid-input', 'bzKappa must be finite and > 0', {bzKappa})
  }
  if (options.referenceAccretionRate !== undefined && !(Number.isFinite(options.referenceAccretionRate) && options.referenceAccretionRate > 0)) {
    throw new KerrFluidError('invalid-input', 'referenceAccretionRate must be finite and > 0', {
      referenceAccretionRate: options.referenceAccretionRate,
    })
  }

  const [, nTheta, nPhi] = solver.cells
  const [, dTheta] = solver.dx
  const {work, chol, cell} = createDiagnosticScratch()
  const eqLo = Math.PI / 2 - equatorialHalfAngle
  const eqHi = Math.PI / 2 + equatorialHalfAngle

  let unsignedSum = 0
  let signedSum = 0
  let massNetInflow = 0
  let horizonEmPower = 0
  let eqPMag = 0
  let eqPTotal = 0
  const sectorUnsignedFlux = new Float64Array(nPhi)

  for (let j = 0; j < nTheta; j++) {
    const [, theta] = solver.coordinatesAt(resolved.radialCell, j, 0)
    const wEq = polarOverlapWeight(theta, dTheta, eqLo, eqHi)
    for (let k = 0; k < nPhi; k++) {
      const p = solver.primitive(resolved.radialCell, j, k)
      const g = solver.metricAt(resolved.radialCell, j, k)
      evaluateCellPhysics(p, g, solver, work, chol, 0, cell)

      const sb = cell.magneticAreaWeight * p.b1
      const ub = Math.abs(sb)
      signedSum += sb
      unsignedSum += ub
      sectorUnsignedFlux[k]! += ub

      const w = cell.shellWeight
      massNetInflow -= w * cell.rho * cell.uR
      horizonEmPower -= w * cell.tRtEm

      if (wEq > 0) {
        const pMag = 0.5 * cell.b2
        const pRam = cell.rho * cell.W * cell.W * cell.vEul1 * cell.vEul1
        const areaEq = w * wEq
        eqPMag += areaEq * pMag
        eqPTotal += areaEq * (cell.p + pMag + pRam)
      }
    }
  }

  const oneHemisphereFluxHl = 0.5 * unsignedSum
  const sqrt4Pi = Math.sqrt(4 * Math.PI)
  const oneHemisphereFluxGaussian = sqrt4Pi * oneHemisphereFluxHl
  const monopoleLeakage = unsignedSum > 0 ? Math.min(1, Math.abs(signedSum) / unsignedSum) : 0

  const refMdot = options.referenceAccretionRate ?? massNetInflow
  const hasAccretion = Number.isFinite(refMdot) && refMdot > 0
  const denom = hasAccretion ? Math.sqrt(refMdot * options.mass * options.mass) : NaN
  const phiBhHl = hasAccretion ? oneHemisphereFluxHl / denom : NaN
  const phiBhGaussian = hasAccretion ? sqrt4Pi * phiBhHl : NaN
  const fullAzimuthPhiBhGaussian = hasAccretion ? phiBhGaussian / Math.sqrt(domain.azimuthalCoverage) : NaN
  const madThresholdHl = madThresholdGaussian / sqrt4Pi
  const madFraction = hasAccretion ? phiBhGaussian / madThresholdGaussian : NaN

  let regime: MadRegime
  if (!hasAccretion) regime = 'no-accretion'
  else if (phiBhGaussian >= 0.8 * madThresholdGaussian) regime = 'mad'
  else if (phiBhGaussian >= intermediateThresholdGaussian) regime = 'intermediate'
  else regime = 'sane'

  let sectorMean = 0, sectorMax = 0
  for (let k = 0; k < nPhi; k++) {
    const v = sectorUnsignedFlux[k]!
    sectorMean += v
    if (v > sectorMax) sectorMax = v
  }
  sectorMean /= nPhi
  const azimuthalFluxContrast = sectorMean > 0 ? sectorMax / sectorMean : 1

  // Force-free Blandford–Znajek reference power in HL code units:
  // Ω_H = a / (2 M r_+) = χ / (2 r_+), ω_H = Ω_H M, f(ω_H) = 1 + 1.38 ω_H² − 9.2 ω_H⁴ (Tchekhovskoy et al. 2010).
  const omegaH = options.spin / (2 * resolved.horizonRadius)
  const wH = omegaH * options.mass
  const fSpin = 1 + 1.38 * wH * wH - 9.2 * wH * wH * wH * wH
  const bzReferencePowerHl = bzKappa * omegaH * omegaH * oneHemisphereFluxHl * oneHemisphereFluxHl * fSpin
  const emToBzPowerRatio = bzReferencePowerHl > 0 ? horizonEmPower / bzReferencePowerHl : NaN

  return {
    time: solver.time,
    mass: options.mass,
    spin: options.spin,
    horizonRadius: resolved.horizonRadius,
    horizonRadialCell: resolved.radialCell,
    horizonShellRadius: resolved.radius,
    azimuthalCoverage: domain.azimuthalCoverage,
    hasPolarCutout: domain.hasPolarCutout,
    oneHemisphereFluxHl,
    oneHemisphereFluxGaussian,
    signedNetFluxHl: signedSum,
    monopoleLeakage,
    referenceAccretionRate: refMdot,
    phiBhHl,
    phiBhGaussian,
    fullAzimuthPhiBhGaussian,
    madThresholdGaussian,
    madThresholdHl,
    madFraction,
    regime,
    equatorialMagneticBarrierRatio: eqPTotal > 0 ? eqPMag / eqPTotal : 0,
    azimuthalFluxContrast,
    bzReferencePowerHl,
    horizonEmPower,
    emToBzPowerRatio,
  }
}

// ============================================================================
// Capability 8: Sustained Outflow vs. Startup Transient Classifier
// ============================================================================

export type OutflowPersistenceClassification =
  | 'sustained'
  | 'transient-decaying'
  | 'intermittent'
  | 'no-outflow'
  | 'insufficient-duration'

export interface AccretionTimeSample {
  time: number
  step?: number
  horizonShellRadius?: number
  outerShellRadius?: number
  horizonMassInflow: number
  horizonNetAccretionRate: number
  horizonEmPower: number
  horizonNetPower: number
  outerPolarEmPower: number
  outerPolarNetPower: number
  outerPolarUnboundMassOutflow: number
  horizonPhiBhGaussian?: number
}

export interface CaptureAccretionTimeSampleOptions extends HorizonShellTarget {
  outerRadialCell?: number
  polarHalfAngle?: number
  excludeNearFloor?: boolean
  floorExclusionFactor?: number
}

export interface SustainedOutflowOptions {
  /** Explicit end of startup burn-in window. If omitted, uses `startTime + transientFraction * totalDuration`. */
  transientEndTime?: number
  /** Fraction of total run duration excluded as startup transient when `transientEndTime` is omitted. Default 0.3. */
  transientFraction?: number
  /** Minimum number of samples required at or after `transientEndTime`. Default 4. */
  minPostTransientSamples?: number
  /** Minimum required post-transient duration in code time units (M). Default 0. */
  minSustainedDuration?: number
  /** Require total run duration ≥ causal light-crossing time |r_out − r_in| when shell radii are provided. Default true. */
  requireCausalCrossingTime?: boolean
  /** Minimum time-weighted post-transient duty cycle for positive EM and net power. Default 0.75. */
  minDutyCycle?: number
  /** Minimum ratio of late-half mean EM power to early-half post-transient mean EM power. Default 0.25. */
  minLateToEarlyRatio?: number
  /** Minimum ratio of late-half mean EM power to overall peak EM power (flags decaying initial spikes). Default 0.15. */
  minLateToPeakRatio?: number
  /** Minimum ratio of late outer polar EM power to late horizon EM power when horizon EM power > threshold. Default 0.05. */
  minRadialPropagationRatio?: number
  /** Power threshold above which outflow is considered active. Default 0. */
  positivePowerThreshold?: number
}

export interface SustainedOutflowReport {
  classification: OutflowPersistenceClassification
  sampleCount: number
  postTransientSampleCount: number
  startTime: number
  endTime: number
  transientEndTime: number
  totalDuration: number
  postTransientDuration: number
  /** Causal light-crossing time |r_out − r_in| (G = c = 1) between inner and outer shells (0 if radii unavailable). */
  causalCrossingTime: number
  exceedsCausalCrossingTime: boolean
  /** Time-weighted post-transient fraction with outerPolarEmPower > positivePowerThreshold. */
  dutyCycleEm: number
  /** Time-weighted post-transient fraction with outerPolarNetPower > positivePowerThreshold. */
  dutyCycleNetPower: number
  /** Time-weighted post-transient fraction with outerPolarUnboundMassOutflow > 0. */
  dutyCycleUnbound: number
  earlyMeanEmPower: number
  lateMeanEmPower: number
  lateToEarlyRatio: number
  peakEmPower: number
  peakTime: number
  lateToPeakRatio: number
  emPowerMean: number
  emPowerStd: number
  emPowerCv: number
  /** Ordinary least-squares linear trend slope d(outerPolarEmPower)/dt over post-transient samples. */
  emPowerTrendSlope: number
  lateHorizonEmPower: number
  radialPropagationRatio: number
  reasons: string[]
}

/** Capture one live time-series sample from `KerrFluid3D` for `analyzeSustainedOutflow`. */
export function captureAccretionTimeSample(
  solver: KerrFluid3D,
  options: CaptureAccretionTimeSampleOptions,
): AccretionTimeSample {
  const outerRadialCell = validateRadialCell(solver, options.outerRadialCell ?? solver.cells[0] - 1, 'outerRadialCell')
  const polarHalfAngle = options.polarHalfAngle ?? Math.PI / 4
  const eff = measureAccretionEfficiency(solver, {
    mass: options.mass,
    spin: options.spin,
    horizonRadialCell: options.horizonRadialCell,
    outerRadialCell,
    polarHalfAngle,
  })
  const mad = measureMadState(solver, {
    mass: options.mass,
    spin: options.spin,
    horizonRadialCell: options.horizonRadialCell,
  })
  const unbound = measureUnboundOutflow(solver, {
    extractionRadialCell: outerRadialCell,
    polarHalfAngle,
    excludeNearFloor: options.excludeNearFloor ?? true,
    floorExclusionFactor: options.floorExclusionFactor ?? 2,
  })
  return {
    time: solver.time,
    step: solver.steps,
    horizonShellRadius: eff.horizonShellRadius,
    outerShellRadius: eff.outerShell.radius,
    horizonMassInflow: eff.horizon.massInflow,
    horizonNetAccretionRate: eff.horizon.netAccretionRate,
    horizonEmPower: eff.horizon.electromagneticPower,
    horizonNetPower: eff.horizon.netPowerWithoutRestMass,
    outerPolarEmPower: eff.outerShell.polarEmPower,
    outerPolarNetPower: eff.outerShell.polarNetPowerWithoutRestMass,
    outerPolarUnboundMassOutflow: unbound.extractionShell.unboundMhdMassOutflow,
    horizonPhiBhGaussian: mad.phiBhGaussian,
  }
}

function trapezoidalMean(ts: readonly number[], xs: readonly number[]): number {
  const n = ts.length
  if (n === 0) return NaN
  if (n === 1) return xs[0]!
  const span = ts[n - 1]! - ts[0]!
  if (!(span > 0)) return xs.reduce((a, b) => a + b, 0) / n
  let integral = 0
  for (let i = 0; i < n - 1; i++) {
    integral += 0.5 * (xs[i]! + xs[i + 1]!) * (ts[i + 1]! - ts[i]!)
  }
  return integral / span
}

function trapezoidalDutyCycle(ts: readonly number[], xs: readonly number[], threshold: number): number {
  const n = ts.length
  if (n === 0) return 0
  if (n === 1) return xs[0]! > threshold ? 1 : 0
  const span = ts[n - 1]! - ts[0]!
  if (!(span > 0)) {
    let active = 0
    for (let i = 0; i < n; i++) if (xs[i]! > threshold) active++
    return active / n
  }
  let activeTime = 0
  for (let i = 0; i < n - 1; i++) {
    const dt = ts[i + 1]! - ts[i]!
    const a = xs[i]! > threshold
    const b = xs[i + 1]! > threshold
    if (a && b) activeTime += dt
    else if (a || b) activeTime += 0.5 * dt
  }
  return activeTime / span
}

/**
 * Capability 8: Separate sustained relativistic outflow from initial numerical or magnetic-relaxation transients
 * using burn-in exclusion, causal light-crossing checks, trapezoidal duty cycles, early-vs-late stationarity,
 * peak decay ratio and horizon-to-outer-shell radial EM propagation.
 */
export function analyzeSustainedOutflow(
  samples: readonly AccretionTimeSample[],
  options: SustainedOutflowOptions = {},
): SustainedOutflowReport {
  if (samples.length === 0) {
    throw new KerrFluidError('invalid-input', 'analyzeSustainedOutflow requires at least one time sample')
  }
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!
    if (!Number.isFinite(s.time) || !Number.isFinite(s.outerPolarEmPower) || !Number.isFinite(s.outerPolarNetPower)
      || !Number.isFinite(s.horizonEmPower) || !Number.isFinite(s.outerPolarUnboundMassOutflow)) {
      throw new KerrFluidError('invalid-input', `Time sample ${i} contains non-finite values`, {index: i})
    }
    if (i > 0 && s.time <= samples[i - 1]!.time) {
      throw new KerrFluidError('invalid-input', 'Time samples must be strictly increasing in time', {
        index: i, prevTime: samples[i - 1]!.time, time: s.time,
      })
    }
  }

  const transientFraction = options.transientFraction ?? 0.3
  const minPostTransientSamples = options.minPostTransientSamples ?? 4
  const minSustainedDuration = options.minSustainedDuration ?? 0
  const requireCausalCrossingTime = options.requireCausalCrossingTime ?? true
  const minDutyCycle = options.minDutyCycle ?? 0.75
  const minLateToEarlyRatio = options.minLateToEarlyRatio ?? 0.25
  const minLateToPeakRatio = options.minLateToPeakRatio ?? 0.15
  const minRadialPropagationRatio = options.minRadialPropagationRatio ?? 0.05
  const threshold = options.positivePowerThreshold ?? 0

  if (!(Number.isFinite(transientFraction) && transientFraction >= 0 && transientFraction < 1)) {
    throw new KerrFluidError('invalid-input', 'transientFraction must lie in [0, 1)', {transientFraction})
  }
  if (!Number.isInteger(minPostTransientSamples) || minPostTransientSamples < 2) {
    throw new KerrFluidError('invalid-input', 'minPostTransientSamples must be an integer ≥ 2', {minPostTransientSamples})
  }
  if (!(Number.isFinite(minDutyCycle) && minDutyCycle > 0 && minDutyCycle <= 1)) {
    throw new KerrFluidError('invalid-input', 'minDutyCycle must lie in (0, 1]', {minDutyCycle})
  }

  const startTime = samples[0]!.time
  const endTime = samples[samples.length - 1]!.time
  const totalDuration = endTime - startTime
  const transientEndTime = options.transientEndTime ?? (startTime + transientFraction * totalDuration)
  if (!Number.isFinite(transientEndTime)) {
    throw new KerrFluidError('invalid-input', 'transientEndTime must be finite')
  }

  let peakEmPower = -Infinity
  let peakTime = startTime
  let causalCrossingTime = 0
  for (const s of samples) {
    if (s.outerPolarEmPower > peakEmPower) {
      peakEmPower = s.outerPolarEmPower
      peakTime = s.time
    }
    if (s.horizonShellRadius !== undefined && s.outerShellRadius !== undefined
      && Number.isFinite(s.horizonShellRadius) && Number.isFinite(s.outerShellRadius)) {
      causalCrossingTime = Math.max(causalCrossingTime, Math.abs(s.outerShellRadius - s.horizonShellRadius))
    }
  }

  const post = samples.filter(s => s.time >= transientEndTime - 1e-12)
  const postTransientDuration = post.length >= 2 ? post[post.length - 1]!.time - post[0]!.time : 0
  const exceedsCausalCrossingTime = causalCrossingTime <= 0 || totalDuration >= causalCrossingTime

  const ts = post.map(s => s.time)
  const emVals = post.map(s => s.outerPolarEmPower)
  const netVals = post.map(s => s.outerPolarNetPower)
  const unbVals = post.map(s => s.outerPolarUnboundMassOutflow)
  const hEmVals = post.map(s => s.horizonEmPower)

  const dutyCycleEm = trapezoidalDutyCycle(ts, emVals, threshold)
  const dutyCycleNetPower = trapezoidalDutyCycle(ts, netVals, threshold)
  const dutyCycleUnbound = trapezoidalDutyCycle(ts, unbVals, 0)

  const emPowerMean = trapezoidalMean(ts, emVals)
  const emPowerVar = post.length >= 2
    ? trapezoidalMean(ts, emVals.map(v => (v - emPowerMean) * (v - emPowerMean)))
    : 0
  const emPowerStd = Math.sqrt(Math.max(0, emPowerVar))
  const emPowerCv = Number.isFinite(emPowerMean) && Math.abs(emPowerMean) > 0
    ? emPowerStd / Math.abs(emPowerMean)
    : NaN

  // OLS linear slope over post-transient samples.
  let emPowerTrendSlope = NaN
  if (post.length >= 2) {
    const tBar = ts.reduce((a, b) => a + b, 0) / ts.length
    const yBar = emVals.reduce((a, b) => a + b, 0) / emVals.length
    let sxx = 0, sxy = 0
    for (let i = 0; i < ts.length; i++) {
      const dt = ts[i]! - tBar
      sxx += dt * dt
      sxy += dt * (emVals[i]! - yBar)
    }
    emPowerTrendSlope = sxx > 0 ? sxy / sxx : 0
  }

  // Split post-transient series into early and late halves.
  const midIdx = Math.max(1, Math.floor(post.length / 2))
  const earlyTs = ts.slice(0, midIdx)
  const earlyEm = emVals.slice(0, midIdx)
  const lateTs = ts.slice(midIdx)
  const lateEm = emVals.slice(midIdx)
  const lateHorizonEm = hEmVals.slice(midIdx)

  const earlyMeanEmPower = trapezoidalMean(earlyTs, earlyEm)
  const lateMeanEmPower = trapezoidalMean(lateTs, lateEm)
  const lateHorizonEmPower = trapezoidalMean(lateTs, lateHorizonEm)

  const lateToEarlyRatio = earlyMeanEmPower > threshold
    ? lateMeanEmPower / earlyMeanEmPower
    : NaN
  const lateToPeakRatio = peakEmPower > threshold
    ? lateMeanEmPower / peakEmPower
    : NaN
  const radialPropagationRatio = lateHorizonEmPower > threshold
    ? lateMeanEmPower / lateHorizonEmPower
    : NaN

  const reasons: string[] = []
  let classification: OutflowPersistenceClassification

  if (samples.length < 2 || post.length < minPostTransientSamples || !(postTransientDuration > 0)) {
    classification = 'insufficient-duration'
    reasons.push(`Need at least ${minPostTransientSamples} post-transient samples over positive duration (got ${post.length} over Δt=${postTransientDuration})`)
  } else if (minSustainedDuration > 0 && postTransientDuration < minSustainedDuration) {
    classification = 'insufficient-duration'
    reasons.push(`Post-transient duration ${postTransientDuration} is shorter than minSustainedDuration ${minSustainedDuration}`)
  } else if (requireCausalCrossingTime && !exceedsCausalCrossingTime) {
    classification = 'insufficient-duration'
    reasons.push(`Total duration ${totalDuration} is shorter than causal light-crossing time ${causalCrossingTime} between inner and outer shells`)
  } else if (peakEmPower <= threshold && dutyCycleEm === 0) {
    classification = 'no-outflow'
    reasons.push('Outer polar electromagnetic power never exceeded the active threshold')
  } else if (
    lateMeanEmPower <= threshold
    || (earlyMeanEmPower > threshold && lateToEarlyRatio < minLateToEarlyRatio)
    || (peakEmPower > threshold && lateToPeakRatio < minLateToPeakRatio)
  ) {
    classification = 'transient-decaying'
    if (lateMeanEmPower <= threshold) reasons.push('Late-window outer polar EM power dropped to or below threshold')
    if (earlyMeanEmPower > threshold && lateToEarlyRatio < minLateToEarlyRatio) {
      reasons.push(`Late-to-early EM power ratio ${lateToEarlyRatio.toFixed(3)} < ${minLateToEarlyRatio}`)
    }
    if (peakEmPower > threshold && lateToPeakRatio < minLateToPeakRatio) {
      reasons.push(`Late-to-peak EM power ratio ${lateToPeakRatio.toFixed(3)} < ${minLateToPeakRatio} (initial spike decayed)`)
    }
  } else if (
    dutyCycleEm < minDutyCycle
    || dutyCycleNetPower < minDutyCycle
    || (lateHorizonEmPower > threshold && radialPropagationRatio < minRadialPropagationRatio)
  ) {
    classification = 'intermittent'
    if (dutyCycleEm < minDutyCycle) reasons.push(`EM power duty cycle ${dutyCycleEm.toFixed(3)} < ${minDutyCycle}`)
    if (dutyCycleNetPower < minDutyCycle) reasons.push(`Net power duty cycle ${dutyCycleNetPower.toFixed(3)} < ${minDutyCycle}`)
    if (lateHorizonEmPower > threshold && radialPropagationRatio < minRadialPropagationRatio) {
      reasons.push(`Outer-to-horizon EM propagation ratio ${radialPropagationRatio.toFixed(3)} < ${minRadialPropagationRatio}`)
    }
  } else {
    classification = 'sustained'
    reasons.push('Outer polar EM and net power persisted above threshold across the post-transient window without decaying')
  }

  return {
    classification,
    sampleCount: samples.length,
    postTransientSampleCount: post.length,
    startTime,
    endTime,
    transientEndTime,
    totalDuration,
    postTransientDuration,
    causalCrossingTime,
    exceedsCausalCrossingTime,
    dutyCycleEm,
    dutyCycleNetPower,
    dutyCycleUnbound,
    earlyMeanEmPower,
    lateMeanEmPower,
    lateToEarlyRatio,
    peakEmPower,
    peakTime,
    lateToPeakRatio,
    emPowerMean,
    emPowerStd,
    emPowerCv,
    emPowerTrendSlope,
    lateHorizonEmPower,
    radialPropagationRatio,
    reasons,
  }
}

// ============================================================================
// Capability 10: Mass, Energy, Angular-Momentum & Floor Conservation Audit
// ============================================================================

export interface AccretionConservationSnapshot {
  time: number
  steps: number
  totals: {
    mass: number
    energy: number
    momentum3: number
  }
  radiationTotals: {
    energy: number
    momentum3: number
  }
  floorCells: number
  recoveryFailures: number
  /** Cell-centre midpoint estimate of instantaneous outward boundary rest-mass flux across all 6 faces. */
  boundaryMassOutflowRate: number
  /** Cell-centre midpoint estimate of instantaneous outward boundary Killing energy flux across all 6 faces. */
  boundaryEnergyOutflowRate: number
  /** Cell-centre midpoint estimate of instantaneous outward boundary S_φ flux across all 6 faces. */
  boundaryAngularMomentum3OutflowRate: number
}

export interface ConservationAuditOptions {
  /** Optional time-ordered snapshots captured via `captureConservationSnapshot` for interval inventory-vs-flux closure. */
  snapshots?: readonly AccretionConservationSnapshot[]
  /** Polar half-angle defining the polar jet funnel for floor-contamination checking. Default π/6. */
  polarHalfAngle?: number
  /** Multiplier on `solver.floors` defining near-floor cells. Default 2. */
  floorProximityFactor?: number
  /** Fail threshold for solver mass/energy conservation residuals from `KerrFluid3D.diagnostics()`. Default 1e-9. */
  maxBudgetResidualThreshold?: number
  /** Fail threshold for dimensionless normalized magnetic divergence max|∇·(√γ B)| / S_rms. Default 1e-10. */
  maxNormalizedDivBThreshold?: number
  /** Warning threshold for near-floor rest-mass fraction. Default 0.05. */
  maxFloorMassFractionWarning?: number
  /** Warning threshold for near-floor volume fraction inside the polar funnel. Default 0.5. */
  maxFunnelFloorVolumeFractionWarning?: number
}

export interface IntervalConservationAudit {
  startTime: number
  endTime: number
  deltaMass: number
  estimatedBoundaryMassOutflow: number
  massClosureMismatch: number
  relativeMassClosureMismatch: number
  deltaEnergy: number
  estimatedBoundaryEnergyOutflow: number
  radiationEnergyInjected: number
  energyClosureMismatch: number
  relativeEnergyClosureMismatch: number
  deltaAngularMomentum3: number
  estimatedBoundaryAngularMomentum3Outflow: number
  radiationAngularMomentum3Injected: number
  angularMomentum3ClosureMismatch: number
  floorCellsAdded: number
  recoveryFailuresAdded: number
}

export interface AccretionConservationAuditReport {
  time: number
  steps: number
  solverResiduals: {
    mass: number
    momentum1: number
    momentum2: number
    momentum3: number
    energy: number
    fluxB1: number
    fluxB2: number
    fluxB3: number
    maxAbsResidual: number
    massAndEnergyPass: boolean
  }
  magneticDivergence: {
    maxAbsDivB: number
    l2DivB: number
    /** RMS over cells of (√γ|B¹|/Δx¹ + √γ|B²|/Δx² + √γ|B³|/Δx³), matching units of ∇·(√γ B). */
    characteristicFieldScale: number
    /** Dimensionless normalized max divergence max|∇·(√γ B)| / characteristicFieldScale. */
    normalizedMaxDivB: number
    pass: boolean
  }
  floorAudit: {
    hasFloors: boolean
    cumulativeFloorCells: number
    cumulativeRecoveryFailures: number
    nearFloorCellCount: number
    nearFloorVolumeFraction: number
    nearFloorMassFraction: number
    nearFloorEnergyFraction: number
    polarFunnelNearFloorVolumeFraction: number
  }
  radiationTotals: {
    energy: number
    momentum1: number
    momentum2: number
    momentum3: number
  }
  intervalAudit?: IntervalConservationAudit
  status: 'pass' | 'warn' | 'fail'
  warnings: string[]
  failures: string[]
}

/** Capture one conservation snapshot (inventory + cell-centre midpoint boundary flux rates) for interval auditing. */
export function captureConservationSnapshot(solver: KerrFluid3D): AccretionConservationSnapshot {
  validateSphericalAccretionGrid(solver)
  const diag = solver.diagnostics()
  const [n1, n2, n3] = solver.cells
  const [dx1, dx2, dx3] = solver.dx
  const area1 = dx2 * dx3
  const area2 = dx1 * dx3
  const area3 = dx1 * dx2
  const {work, chol, cell} = createDiagnosticScratch()
  const flux = new Float64Array(8)

  let bndMass = 0, bndEnergy = 0, bndAng3 = 0

  const addBoundaryCell = (i: number, j: number, k: number, dir: 0 | 1 | 2, sign: -1 | 1, area: number) => {
    const p = solver.primitive(i, j, k)
    const g = solver.metricAt(i, j, k)
    evaluateCellPhysics(p, g, solver, work, chol, 0, cell)
    packFlux3D(work, p, g, dir, flux)
    const w = sign * cell.sqrtGamma * area
    bndMass += w * flux[0]!
    bndAng3 += w * flux[3]!
    bndEnergy += w * flux[4]!
  }

  for (let j = 0; j < n2; j++) {
    for (let k = 0; k < n3; k++) {
      addBoundaryCell(0, j, k, 0, -1, area1)
      addBoundaryCell(n1 - 1, j, k, 0, 1, area1)
    }
  }
  for (let i = 0; i < n1; i++) {
    for (let k = 0; k < n3; k++) {
      addBoundaryCell(i, 0, k, 1, -1, area2)
      addBoundaryCell(i, n2 - 1, k, 1, 1, area2)
    }
  }
  for (let i = 0; i < n1; i++) {
    for (let j = 0; j < n2; j++) {
      addBoundaryCell(i, j, 0, 2, -1, area3)
      addBoundaryCell(i, j, n3 - 1, 2, 1, area3)
    }
  }

  return {
    time: diag.time,
    steps: diag.steps,
    totals: {
      mass: diag.totals.mass,
      energy: diag.totals.energy,
      momentum3: diag.totals.momentum3,
    },
    radiationTotals: {
      energy: diag.radiationTotals.energy,
      momentum3: diag.radiationTotals.momentum3,
    },
    floorCells: diag.floorCells,
    recoveryFailures: diag.recoveryFailures,
    boundaryMassOutflowRate: bndMass,
    boundaryEnergyOutflowRate: bndEnergy,
    boundaryAngularMomentum3OutflowRate: bndAng3,
  }
}

/**
 * Capability 10: Perform a comprehensive conservation & numerical-integrity audit on `KerrFluid3D`:
 * checks exact Riemann-face budget residuals, dimensionless normalized ∇·(√γ B), spatial floor-contamination
 * fractions (globally and inside the polar jet funnel), and optional multi-snapshot mass/energy/L_φ closure.
 */
export function auditAccretionConservation(
  solver: KerrFluid3D,
  options: ConservationAuditOptions = {},
): AccretionConservationAuditReport {
  validateSphericalAccretionGrid(solver)
  const polarHalfAngle = options.polarHalfAngle ?? Math.PI / 6
  const floorProximityFactor = options.floorProximityFactor ?? 2
  const maxBudgetResidualThreshold = options.maxBudgetResidualThreshold ?? 1e-9
  const maxNormalizedDivBThreshold = options.maxNormalizedDivBThreshold ?? 1e-10
  const maxFloorMassFractionWarning = options.maxFloorMassFractionWarning ?? 0.05
  const maxFunnelFloorVolumeFractionWarning = options.maxFunnelFloorVolumeFractionWarning ?? 0.5

  if (!(Number.isFinite(polarHalfAngle) && polarHalfAngle > 0 && polarHalfAngle < Math.PI / 2)) {
    throw new KerrFluidError('invalid-input', 'polarHalfAngle must lie in (0, π/2)', {polarHalfAngle})
  }
  if (!(Number.isFinite(floorProximityFactor) && floorProximityFactor >= 1)) {
    throw new KerrFluidError('invalid-input', 'floorProximityFactor must be finite and ≥ 1', {floorProximityFactor})
  }

  const diag = solver.diagnostics()
  const res = diag.budgetResidual
  const maxAbsResidual = res.reduce((acc, v) => Math.max(acc, Math.abs(v)), 0)
  const massAndEnergyPass =
    Number.isFinite(res[0]!) && Number.isFinite(res[4]!)
    && Math.abs(res[0]!) <= maxBudgetResidualThreshold
    && Math.abs(res[4]!) <= maxBudgetResidualThreshold

  const [n1, n2, n3] = solver.cells
  const [dx1, dx2, dx3] = solver.dx
  const {work, chol, cell} = createDiagnosticScratch()
  const totalCells = n1 * n2 * n3

  let sumScale2 = 0
  let totalVol = 0, totalMass = 0, totalAbsEnergy = 0
  let floorVol = 0, floorMass = 0, floorAbsEnergy = 0, nearFloorCells = 0
  let polarVol = 0, polarFloorVol = 0

  for (let i = 0; i < n1; i++) {
    for (let j = 0; j < n2; j++) {
      const [, theta] = solver.coordinatesAt(i, j, 0)
      const wPolar = polarOverlapWeight(theta, dx2, 0, polarHalfAngle)
        + polarOverlapWeight(theta, dx2, Math.PI - polarHalfAngle, Math.PI)
      for (let k = 0; k < n3; k++) {
        const p = solver.primitive(i, j, k)
        const g = solver.metricAt(i, j, k)
        const q = solver.conserved(i, j, k)
        evaluateCellPhysics(p, g, solver, work, chol, floorProximityFactor, cell)

        const sCell = cell.sqrtGamma * (Math.abs(p.b1) / dx1 + Math.abs(p.b2) / dx2 + Math.abs(p.b3) / dx3)
        sumScale2 += sCell * sCell

        const vol = cell.properVolume
        const mass = cell.rho * cell.W * vol
        const absE = Math.abs(q.e) * vol
        totalVol += vol
        totalMass += mass
        totalAbsEnergy += absE
        polarVol += vol * wPolar

        if (cell.isNearFloor) {
          nearFloorCells++
          floorVol += vol
          floorMass += mass
          floorAbsEnergy += absE
          polarFloorVol += vol * wPolar
        }
      }
    }
  }

  const characteristicFieldScale = Math.sqrt(sumScale2 / totalCells)
  const normalizedMaxDivB = characteristicFieldScale > 0
    ? diag.maxDivergenceB / characteristicFieldScale
    : diag.maxDivergenceB === 0 ? 0 : Infinity
  const divPass = Number.isFinite(normalizedMaxDivB) && normalizedMaxDivB <= maxNormalizedDivBThreshold

  let intervalAudit: IntervalConservationAudit | undefined
  if (options.snapshots && options.snapshots.length >= 2) {
    const snaps = options.snapshots
    for (let i = 1; i < snaps.length; i++) {
      if (!(snaps[i]!.time > snaps[i - 1]!.time)) {
        throw new KerrFluidError('invalid-input', 'Conservation snapshots must be strictly increasing in time', {index: i})
      }
    }
    let estMassOut = 0, estEnergyOut = 0, estAng3Out = 0
    for (let i = 0; i < snaps.length - 1; i++) {
      const a = snaps[i]!, b = snaps[i + 1]!
      const dt = b.time - a.time
      estMassOut += 0.5 * (a.boundaryMassOutflowRate + b.boundaryMassOutflowRate) * dt
      estEnergyOut += 0.5 * (a.boundaryEnergyOutflowRate + b.boundaryEnergyOutflowRate) * dt
      estAng3Out += 0.5 * (a.boundaryAngularMomentum3OutflowRate + b.boundaryAngularMomentum3OutflowRate) * dt
    }
    const first = snaps[0]!, last = snaps[snaps.length - 1]!
    const deltaMass = last.totals.mass - first.totals.mass
    const deltaEnergy = last.totals.energy - first.totals.energy
    const deltaAng3 = last.totals.momentum3 - first.totals.momentum3
    const radEnergy = last.radiationTotals.energy - first.radiationTotals.energy
    const radAng3 = last.radiationTotals.momentum3 - first.radiationTotals.momentum3

    const massMismatch = deltaMass + estMassOut
    const energyMismatch = deltaEnergy + estEnergyOut - radEnergy
    const ang3Mismatch = deltaAng3 + estAng3Out - radAng3
    const massScale = Math.max(Math.abs(first.totals.mass), Math.abs(last.totals.mass), Math.abs(estMassOut), Number.MIN_VALUE)
    const energyScale = Math.max(Math.abs(first.totals.energy), Math.abs(last.totals.energy), Math.abs(estEnergyOut), Math.abs(radEnergy), Number.MIN_VALUE)

    intervalAudit = {
      startTime: first.time,
      endTime: last.time,
      deltaMass,
      estimatedBoundaryMassOutflow: estMassOut,
      massClosureMismatch: massMismatch,
      relativeMassClosureMismatch: Math.abs(massMismatch) / massScale,
      deltaEnergy,
      estimatedBoundaryEnergyOutflow: estEnergyOut,
      radiationEnergyInjected: radEnergy,
      energyClosureMismatch: energyMismatch,
      relativeEnergyClosureMismatch: Math.abs(energyMismatch) / energyScale,
      deltaAngularMomentum3: deltaAng3,
      estimatedBoundaryAngularMomentum3Outflow: estAng3Out,
      radiationAngularMomentum3Injected: radAng3,
      angularMomentum3ClosureMismatch: ang3Mismatch,
      floorCellsAdded: last.floorCells - first.floorCells,
      recoveryFailuresAdded: last.recoveryFailures - first.recoveryFailures,
    }
  }

  const nearFloorVolumeFraction = totalVol > 0 ? floorVol / totalVol : 0
  const nearFloorMassFraction = totalMass > 0 ? floorMass / totalMass : 0
  const nearFloorEnergyFraction = totalAbsEnergy > 0 ? floorAbsEnergy / totalAbsEnergy : 0
  const polarFunnelNearFloorVolumeFraction = polarVol > 0 ? polarFloorVol / polarVol : 0

  const failures: string[] = []
  const warnings: string[] = []
  if (!massAndEnergyPass) {
    failures.push(`Solver mass/energy budget residual exceeded ${maxBudgetResidualThreshold} (mass=${res[0]}, energy=${res[4]})`)
  }
  if (!divPass) {
    failures.push(`Normalized magnetic divergence ${normalizedMaxDivB} exceeded ${maxNormalizedDivBThreshold}`)
  }
  if (diag.recoveryFailures > 0) {
    warnings.push(`Primitive recovery fell back to floors ${diag.recoveryFailures} time(s)`)
  }
  if (nearFloorMassFraction > maxFloorMassFractionWarning) {
    warnings.push(`Near-floor cells contain ${(100 * nearFloorMassFraction).toFixed(1)}% of domain rest mass`)
  }
  if (polarFunnelNearFloorVolumeFraction > maxFunnelFloorVolumeFractionWarning) {
    warnings.push(`Polar funnel is ${(100 * polarFunnelNearFloorVolumeFraction).toFixed(1)}% near configured atmosphere floors`)
  }
  if (solver.divergenceControl === 'none') {
    warnings.push('Solver runs without constrained transport (divergenceControl = "none")')
  }

  const status: 'pass' | 'warn' | 'fail' = failures.length > 0 ? 'fail' : warnings.length > 0 ? 'warn' : 'pass'

  return {
    time: diag.time,
    steps: diag.steps,
    solverResiduals: {
      mass: res[0]!,
      momentum1: res[1]!,
      momentum2: res[2]!,
      momentum3: res[3]!,
      energy: res[4]!,
      fluxB1: res[5]!,
      fluxB2: res[6]!,
      fluxB3: res[7]!,
      maxAbsResidual,
      massAndEnergyPass,
    },
    magneticDivergence: {
      maxAbsDivB: diag.maxDivergenceB,
      l2DivB: diag.l2DivergenceB,
      characteristicFieldScale,
      normalizedMaxDivB,
      pass: divPass,
    },
    floorAudit: {
      hasFloors: solver.floors !== undefined,
      cumulativeFloorCells: diag.floorCells,
      cumulativeRecoveryFailures: diag.recoveryFailures,
      nearFloorCellCount: nearFloorCells,
      nearFloorVolumeFraction,
      nearFloorMassFraction,
      nearFloorEnergyFraction,
      polarFunnelNearFloorVolumeFraction,
    },
    radiationTotals: {...diag.radiationTotals},
    intervalAudit,
    status,
    warnings,
    failures,
  }
}
