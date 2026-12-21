// Shell-integrated accretion diagnostics (Capabilities 5–7):
//   5. Accretion-normalized jet & wind efficiencies (η_EM, η_HD, η_tot, j_in, Gammie spin-up s)
//   6. Polar-angle shell decomposition (jet / wind / disk channels & EM collimation opening angles)
//   7. Hemispherical (N/S) & azimuthal Fourier (m = 0, 1, 2, …) asymmetries

import {KerrFluidError} from './kerrFluidPhysics'
import type {KerrFluid3D} from './kerrFluidSolver'
import {
  createDiagnosticScratch,
  evaluateCellPhysics,
  polarOverlapWeight,
  resolveHorizonRadialCell,
  validateRadialCell,
  validateRadialRange,
  validateSphericalAccretionGrid,
} from './accretionDiagnosticsCore'
import type {HorizonShellTarget, SphericalAccretionDomain} from './accretionDiagnosticsCore'

// ============================================================================
// Capability 5: Accretion-Normalized Jet & Wind Efficiencies
// ============================================================================

export interface AccretionEfficiencyOptions extends HorizonShellTarget {
  /** Outer radial cell index for outer-polar jet efficiency comparison. Defaults to outermost interior cell. */
  outerRadialCell?: number
  /** Polar cone half-angle for outer-shell polar jet power extraction, in (0, π/2]. Default π/4. */
  polarHalfAngle?: number
  /** Optional time-averaged reference accretion rate ⟨Ṁ_H⟩ (> 0) to stabilize instantaneous efficiency ratios. */
  referenceAccretionRate?: number
}

export interface HorizonFluxSummary {
  massInflow: number
  massOutflow: number
  /** Signed net inward rest-mass accretion rate Ṁ_H = Ṁ_in − Ṁ_out = −∫ ρ u^r √(−g) dθ dφ. */
  netAccretionRate: number
  referenceAccretionRate: number
  /** Signed outward matter power ∫ (−ρ h u^r u_t) √(−g) dθ dφ (includes rest mass). */
  matterPower: number
  /** Signed outward electromagnetic Poynting power ∫ (b^r b_t − b² u^r u_t) √(−g) dθ dφ. */
  electromagneticPower: number
  /** Signed outward energy flux minus rest-mass flux ∫ (−T^r_t − ρ u^r) √(−g) dθ dφ. */
  netPowerWithoutRestMass: number
  /** Signed inward total Killing energy flux into the black hole Ė_H = ∫ T^r_t √(−g) dθ dφ. */
  inwardTotalEnergyFlux: number
  /** Signed inward angular momentum flux into the black hole J̇_in = −∫ T^r_φ √(−g) dθ dφ. */
  inwardAngularMomentumFlux: number
  matterAngularMomentumInflow: number
  electromagneticAngularMomentumInflow: number
}

export interface AccretionEfficiencyReport {
  time: number
  mass: number
  spin: number
  horizonRadius: number
  horizonRadialCell: number
  horizonShellRadius: number
  horizon: HorizonFluxSummary
  /** True when referenceAccretionRate > 0 so efficiency ratios are physically defined. */
  validAccretion: boolean
  /** Total energy extraction efficiency η_tot = (Ṁ − Ė) / Ṁ = η_EM + η_HD (NaN if !validAccretion). */
  etaTotal: number
  /** Electromagnetic Poynting efficiency η_EM = P_EM / Ṁ (NaN if !validAccretion). */
  etaEm: number
  /** Hydrodynamic (binding + thermal + kinetic) efficiency η_HD = (P_matter − Ṁ_out + Ṁ_in) / Ṁ (NaN if !validAccretion). */
  etaHd: number
  /** Specific angular momentum accreted j_in = J̇_in / Ṁ (NaN if !validAccretion). */
  specificAngularMomentumInflow: number
  /**
   * Instantaneous Gammie–Shapiro–McKinney (2004) spin-up parameter s = j_in / M − 2 χ (1 − η_tot).
   * Positive s indicates spin-up, negative s indicates magnetic braking / spin-down (fixed metric; spin is not evolved).
   */
  spinUpParameter: number
  outerShell: {
    radialCell: number
    radius: number
    polarHalfAngle: number
    polarEmPower: number
    polarMatterPower: number
    polarNetPowerWithoutRestMass: number
    etaOuterPolarEm: number
    etaOuterPolarNet: number
  }
}

/**
 * Capability 5: Compute accretion-normalized electromagnetic, hydrodynamic and total efficiencies
 * (η_EM, η_HD, η_tot = η_EM + η_HD), specific angular momentum flux j_in, spin-up parameter s,
 * and outer-polar jet efficiency normalized to the horizon mass accretion rate.
 */
export function measureAccretionEfficiency(
  solver: KerrFluid3D,
  options: AccretionEfficiencyOptions,
): AccretionEfficiencyReport {
  validateSphericalAccretionGrid(solver)
  const resolved = resolveHorizonRadialCell(solver, options)
  const outerRadialCell = validateRadialCell(solver, options.outerRadialCell ?? solver.cells[0] - 1, 'outerRadialCell')
  const polarHalfAngle = options.polarHalfAngle ?? Math.PI / 4
  if (!(Number.isFinite(polarHalfAngle) && polarHalfAngle > 0 && polarHalfAngle <= Math.PI / 2)) {
    throw new KerrFluidError('invalid-input', 'polarHalfAngle must lie in (0, π/2]', {polarHalfAngle})
  }
  if (options.referenceAccretionRate !== undefined && !(Number.isFinite(options.referenceAccretionRate) && options.referenceAccretionRate > 0)) {
    throw new KerrFluidError('invalid-input', 'referenceAccretionRate must be finite and > 0', {
      referenceAccretionRate: options.referenceAccretionRate,
    })
  }

  const [, nTheta, nPhi] = solver.cells
  const [, dTheta] = solver.dx
  const {work, chol, cell} = createDiagnosticScratch()

  // Horizon shell quadrature.
  let massInflow = 0, massOutflow = 0
  let matterPower = 0, emPower = 0
  let matterAngMomIn = 0, emAngMomIn = 0

  for (let j = 0; j < nTheta; j++) {
    for (let k = 0; k < nPhi; k++) {
      const p = solver.primitive(resolved.radialCell, j, k)
      const g = solver.metricAt(resolved.radialCell, j, k)
      evaluateCellPhysics(p, g, solver, work, chol, 0, cell)

      const w = cell.shellWeight
      const massFlux = w * cell.rho * cell.uR
      if (massFlux < 0) massInflow += -massFlux
      else massOutflow += massFlux

      matterPower -= w * cell.tRtHd
      emPower -= w * cell.tRtEm
      matterAngMomIn -= w * cell.tRPhiHd
      emAngMomIn -= w * cell.tRPhiEm
    }
  }

  const netAccretionRate = massInflow - massOutflow
  const referenceAccretionRate = options.referenceAccretionRate ?? netAccretionRate
  const hdNetPower = matterPower - massOutflow + massInflow
  const netPowerWithoutRestMass = hdNetPower + emPower
  const inwardTotalEnergyFlux = -(matterPower + emPower)
  const inwardAngularMomentumFlux = matterAngMomIn + emAngMomIn

  const validAccretion = Number.isFinite(referenceAccretionRate) && referenceAccretionRate > 0
  const etaEm = validAccretion ? emPower / referenceAccretionRate : NaN
  const etaHd = validAccretion ? hdNetPower / referenceAccretionRate : NaN
  const etaTotal = validAccretion ? netPowerWithoutRestMass / referenceAccretionRate : NaN
  const jIn = validAccretion ? inwardAngularMomentumFlux / referenceAccretionRate : NaN
  const spinUpParameter = validAccretion
    ? jIn / options.mass - 2 * options.spin * (1 - etaTotal)
    : NaN

  // Outer-shell polar-cap extraction for causal jet efficiency comparison.
  const [outerRadius] = solver.coordinatesAt(outerRadialCell, 0, 0)
  let polarEmPower = 0, polarMatterPower = 0, polarSignedMass = 0
  for (let j = 0; j < nTheta; j++) {
    const [, theta] = solver.coordinatesAt(outerRadialCell, j, 0)
    const wCap = polarOverlapWeight(theta, dTheta, 0, polarHalfAngle)
      + polarOverlapWeight(theta, dTheta, Math.PI - polarHalfAngle, Math.PI)
    if (wCap <= 0) continue
    for (let k = 0; k < nPhi; k++) {
      const p = solver.primitive(outerRadialCell, j, k)
      const g = solver.metricAt(outerRadialCell, j, k)
      evaluateCellPhysics(p, g, solver, work, chol, 0, cell)
      const w = cell.shellWeight * wCap
      polarSignedMass += w * cell.rho * cell.uR
      polarMatterPower -= w * cell.tRtHd
      polarEmPower -= w * cell.tRtEm
    }
  }
  const polarNetPowerWithoutRestMass = polarMatterPower + polarEmPower - polarSignedMass

  return {
    time: solver.time,
    mass: options.mass,
    spin: options.spin,
    horizonRadius: resolved.horizonRadius,
    horizonRadialCell: resolved.radialCell,
    horizonShellRadius: resolved.radius,
    horizon: {
      massInflow,
      massOutflow,
      netAccretionRate,
      referenceAccretionRate,
      matterPower,
      electromagneticPower: emPower,
      netPowerWithoutRestMass,
      inwardTotalEnergyFlux,
      inwardAngularMomentumFlux,
      matterAngularMomentumInflow: matterAngMomIn,
      electromagneticAngularMomentumInflow: emAngMomIn,
    },
    validAccretion,
    etaTotal,
    etaEm,
    etaHd,
    specificAngularMomentumInflow: jIn,
    spinUpParameter,
    outerShell: {
      radialCell: outerRadialCell,
      radius: outerRadius,
      polarHalfAngle,
      polarEmPower,
      polarMatterPower,
      polarNetPowerWithoutRestMass,
      etaOuterPolarEm: validAccretion ? polarEmPower / referenceAccretionRate : NaN,
      etaOuterPolarNet: validAccretion ? polarNetPowerWithoutRestMass / referenceAccretionRate : NaN,
    },
  }
}

// ============================================================================
// Capability 6: Polar-Angle Shell Decomposition & Collimation Opening Angles
// ============================================================================

export interface AngularShellProfileOptions {
  /** Radial cell indices to profile. Defaults to [0, floor(nR/2), nR - 1] (deduplicated). */
  radialCells?: readonly number[]
  /** Polar half-angle boundary of the jet funnel zone, in (0, windHalfAngle). Default π/6 (30°). */
  jetHalfAngle?: number
  /** Polar half-angle boundary separating wind/sheath from equatorial disk, in (jetHalfAngle, π/2). Default π/3 (60°). */
  windHalfAngle?: number
}

export interface AngularBinSummary {
  thetaIndex: number
  theta: number
  dTheta: number
  solidAngle: number
  massFlux: number
  massInflow: number
  massOutflow: number
  matterPower: number
  electromagneticPower: number
  netPowerWithoutRestMass: number
  unsignedMagneticFlux: number
  signedMagneticFlux: number
  meanDensity: number
  meanSigmaCold: number
  meanBetaInverse: number
  meanLorentz: number
  unboundMhdPower: number
}

export interface AngularZoneSummary {
  solidAngle: number
  massFlux: number
  massInflow: number
  massOutflow: number
  matterPower: number
  electromagneticPower: number
  netPowerWithoutRestMass: number
  unsignedMagneticFlux: number
  /** Fraction of the shell's positive outward EM power carried by this angular zone. */
  outwardEmPowerFraction: number
}

export interface AngularShellSummary {
  radialCell: number
  radius: number
  bins: AngularBinSummary[]
  zones: {
    jet: AngularZoneSummary
    wind: AngularZoneSummary
    disk: AngularZoneSummary
  }
  totals: {
    solidAngle: number
    massFlux: number
    massInflow: number
    massOutflow: number
    matterPower: number
    electromagneticPower: number
    netPowerWithoutRestMass: number
    unsignedMagneticFlux: number
    signedMagneticFlux: number
    outwardEmPower: number
  }
  collimation: {
    /** Polar half-angle from the spin axis enclosing 50% of positive outward EM power (NaN if outwardEmPower ≤ 0). */
    emPowerHalfAngle50: number
    /** Polar half-angle from the spin axis enclosing 90% of positive outward EM power (NaN if outwardEmPower ≤ 0). */
    emPowerHalfAngle90: number
    cylindricalRadius50: number
    cylindricalRadius90: number
  }
}

export interface AngularShellProfileReport {
  time: number
  domainCoverage: SphericalAccretionDomain
  jetHalfAngle: number
  windHalfAngle: number
  shells: AngularShellSummary[]
}

function makeEmptyZone(): AngularZoneSummary {
  return {
    solidAngle: 0, massFlux: 0, massInflow: 0, massOutflow: 0,
    matterPower: 0, electromagneticPower: 0, netPowerWithoutRestMass: 0,
    unsignedMagneticFlux: 0, outwardEmPowerFraction: 0,
  }
}

function addWeightedBinToZone(zone: AngularZoneSummary, bin: AngularBinSummary, weight: number, outwardEm: number): void {
  if (!(weight > 0)) return
  zone.solidAngle += weight * bin.solidAngle
  zone.massFlux += weight * bin.massFlux
  zone.massInflow += weight * bin.massInflow
  zone.massOutflow += weight * bin.massOutflow
  zone.matterPower += weight * bin.matterPower
  zone.electromagneticPower += weight * bin.electromagneticPower
  zone.netPowerWithoutRestMass += weight * bin.netPowerWithoutRestMass
  zone.unsignedMagneticFlux += weight * bin.unsignedMagneticFlux
  zone.outwardEmPowerFraction += weight * outwardEm
}

interface PolarIntervalPiece {
  lo: number
  hi: number
  power: number
}

function collimationHalfAngle(pieces: readonly PolarIntervalPiece[], totalPower: number, fraction: number): number {
  if (!(totalPower > 0)) return NaN
  const target = fraction * totalPower
  const pts = new Set<number>()
  for (const p of pieces) { pts.add(p.lo); pts.add(p.hi) }
  const xs = Array.from(pts).sort((a, b) => a - b)
  let cum = 0
  for (let i = 0; i < xs.length - 1; i++) {
    const a = xs[i]!, b = xs[i + 1]!
    const span = b - a
    if (!(span > 0)) continue
    let segPower = 0
    for (const p of pieces) {
      if (p.lo <= a + 1e-15 && p.hi >= b - 1e-15) {
        const pSpan = p.hi - p.lo
        if (pSpan > 0) segPower += p.power * (span / pSpan)
      }
    }
    if (cum + segPower >= target && segPower > 0) {
      return a + span * ((target - cum) / segPower)
    }
    cum += segPower
  }
  return xs[xs.length - 1] ?? NaN
}

/**
 * Capability 6: Resolve latitudinal (θ) flux and plasma profiles across one or more radial shells,
 * decomposing into jet / wind / disk angular channels (whose sum equals shell totals to machine precision)
 * and computing 50% / 90% outward electromagnetic power collimation half-angles.
 */
export function measureAngularShellProfile(
  solver: KerrFluid3D,
  options: AngularShellProfileOptions = {},
): AngularShellProfileReport {
  const domainCoverage = validateSphericalAccretionGrid(solver)
  const jetHalfAngle = options.jetHalfAngle ?? Math.PI / 6
  const windHalfAngle = options.windHalfAngle ?? Math.PI / 3
  if (!(Number.isFinite(jetHalfAngle) && Number.isFinite(windHalfAngle)
    && jetHalfAngle > 0 && windHalfAngle > jetHalfAngle && windHalfAngle < Math.PI / 2)) {
    throw new KerrFluidError('invalid-input', 'Require 0 < jetHalfAngle < windHalfAngle < π/2', {jetHalfAngle, windHalfAngle})
  }

  const [nR, nTheta, nPhi] = solver.cells
  const [, dTheta, dPhi] = solver.dx
  const rawCells = options.radialCells ?? [0, Math.floor(nR / 2), nR - 1]
  if (rawCells.length === 0) {
    throw new KerrFluidError('invalid-input', 'radialCells must contain at least one radial shell index')
  }
  const radialCells = Array.from(new Set(rawCells.map(c => validateRadialCell(solver, c, 'radialCells'))))

  const {work, chol, cell} = createDiagnosticScratch()
  const shells: AngularShellSummary[] = []
  const halfPi = Math.PI / 2

  for (const radialCell of radialCells) {
    const [radius] = solver.coordinatesAt(radialCell, 0, 0)
    const bins: AngularBinSummary[] = []
    const jet = makeEmptyZone()
    const wind = makeEmptyZone()
    const disk = makeEmptyZone()
    const pieces: PolarIntervalPiece[] = []

    let totSolid = 0, totMassFlux = 0, totIn = 0, totOut = 0
    let totMatter = 0, totEm = 0, totNet = 0, totUB = 0, totSB = 0, totOutwardEm = 0

    for (let j = 0; j < nTheta; j++) {
      const [, theta] = solver.coordinatesAt(radialCell, j, 0)
      const thLo = Math.max(0, theta - 0.5 * dTheta)
      const thHi = Math.min(Math.PI, theta + 0.5 * dTheta)
      const solidAngle = domainCoverage.deltaPhi * (Math.cos(thLo) - Math.cos(thHi))

      let massFlux = 0, massInflow = 0, massOutflow = 0
      let matterPower = 0, emPower = 0, unboundMhdPower = 0
      let unsignedB = 0, signedB = 0
      let sumRho = 0, sumSigma = 0, sumBetaInv = 0, sumW = 0

      for (let k = 0; k < nPhi; k++) {
        const p = solver.primitive(radialCell, j, k)
        const g = solver.metricAt(radialCell, j, k)
        evaluateCellPhysics(p, g, solver, work, chol, 0, cell)

        const w = cell.shellWeight
        const mf = w * cell.rho * cell.uR
        massFlux += mf
        if (mf < 0) massInflow += -mf
        else massOutflow += mf

        const pm = -w * cell.tRtHd
        const pe = -w * cell.tRtEm
        matterPower += pm
        emPower += pe
        if (cell.uR > 0 && Number.isFinite(cell.muTotal) && cell.muTotal > 1) {
          unboundMhdPower += pm + pe
        }

        const sb = cell.magneticAreaWeight * p.b1
        signedB += sb
        unsignedB += Math.abs(sb)

        sumRho += cell.rho
        sumSigma += cell.sigmaCold
        sumBetaInv += cell.betaInv
        sumW += cell.W
      }

      const netPowerWithoutRestMass = matterPower + emPower - massFlux
      const outwardEm = Math.max(0, emPower)
      const bin: AngularBinSummary = {
        thetaIndex: j,
        theta,
        dTheta,
        solidAngle,
        massFlux,
        massInflow,
        massOutflow,
        matterPower,
        electromagneticPower: emPower,
        netPowerWithoutRestMass,
        unsignedMagneticFlux: unsignedB,
        signedMagneticFlux: signedB,
        meanDensity: sumRho / nPhi,
        meanSigmaCold: sumSigma / nPhi,
        meanBetaInverse: sumBetaInv / nPhi,
        meanLorentz: sumW / nPhi,
        unboundMhdPower,
      }
      bins.push(bin)

      const wJet = polarOverlapWeight(theta, dTheta, 0, jetHalfAngle)
        + polarOverlapWeight(theta, dTheta, Math.PI - jetHalfAngle, Math.PI)
      const wWind = polarOverlapWeight(theta, dTheta, jetHalfAngle, windHalfAngle)
        + polarOverlapWeight(theta, dTheta, Math.PI - windHalfAngle, Math.PI - jetHalfAngle)
      const wDisk = Math.max(0, 1 - wJet - wWind)

      addWeightedBinToZone(jet, bin, wJet, outwardEm)
      addWeightedBinToZone(wind, bin, wWind, outwardEm)
      addWeightedBinToZone(disk, bin, wDisk, outwardEm)

      if (outwardEm > 0) {
        const span = thHi - thLo
        if (thLo < halfPi && span > 0) {
          const hiN = Math.min(thHi, halfPi)
          pieces.push({lo: thLo, hi: hiN, power: outwardEm * ((hiN - thLo) / span)})
        }
        if (thHi > halfPi && span > 0) {
          const loS = Math.max(thLo, halfPi)
          pieces.push({lo: Math.PI - thHi, hi: Math.PI - loS, power: outwardEm * ((thHi - loS) / span)})
        }
      }

      totSolid += solidAngle
      totMassFlux += massFlux
      totIn += massInflow
      totOut += massOutflow
      totMatter += matterPower
      totEm += emPower
      totNet += netPowerWithoutRestMass
      totUB += unsignedB
      totSB += signedB
      totOutwardEm += outwardEm
    }

    if (totOutwardEm > 0) {
      jet.outwardEmPowerFraction /= totOutwardEm
      wind.outwardEmPowerFraction /= totOutwardEm
      disk.outwardEmPowerFraction /= totOutwardEm
    } else {
      jet.outwardEmPowerFraction = 0
      wind.outwardEmPowerFraction = 0
      disk.outwardEmPowerFraction = 0
    }

    const half50 = collimationHalfAngle(pieces, totOutwardEm, 0.5)
    const half90 = collimationHalfAngle(pieces, totOutwardEm, 0.9)

    shells.push({
      radialCell,
      radius,
      bins,
      zones: {jet, wind, disk},
      totals: {
        solidAngle: totSolid,
        massFlux: totMassFlux,
        massInflow: totIn,
        massOutflow: totOut,
        matterPower: totMatter,
        electromagneticPower: totEm,
        netPowerWithoutRestMass: totNet,
        unsignedMagneticFlux: totUB,
        signedMagneticFlux: totSB,
        outwardEmPower: totOutwardEm,
      },
      collimation: {
        emPowerHalfAngle50: half50,
        emPowerHalfAngle90: half90,
        cylindricalRadius50: Number.isFinite(half50) ? radius * Math.sin(half50) : NaN,
        cylindricalRadius90: Number.isFinite(half90) ? radius * Math.sin(half90) : NaN,
      },
    })
  }

  // Silence unused dPhi lint while preserving symmetry with solver.dx destructuring.
  void dPhi

  return {
    time: solver.time,
    domainCoverage,
    jetHalfAngle,
    windHalfAngle,
    shells,
  }
}

// ============================================================================
// Capability 7: Hemispherical (N/S) & Azimuthal Fourier (m-mode) Asymmetries
// ============================================================================

export interface AccretionAsymmetryOptions {
  /** Radial shell cell index for flux & shell Fourier asymmetries. Defaults to floor(nR / 2). */
  radialCell?: number
  /** Radial interval [rMin, rMax] for volumetric north–south rest-mass & azimuthal density modes. */
  radialRange?: readonly [number, number]
  /** Highest azimuthal harmonic mode m to report (clamped to floor(nPhi / 2)). Default min(4, floor(nPhi/2)). */
  maxAzimuthalMode?: number
}

export interface HemisphericalBalance {
  north: number
  south: number
  /** Normalized asymmetry index (north − south) / (|north| + |south|) ∈ [-1, 1] (0 when both are 0). */
  asymmetryIndex: number
}

export interface AzimuthalModeEntry {
  /** Harmonic index m of the simulated azimuthal span Δφ. */
  m: number
  /** Effective full-circle azimuthal wavenumber k_φ = 2π m / Δφ (equals m when Δφ = 2π). */
  effectiveWavenumber: number
  real: number
  imag: number
  /** Single-sided harmonic amplitude (|c_0| for m=0, 2|c_m| for 0 < m < N/2, |c_{N/2}| at Nyquist). */
  amplitude: number
  /** Relative amplitude `amplitude / m0Amplitude` (NaN when m0Amplitude === 0). */
  relativeAmplitude: number
  /** Single-sided Parseval modal power (sums over all m = 0..floor(N/2) to mean-square value). */
  power: number
  /** Phase ψ in radians such that A cos(m φ̃ − ψ) yields phaseRad = ψ. */
  phaseRad: number
}

export interface AzimuthalSpectrumSummary {
  m0Amplitude: number
  /** Fraction of total azimuthal Parseval power in non-axisymmetric modes m ≥ 1, in [0, 1]. */
  nonAxisymmetricPowerFraction: number
  modes: AzimuthalModeEntry[]
}

export interface AccretionAsymmetryReport {
  time: number
  radialCell: number
  radius: number
  nPhi: number
  nyquistMode: number
  azimuthalCoverage: number
  /** True when nPhi < 8 (coarse azimuthal resolution limits non-axisymmetric mode fidelity). */
  coarseAzimuthalWarning: boolean
  hemispherical: {
    massInflow: HemisphericalBalance
    massOutflow: HemisphericalBalance
    electromagneticPower: HemisphericalBalance
    netPowerWithoutRestMass: HemisphericalBalance
    unsignedMagneticFlux: HemisphericalBalance
    signedMagneticFlux: HemisphericalBalance
    volumeRestMass: HemisphericalBalance
  }
  azimuthalModes: {
    shellDensity: AzimuthalSpectrumSummary
    shellMagneticPressure: AzimuthalSpectrumSummary
    shellElectromagneticFlux: AzimuthalSpectrumSummary
    volumeDensity: AzimuthalSpectrumSummary
  }
}

function makeHemisphericalBalance(north: number, south: number): HemisphericalBalance {
  const denom = Math.abs(north) + Math.abs(south)
  return {
    north,
    south,
    asymmetryIndex: denom > 0 ? (north - south) / denom : 0,
  }
}

function computeAzimuthalSpectrum(
  values: Float64Array,
  phiCoords: Float64Array,
  phiMin: number,
  deltaPhi: number,
  maxMode: number,
): AzimuthalSpectrumSummary {
  const n = values.length
  const nyquist = Math.floor(n / 2)
  const isEven = n % 2 === 0
  const twoPiOverDelta = (2 * Math.PI) / deltaPhi

  // Compute exact Parseval sum across ALL modes 0..nyquist so nonAxisymmetricPowerFraction is exact even if maxMode < nyquist.
  let totalPower = 0
  let nonAxiPower = 0
  let m0Amplitude = 0
  const modes: AzimuthalModeEntry[] = []

  for (let m = 0; m <= nyquist; m++) {
    let re = 0, im = 0
    for (let k = 0; k < n; k++) {
      const angle = m * twoPiOverDelta * (phiCoords[k]! - phiMin)
      const v = values[k]!
      re += v * Math.cos(angle)
      im -= v * Math.sin(angle)
    }
    re /= n
    im /= n
    const mag = Math.hypot(re, im)
    const isInterior = m > 0 && (!isEven || m < nyquist)
    const amplitude = isInterior ? 2 * mag : mag
    const power = isInterior ? 2 * (re * re + im * im) : (re * re + im * im)
    totalPower += power
    if (m === 0) m0Amplitude = mag
    else nonAxiPower += power

    if (m <= maxMode) {
      modes.push({
        m,
        effectiveWavenumber: m * twoPiOverDelta,
        real: re,
        imag: im,
        amplitude,
        relativeAmplitude: m0Amplitude > 0 ? amplitude / m0Amplitude : NaN,
        power,
        phaseRad: m === 0 ? 0 : Math.atan2(-im, re),
      })
    }
  }

  return {
    m0Amplitude,
    nonAxisymmetricPowerFraction: totalPower > 0 ? Math.min(1, Math.max(0, nonAxiPower / totalPower)) : 0,
    modes,
  }
}

/**
 * Capability 7: Measure north–south hemispherical asymmetries (with exact sub-cell overlap across θ = π/2)
 * and Parseval-exact azimuthal Fourier modes m = 0, 1, 2, … for density, magnetic pressure and EM flux.
 */
export function measureAccretionAsymmetries(
  solver: KerrFluid3D,
  options: AccretionAsymmetryOptions = {},
): AccretionAsymmetryReport {
  const domain = validateSphericalAccretionGrid(solver)
  const [nR, nTheta, nPhi] = solver.cells
  const radialCell = validateRadialCell(solver, options.radialCell ?? Math.floor(nR / 2), 'radialCell')
  const [rLo, rHi] = validateRadialRange(options.radialRange, domain)
  const nyquistMode = Math.floor(nPhi / 2)
  const maxMode = options.maxAzimuthalMode !== undefined
    ? Math.max(0, Math.min(nyquistMode, Math.floor(options.maxAzimuthalMode)))
    : Math.min(4, nyquistMode)

  const [, dTheta] = solver.dx
  const halfPi = Math.PI / 2
  const {work, chol, cell} = createDiagnosticScratch()

  // Azimuthal coordinates of cell centres.
  const phiCoords = new Float64Array(nPhi)
  for (let k = 0; k < nPhi; k++) phiCoords[k] = solver.coordinatesAt(radialCell, 0, k)[2]

  // Shell-level hemispherical sums and azimuthal profiles.
  const [radius] = solver.coordinatesAt(radialCell, 0, 0)
  let inN = 0, inS = 0, outN = 0, outS = 0
  let emN = 0, emS = 0, netN = 0, netS = 0
  let uBN = 0, uBS = 0, sBN = 0, sBS = 0

  const shRho = new Float64Array(nPhi)
  const shPMag = new Float64Array(nPhi)
  const shEmFlux = new Float64Array(nPhi)
  const shArea = new Float64Array(nPhi)

  for (let j = 0; j < nTheta; j++) {
    const [, theta] = solver.coordinatesAt(radialCell, j, 0)
    const wN = polarOverlapWeight(theta, dTheta, 0, halfPi)
    const wS = Math.max(0, 1 - wN)

    for (let k = 0; k < nPhi; k++) {
      const p = solver.primitive(radialCell, j, k)
      const g = solver.metricAt(radialCell, j, k)
      evaluateCellPhysics(p, g, solver, work, chol, 0, cell)

      const w = cell.shellWeight
      const mf = w * cell.rho * cell.uR
      const mIn = mf < 0 ? -mf : 0
      const mOut = mf > 0 ? mf : 0
      const pe = -w * cell.tRtEm
      const pNet = -w * (cell.tRtHd + cell.tRtEm) - mf
      const sb = cell.magneticAreaWeight * p.b1
      const ub = Math.abs(sb)

      inN += wN * mIn; inS += wS * mIn
      outN += wN * mOut; outS += wS * mOut
      emN += wN * pe; emS += wS * pe
      netN += wN * pNet; netS += wS * pNet
      uBN += wN * ub; uBS += wS * ub
      sBN += wN * sb; sBS += wS * sb

      shRho[k]! += w * cell.rho
      shPMag[k]! += w * (0.5 * cell.b2)
      shEmFlux[k]! += pe
      shArea[k]! += w
    }
  }
  for (let k = 0; k < nPhi; k++) {
    const area = shArea[k]!
    if (area > 0) {
      shRho[k]! /= area
      shPMag[k]! /= area
    }
  }

  // Volume-integrated north–south rest mass & azimuthal density profile over radialRange.
  let volMassN = 0, volMassS = 0
  const volRho = new Float64Array(nPhi)
  const volSum = new Float64Array(nPhi)
  for (let i = 0; i < nR; i++) {
    const [r] = solver.coordinatesAt(i, 0, 0)
    if (r < rLo || r > rHi) continue
    for (let j = 0; j < nTheta; j++) {
      const [, theta] = solver.coordinatesAt(i, j, 0)
      const wN = polarOverlapWeight(theta, dTheta, 0, halfPi)
      const wS = Math.max(0, 1 - wN)
      for (let k = 0; k < nPhi; k++) {
        const p = solver.primitive(i, j, k)
        const g = solver.metricAt(i, j, k)
        evaluateCellPhysics(p, g, solver, work, chol, 0, cell)
        const vol = cell.properVolume
        const mass = cell.rho * cell.W * vol
        volMassN += wN * mass
        volMassS += wS * mass
        volRho[k]! += cell.rho * vol
        volSum[k]! += vol
      }
    }
  }
  for (let k = 0; k < nPhi; k++) {
    if (volSum[k]! > 0) volRho[k]! /= volSum[k]!
  }

  return {
    time: solver.time,
    radialCell,
    radius,
    nPhi,
    nyquistMode,
    azimuthalCoverage: domain.azimuthalCoverage,
    coarseAzimuthalWarning: nPhi < 8,
    hemispherical: {
      massInflow: makeHemisphericalBalance(inN, inS),
      massOutflow: makeHemisphericalBalance(outN, outS),
      electromagneticPower: makeHemisphericalBalance(emN, emS),
      netPowerWithoutRestMass: makeHemisphericalBalance(netN, netS),
      unsignedMagneticFlux: makeHemisphericalBalance(uBN, uBS),
      signedMagneticFlux: makeHemisphericalBalance(sBN, sBS),
      volumeRestMass: makeHemisphericalBalance(volMassN, volMassS),
    },
    azimuthalModes: {
      shellDensity: computeAzimuthalSpectrum(shRho, phiCoords, domain.phiMin, domain.deltaPhi, maxMode),
      shellMagneticPressure: computeAzimuthalSpectrum(shPMag, phiCoords, domain.phiMin, domain.deltaPhi, maxMode),
      shellElectromagneticFlux: computeAzimuthalSpectrum(shEmFlux, phiCoords, domain.phiMin, domain.deltaPhi, maxMode),
      volumeDensity: computeAzimuthalSpectrum(volRho, phiCoords, domain.phiMin, domain.deltaPhi, maxMode),
    },
  }
}
