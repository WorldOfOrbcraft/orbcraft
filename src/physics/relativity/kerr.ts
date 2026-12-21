// Analytic Kerr black-hole diagnostics in SI units (vacuum, stationary, uncharged; Boyer–Lindquist radius r).
//
// A hole of mass M and dimensionless spin χ = cJ/(G M²) ∈ [0, 1] has the gravitational radius Rg = G M / c² and the time
// scale Rg / c. Everything below is closed form in ρ = r / Rg and χ, then scaled to metres, seconds and m² s⁻¹:
//   horizons          r± = Rg (1 ± √(1 − χ²))                           (BPT 1972, eq. 2.9; Kerr 1963)
//   static limit      r_E(θ) = Rg (1 + √(1 − χ² cos²θ))                 (BPT 1972, §II; equatorial value 2 Rg)
//   photon orbit      r_ph = 2 Rg {1 + cos[(2/3) arccos(∓χ)]}           (BPT 1972, eq. 2.18)
//   marginally bound  r_mb = Rg (2 ∓ χ + 2 √(1 ∓ χ))                    (BPT 1972, eq. 2.20)
//   ISCO              r_isco = Rg {3 + Z₂ ∓ √[(3 − Z₁)(3 + Z₁ + 2 Z₂)]}  (BPT 1972, eqs. 2.21, 2.22)
//   circular geodesic Ω = ±1/(ρ^{3/2} ± χ), E = (1 − 2/ρ ± χ ρ^{-3/2}) / √D,
//                     L = (ρ² ∓ 2χ √ρ + χ²) / (ρ^{3/2} √D), D = 1 − 3/ρ ± 2χ ρ^{-3/2}   (BPT 1972, eqs. 2.12–2.16)
// The upper sign is the prograde orbit (orbital angular momentum parallel to the hole's spin), the lower one retrograde.
// Equation numbers follow the printed paper; docs/relativity/kerr.md lists what was checked against which source.
//
// Layers: these are exact solutions of the Kerr geodesic equations, not a simulation. They describe test particles and
// photons of a hole in isolation; accretion-disc physics, self-force and non-vacuum matter are out of scope. Limits:
// the hole is exactly extremal only for χ === 1 (no tolerance is applied), χ > 1 has no horizon and is rejected, and
// near χ → 1 the prograde radii all tend to the horizon radius Rg with infinite-slope conditioning, so the absolute
// float64 error grows like ε^{1/3}. Input is never mutated.

import {GRAVITATIONAL_CONSTANT, SPEED_OF_LIGHT_MS as SPEED_OF_LIGHT_M_S} from '../../core/physicalConstants'

/** Speed of light in vacuum, m s⁻¹ (exact SI definition). `core/physicalConstants` carries only G. */
export {SPEED_OF_LIGHT_M_S}

/** Orbit sense relative to the hole's spin axis. */
export type KerrSense = 'prograde' | 'retrograde'
/**
 * subextremal 0 ≤ χ < 1 (two horizons); extremal χ === 1 (degenerate horizon, zero surface gravity);
 * naked-singularity χ > 1 (no horizon, not a black hole); invalid for non-finite or non-positive mass or a negative,
 * NaN or infinite spin.
 */
export type KerrDomain = 'subextremal' | 'extremal' | 'naked-singularity' | 'invalid'
/**
 * stable: radial epicyclic frequency² > 0; marginal: exactly at the ISCO polynomial's root; unstable: below the ISCO
 * but above the photon orbit (the circular geodesic exists, a radial perturbation grows).
 */
export type KerrOrbitStability = 'stable' | 'marginal' | 'unstable'

export interface KerrScales {
  /** Gravitational radius G M / c², metres. */
  gravitationalRadiusM: number
  /** G M / c³, seconds. */
  timeS: number
}

export interface KerrBlackHole extends KerrScales {
  massKg: number
  /** χ = c J / (G M²). */
  spin: number
  domain: 'subextremal' | 'extremal'
  /** Angular momentum J = χ G M² / c, kg m² s⁻¹. */
  angularMomentumKgM2S: number
  /** a = J / (M c) = χ Rg, metres. */
  spinLengthM: number
  outerHorizonRadiusM: number
  innerHorizonRadiusM: number
  /** Equatorial static limit, 2 Rg. */
  equatorialStaticLimitRadiusM: number
  /** Horizon area 4π (r₊² + a²), m². */
  horizonAreaM2: number
  /** Irreducible mass M √[(1 + √(1 − χ²)) / 2], kg (Christodoulou 1970). */
  irreducibleMassKg: number
  /** Surface gravity c² (r₊ − r₋) / [2 (r₊² + a²)], m s⁻²; zero for the extremal hole. */
  surfaceGravityMs2: number
  /** Angular velocity of the horizon c a / (r₊² + a²), rad s⁻¹. */
  horizonAngularVelocityRadS: number
}

export interface KerrCircularOrbit {
  radiusM: number
  sense: KerrSense
  /** Specific energy E / (μ c²) at infinity (dimensionless); < 1 means bound. */
  specificEnergy: number
  /** Specific angular momentum about the spin axis, m² s⁻¹; positive prograde, negative retrograde. */
  specificAngularMomentumM2S: number
  /** Coordinate angular velocity dφ/dt, rad s⁻¹; positive prograde, negative retrograde (about +spin axis). */
  angularVelocityRadS: number
  /** |Ω| / 2π, Hz. */
  frequencyHz: number
  /** 2π / |Ω|, seconds of coordinate time at infinity. */
  periodS: number
  /** Radial epicyclic frequency squared as seen from infinity, s⁻²; negative where the orbit is unstable. */
  radialEpicyclicFrequency2S2: number
  stability: KerrOrbitStability
  /** E < 1 (bound; only true for r > r_mb). */
  bound: boolean
}

export interface KerrCharacteristicOrbits {
  sense: KerrSense
  photonOrbitRadiusM: number
  marginallyBoundRadiusM: number
  iscoRadiusM: number
  /** Orbit at the ISCO; its specific energy gives the radiative efficiency 1 − E_isco. */
  isco: KerrCircularOrbit
  /** 1 − E_isco: the fraction of rest energy released by a particle reaching the ISCO (Novikov–Thorne 1973). */
  iscoBindingEnergyFraction: number
}

/** Classify mass and spin without throwing. */
export function kerrDomain(massKg: number, spin: number): KerrDomain {
  if (!Number.isFinite(massKg) || massKg <= 0 || Number.isNaN(spin) || spin < 0 || spin === Infinity) return 'invalid'
  if (spin > 1) return 'naked-singularity'
  return spin === 1 ? 'extremal' : 'subextremal'
}

function assertBlackHole(massKg: number, spin: number): void {
  const d = kerrDomain(massKg, spin)
  if (d === 'invalid') throw new RangeError(`Kerr: mass must be finite and > 0 and spin finite and ≥ 0 (mass ${massKg} kg, spin ${spin})`)
  if (d === 'naked-singularity') throw new RangeError(`Kerr: spin ${spin} > 1 has no horizon (naked singularity)`)
}

/** Gravitational radius G M / c² and time G M / c³ of a mass. */
export function kerrScales(massKg: number): KerrScales {
  if (!Number.isFinite(massKg) || massKg <= 0) throw new RangeError(`Kerr: mass must be finite and > 0 (got ${massKg})`)
  const gravitationalRadiusM = GRAVITATIONAL_CONSTANT * massKg / (SPEED_OF_LIGHT_M_S * SPEED_OF_LIGHT_M_S)
  return {gravitationalRadiusM, timeS: gravitationalRadiusM / SPEED_OF_LIGHT_M_S}
}

// Dimensionless radii in units of Rg, χ in [0, 1]; s is +1 for prograde and −1 for retrograde.
const sign = (sense: KerrSense) => (sense === 'prograde' ? 1 : -1)
const horizonRoot = (chi: number) => Math.sqrt((1 - chi) * (1 + chi))

function photonRho(chi: number, s: number): number {
  return 2 * (1 + Math.cos(2 / 3 * Math.acos(-s * chi)))
}
function marginallyBoundRho(chi: number, s: number): number {
  return 2 - s * chi + 2 * Math.sqrt(1 - s * chi)
}
function iscoRho(chi: number, s: number): number {
  const c2 = chi * chi
  const z1 = 1 + Math.cbrt(1 - c2) * (Math.cbrt(1 + chi) + Math.cbrt(1 - chi))
  const z2 = Math.sqrt(3 * c2 + z1 * z1)
  return 3 + z2 - s * Math.sqrt((3 - z1) * (3 + z1 + 2 * z2))
}

/** Horizons, static limit, area, surface gravity and angular velocity of the hole. */
export function kerrBlackHole(massKg: number, spin: number): KerrBlackHole {
  assertBlackHole(massKg, spin)
  const {gravitationalRadiusM: rg, timeS} = kerrScales(massKg)
  const root = horizonRoot(spin), rPlus = 1 + root, rMinus = 1 - root
  const a2 = spin * spin
  const denom = rPlus * rPlus + a2 // (r₊² + a²) / Rg²  = 2 r₊ / Rg
  return {
    massKg, spin, domain: spin === 1 ? 'extremal' : 'subextremal',
    gravitationalRadiusM: rg, timeS,
    angularMomentumKgM2S: spin * GRAVITATIONAL_CONSTANT * massKg * massKg / SPEED_OF_LIGHT_M_S,
    spinLengthM: spin * rg,
    outerHorizonRadiusM: rPlus * rg,
    innerHorizonRadiusM: rMinus * rg,
    equatorialStaticLimitRadiusM: 2 * rg,
    horizonAreaM2: 4 * Math.PI * denom * rg * rg,
    irreducibleMassKg: massKg * Math.sqrt(rPlus / 2),
    surfaceGravityMs2: SPEED_OF_LIGHT_M_S * SPEED_OF_LIGHT_M_S * (2 * root) / (2 * denom * rg),
    horizonAngularVelocityRadS: SPEED_OF_LIGHT_M_S * spin / (denom * rg)
  }
}

/** Static limit (outer boundary of the ergosphere) at colatitude θ (default the equator): Rg (1 + √(1 − χ² cos²θ)). */
export function kerrStaticLimitRadiusM(massKg: number, spin: number, colatitudeRad = Math.PI / 2): number {
  assertBlackHole(massKg, spin)
  if (!Number.isFinite(colatitudeRad)) throw new RangeError(`Kerr: colatitude must be finite (got ${colatitudeRad})`)
  const c = Math.cos(colatitudeRad)
  return kerrScales(massKg).gravitationalRadiusM * (1 + Math.sqrt(1 - spin * spin * c * c))
}

/** Equatorial circular photon orbit. */
export function kerrPhotonOrbitRadiusM(massKg: number, spin: number, sense: KerrSense = 'prograde'): number {
  assertBlackHole(massKg, spin)
  return kerrScales(massKg).gravitationalRadiusM * photonRho(spin, sign(sense))
}
/** Equatorial marginally bound circular orbit (E = 1, the innermost bound-or-parabolic one). */
export function kerrMarginallyBoundRadiusM(massKg: number, spin: number, sense: KerrSense = 'prograde'): number {
  assertBlackHole(massKg, spin)
  return kerrScales(massKg).gravitationalRadiusM * marginallyBoundRho(spin, sign(sense))
}
/** Equatorial innermost stable circular orbit (marginally stable orbit). */
export function kerrIscoRadiusM(massKg: number, spin: number, sense: KerrSense = 'prograde'): number {
  assertBlackHole(massKg, spin)
  return kerrScales(massKg).gravitationalRadiusM * iscoRho(spin, sign(sense))
}

/**
 * Equatorial circular timelike geodesic at Boyer–Lindquist radius `radiusM`, or `null` when none exists: that is for
 * r ≤ r_ph of the sense (the denominator D is ≤ 0; this also covers r ≤ the horizon) or a non-finite radius.
 * Orbits between r_ph and the ISCO exist but are unstable; the result's `stability` says so.
 */
export function kerrCircularOrbit(massKg: number, spin: number, radiusM: number, sense: KerrSense = 'prograde'): KerrCircularOrbit | null {
  assertBlackHole(massKg, spin)
  if (!Number.isFinite(radiusM)) return null
  const {gravitationalRadiusM: rg, timeS} = kerrScales(massKg)
  const s = sign(sense), rho = radiusM / rg
  if (!(rho > photonRho(spin, s))) return null
  const sq = Math.sqrt(rho), rho32 = rho * sq
  const d = 1 - 3 / rho + 2 * s * spin / rho32
  const sd = Math.sqrt(d)
  const e = (1 - 2 / rho + s * spin / rho32) / sd
  const l = s * (rho * rho - 2 * s * spin * sq + spin * spin) / (rho32 * sd) // specific L / Rg c; sign: s
  const omega = s / (rho32 + s * spin) // dimensionless, signed
  // BPT stability polynomial /ρ²: 1 − 6/ρ + 8 s χ ρ^{-3/2} − 3 χ²/ρ² (> 0 stable); κ_r² = Ω² × it, in units (c/Rg)².
  const stab = 1 - 6 / rho + 8 * s * spin / rho32 - 3 * spin * spin / (rho * rho)
  const iscoRho_ = iscoRho(spin, s)
  const stability: KerrOrbitStability = rho === iscoRho_ ? 'marginal' : rho > iscoRho_ ? 'stable' : 'unstable'
  const omegaS = omega / timeS
  return {
    radiusM, sense,
    specificEnergy: e,
    specificAngularMomentumM2S: l * rg * SPEED_OF_LIGHT_M_S,
    angularVelocityRadS: omegaS,
    frequencyHz: Math.abs(omegaS) / (2 * Math.PI),
    periodS: 2 * Math.PI / Math.abs(omegaS),
    radialEpicyclicFrequency2S2: omega * omega * stab / (timeS * timeS),
    stability,
    bound: e < 1
  }
}

/** Photon, marginally bound and innermost stable orbit radii of one sense, plus the ISCO's orbit and efficiency. */
export function kerrCharacteristicOrbits(massKg: number, spin: number, sense: KerrSense = 'prograde'): KerrCharacteristicOrbits {
  assertBlackHole(massKg, spin)
  const rg = kerrScales(massKg).gravitationalRadiusM, s = sign(sense)
  const iscoRadiusM = rg * iscoRho(spin, s)
  // An extremal prograde ISCO sits at ρ = 1 = r_ph where D = 0 (E → 1/√3 as a limit); evaluate it from the closed
  // limit instead of returning null, because the limit exists and is the standard extremal value.
  let isco = kerrCircularOrbit(massKg, spin, iscoRadiusM, sense)
  if (!isco && spin === 1 && s > 0) {
    const t = kerrScales(massKg).timeS
    isco = {
      radiusM: iscoRadiusM, sense,
      specificEnergy: 1 / Math.sqrt(3),
      specificAngularMomentumM2S: 2 / Math.sqrt(3) * rg * SPEED_OF_LIGHT_M_S,
      angularVelocityRadS: .5 / t, frequencyHz: .5 / t / (2 * Math.PI), periodS: 4 * Math.PI * t,
      radialEpicyclicFrequency2S2: 0, stability: 'marginal', bound: true
    }
  }
  if (!isco) throw new RangeError('Kerr: ISCO orbit is undefined')
  return {
    sense,
    photonOrbitRadiusM: rg * photonRho(spin, s),
    marginallyBoundRadiusM: rg * marginallyBoundRho(spin, s),
    iscoRadiusM, isco,
    iscoBindingEnergyFraction: 1 - isco.specificEnergy
  }
}
