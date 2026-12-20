// Tidal heating of a body on an eccentric or oblique orbit (0.49, docs/guides/world.md#physics-tidal-heating). SI units.
//
// A synchronously rotating secondary of radius R on an orbit of semi-major axis a and eccentricity e about a primary
// of mass M dissipates
//   Ė = (21/2) (k₂/Q) G M² R⁵ n e² / a⁶
// (Peale & Cassen 1978, "Contribution of tidal dissipation to lunar thermal history", Icarus 36, 245; Peale, Cassen &
// Reynolds 1979, Science 203, 892; Segatz et al. 1988, Icarus 75, 187, eq. 1 with −Im k₂ = k₂/Q), lowest order in e
// and a homogeneous body. With n² a³ = G(M + m) this is (21/2)(k₂/Q)(nR)⁵ e² / G times (M / (M + m))². A spin axis tilted by the
// obliquity ε adds (3/2)(k₂/Q) G M² R⁵ n sin² ε / a⁶ (Wisdom 2004, "Spin-orbit secondary resonance dynamics of
// Enceladus", AJ 128, 484). The same tides damp the eccentricity at de/dt = −(21/2)(k₂/Q)(M/m)(R/a)⁵ n e (Goldreich &
// Soter 1966; Murray & Dermott 1999 §4.12), which `tidalHeating` reports as a time scale.
//
// k₂/Q is the body's response: a measured value (`TIDAL_RESPONSE`), or the homogeneous Maxwell body of
// `maxwellLoveNumber`, whose complex rigidity μ̃ = μ / (1 − i μ / (η ω)) in the Kelvin–Love formula of `./physics/tide`
// (`elasticLoveNumbers`: k₂ = (3/2) / (1 + 19 μ̃ / (2 ρ g R))) gives k₂/Q = −Im k₂ at the forcing frequency ω = n
// (Segatz et al. 1988; Ross & Schubert 1987). Its elastic limit (η → ∞) is `elasticLoveNumbers`'s k₂ and its fluid limit
// (η → 0) 3/2; the dissipation peaks near η ω ≈ μ / (1 + s), s = 19 μ / 2ρgR, at k₂/Q ≈ (3/4) s / (1 + s).
// `tidalHeatingAt` takes the positions and velocities a host already has (the bodies of `equilibriumTide`) and
// derives a, e and n from the two-body orbit.
// Layers: the dissipation formula is physics for the given k₂/Q; the measured responses are data; the Maxwell body is a
// model (real interiors are layered and their rheology is not Maxwell at all frequencies). Limits: lowest order in e
// and ε, synchronous rotation, a homogeneous body, no resonance forcing of e (Io's e is held by Laplace resonance).

import {GRAVITATIONAL_CONSTANT} from '../core/physicalConstants'
import {elasticLoveNumbers} from './tide'

/** Measured tidal responses k₂/Q. */
export const TIDAL_RESPONSE = Object.freeze({
  /** Io, from its orbital acceleration: 0.015 ± 0.003 (Lainey et al. 2009, Nature 459, 957). */
  io: .015,
  /** The Moon, from lunar laser ranging: k₂ = 0.0242 and Q ≈ 38 at a month (Williams & Boggs 2015, JGR Planets 120, 689). */
  moon: .0242 / 38,
  /** Earth's solid body at the semidiurnal band, k₂ ≈ 0.30 and Q ≈ 280 (Ray, Eanes & Lemoine 2001, GJI 146, 917). */
  earthSolid: .3 / 280,
})

export interface MaxwellLoveNumber {
  /** Real part of k₂. */
  real: number
  /** Imaginary part of k₂ (negative: the tide lags). */
  imag: number
  /** |k₂|. */
  magnitude: number
  /** k₂/Q = −Im k₂. */
  k2OverQ: number
  /** Tidal lag angle, rad (arg of −k₂*). */
  lagRad: number
}

/**
 * Complex Love number k₂ of a homogeneous incompressible Maxwell body at forcing frequency `frequencyRadS` (rad/s):
 * Kelvin–Love k₂ = (3/2) / (1 + 19 μ̃ / (2ρgR)) with μ̃ = μ / (1 − i μ / (η ω)). Gravity defaults to the homogeneous
 * sphere's, as `elasticLoveNumbers`.
 */
export function maxwellLoveNumber(shearModulusPa: number, viscosityPas: number, densityKgM3: number, radiusM: number,
  frequencyRadS: number, gravityMs2?: number): MaxwellLoveNumber {
  // The viscosity may be Infinity (the elastic limit); everything else finite.
  if (![shearModulusPa, densityKgM3, radiusM, frequencyRadS].every(Number.isFinite) || !(shearModulusPa > 0 && viscosityPas > 0 && densityKgM3 > 0 && radiusM > 0 && frequencyRadS > 0) || !(gravityMs2 === undefined || gravityMs2 > 0))
    throw new RangeError('Maxwell Love number needs positive rigidity, viscosity, density, radius, frequency and gravity')
  // μ̃ = μ / (1 − i x), x = μ / (ηω): μ̃ = μ (1 + i x) / (1 + x²).
  const x = shearModulusPa / (viscosityPas * frequencyRadS)
  const {effectiveRigidity: s} = elasticLoveNumbers(shearModulusPa, densityKgM3, radiusM, gravityMs2)
  // 1 + s μ̃/μ = 1 + s (1 + i x) / (1 + x²) = A + i B
  const A = 1 + s / (1 + x * x), B = s * x / (1 + x * x), d = A * A + B * B
  const real = 1.5 * A / d, imag = -1.5 * B / d
  return {real, imag, magnitude: Math.hypot(real, imag), k2OverQ: -imag, lagRad: Math.atan2(-imag, real)}
}

export interface TidalOrbit {
  /** Mass of the primary raising the tide, kg. */
  primaryMassKg: number
  /** Mass of the heated body, kg (for n and the damping time; default 0). */
  massKg?: number
  /** Radius of the heated body, m. */
  radiusM: number
  semiMajorAxisM: number
  eccentricity: number
  /** Obliquity, rad. Default 0. */
  obliquityRad?: number
  /** k₂/Q of the heated body (`TIDAL_RESPONSE`, `maxwellLoveNumber`). */
  k2OverQ: number
}

export interface TidalHeating {
  /** Total dissipated power, W. */
  powerW: number
  /** Eccentricity part, W. */
  eccentricityW: number
  /** Obliquity part, W. */
  obliquityW: number
  /** Mean surface flux, W/m². */
  fluxWm2: number
  /** Mean motion, rad/s. */
  meanMotionRadS: number
  /** e / |de/dt|, s (Infinity when e = 0 or the mass is not given). */
  eccentricityDampingS: number
}

/** Tidal dissipation in a synchronous secondary (see the module notes). */
export function tidalHeating(orbit: TidalOrbit): TidalHeating {
  const {primaryMassKg: M, radiusM: R, semiMajorAxisM: a, eccentricity: e, k2OverQ} = orbit
  const m = orbit.massKg ?? 0, obl = orbit.obliquityRad ?? 0
  if (![M, m, R, a, e, obl, k2OverQ].every(Number.isFinite) || !(M > 0 && m >= 0 && R > 0 && a > R && e >= 0 && e < 1 && k2OverQ >= 0))
    throw new RangeError('Tidal heating needs positive masses and radius, a semi-major axis beyond the radius, an eccentricity in [0, 1) and a non-negative k2/Q')
  const G = GRAVITATIONAL_CONSTANT, n = Math.sqrt(G * (M + m) / a ** 3)
  const base = k2OverQ * G * M * M * R ** 5 * n / a ** 6
  const eccentricityW = 10.5 * base * e * e, obliquityW = 1.5 * base * Math.sin(obl) ** 2
  const rate = 10.5 * k2OverQ * (m > 0 ? M / m : Infinity) * (R / a) ** 5 * n
  return {powerW: eccentricityW + obliquityW, eccentricityW, obliquityW, fluxWm2: (eccentricityW + obliquityW) / (4 * Math.PI * R * R),
    meanMotionRadS: n, eccentricityDampingS: m > 0 && e > 0 && rate > 0 ? 1 / rate : Infinity}
}

export interface TidalBodyState {
  x: number, y: number, z?: number
  vx: number, vy: number, vz?: number
  /** kg */
  mass: number
}

/**
 * Tidal heating of `body` (with `radius`, m) by `source` from their positions (m) and velocities (m/s): the osculating
 * two-body orbit gives a, e and n (the bodies `equilibriumTide` takes, plus velocities). Throws when the pair is not
 * bound.
 */
export function tidalHeatingAt(body: TidalBodyState & {radius: number}, source: TidalBodyState, k2OverQ: number, obliquityRad = 0): TidalHeating & {semiMajorAxisM: number, eccentricity: number} {
  const rx = body.x - source.x, ry = body.y - source.y, rz = (body.z ?? 0) - (source.z ?? 0)
  const vx = body.vx - source.vx, vy = body.vy - source.vy, vz = (body.vz ?? 0) - (source.vz ?? 0)
  if (![rx, ry, rz, vx, vy, vz, body.mass, source.mass, body.radius].every(Number.isFinite)) throw new RangeError('Tidal heating needs finite states')
  const mu = GRAVITATIONAL_CONSTANT * (body.mass + source.mass), r = Math.hypot(rx, ry, rz), v2 = vx * vx + vy * vy + vz * vz
  const energy = v2 / 2 - mu / r
  if (!(energy < 0)) throw new RangeError('Tidal heating needs a bound orbit')
  const a = -mu / (2 * energy)
  const hx = ry * vz - rz * vy, hy = rz * vx - rx * vz, hz = rx * vy - ry * vx, h2 = hx * hx + hy * hy + hz * hz
  const e = Math.sqrt(Math.max(0, 1 - h2 / (mu * a)))
  return {...tidalHeating({primaryMassKg: source.mass, massKg: body.mass, radiusM: body.radius, semiMajorAxisM: a, eccentricity: e, obliquityRad, k2OverQ}),
    semiMajorAxisM: a, eccentricity: e}
}
