// Relativistic jet kinematics, Lorentz beaming, aberration, superluminal motion and covariant flux/field transformations.
//
// References: Rees (1966, Nature 211, 468); Rybicki & Lightman (1979, §4.8); Blandford & Königl (1979, ApJ 232, 34);
// Lind & Blandford (1985, ApJ 295, 358); Urry & Padovani (1995, PASP 107, 803); Lyutikov, Pariev & Gabuzda (2005, MNRAS 360, 869).
//
// Units: dimensionless speeds β = v/c, viewing angles θ in radians measured from the jet velocity vector to the line of
// sight (0 = approaching head-on, π = receding), SI frequencies (Hz) and lengths (m). Inputs are never mutated.

/** Bulk motion specified by either dimensionless speed β ∈ [0, 1) or Lorentz factor Γ ≥ 1. */
export type JetVelocityInput = { readonly beta: number } | { readonly lorentz: number }

export type JetEmissionGeometry = 'continuous' | 'blob'

export interface JetBeamingState {
  /** Dimensionless bulk speed β = v / c. */
  beta: number
  /** Bulk Lorentz factor Γ = (1 − β²)⁻¹ᐟ². */
  lorentz: number
  /** Viewing angle θ in the central-engine frame, radians ∈ [0, π]. */
  viewingAngleRad: number
  /** Cosmological redshift z ≥ 0. */
  cosmologicalRedshift: number
  /** Local relativistic Doppler factor δ = [Γ (1 − β cos θ)]⁻¹ (excluding cosmological redshift). */
  doppler: number
  /** Observed redshift factor g = ν_obs / ν' = δ / (1 + z), matching `TransferRays.redshift`. */
  observedRedshift: number
  /** Aberrated viewing angle θ' in the comoving fluid frame, radians ∈ [0, π]. */
  comovingAngleRad: number
  /** Apparent transverse speed β_app = β sin θ / (1 − β cos θ) in units of c. */
  apparentSpeedC: number
  /** Receding counter-jet Doppler factor δ_counter = [Γ (1 + β cos θ)]⁻¹. */
  counterDoppler: number
  /** Counter-jet apparent transverse speed β sin θ / (1 + β cos θ) in units of c. */
  counterApparentSpeedC: number
}

export interface JetBeamingOptions {
  /** Cosmological redshift z ≥ 0 (default 0). */
  cosmologicalRedshift?: number
}

/** Resolve {beta} or {lorentz} without loss of precision at ultra-relativistic Γ. */
export function resolveJetVelocity(v: JetVelocityInput): { beta: number, lorentz: number } {
  if ('lorentz' in v) {
    const g = v.lorentz
    if (!(Number.isFinite(g) && g >= 1)) throw new RangeError(`jetBeaming: Lorentz factor must be finite and ≥ 1 (got ${g})`)
    const beta = g === 1 ? 0 : Math.sqrt((g - 1) * (g + 1)) / g
    return {beta, lorentz: g}
  }
  const b = v.beta
  if (!(Number.isFinite(b) && b >= 0 && b < 1)) throw new RangeError(`jetBeaming: speed β must be finite and in [0, 1) (got ${b})`)
  const lorentz = b === 0 ? 1 : 1 / Math.sqrt((1 - b) * (1 + b))
  return {beta: b, lorentz}
}

/**
 * Compute 1 − β cos θ without catastrophic cancellation when β → 1 and θ → 0:
 *   1 − β cos θ = (1 − β) + β (1 − cos θ) = 1 / [Γ² (1 + β)] + 2 β sin²(θ / 2).
 */
export function oneMinusBetaCos(beta: number, lorentz: number, viewingAngleRad: number): number {
  const sinHalf = Math.sin(0.5 * viewingAngleRad)
  return 1 / (lorentz * lorentz * (1 + beta)) + 2 * beta * sinHalf * sinHalf
}

function assertAngle(theta: number): void {
  if (!(Number.isFinite(theta) && theta >= 0 && theta <= Math.PI))
    throw new RangeError(`jetBeaming: viewing angle must be finite and in [0, π] (got ${theta})`)
}

function assertRedshift(z: number): void {
  if (!(Number.isFinite(z) && z >= 0))
    throw new RangeError(`jetBeaming: cosmological redshift must be finite and ≥ 0 (got ${z})`)
}

/** Relativistic Doppler factor δ = [Γ (1 − β cos θ)]⁻¹ (and g = δ / (1 + z) when cosmologicalRedshift is provided). */
export function relativisticDopplerFactor(velocity: JetVelocityInput, viewingAngleRad: number, cosmologicalRedshift = 0): number {
  assertAngle(viewingAngleRad)
  assertRedshift(cosmologicalRedshift)
  const {beta, lorentz} = resolveJetVelocity(velocity)
  return 1 / ((1 + cosmologicalRedshift) * lorentz * oneMinusBetaCos(beta, lorentz, viewingAngleRad))
}

/** Full kinematic and relativistic beaming diagnostics for a jet moving at `velocity` viewed at `viewingAngleRad`. */
export function jetBeaming(velocity: JetVelocityInput, viewingAngleRad: number, options: JetBeamingOptions = {}): JetBeamingState {
  assertAngle(viewingAngleRad)
  const z = options.cosmologicalRedshift ?? 0
  assertRedshift(z)
  const {beta, lorentz} = resolveJetVelocity(velocity)
  const denom = oneMinusBetaCos(beta, lorentz, viewingAngleRad)
  const doppler = 1 / (lorentz * denom)
  const cosT = Math.cos(viewingAngleRad)
  const sinT = Math.sin(viewingAngleRad)
  const cosPrime = (cosT - beta) / denom
  const sinPrime = Math.min(1, Math.max(0, doppler * sinT))
  const comovingAngleRad = Math.atan2(sinPrime, cosPrime)
  const apparentSpeedC = beta * sinT / denom
  const counterDenom = oneMinusBetaCos(beta, lorentz, Math.PI - viewingAngleRad)
  const counterDoppler = 1 / (lorentz * counterDenom)
  const counterApparentSpeedC = beta * sinT / counterDenom
  return {
    beta, lorentz, viewingAngleRad, cosmologicalRedshift: z,
    doppler, observedRedshift: doppler / (1 + z),
    comovingAngleRad, apparentSpeedC, counterDoppler, counterApparentSpeedC,
  }
}

/**
 * Critical viewing angle θ_* = arccos β = arcsin(1/Γ) that maximizes apparent superluminal speed:
 * β_app,max = Γ β = √(Γ² − 1), where δ = Γ and θ' = π/2.
 */
export function maxApparentSpeed(velocity: JetVelocityInput): {
  angleRad: number
  apparentSpeedC: number
  doppler: number
} {
  const {beta, lorentz} = resolveJetVelocity(velocity)
  return {
    angleRad: Math.asin(1 / lorentz),
    apparentSpeedC: lorentz * beta,
    doppler: lorentz,
  }
}

/**
 * Flux-density boosting exponent p + α for power-law emission F'_ν' ∝ ν'^{−α} at fixed observed frequency:
 * p = 2 for a continuous steady jet (Lind & Blandford 1985), p = 3 for a discrete moving blob/knot.
 */
export function beamingFluxExponent(spectralIndexAlpha: number, geometry: JetEmissionGeometry = 'continuous'): number {
  if (!Number.isFinite(spectralIndexAlpha)) throw new RangeError(`jetBeaming: spectral index must be finite (got ${spectralIndexAlpha})`)
  if (geometry !== 'continuous' && geometry !== 'blob') throw new RangeError(`jetBeaming: unknown geometry ${String(geometry)}`)
  return (geometry === 'continuous' ? 2 : 3) + spectralIndexAlpha
}

/**
 * Monochromatic flux-density boosting factor δ^{p + α} at fixed observed frequency (relative to a stationary emitter
 * at the same cosmological redshift), for power-law spectrum F_ν ∝ ν^{−α}.
 */
export function beamingFluxBoost(
  velocity: JetVelocityInput,
  viewingAngleRad: number,
  spectralIndexAlpha: number,
  geometry: JetEmissionGeometry = 'continuous',
): number {
  const delta = relativisticDopplerFactor(velocity, viewingAngleRad)
  return delta ** beamingFluxExponent(spectralIndexAlpha, geometry)
}

/**
 * Twin-jet approaching-to-receding flux ratio R_J = (δ_+ / δ_-)^{p + α} = [(1 + β cos θ) / (1 − β cos θ)]^{p + α},
 * independent of cosmological redshift.
 */
export function jetCounterJetRatio(
  velocity: JetVelocityInput,
  viewingAngleRad: number,
  spectralIndexAlpha: number,
  geometry: JetEmissionGeometry = 'continuous',
): number {
  assertAngle(viewingAngleRad)
  const {beta, lorentz} = resolveJetVelocity(velocity)
  const exp = beamingFluxExponent(spectralIndexAlpha, geometry)
  const approachDenom = oneMinusBetaCos(beta, lorentz, viewingAngleRad)
  const recedeDenom = oneMinusBetaCos(beta, lorentz, Math.PI - viewingAngleRad)
  return (recedeDenom / approachDenom) ** exp
}

/**
 * Transform comoving specific intensity I'_ν'(ν') to observed specific intensity I_obs(ν_obs) = g³ I'_ν'(ν_obs / g),
 * where g = δ / (1 + z) is the exact invariant redshift factor (I_ν / ν³ = const).
 */
export function boostSpecificIntensity(comovingIntensity: number, observedRedshiftG: number): number {
  if (!(Number.isFinite(comovingIntensity) && comovingIntensity >= 0))
    throw new RangeError(`jetBeaming: comoving intensity must be finite and ≥ 0 (got ${comovingIntensity})`)
  if (!(Number.isFinite(observedRedshiftG) && observedRedshiftG > 0))
    throw new RangeError(`jetBeaming: observed redshift g must be finite and > 0 (got ${observedRedshiftG})`)
  return comovingIntensity * observedRedshiftG ** 3
}

/**
 * Comoving proper path length ℓ = Δs_lab / δ across a host-frame path step Δs_lab through a moving jet.
 * Uses the local Doppler factor δ (not g = δ/(1+z)), because Δs_lab is already measured in the host-galaxy frame.
 */
export function jetComovingPathLengthM(labPathM: number, localDoppler: number): number {
  if (!(Number.isFinite(labPathM) && labPathM >= 0))
    throw new RangeError(`jetBeaming: lab path length must be finite and ≥ 0 (got ${labPathM})`)
  if (!(Number.isFinite(localDoppler) && localDoppler > 0))
    throw new RangeError(`jetBeaming: local Doppler factor must be finite and > 0 (got ${localDoppler})`)
  return labPathM / localDoppler
}

/**
 * Azimuth-averaged RMS component of a comoving helical magnetic field perpendicular to the aberrated line of sight:
 *   ⟨B'_⊥²⟩_φ = B'² [1 − cos²θ' cos²ψ' − ½ sin²θ' sin²ψ']
 * where ψ' = atan2(|B'_φ|, |B'_p|) is the comoving magnetic pitch angle and θ' is the aberrated viewing angle.
 * For an isotropic tangled field, use `tangledPerpendicularFieldT(B') = √(2/3) B'`.
 */
export function helicalPerpendicularFieldT(comovingPoloidalT: number, comovingToroidalT: number, comovingAngleRad: number): number {
  if (!(Number.isFinite(comovingPoloidalT) && Number.isFinite(comovingToroidalT)))
    throw new RangeError('jetBeaming: magnetic field components must be finite')
  assertAngle(comovingAngleRad)
  const bp2 = comovingPoloidalT * comovingPoloidalT
  const bphi2 = comovingToroidalT * comovingToroidalT
  const b2 = bp2 + bphi2
  if (b2 === 0) return 0
  const cosP = Math.cos(comovingAngleRad)
  const sinP = Math.sin(comovingAngleRad)
  // bp² sin²θ' + bphi² (1 − ½ sin²θ') = bp² sin²θ' + bphi² (cos²θ' + ½ sin²θ')
  return Math.sqrt(Math.max(0, bp2 * sinP * sinP + bphi2 * (cosP * cosP + 0.5 * sinP * sinP)))
}

/** RMS perpendicular field component √(2/3) B' for an isotropic tangled comoving magnetic field (matches total Liénard power). */
export function tangledPerpendicularFieldT(comovingFieldT: number): number {
  if (!(Number.isFinite(comovingFieldT) && comovingFieldT >= 0))
    throw new RangeError(`jetBeaming: comoving field strength must be finite and ≥ 0 (got ${comovingFieldT})`)
  return Math.sqrt(2 / 3) * comovingFieldT
}
