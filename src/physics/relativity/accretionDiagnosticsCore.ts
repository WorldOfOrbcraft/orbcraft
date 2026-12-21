// Shared spherical-grid geometry, relativistic 4-vector decomposition and quantile helpers
// for long-run accretion and jet-formation diagnostics on KerrFluid3D.
//
// Conventions match kerrFluidMetric.ts & kerrFluidPhysics.ts:
//   • Geometric units G = c = 1, signature (−, +, +, +), Heaviside–Lorentz EM units (p_mag = b²/2).
//   • Spherical coordinates (x1, x2, x3) = (r, θ, φ) with r > 0, θ ∈ (0, π), 0 < Δφ ≤ 2π.

import {cholesky3x3, sqrtGamma3D} from './kerrFluidMetric'
import type {KerrFluidMetricSample} from './kerrFluidMetric'
import {evaluateKerrFluid, KerrFluidError, KerrFluidWork} from './kerrFluidPhysics'
import type {KerrFluidPrimitive} from './kerrFluidPhysics'
import type {KerrFluid3D} from './kerrFluidSolver'

/** Canonical Gaussian dimensionless MAD saturation flux φ_MAD ≈ 50 (Tchekhovskoy et al. 2011). */
export const MAD_FLUX_THRESHOLD_GAUSSIAN = 50
/** Equivalent Heaviside–Lorentz dimensionless MAD saturation flux φ_MAD,HL = 50 / √(4π) ≈ 14.1047. */
export const MAD_FLUX_THRESHOLD_HL = MAD_FLUX_THRESHOLD_GAUSSIAN / Math.sqrt(4 * Math.PI)
/** Canonical polar MRI quality-factor resolution target (Hawley, Guan & Krolik 2011). */
export const MRI_TARGET_Q_THETA = 10
/** Canonical azimuthal MRI quality-factor resolution target (Hawley, Guan & Krolik 2011). */
export const MRI_TARGET_Q_PHI = 20
/** Split-monopole Blandford–Znajek geometric constant κ = 1/(6π). */
export const BZ_SPLIT_MONOPOLE_KAPPA = 1 / (6 * Math.PI)

export interface SphericalAccretionDomain {
  rMin: number
  rMax: number
  thetaMin: number
  thetaMax: number
  phiMin: number
  phiMax: number
  deltaPhi: number
  /** Simulated azimuthal span Δφ / (2π) ∈ (0, 1]. */
  azimuthalCoverage: number
  /** Coordinate solid angle Δφ (cos θ_min − cos θ_max) ∈ (0, 4π]. */
  simulatedSolidAngle: number
  /** Fraction of full 4π sphere covered by the simulated angular domain. */
  solidAngleCoverage: number
  /** True when either polar axis is excised from the θ domain. */
  hasPolarCutout: boolean
}

export interface HorizonShellTarget {
  /** Black hole mass M in geometric units (> 0). */
  mass: number
  /** Dimensionless Kerr spin a/M ∈ [-1, 1]. */
  spin: number
  /** Optional explicit radial cell index override instead of automatic exterior horizon shell selection. */
  horizonRadialCell?: number
}

export interface ResolvedHorizonShell {
  radialCell: number
  radius: number
  horizonRadius: number
}

export interface WeightedSample {
  value: number
  weight: number
}

export interface QuantileSummary {
  p10: number
  p50: number
  p90: number
}

export interface CellPhysicsState {
  rho: number
  p: number
  b2: number
  rhoh: number
  enthalpy: number
  W: number
  /** Cold magnetization σ_cold = b² / ρ. */
  sigmaCold: number
  /** Hot magnetization σ_hot = b² / (ρ h). */
  sigmaHot: number
  /** Plasma beta β = 2p / b² (Infinity when b² = 0). */
  beta: number
  /** Inverse plasma beta β⁻¹ = b² / (2p). */
  betaInv: number
  alpha: number
  sqrtGamma: number
  properVolume: number
  /** Radial shell integration weight α √γ Δθ Δφ = √(−g) Δθ Δφ. */
  shellWeight: number
  /** Spatial area weight √γ Δθ Δφ (for magnetic flux ∫ √γ B^r dθ dφ). */
  magneticAreaWeight: number
  u0: number
  uR: number
  uTheta: number
  uPhi: number
  /** Covariant u_t = g_{tμ} u^μ. */
  uT: number
  /** Covariant u_φ = g_{φμ} u^μ. */
  uCovPhi: number
  /** Coordinate orbital angular velocity Ω = u^φ / u^t. */
  omega: number
  bR: number
  bT: number
  bCovPhi: number
  /** Exact comoving orthonormal magnetic field components (|b_co|² = b²). */
  bCo1: number
  bCo2: number
  bCo3: number
  /** Eulerian orthonormal radial 3-velocity ṽ_1. */
  vEul1: number
  /** Radial hydrodynamic energy-momentum component T^r_{t,HD} = ρ h u^r u_t. */
  tRtHd: number
  /** Radial electromagnetic energy-momentum component T^r_{t,EM} = b² u^r u_t − b^r b_t. */
  tRtEm: number
  /** Radial hydrodynamic angular-momentum flux T^r_{φ,HD} = ρ h u^r u_φ. */
  tRPhiHd: number
  /** Radial electromagnetic angular-momentum flux T^r_{φ,EM} = b² u^r u_φ − b^r b_φ. */
  tRPhiEm: number
  /** Hydrodynamic Bernoulli excess −h u_t − 1 (> 0 for unbound hydro flow). */
  bernoulliHd: number
  /** Pure geodesic kinetic excess −u_t − 1 (> 0 for unbound geodesic). */
  bernoulliGeodesic: number
  /** Total energy per baryon μ = −T^r_t / (ρ u^r) when u^r > 0, else NaN. */
  muTotal: number
  /** True when floors are configured and cell lies within floorExclusionFactor of density or pressure floor. */
  isNearFloor: boolean
}

export function createCellPhysicsState(): CellPhysicsState {
  return {
    rho: 0, p: 0, b2: 0, rhoh: 0, enthalpy: 1, W: 1,
    sigmaCold: 0, sigmaHot: 0, beta: Infinity, betaInv: 0,
    alpha: 1, sqrtGamma: 1, properVolume: 0, shellWeight: 0, magneticAreaWeight: 0,
    u0: 1, uR: 0, uTheta: 0, uPhi: 0, uT: -1, uCovPhi: 0, omega: 0,
    bR: 0, bT: 0, bCovPhi: 0, bCo1: 0, bCo2: 0, bCo3: 0, vEul1: 0,
    tRtHd: 0, tRtEm: 0, tRPhiHd: 0, tRPhiEm: 0,
    bernoulliHd: 0, bernoulliGeodesic: 0, muTotal: NaN, isNearFloor: false,
  }
}

/** Validate that a KerrFluid3D domain uses valid spherical coordinate extents (r > 0, θ ∈ [0, π], 0 < Δφ ≤ 2π). */
export function validateSphericalAccretionGrid(solver: KerrFluid3D): SphericalAccretionDomain {
  const [rMin, rMax] = solver.domain.x1
  const [thetaMin, thetaMax] = solver.domain.x2
  const [phiMin, phiMax] = solver.domain.x3
  if (!(Number.isFinite(rMin) && Number.isFinite(rMax) && rMin > 0 && rMax > rMin)) {
    throw new KerrFluidError('invalid-input', 'Spherical accretion diagnostics require radial domain 0 < rMin < rMax', {rMin, rMax})
  }
  if (!(Number.isFinite(thetaMin) && Number.isFinite(thetaMax) && thetaMin >= 0 && thetaMax <= Math.PI + 1e-12 && thetaMax > thetaMin)) {
    throw new KerrFluidError('invalid-input', 'Spherical accretion diagnostics require polar domain 0 ≤ θMin < θMax ≤ π', {thetaMin, thetaMax})
  }
  const deltaPhi = phiMax - phiMin
  if (!(Number.isFinite(deltaPhi) && deltaPhi > 0 && deltaPhi <= 2 * Math.PI + 1e-9)) {
    throw new KerrFluidError('invalid-input', 'Spherical accretion diagnostics require azimuthal span 0 < Δφ ≤ 2π', {phiMin, phiMax})
  }
  const clampedThetaMax = Math.min(thetaMax, Math.PI)
  const azimuthalCoverage = Math.min(1, deltaPhi / (2 * Math.PI))
  const simulatedSolidAngle = deltaPhi * (Math.cos(thetaMin) - Math.cos(clampedThetaMax))
  const solidAngleCoverage = Math.min(1, simulatedSolidAngle / (4 * Math.PI))
  const hasPolarCutout = thetaMin > 1e-6 || (Math.PI - clampedThetaMax) > 1e-6
  return {
    rMin, rMax, thetaMin, thetaMax: clampedThetaMax, phiMin, phiMax,
    deltaPhi, azimuthalCoverage, simulatedSolidAngle, solidAngleCoverage, hasPolarCutout,
  }
}

export function validateKerrParameters(mass: number, spin: number): number {
  if (!(Number.isFinite(mass) && mass > 0)) {
    throw new KerrFluidError('invalid-input', `Black hole mass must be finite and > 0 (got ${mass})`, {mass})
  }
  if (!(Number.isFinite(spin) && Math.abs(spin) <= 1)) {
    throw new KerrFluidError('invalid-input', `Dimensionless Kerr spin must lie in [-1, 1] (got ${spin})`, {spin})
  }
  return mass * (1 + Math.sqrt(Math.max(0, 1 - spin * spin)))
}

export function validateRadialCell(solver: KerrFluid3D, radialCell: number, label = 'radialCell'): number {
  if (!Number.isInteger(radialCell) || radialCell < 0 || radialCell >= solver.cells[0]) {
    throw new KerrFluidError('invalid-input', `${label} must be an integer in [0, ${solver.cells[0] - 1}]`, {radialCell})
  }
  return radialCell
}

export function resolveHorizonRadialCell(solver: KerrFluid3D, target: HorizonShellTarget): ResolvedHorizonShell {
  const horizonRadius = validateKerrParameters(target.mass, target.spin)
  if (target.horizonRadialCell !== undefined) {
    const radialCell = validateRadialCell(solver, target.horizonRadialCell, 'horizonRadialCell')
    const [radius] = solver.coordinatesAt(radialCell, 0, 0)
    return {radialCell, radius, horizonRadius}
  }
  const [first] = solver.coordinatesAt(0, 0, 0)
  const [dr] = solver.dx
  const radialCell = Math.max(0, Math.ceil((horizonRadius - first) / dr))
  if (solver.domain.x1[0] > horizonRadius || radialCell >= solver.cells[0]) {
    throw new KerrFluidError(
      'invalid-input',
      'Event horizon must lie within the radial domain with at least one exterior cell-centre shell',
      {rMin: solver.domain.x1[0], horizonRadius},
    )
  }
  const [radius] = solver.coordinatesAt(radialCell, 0, 0)
  return {radialCell, radius, horizonRadius}
}

export function validateRadialRange(range: readonly [number, number] | undefined, domain: SphericalAccretionDomain): [number, number] {
  if (range === undefined) return [domain.rMin, domain.rMax]
  const [lo, hi] = range
  if (!(Number.isFinite(lo) && Number.isFinite(hi) && hi > lo)) {
    throw new KerrFluidError('invalid-input', 'radialRange must satisfy finite min < max', {lo, hi})
  }
  return [lo, hi]
}

/** Exact fractional overlap of cell [thetaCenter - dTheta/2, thetaCenter + dTheta/2] with [lo, hi], in [0, 1]. */
export function polarOverlapWeight(thetaCenter: number, dTheta: number, lo: number, hi: number): number {
  if (!(dTheta > 0) || hi <= lo) return 0
  const cellLo = thetaCenter - 0.5 * dTheta
  const cellHi = thetaCenter + 0.5 * dTheta
  const overlap = Math.min(cellHi, hi) - Math.max(cellLo, lo)
  return overlap > 0 ? Math.min(1, overlap / dTheta) : 0
}

/** Populate `out` with full relativistic fluid, electromagnetic and comoving orthonormal quantities at one cell. */
export function evaluateCellPhysics(
  p: Readonly<KerrFluidPrimitive>,
  g: Readonly<KerrFluidMetricSample>,
  solver: KerrFluid3D,
  work: KerrFluidWork,
  chol: Float64Array,
  floorExclusionFactor: number,
  out: CellPhysicsState,
): void {
  if (!evaluateKerrFluid(p, g, solver.eos, work)) {
    throw new KerrFluidError('invalid-state', 'Invalid primitive or metric state encountered during diagnostics')
  }
  if (!cholesky3x3(g, chol)) {
    throw new KerrFluidError('invalid-metric', 'Spatial metric is not positive definite during diagnostics')
  }
  const sg = sqrtGamma3D(g)
  const [dr, dTheta, dPhi] = solver.dx
  const g01 = g.g11 * g.beta1 + g.g12 * g.beta2 + g.g13 * g.beta3
  const g02 = g.g12 * g.beta1 + g.g22 * g.beta2 + g.g23 * g.beta3
  const g03 = g.g13 * g.beta1 + g.g23 * g.beta2 + g.g33 * g.beta3
  const g00 = -(g.alpha * g.alpha) + g.beta1 * g01 + g.beta2 * g02 + g.beta3 * g03

  const u0 = work.u[0]!, uR = work.u[1]!, uTheta = work.u[2]!, uPhi = work.u[3]!
  const uT = g00 * u0 + g01 * uR + g02 * uTheta + g03 * uPhi
  const uCovPhi = g03 * u0 + g.g13 * uR + g.g23 * uTheta + g.g33 * uPhi

  const b0 = work.bc[0]!, bR = work.bc[1]!, bTheta = work.bc[2]!, bPhi = work.bc[3]!
  const bT = g00 * b0 + g01 * bR + g02 * bTheta + g03 * bPhi
  const bCovPhi = g03 * b0 + g.g13 * bR + g.g23 * bTheta + g.g33 * bPhi

  // Eulerian orthonormal components ṽ = L^T v, B̃ = L^T B where γ = L L^T.
  const l11 = chol[0]!, l21 = chol[1]!, l22 = chol[2]!
  const l31 = chol[3]!, l32 = chol[4]!, l33 = chol[5]!
  const vt1 = l11 * p.v1 + l21 * p.v2 + l31 * p.v3
  const vt2 = l22 * p.v2 + l32 * p.v3
  const vt3 = l33 * p.v3
  const bt1 = l11 * p.b1 + l21 * p.b2 + l31 * p.b3
  const bt2 = l22 * p.b2 + l32 * p.b3
  const bt3 = l33 * p.b3

  // Exact Lorentz boost to fluid rest frame: b_co = B̃ / W + [W / (W + 1)] (ṽ · B̃) ṽ, satisfying |b_co|² = b².
  const W = work.W
  const vDotB = vt1 * bt1 + vt2 * bt2 + vt3 * bt3
  const boost = (W / (W + 1)) * vDotB
  const invW = 1 / W

  const b2 = work.b2
  const rhoh = work.rhoh
  const enthalpy = work.enthalpy
  const tRtHd = rhoh * uR * uT
  const tRtEm = b2 * uR * uT - bR * bT
  const tRPhiHd = rhoh * uR * uCovPhi
  const tRPhiEm = b2 * uR * uCovPhi - bR * bCovPhi

  const floors = solver.floors
  const isNearFloor = floors !== undefined && floorExclusionFactor > 0
    && (p.rho <= floorExclusionFactor * floors.density || p.p <= floorExclusionFactor * floors.pressure)

  out.rho = p.rho
  out.p = p.p
  out.b2 = b2
  out.rhoh = rhoh
  out.enthalpy = enthalpy
  out.W = W
  out.sigmaCold = b2 / p.rho
  out.sigmaHot = b2 / rhoh
  out.beta = b2 > 0 ? (2 * p.p) / b2 : Infinity
  out.betaInv = (0.5 * b2) / p.p
  out.alpha = g.alpha
  out.sqrtGamma = sg
  out.properVolume = sg * dr * dTheta * dPhi
  out.shellWeight = g.alpha * sg * dTheta * dPhi
  out.magneticAreaWeight = sg * dTheta * dPhi
  out.u0 = u0
  out.uR = uR
  out.uTheta = uTheta
  out.uPhi = uPhi
  out.uT = uT
  out.uCovPhi = uCovPhi
  out.omega = uPhi / u0
  out.bR = bR
  out.bT = bT
  out.bCovPhi = bCovPhi
  out.bCo1 = bt1 * invW + boost * vt1
  out.bCo2 = bt2 * invW + boost * vt2
  out.bCo3 = bt3 * invW + boost * vt3
  out.vEul1 = vt1
  out.tRtHd = tRtHd
  out.tRtEm = tRtEm
  out.tRPhiHd = tRPhiHd
  out.tRPhiEm = tRPhiEm
  out.bernoulliHd = -enthalpy * uT - 1
  out.bernoulliGeodesic = -uT - 1
  out.muTotal = uR > 0 ? -(tRtHd + tRtEm) / (p.rho * uR) : NaN
  out.isNearFloor = isNearFloor
}

/** Weighted quantile for q ∈ [0, 1] using midpoint CDF interpolation; returns NaN when no positive-weight finite samples exist. */
export function weightedQuantile(samples: readonly WeightedSample[], q: number): number {
  if (!(Number.isFinite(q) && q >= 0 && q <= 1)) {
    throw new KerrFluidError('invalid-input', `Quantile q must lie in [0, 1] (got ${q})`, {q})
  }
  const valid: WeightedSample[] = []
  let totalWeight = 0
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!
    if (Number.isFinite(s.value) && Number.isFinite(s.weight) && s.weight > 0) {
      valid.push(s)
      totalWeight += s.weight
    }
  }
  if (valid.length === 0 || !(totalWeight > 0)) return NaN
  valid.sort((a, b) => a.value - b.value)
  if (valid.length === 1 || q === 0) return valid[0]!.value
  if (q === 1) return valid[valid.length - 1]!.value

  const target = q * totalWeight
  let cum = 0
  let prevMid = 0
  let prevVal = valid[0]!.value
  for (let i = 0; i < valid.length; i++) {
    const s = valid[i]!
    const mid = cum + 0.5 * s.weight
    if (mid >= target) {
      if (i === 0) return s.value
      const span = mid - prevMid
      const frac = span > 0 ? (target - prevMid) / span : 0
      return prevVal + frac * (s.value - prevVal)
    }
    prevMid = mid
    prevVal = s.value
    cum += s.weight
  }
  return valid[valid.length - 1]!.value
}

export function weightedTripletQuantiles(samples: readonly WeightedSample[]): QuantileSummary {
  return {
    p10: weightedQuantile(samples, 0.1),
    p50: weightedQuantile(samples, 0.5),
    p90: weightedQuantile(samples, 0.9),
  }
}

export function createDiagnosticScratch(): {work: KerrFluidWork, chol: Float64Array, cell: CellPhysicsState} {
  return {
    work: new KerrFluidWork(),
    chol: new Float64Array(6),
    cell: createCellPhysicsState(),
  }
}
