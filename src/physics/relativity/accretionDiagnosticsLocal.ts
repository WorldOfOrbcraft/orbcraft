// Local & volumetric GRMHD accretion diagnostics (Capabilities 1–4):
//   1. MRI quality factors (Q_θ, Q_φ)
//   2. Magnetization structure & funnel–sheath–disk regime partition (σ_cold, σ_hot)
//   3. Plasma beta & poloidal/toroidal magnetic energy partition (β, β⁻¹, E_B,pol / E_B,tor)
//   4. Unbound outflow & relativistic Bernoulli / Lorentz diagnostics (−h u_t > 1, μ = −T^r_t/(ρ u^r) > 1)

import {KerrFluidError} from './kerrFluidPhysics'
import type {KerrFluid3D} from './kerrFluidSolver'
import {
  createDiagnosticScratch,
  evaluateCellPhysics,
  MRI_TARGET_Q_PHI,
  MRI_TARGET_Q_THETA,
  polarOverlapWeight,
  validateRadialCell,
  validateRadialRange,
  validateSphericalAccretionGrid,
  weightedQuantile,
  weightedTripletQuantiles,
} from './accretionDiagnosticsCore'
import type {QuantileSummary, WeightedSample} from './accretionDiagnosticsCore'

// ============================================================================
// Capability 1: MRI Quality Factors
// ============================================================================

export interface MriQualityOptions {
  /** Radial interval [rMin, rMax] included in the disk MRI evaluation. Defaults to full domain. */
  radialRange?: readonly [number, number]
  /** Polar half-angle around the equator θ = π/2 selecting the disk body, in (0, π/2]. Default π/3. */
  diskHalfAngle?: number
  /** Explicit minimum rest-mass density for disk-body cells. Overrides `densityFractionOfPeak` when provided. */
  minDensity?: number
  /** Fraction of peak density within the disk window used when `minDensity` is omitted. Default 0.01. */
  densityFractionOfPeak?: number
  /** Minimum |Ω| = |u^φ / u^t| below which cells are counted as `lowOmegaCells` instead of inflating Q. Default 1e-12. */
  minOmega?: number
  /** Resolution target for Q_θ (Hawley, Guan & Krolik 2011). Default 10. */
  targetQTheta?: number
  /** Resolution target for Q_φ (Hawley, Guan & Krolik 2011). Default 20. */
  targetQPhi?: number
  /** Exclude cells within `floorExclusionFactor * floors.density` when floors are set. Default 2. */
  floorExclusionFactor?: number
}

export interface MriRadialShellSummary {
  radialCell: number
  radius: number
  cellCount: number
  diskRestMass: number
  massWeightedQTheta: number
  massWeightedQPhi: number
  massFractionResolvedBoth: number
}

export interface MriQualityReport {
  time: number
  diskCellCount: number
  lowOmegaCells: number
  diskRestMass: number
  diskProperVolume: number
  densityCutoff: number
  massWeightedQTheta: number
  massWeightedQPhi: number
  volumeWeightedQTheta: number
  volumeWeightedQPhi: number
  qThetaQuantiles: QuantileSummary
  qPhiQuantiles: QuantileSummary
  massFractionResolvedTheta: number
  massFractionResolvedPhi: number
  massFractionResolvedBoth: number
  volumeFractionResolvedTheta: number
  volumeFractionResolvedPhi: number
  volumeFractionResolvedBoth: number
  targets: {qTheta: number, qPhi: number}
  /** Necessary resolution heuristic: true when diskCellCount > 0 and mass-weighted means meet both targets. */
  isMriResolved: boolean
  radialProfile: MriRadialShellSummary[]
}

/**
 * Capability 1: Measure relativistic MRI quality factors Q_θ and Q_φ in the accretion disk body.
 * Uses fluid-comoving orthonormal Alfvén speeds v_{A,i} = |b_{co,i}| / √(ρ h + b²),
 * proper cell spacings Δs_i = √(γ_{ii}) Δx^i and coordinate orbital frequency Ω = u^φ / u^t.
 */
export function measureMriQualityFactors(
  solver: KerrFluid3D,
  options: MriQualityOptions = {},
): MriQualityReport {
  const domain = validateSphericalAccretionGrid(solver)
  const [rLo, rHi] = validateRadialRange(options.radialRange, domain)
  const diskHalfAngle = options.diskHalfAngle ?? Math.PI / 3
  const densityFractionOfPeak = options.densityFractionOfPeak ?? 0.01
  const minOmega = options.minOmega ?? 1e-12
  const targetQTheta = options.targetQTheta ?? MRI_TARGET_Q_THETA
  const targetQPhi = options.targetQPhi ?? MRI_TARGET_Q_PHI
  const floorExclusionFactor = options.floorExclusionFactor ?? 2

  if (!(Number.isFinite(diskHalfAngle) && diskHalfAngle > 0 && diskHalfAngle <= Math.PI / 2)) {
    throw new KerrFluidError('invalid-input', 'diskHalfAngle must lie in (0, π/2]', {diskHalfAngle})
  }
  if (options.minDensity !== undefined && !(Number.isFinite(options.minDensity) && options.minDensity >= 0)) {
    throw new KerrFluidError('invalid-input', 'minDensity must be finite and ≥ 0', {minDensity: options.minDensity})
  }
  if (!(Number.isFinite(densityFractionOfPeak) && densityFractionOfPeak >= 0 && densityFractionOfPeak < 1)) {
    throw new KerrFluidError('invalid-input', 'densityFractionOfPeak must lie in [0, 1)', {densityFractionOfPeak})
  }
  if (!(Number.isFinite(minOmega) && minOmega > 0)) {
    throw new KerrFluidError('invalid-input', 'minOmega must be positive and finite', {minOmega})
  }
  if (!(Number.isFinite(targetQTheta) && targetQTheta > 0 && Number.isFinite(targetQPhi) && targetQPhi > 0)) {
    throw new KerrFluidError('invalid-input', 'MRI quality targets must be positive and finite', {targetQTheta, targetQPhi})
  }

  const [nR, nTheta, nPhi] = solver.cells
  const [, dTheta, dPhi] = solver.dx
  const thetaLo = Math.PI / 2 - diskHalfAngle
  const thetaHi = Math.PI / 2 + diskHalfAngle

  let densityCutoff = options.minDensity ?? 0
  if (options.minDensity === undefined) {
    let maxRho = 0
    for (let i = 0; i < nR; i++) {
      const [r] = solver.coordinatesAt(i, 0, 0)
      if (r < rLo || r > rHi) continue
      for (let j = 0; j < nTheta; j++) {
        const [, theta] = solver.coordinatesAt(i, j, 0)
        if (polarOverlapWeight(theta, dTheta, thetaLo, thetaHi) <= 0) continue
        for (let k = 0; k < nPhi; k++) {
          const rho = solver.primitive(i, j, k).rho
          if (rho > maxRho) maxRho = rho
        }
      }
    }
    const floorCut = solver.floors ? floorExclusionFactor * solver.floors.density : 0
    densityCutoff = Math.max(densityFractionOfPeak * maxRho, floorCut)
  }

  const {work, chol, cell} = createDiagnosticScratch()
  const qThetaSamples: WeightedSample[] = []
  const qPhiSamples: WeightedSample[] = []
  const radialProfile: MriRadialShellSummary[] = []

  let diskCellCount = 0
  let lowOmegaCells = 0
  let diskRestMass = 0
  let diskProperVolume = 0
  let sumMassQT = 0, sumMassQP = 0
  let sumVolQT = 0, sumVolQP = 0
  let massResT = 0, massResP = 0, massResBoth = 0
  let volResT = 0, volResP = 0, volResBoth = 0

  for (let i = 0; i < nR; i++) {
    const [r] = solver.coordinatesAt(i, 0, 0)
    if (r < rLo || r > rHi) continue

    let shellCells = 0
    let shellMass = 0
    let shellMassQT = 0
    let shellMassQP = 0
    let shellMassBoth = 0

    for (let j = 0; j < nTheta; j++) {
      const [, theta] = solver.coordinatesAt(i, j, 0)
      const wDisk = polarOverlapWeight(theta, dTheta, thetaLo, thetaHi)
      if (wDisk <= 0) continue

      for (let k = 0; k < nPhi; k++) {
        const p = solver.primitive(i, j, k)
        if (p.rho < densityCutoff) continue
        const g = solver.metricAt(i, j, k)
        evaluateCellPhysics(p, g, solver, work, chol, floorExclusionFactor, cell)
        if (options.minDensity === undefined && cell.isNearFloor) continue

        const absOmega = Math.abs(cell.omega)
        if (!(absOmega > minOmega)) {
          lowOmegaCells++
          continue
        }

        const invDenom = 1 / Math.sqrt(cell.rhoh + cell.b2)
        const vAT = Math.abs(cell.bCo2) * invDenom
        const vAP = Math.abs(cell.bCo3) * invDenom
        const dsTheta = Math.sqrt(g.g22) * dTheta
        const dsPhi = Math.sqrt(g.g33) * dPhi
        const qTheta = (2 * Math.PI * vAT) / (absOmega * dsTheta)
        const qPhi = (2 * Math.PI * vAP) / (absOmega * dsPhi)

        const vol = cell.properVolume * wDisk
        const mass = cell.rho * cell.W * vol

        diskCellCount++
        diskRestMass += mass
        diskProperVolume += vol
        sumMassQT += mass * qTheta
        sumMassQP += mass * qPhi
        sumVolQT += vol * qTheta
        sumVolQP += vol * qPhi

        const okT = qTheta >= targetQTheta
        const okP = qPhi >= targetQPhi
        if (okT) { massResT += mass; volResT += vol }
        if (okP) { massResP += mass; volResP += vol }
        if (okT && okP) { massResBoth += mass; volResBoth += vol; shellMassBoth += mass }

        shellCells++
        shellMass += mass
        shellMassQT += mass * qTheta
        shellMassQP += mass * qPhi

        qThetaSamples.push({value: qTheta, weight: mass})
        qPhiSamples.push({value: qPhi, weight: mass})
      }
    }

    if (shellCells > 0) {
      radialProfile.push({
        radialCell: i,
        radius: r,
        cellCount: shellCells,
        diskRestMass: shellMass,
        massWeightedQTheta: shellMass > 0 ? shellMassQT / shellMass : 0,
        massWeightedQPhi: shellMass > 0 ? shellMassQP / shellMass : 0,
        massFractionResolvedBoth: shellMass > 0 ? shellMassBoth / shellMass : 0,
      })
    }
  }

  const massWeightedQTheta = diskRestMass > 0 ? sumMassQT / diskRestMass : 0
  const massWeightedQPhi = diskRestMass > 0 ? sumMassQP / diskRestMass : 0
  const volumeWeightedQTheta = diskProperVolume > 0 ? sumVolQT / diskProperVolume : 0
  const volumeWeightedQPhi = diskProperVolume > 0 ? sumVolQP / diskProperVolume : 0

  return {
    time: solver.time,
    diskCellCount,
    lowOmegaCells,
    diskRestMass,
    diskProperVolume,
    densityCutoff,
    massWeightedQTheta,
    massWeightedQPhi,
    volumeWeightedQTheta,
    volumeWeightedQPhi,
    qThetaQuantiles: weightedTripletQuantiles(qThetaSamples),
    qPhiQuantiles: weightedTripletQuantiles(qPhiSamples),
    massFractionResolvedTheta: diskRestMass > 0 ? massResT / diskRestMass : 0,
    massFractionResolvedPhi: diskRestMass > 0 ? massResP / diskRestMass : 0,
    massFractionResolvedBoth: diskRestMass > 0 ? massResBoth / diskRestMass : 0,
    volumeFractionResolvedTheta: diskProperVolume > 0 ? volResT / diskProperVolume : 0,
    volumeFractionResolvedPhi: diskProperVolume > 0 ? volResP / diskProperVolume : 0,
    volumeFractionResolvedBoth: diskProperVolume > 0 ? volResBoth / diskProperVolume : 0,
    targets: {qTheta: targetQTheta, qPhi: targetQPhi},
    isMriResolved: diskCellCount > 0 && massWeightedQTheta >= targetQTheta && massWeightedQPhi >= targetQPhi,
    radialProfile,
  }
}

// ============================================================================
// Capability 2: Magnetization Structure & Funnel–Sheath–Disk Regimes
// ============================================================================

export interface MagnetizationOptions {
  /** Threshold on cold magnetization σ_cold = b² / ρ defining the jet funnel. Default 1.0. */
  funnelSigmaThreshold?: number
  /** Lower threshold on σ_cold separating magnetized sheath/corona from disk body. Default 0.1. */
  sheathSigmaThreshold?: number
  /** Polar cone half-angle used for polar-vs-equatorial magnetization contrast, in (0, π/2). Default π/6. */
  polarHalfAngle?: number
  /** Near-floor multiplier applied to `solver.floors` for `floorExcludedMax`. Default 2. */
  floorExclusionFactor?: number
  /** Radial interval [rMin, rMax]. Defaults to full domain. */
  radialRange?: readonly [number, number]
}

export interface MagnetizationStats {
  volumeWeightedMean: number
  massWeightedMean: number
  p50: number
  p90: number
  p99: number
  max: number
  /** Maximum σ excluding cells within `floorExclusionFactor` of configured floors (NaN if all cells are near floor). */
  floorExcludedMax: number
}

export interface MagnetizationRegimeSummary {
  cellCount: number
  volumeFraction: number
  massFraction: number
}

export interface MagnetizationRadialShellSummary {
  radialCell: number
  radius: number
  volumeWeightedSigmaCold: number
  volumeWeightedSigmaHot: number
  maxSigmaCold: number
  floorExcludedMaxSigmaCold: number
  funnelVolumeFraction: number
}

export interface MagnetizationReport {
  time: number
  totalProperVolume: number
  totalRestMass: number
  totalCellCount: number
  floorExcludedCellCount: number
  thresholds: {funnelSigmaCold: number, sheathSigmaCold: number}
  /** Cold magnetization σ_cold = b² / ρ (standard EHT/GRMHD jet-funnel definition). */
  cold: MagnetizationStats
  /** Hot magnetization σ_hot = b² / (ρ h) (matches KerrFluid3D.diagnostics().maxMagnetization). */
  hot: MagnetizationStats
  regimes: {
    funnel: MagnetizationRegimeSummary
    sheath: MagnetizationRegimeSummary
    disk: MagnetizationRegimeSummary
  }
  polarMeanSigmaCold: number
  equatorialMeanSigmaCold: number
  /** Ratio polarMeanSigmaCold / equatorialMeanSigmaCold (Infinity when equatorial mean is 0 and polar > 0, NaN if both 0). */
  polarToEquatorialContrast: number
  radialProfile: MagnetizationRadialShellSummary[]
}

/**
 * Capability 2: Quantify cold (b²/ρ) and hot (b²/(ρh)) magnetization structure,
 * funnel/sheath/disk volumetric regimes, floor-excluded maxima and polar-equatorial contrast.
 */
export function measureMagnetizationProfile(
  solver: KerrFluid3D,
  options: MagnetizationOptions = {},
): MagnetizationReport {
  const domain = validateSphericalAccretionGrid(solver)
  const [rLo, rHi] = validateRadialRange(options.radialRange, domain)
  const funnelTh = options.funnelSigmaThreshold ?? 1.0
  const sheathTh = options.sheathSigmaThreshold ?? 0.1
  const polarHalfAngle = options.polarHalfAngle ?? Math.PI / 6
  const floorExclusionFactor = options.floorExclusionFactor ?? 2

  if (!(Number.isFinite(funnelTh) && Number.isFinite(sheathTh) && sheathTh > 0 && funnelTh > sheathTh)) {
    throw new KerrFluidError('invalid-input', 'Require 0 < sheathSigmaThreshold < funnelSigmaThreshold', {sheathTh, funnelTh})
  }
  if (!(Number.isFinite(polarHalfAngle) && polarHalfAngle > 0 && polarHalfAngle < Math.PI / 2)) {
    throw new KerrFluidError('invalid-input', 'polarHalfAngle must lie in (0, π/2)', {polarHalfAngle})
  }

  const [nR, nTheta, nPhi] = solver.cells
  const [, dTheta] = solver.dx
  const {work, chol, cell} = createDiagnosticScratch()

  const coldSamples: WeightedSample[] = []
  const hotSamples: WeightedSample[] = []
  const radialProfile: MagnetizationRadialShellSummary[] = []

  let totalVol = 0, totalMass = 0, totalCells = 0, floorExcludedCells = 0
  let sumVolCold = 0, sumMassCold = 0, sumVolHot = 0, sumMassHot = 0
  let maxCold = 0, maxHot = 0, maxColdClean = -Infinity, maxHotClean = -Infinity
  let funnelCells = 0, sheathCells = 0, diskCells = 0
  let funnelVol = 0, sheathVol = 0, diskVol = 0
  let funnelMass = 0, sheathMass = 0, diskMass = 0
  let polarVol = 0, polarSigmaVol = 0, eqVol = 0, eqSigmaVol = 0

  for (let i = 0; i < nR; i++) {
    const [r] = solver.coordinatesAt(i, 0, 0)
    if (r < rLo || r > rHi) continue

    let shVol = 0, shCold = 0, shHot = 0, shMaxCold = 0, shMaxColdClean = -Infinity, shFunnelVol = 0
    for (let j = 0; j < nTheta; j++) {
      const [, theta] = solver.coordinatesAt(i, j, 0)
      const wPolar = polarOverlapWeight(theta, dTheta, 0, polarHalfAngle)
        + polarOverlapWeight(theta, dTheta, Math.PI - polarHalfAngle, Math.PI)
      const wEq = Math.max(0, 1 - wPolar)

      for (let k = 0; k < nPhi; k++) {
        const p = solver.primitive(i, j, k)
        const g = solver.metricAt(i, j, k)
        evaluateCellPhysics(p, g, solver, work, chol, floorExclusionFactor, cell)

        const vol = cell.properVolume
        const mass = cell.rho * cell.W * vol
        const sc = cell.sigmaCold
        const sh = cell.sigmaHot

        totalCells++
        totalVol += vol
        totalMass += mass
        sumVolCold += vol * sc
        sumMassCold += mass * sc
        sumVolHot += vol * sh
        sumMassHot += mass * sh
        if (sc > maxCold) maxCold = sc
        if (sh > maxHot) maxHot = sh
        if (!cell.isNearFloor) {
          floorExcludedCells++
          if (sc > maxColdClean) maxColdClean = sc
          if (sh > maxHotClean) maxHotClean = sh
          if (sc > shMaxColdClean) shMaxColdClean = sc
        }

        if (sc >= funnelTh) {
          funnelCells++; funnelVol += vol; funnelMass += mass; shFunnelVol += vol
        } else if (sc >= sheathTh) {
          sheathCells++; sheathVol += vol; sheathMass += mass
        } else {
          diskCells++; diskVol += vol; diskMass += mass
        }

        polarVol += vol * wPolar
        polarSigmaVol += vol * wPolar * sc
        eqVol += vol * wEq
        eqSigmaVol += vol * wEq * sc

        shVol += vol; shCold += vol * sc; shHot += vol * sh
        if (sc > shMaxCold) shMaxCold = sc

        coldSamples.push({value: sc, weight: vol})
        hotSamples.push({value: sh, weight: vol})
      }
    }

    if (shVol > 0) {
      radialProfile.push({
        radialCell: i,
        radius: r,
        volumeWeightedSigmaCold: shCold / shVol,
        volumeWeightedSigmaHot: shHot / shVol,
        maxSigmaCold: shMaxCold,
        floorExcludedMaxSigmaCold: Number.isFinite(shMaxColdClean) ? shMaxColdClean : NaN,
        funnelVolumeFraction: shFunnelVol / shVol,
      })
    }
  }

  const polarMean = polarVol > 0 ? polarSigmaVol / polarVol : NaN
  const eqMean = eqVol > 0 ? eqSigmaVol / eqVol : NaN
  const contrast = !(Number.isFinite(polarMean) && Number.isFinite(eqMean))
    ? NaN
    : eqMean > 0 ? polarMean / eqMean : polarMean > 0 ? Infinity : NaN

  return {
    time: solver.time,
    totalProperVolume: totalVol,
    totalRestMass: totalMass,
    totalCellCount: totalCells,
    floorExcludedCellCount: floorExcludedCells,
    thresholds: {funnelSigmaCold: funnelTh, sheathSigmaCold: sheathTh},
    cold: {
      volumeWeightedMean: totalVol > 0 ? sumVolCold / totalVol : 0,
      massWeightedMean: totalMass > 0 ? sumMassCold / totalMass : 0,
      p50: weightedQuantile(coldSamples, 0.5),
      p90: weightedQuantile(coldSamples, 0.9),
      p99: weightedQuantile(coldSamples, 0.99),
      max: maxCold,
      floorExcludedMax: Number.isFinite(maxColdClean) ? maxColdClean : NaN,
    },
    hot: {
      volumeWeightedMean: totalVol > 0 ? sumVolHot / totalVol : 0,
      massWeightedMean: totalMass > 0 ? sumMassHot / totalMass : 0,
      p50: weightedQuantile(hotSamples, 0.5),
      p90: weightedQuantile(hotSamples, 0.9),
      p99: weightedQuantile(hotSamples, 0.99),
      max: maxHot,
      floorExcludedMax: Number.isFinite(maxHotClean) ? maxHotClean : NaN,
    },
    regimes: {
      funnel: {
        cellCount: funnelCells,
        volumeFraction: totalVol > 0 ? funnelVol / totalVol : 0,
        massFraction: totalMass > 0 ? funnelMass / totalMass : 0,
      },
      sheath: {
        cellCount: sheathCells,
        volumeFraction: totalVol > 0 ? sheathVol / totalVol : 0,
        massFraction: totalMass > 0 ? sheathMass / totalMass : 0,
      },
      disk: {
        cellCount: diskCells,
        volumeFraction: totalVol > 0 ? diskVol / totalVol : 0,
        massFraction: totalMass > 0 ? diskMass / totalMass : 0,
      },
    },
    polarMeanSigmaCold: polarMean,
    equatorialMeanSigmaCold: eqMean,
    polarToEquatorialContrast: contrast,
    radialProfile,
  }
}

// ============================================================================
// Capability 3: Plasma Beta & Thermal–Magnetic Energy Partition
// ============================================================================

export interface PlasmaBetaOptions {
  /** Polar cone half-angle separating polar funnel from disk/equatorial band, in (0, π/2). Default π/6. */
  polarHalfAngle?: number
  /** Radial interval [rMin, rMax]. Defaults to full domain. */
  radialRange?: readonly [number, number]
}

export interface PlasmaBetaRadialShellSummary {
  radialCell: number
  radius: number
  integratedBeta: number
  integratedBetaInverse: number
  toroidalFraction: number
  magneticallyDominatedVolumeFraction: number
}

export interface PlasmaBetaReport {
  time: number
  totalThermalPressureIntegral: number
  totalMagneticPressureIntegral: number
  /** Volume-integrated thermal-to-magnetic pressure ratio ∫p√γd³x / ∫(b²/2)√γd³x (Infinity when unmagnetized). */
  integratedBeta: number
  /** Volume-integrated magnetic-to-thermal pressure ratio ∫(b²/2)√γd³x / ∫p√γd³x. */
  integratedBetaInverse: number
  massWeightedBetaInverse: number
  /** Harmonic mean of β weighted by rest mass: 1 / ⟨β⁻¹⟩_ρ. */
  massWeightedHarmonicBeta: number
  magnetizedCellCount: number
  magnetizedVolumeFraction: number
  /** Proper-volume-weighted quantiles of β over magnetized cells (b² > 0). */
  betaQuantiles: QuantileSummary
  magneticallyDominatedVolumeFraction: number
  magneticallyDominatedMassFraction: number
  diskIntegratedBeta: number
  polarIntegratedBeta: number
  /** Comoving magnetic energy decomposition ∫ (b_co,i² / 2) √γ d³x; poloidal + toroidal = total identically. */
  magneticEnergy: {
    total: number
    poloidal: number
    toroidal: number
    radialComponent: number
    polarComponent: number
    toroidalFraction: number
  }
  radialProfile: PlasmaBetaRadialShellSummary[]
}

/**
 * Capability 3: Quantify plasma β = 2p/b², inverse β⁻¹, magnetic dominance fractions,
 * polar-vs-disk thermal/magnetic pressure balance, and exact comoving poloidal-vs-toroidal magnetic energy partition.
 */
export function measurePlasmaBetaProfile(
  solver: KerrFluid3D,
  options: PlasmaBetaOptions = {},
): PlasmaBetaReport {
  const domain = validateSphericalAccretionGrid(solver)
  const [rLo, rHi] = validateRadialRange(options.radialRange, domain)
  const polarHalfAngle = options.polarHalfAngle ?? Math.PI / 6
  if (!(Number.isFinite(polarHalfAngle) && polarHalfAngle > 0 && polarHalfAngle < Math.PI / 2)) {
    throw new KerrFluidError('invalid-input', 'polarHalfAngle must lie in (0, π/2)', {polarHalfAngle})
  }

  const [nR, nTheta, nPhi] = solver.cells
  const [, dTheta] = solver.dx
  const {work, chol, cell} = createDiagnosticScratch()

  const betaSamples: WeightedSample[] = []
  const radialProfile: PlasmaBetaRadialShellSummary[] = []

  let totalVol = 0, totalMass = 0
  let pInt = 0, pMagInt = 0
  let diskPInt = 0, diskPMagInt = 0, polarPInt = 0, polarPMagInt = 0
  let massBetaInvSum = 0
  let magCells = 0, magVol = 0
  let magDomVol = 0, magDomMass = 0
  let eRad = 0, ePolTheta = 0, eTor = 0

  for (let i = 0; i < nR; i++) {
    const [r] = solver.coordinatesAt(i, 0, 0)
    if (r < rLo || r > rHi) continue

    let shVol = 0, shP = 0, shPMag = 0, shTor = 0, shMagDomVol = 0
    for (let j = 0; j < nTheta; j++) {
      const [, theta] = solver.coordinatesAt(i, j, 0)
      const wPolar = polarOverlapWeight(theta, dTheta, 0, polarHalfAngle)
        + polarOverlapWeight(theta, dTheta, Math.PI - polarHalfAngle, Math.PI)
      const wDisk = Math.max(0, 1 - wPolar)

      for (let k = 0; k < nPhi; k++) {
        const p = solver.primitive(i, j, k)
        const g = solver.metricAt(i, j, k)
        evaluateCellPhysics(p, g, solver, work, chol, 0, cell)

        const vol = cell.properVolume
        const mass = cell.rho * cell.W * vol
        const pGas = cell.p * vol
        const pMag = 0.5 * cell.b2 * vol
        const e1 = 0.5 * cell.bCo1 * cell.bCo1 * vol
        const e2 = 0.5 * cell.bCo2 * cell.bCo2 * vol
        const e3 = 0.5 * cell.bCo3 * cell.bCo3 * vol

        totalVol += vol
        totalMass += mass
        pInt += pGas
        pMagInt += pMag
        diskPInt += pGas * wDisk
        diskPMagInt += pMag * wDisk
        polarPInt += pGas * wPolar
        polarPMagInt += pMag * wPolar
        massBetaInvSum += mass * cell.betaInv
        eRad += e1
        ePolTheta += e2
        eTor += e3

        if (cell.b2 > 0) {
          magCells++
          magVol += vol
          betaSamples.push({value: cell.beta, weight: vol})
          if (cell.beta < 1) {
            magDomVol += vol
            magDomMass += mass
            shMagDomVol += vol
          }
        }

        shVol += vol
        shP += pGas
        shPMag += pMag
        shTor += e3
      }
    }

    if (shVol > 0) {
      radialProfile.push({
        radialCell: i,
        radius: r,
        integratedBeta: shPMag > 0 ? shP / shPMag : Infinity,
        integratedBetaInverse: shP > 0 ? shPMag / shP : 0,
        toroidalFraction: shPMag > 0 ? shTor / shPMag : 0,
        magneticallyDominatedVolumeFraction: shMagDomVol / shVol,
      })
    }
  }

  const massWeightedBetaInverse = totalMass > 0 ? massBetaInvSum / totalMass : 0
  const ePol = eRad + ePolTheta
  const eTotal = ePol + eTor

  return {
    time: solver.time,
    totalThermalPressureIntegral: pInt,
    totalMagneticPressureIntegral: pMagInt,
    integratedBeta: pMagInt > 0 ? pInt / pMagInt : Infinity,
    integratedBetaInverse: pInt > 0 ? pMagInt / pInt : 0,
    massWeightedBetaInverse,
    massWeightedHarmonicBeta: massWeightedBetaInverse > 0 ? 1 / massWeightedBetaInverse : Infinity,
    magnetizedCellCount: magCells,
    magnetizedVolumeFraction: totalVol > 0 ? magVol / totalVol : 0,
    betaQuantiles: weightedTripletQuantiles(betaSamples),
    magneticallyDominatedVolumeFraction: totalVol > 0 ? magDomVol / totalVol : 0,
    magneticallyDominatedMassFraction: totalMass > 0 ? magDomMass / totalMass : 0,
    diskIntegratedBeta: diskPMagInt > 0 ? diskPInt / diskPMagInt : Infinity,
    polarIntegratedBeta: polarPMagInt > 0 ? polarPInt / polarPMagInt : Infinity,
    magneticEnergy: {
      total: eTotal,
      poloidal: ePol,
      toroidal: eTor,
      radialComponent: eRad,
      polarComponent: ePolTheta,
      toroidalFraction: eTotal > 0 ? eTor / eTotal : 0,
    },
    radialProfile,
  }
}

// ============================================================================
// Capability 4: Unbound Outflow & Relativistic Bernoulli / Lorentz Diagnostics
// ============================================================================

export interface UnboundOutflowOptions {
  /** Radial cell index for shell-level unbound outflow flux extraction. Defaults to outermost interior cell. */
  extractionRadialCell?: number
  /** Optional polar half-angle restricting the extraction shell to both polar caps (0, π/2]. */
  polarHalfAngle?: number
  /** Exclude cells within `floorExclusionFactor` of configured floors from unbound outflow counts. Default true. */
  excludeNearFloor?: boolean
  /** Near-floor multiplier applied to `solver.floors`. Default 2. */
  floorExclusionFactor?: number
  /** Radial interval [rMin, rMax] for volumetric unbound statistics. Defaults to full domain. */
  radialRange?: readonly [number, number]
}

export interface UnboundCriterionSummary {
  cellCount: number
  volumeFraction: number
  massFraction: number
  unboundRestMass: number
  /** Maximum specific excess energy (> 0): −h u_t − 1 (hydro), μ − 1 (MHD), or −u_t − 1 (geodesic). */
  maxExcessEnergy: number
  massWeightedExcessEnergy: number
  maxLorentz: number
  massWeightedLorentz: number
  maxRadialFourVelocity: number
}

export interface UnboundExtractionShellSummary {
  radialCell: number
  radius: number
  massOutflowTotal: number
  unboundHydroMassOutflow: number
  unboundMhdMassOutflow: number
  unboundMhdPower: number
  unboundEmPower: number
  unboundMatterPower: number
  /** Flux-weighted asymptotic Lorentz factor estimate ⟨μ⟩ = ∫(−T^r_t)√(−g)dθdφ / ∫(ρ u^r)√(−g)dθdφ over MHD-unbound outflow (NaN if none). */
  fluxWeightedAsymptoticLorentz: number
}

export interface UnboundOutflowReport {
  time: number
  excludeNearFloor: boolean
  /** Count of cells satisfying MHD unboundness (μ > 1, u^r > 0) that were near configured floors. */
  nearFloorUnboundCells: number
  /** Hydrodynamic Bernoulli unbound outflow: −h u_t > 1 and u^r > 0. */
  hydrodynamic: UnboundCriterionSummary
  /** Total MHD energy-per-baryon unbound outflow: μ = −T^r_t / (ρ u^r) > 1 and u^r > 0. */
  mhd: UnboundCriterionSummary
  /** Geodesic kinetic unbound outflow: −u_t > 1 and u^r > 0. */
  geodesic: UnboundCriterionSummary
  extractionShell: UnboundExtractionShellSummary
}

interface UnboundAccum {
  cells: number
  vol: number
  mass: number
  maxEx: number
  massEx: number
  maxW: number
  massW: number
  maxUR: number
}

function makeUnboundAccum(): UnboundAccum {
  return {cells: 0, vol: 0, mass: 0, maxEx: 0, massEx: 0, maxW: 0, massW: 0, maxUR: 0}
}

function pushUnbound(a: UnboundAccum, vol: number, mass: number, excess: number, W: number, uR: number): void {
  a.cells++
  a.vol += vol
  a.mass += mass
  if (excess > a.maxEx) a.maxEx = excess
  a.massEx += mass * excess
  if (W > a.maxW) a.maxW = W
  a.massW += mass * W
  if (uR > a.maxUR) a.maxUR = uR
}

function finalizeUnbound(a: UnboundAccum, totalVol: number, totalMass: number): UnboundCriterionSummary {
  return {
    cellCount: a.cells,
    volumeFraction: totalVol > 0 ? a.vol / totalVol : 0,
    massFraction: totalMass > 0 ? a.mass / totalMass : 0,
    unboundRestMass: a.mass,
    maxExcessEnergy: a.cells > 0 ? a.maxEx : 0,
    massWeightedExcessEnergy: a.mass > 0 ? a.massEx / a.mass : 0,
    maxLorentz: a.cells > 0 ? a.maxW : 0,
    massWeightedLorentz: a.mass > 0 ? a.massW / a.mass : 0,
    maxRadialFourVelocity: a.cells > 0 ? a.maxUR : 0,
  }
}

/**
 * Capability 4: Identify gravitationally unbound outflowing plasma (u^r > 0) under hydrodynamic Bernoulli
 * (−h u_t > 1), MHD energy-per-baryon (μ = −T^r_t/(ρ u^r) > 1), and geodesic (−u_t > 1) criteria,
 * with explicit floor-cell separation and outer-shell asymptotic Lorentz factor diagnostics.
 */
export function measureUnboundOutflow(
  solver: KerrFluid3D,
  options: UnboundOutflowOptions = {},
): UnboundOutflowReport {
  const domain = validateSphericalAccretionGrid(solver)
  const [rLo, rHi] = validateRadialRange(options.radialRange, domain)
  const extractionRadialCell = validateRadialCell(
    solver,
    options.extractionRadialCell ?? solver.cells[0] - 1,
    'extractionRadialCell',
  )
  const polarHalfAngle = options.polarHalfAngle
  if (polarHalfAngle !== undefined && !(Number.isFinite(polarHalfAngle) && polarHalfAngle > 0 && polarHalfAngle <= Math.PI / 2)) {
    throw new KerrFluidError('invalid-input', 'polarHalfAngle must lie in (0, π/2]', {polarHalfAngle})
  }
  const excludeNearFloor = options.excludeNearFloor ?? true
  const floorExclusionFactor = options.floorExclusionFactor ?? 2

  const [nR, nTheta, nPhi] = solver.cells
  const [, dTheta] = solver.dx
  const {work, chol, cell} = createDiagnosticScratch()

  const hydro = makeUnboundAccum()
  const mhd = makeUnboundAccum()
  const geo = makeUnboundAccum()
  let totalVol = 0, totalMass = 0, nearFloorUnboundCells = 0

  for (let i = 0; i < nR; i++) {
    const [r] = solver.coordinatesAt(i, 0, 0)
    if (r < rLo || r > rHi) continue
    for (let j = 0; j < nTheta; j++) {
      for (let k = 0; k < nPhi; k++) {
        const p = solver.primitive(i, j, k)
        const g = solver.metricAt(i, j, k)
        evaluateCellPhysics(p, g, solver, work, chol, floorExclusionFactor, cell)
        const vol = cell.properVolume
        const mass = cell.rho * cell.W * vol
        totalVol += vol
        totalMass += mass

        if (!(cell.uR > 0)) continue
        const mhdExcess = Number.isFinite(cell.muTotal) ? cell.muTotal - 1 : -Infinity
        if (cell.isNearFloor && mhdExcess > 0) nearFloorUnboundCells++
        if (excludeNearFloor && cell.isNearFloor) continue

        if (cell.bernoulliHd > 0) pushUnbound(hydro, vol, mass, cell.bernoulliHd, cell.W, cell.uR)
        if (mhdExcess > 0) pushUnbound(mhd, vol, mass, mhdExcess, cell.W, cell.uR)
        if (cell.bernoulliGeodesic > 0) pushUnbound(geo, vol, mass, cell.bernoulliGeodesic, cell.W, cell.uR)
      }
    }
  }

  // Shell-level extraction of unbound outflow rates and flux-weighted asymptotic Lorentz factor ⟨μ⟩.
  const [extRadius] = solver.coordinatesAt(extractionRadialCell, 0, 0)
  let massOutflowTotal = 0
  let unboundHydroMassOutflow = 0
  let unboundMhdMassOutflow = 0
  let unboundMhdPower = 0
  let unboundEmPower = 0
  let unboundMatterPower = 0

  for (let j = 0; j < nTheta; j++) {
    const [, theta] = solver.coordinatesAt(extractionRadialCell, j, 0)
    const wCap = polarHalfAngle === undefined
      ? 1
      : polarOverlapWeight(theta, dTheta, 0, polarHalfAngle)
        + polarOverlapWeight(theta, dTheta, Math.PI - polarHalfAngle, Math.PI)
    if (wCap <= 0) continue

    for (let k = 0; k < nPhi; k++) {
      const p = solver.primitive(extractionRadialCell, j, k)
      const g = solver.metricAt(extractionRadialCell, j, k)
      evaluateCellPhysics(p, g, solver, work, chol, floorExclusionFactor, cell)
      if (!(cell.uR > 0)) continue
      if (excludeNearFloor && cell.isNearFloor) continue

      const area = cell.shellWeight * wCap
      const mdot = area * cell.rho * cell.uR
      massOutflowTotal += mdot
      if (cell.bernoulliHd > 0) unboundHydroMassOutflow += mdot
      if (Number.isFinite(cell.muTotal) && cell.muTotal > 1) {
        const pMatter = -area * cell.tRtHd
        const pEm = -area * cell.tRtEm
        unboundMhdMassOutflow += mdot
        unboundMatterPower += pMatter
        unboundEmPower += pEm
        unboundMhdPower += pMatter + pEm
      }
    }
  }

  return {
    time: solver.time,
    excludeNearFloor,
    nearFloorUnboundCells,
    hydrodynamic: finalizeUnbound(hydro, totalVol, totalMass),
    mhd: finalizeUnbound(mhd, totalVol, totalMass),
    geodesic: finalizeUnbound(geo, totalVol, totalMass),
    extractionShell: {
      radialCell: extractionRadialCell,
      radius: extRadius,
      massOutflowTotal,
      unboundHydroMassOutflow,
      unboundMhdMassOutflow,
      unboundMhdPower,
      unboundEmPower,
      unboundMatterPower,
      fluxWeightedAsymptoticLorentz: unboundMhdMassOutflow > 0 ? unboundMhdPower / unboundMhdMassOutflow : NaN,
    },
  }
}
