// Equilibrium body tide with a Love number (0.31, docs/sim-0310.md §6). Pure arithmetic in the caller's units: only
// the mass ratio and the distance over the radius enter, so any consistent length and mass units work.
//
// The degree-2 tidal potential of a point mass M at distance d, on the surface of a body of mass m and radius R, is
// W₂ = (G M R² / d³) P₂(cos θ), θ measured from the direction to M. The body's surface rises by h₂ W₂ / g with
// g = G m / R², the equilibrium (zero-lag) tide (Love 1911, "Some problems of geodynamics"; Murray & Dermott 1999,
// "Solar System Dynamics", §4.9 and §4.11):
//
//   δr(θ) = h₂ q R P₂(cos θ),   q = (M / m)(R / d)³.
//
// P₂ runs from 1 (toward and away from M) to −½ (the ring across), so the long semiaxis exceeds the short ones by
// (a − c)/R = (3/2) h₂ q. A homogeneous fluid body has h₂ = 5/2, which gives the (15/4) q of gpu/tide's
// `equilibriumElongation`; a homogeneous incompressible elastic sphere of rigidity μ has h₂ = (5/2) / (1 + μ̃),
// μ̃ = 19 μ / (2 ρ g R) (Kelvin 1863; Love 1911 §31). Measured values of real bodies are in `LOVE_H2`.
//
// To first order the figure is the volume-keeping prolate spheroid a = R(1 + 2ε/3), b = c = R(1 − ε/3), ε = (a − c)/R.
// Validity: linear in q, so for ε up to about 0.1 (the next order is about ε² R); a fluid body has no equilibrium
// inside the Roche limit d_R = 2.455 R (M / m)^(1/3) (Chandrasekhar 1969, "Ellipsoidal figures of equilibrium", ch. 8),
// and a real body there needs its strength. No lag, no rotation, a single source.

export type TideVector = [number, number, number]

export interface TideBody {
  x: number, y: number, z?: number
  /** Mass, caller units (only the ratio to the source's mass enters). */
  mass: number
  /** Mean radius, caller length units. */
  radius: number
}

export interface TideSource {
  x: number, y: number, z?: number
  mass: number
}

/** Measured degree-2 Love numbers h₂ (radial displacement). */
export const LOVE_H2 = Object.freeze({
  /** Homogeneous strengthless fluid body. */
  fluid: 2.5,
  /** Earth, the nominal value of the IERS Conventions (2010), Petit & Luzum, §7.1.1 (degree-2, period-independent part). */
  earth: 0.6078,
  /** Moon, Mazarico et al. 2014, "Detection of the lunar body tide by the Lunar Orbiter Laser Altimeter", GRL 41, 2282: 0.0371 ± 0.0033. */
  moon: 0.0371,
})

/** Coefficient of the fluid Roche limit d_R = ROCHE_FLUID R (M / m)^(1/3) (Chandrasekhar 1969). */
export const ROCHE_FLUID = 2.455

/** Love numbers of a homogeneous incompressible elastic sphere (Kelvin 1863; Love 1911), SI inputs. */
export function elasticLoveNumbers(shearModulusPa: number, densityKgM3: number, radiusM: number, gravityMs2?: number): {h2: number, k2: number, effectiveRigidity: number} {
  const g = gravityMs2 ?? 6.674e-11 * densityKgM3 * 4 / 3 * Math.PI * radiusM
  if (!(shearModulusPa >= 0 && densityKgM3 > 0 && radiusM > 0 && g > 0) || ![shearModulusPa, densityKgM3, radiusM, g].every(Number.isFinite))
    throw new RangeError('Elastic Love numbers need a non-negative rigidity and positive density, radius and gravity')
  const effectiveRigidity = 19 * shearModulusPa / (2 * densityKgM3 * g * radiusM)
  return {h2: 2.5 / (1 + effectiveRigidity), k2: 1.5 / (1 + effectiveRigidity), effectiveRigidity}
}

export interface EquilibriumTideOptions {
  /** Love number h₂. Default 5/2 (fluid). See `LOVE_H2` and `elasticLoveNumbers`. */
  h2?: number
  /** Clamp the elongation at its value at the fluid Roche limit (an illustrative cap for drawing a body that has crossed
   * it). Default false. */
  capAtRoche?: boolean
}

export type TideRegime = 'linear' | 'strong' | 'inside-roche'

export interface EquilibriumTide {
  /** Unit vector from the body's centre toward the source, in the inputs' axes (the long axis of the figure). */
  axis: TideVector
  /** Distance between the centres, caller length units. */
  distance: number
  /** q = (M / m)(R / d)³. */
  forcing: number
  h2: number
  /** (a − c) / R of the drawn figure: `linearElongation`, or the Roche value with `capAtRoche`. */
  elongation: number
  /** (3/2) h₂ q, uncapped. */
  linearElongation: number
  /** Height of the tidal bulge under the source, h₂ q R, caller length units (uncapped). */
  bulge: number
  /** Semiaxes a (along `axis`), b and c of the volume-keeping prolate figure, caller length units. */
  semiaxes: TideVector
  /** Semiaxes over the long one, [1, c/a, c/a], as gpu/tide's `TidalFigure.ratios`. */
  ratios: TideVector
  /** Fluid Roche distance ROCHE_FLUID R (M / m)^(1/3), caller length units. */
  rocheDistance: number
  /** 'linear' when the first-order figure holds (ε ≤ 0.1 outside the Roche limit), 'strong' when ε exceeds 0.1
   * outside it, 'inside-roche' within it (no fluid equilibrium). */
  regime: TideRegime
}

/** Equilibrium tide raised on `body` by `source`. */
export function equilibriumTide(body: TideBody, source: TideSource, options: EquilibriumTideOptions = {}): EquilibriumTide {
  const h2 = options.h2 ?? LOVE_H2.fluid
  const dx = source.x - body.x, dy = source.y - body.y, dz = (source.z ?? 0) - (body.z ?? 0), d = Math.hypot(dx, dy, dz)
  if (![body.x, body.y, body.z ?? 0, source.x, source.y, source.z ?? 0, body.mass, body.radius, source.mass, h2].every(Number.isFinite) ||
      !(body.mass > 0 && body.radius > 0 && source.mass > 0 && h2 >= 0))
    throw new RangeError('Tide needs finite positions, positive masses and radius and a non-negative h2')
  if (!(d > body.radius)) throw new RangeError('Tide needs the source outside the body')
  const R = body.radius, ratio = source.mass / body.mass, forcing = ratio * (R / d) ** 3
  const linearElongation = 1.5 * h2 * forcing, rocheDistance = ROCHE_FLUID * R * Math.cbrt(ratio)
  const elongation = options.capAtRoche ? Math.min(linearElongation, 1.5 * h2 / ROCHE_FLUID ** 3) : linearElongation
  const a = R * (1 + 2 * elongation / 3), c = R * Math.max(0, 1 - elongation / 3)
  const regime: TideRegime = d < rocheDistance ? 'inside-roche' : linearElongation > .1 ? 'strong' : 'linear'
  return {axis: [dx / d, dy / d, dz / d], distance: d, forcing, h2, elongation, linearElongation, bulge: h2 * forcing * R,
    semiaxes: [a, c, c], ratios: [1, c / a, c / a], rocheDistance, regime}
}
