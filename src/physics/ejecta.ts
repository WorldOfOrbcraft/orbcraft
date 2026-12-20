// Crater ejecta: launch speeds, ballistic ranges and the thickness of the ejecta blanket (0.49,
// docs/guides/world.md#physics-ejecta). SI units.
//
// Launch speeds (Housen & Holsapple 2011, "Ejecta from impact craters", Icarus 211, 856, eqs. 14 and 18). Material
// launched from distance x of the impact point leaves at
//   v(x) / U = C₁ [(x/a)(ρ/δ)^ν]^(−1/μ) (1 − x / (n₂R))^p,   n₁a ≤ x ≤ n₂R,
// and the mass launched inside x (so faster than v(x)) is M(<x) = (3k / 4π)(ρ/δ) m [(x/a)³ − n₁³]. Constants per
// target are the rows of `CRATER_TARGETS` (their table 3); R is the transient (apparent) radius of `craterScaling`.
// Away from both ends this is the power law M(>v) ∝ v^(−3μ) that `shockPlume`'s fallback uses (0.33).
//
// Flight. Every element leaves at 45° (Melosh 1989, "Impact cratering", ch. 6; Collins et al. 2005 eq. 49–52) on a
// Kepler ellipse about a spherical planet of radius R_p and surface gravity g (μ_g = g R_p²): the range angle Φ and
// flight time follow from the launch true anomaly (`ballisticFlight`); on a flat planet Φ R_p → v² sin 2α / g. At 45°
// this is tan(Φ/2) = v² / (2 g R_p − v²) (Collins et al. eq. 52, inverted). Faster than escape, nothing returns.
//
// Blanket. Landing from x at x + Φ(v(x)) R_p, the mass M spreads over annuli of the sphere, so the thickness at range r
// is −dM/dr / (2π R_p sin(r/R_p) ρ_b), ρ_b the bulk density of the deposit (default the target's). For μ = 0.55 the
// launch law gives a thickness falling as about r^(−2.8) on a flat planet (M(>r) ∝ r^(−3μ/2)), close to the r^(−3) of
// the empirical laws, which are also here:
//  - McGetchin, Settle & Head 1973 (EPSL 20, 226): t = 0.14 R_r^0.74 (r / R_r)^(−3) m, R_r the rim radius in m;
//  - Collins et al. 2005 eq. 47 (volume conservation with t ∝ r^(−3)): t = D_tc⁴ / (112 r³).
// The continuous blanket reaches about one crater radius beyond the rim (Melosh 1989 ch. 6; Collins et al. use two
// crater radii from the centre), which `plumeBlanket` hands to `shockPlume({blanket})` as its radius.
// Layers: the ballistics are physics; the launch law and its constants are empirical fits (vertical impacts); the
// thickness laws are observations. Limits: no atmosphere (the ejecta of small impacts stop at the fireball's edge,
// Collins et al.), no rotation of the planet, a single launch angle, no bulking or secondary cratering, no oblique
// asymmetry; the fits are laboratory scale, extrapolated in π-group form.

import {craterTarget, type Crater, type CraterTarget} from './crater'
import type {PlumeBlanketOptions, PlumeFallback} from './shockPlume'

export interface BallisticFlight {
  /** Range angle Φ at the planet's centre, rad (Infinity when the speed reaches escape). */
  rangeAngleRad: number
  /** Distance along the surface, Φ R_p (the flat range on a flat planet), m. */
  rangeM: number
  /** Time of flight, s. */
  flightS: number
  /** Highest altitude above the surface, m. */
  apexM: number
  escapes: boolean
}

/**
 * Ballistic flight from the surface of a spherical, airless, non-rotating planet (Kepler ellipse; flat when
 * `planetRadiusM` is Infinity). Elevation in degrees above the horizontal, (0, 90].
 */
export function ballisticFlight(speedMs: number, elevationDeg: number, gravityMs2: number, planetRadiusM: number): BallisticFlight {
  if (![speedMs, elevationDeg, gravityMs2].every(Number.isFinite) || !(speedMs >= 0 && elevationDeg > 0 && elevationDeg <= 90 && gravityMs2 > 0 && planetRadiusM > 0))
    throw new RangeError('Ballistic flight needs a non-negative speed, positive gravity and planet radius and an elevation in (0, 90] degrees')
  const al = elevationDeg * Math.PI / 180, v = speedMs, g = gravityMs2, Rp = planetRadiusM
  if (!Number.isFinite(Rp)) {
    const range = v * v * Math.sin(2 * al) / g
    return {rangeAngleRad: 0, rangeM: range, flightS: 2 * v * Math.sin(al) / g, apexM: (v * Math.sin(al)) ** 2 / (2 * g), escapes: false}
  }
  const mu = g * Rp * Rp, energy = v * v / 2 - mu / Rp
  if (energy >= 0) return {rangeAngleRad: Infinity, rangeM: Infinity, flightS: Infinity, apexM: Infinity, escapes: true}
  if (v === 0) return {rangeAngleRad: 0, rangeM: 0, flightS: 0, apexM: 0, escapes: false}
  const a = -mu / (2 * energy), h = Rp * v * Math.cos(al), p = h * h / mu, e = Math.sqrt(Math.max(0, 1 - p / a))
  // Launch on the ascending branch at r = R_p: cos f₀ = (p/R_p − 1)/e with sin f₀ > 0. A vertical launch has e = 1
  // (p = 0): f₀ = π, no range, and the flight time of the radial Kepler orbit below.
  if (e >= 1 - 1e-12) {
    // Radial: up to the apex r_a = 2a and back; from r to the apex t = √(r_a³/2μ) (θ + x √(1 − x²)), x = √(r/r_a), θ = acos x.
    const ra = 2 * a, x = Math.sqrt(Rp / ra), theta = Math.acos(x)
    const half = Math.sqrt(ra ** 3 / (2 * mu)) * (theta + x * Math.sqrt(1 - x * x))
    return {rangeAngleRad: 0, rangeM: 0, flightS: 2 * half, apexM: ra - Rp, escapes: false}
  }
  const f0 = Math.acos(Math.max(-1, Math.min(1, (p / Rp - 1) / e)))
  const range = 2 * (Math.PI - f0)
  const E0 = 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(f0 / 2)), M0 = E0 - e * Math.sin(E0)
  const flight = 2 * (Math.PI - M0) * Math.sqrt(a ** 3 / mu)
  return {rangeAngleRad: range, rangeM: range * Rp, flightS: flight, apexM: a * (1 + e) - Rp, escapes: false}
}

/** Ejecta thickness at distance r from the crater centre, m, of McGetchin et al. 1973: 0.14 R_r^0.74 (r/R_r)^(−3). */
export function mcGetchinThicknessM(rimRadiusM: number, distanceM: number): number {
  if (!(rimRadiusM > 0 && distanceM > 0) || !Number.isFinite(rimRadiusM) || !Number.isFinite(distanceM)) throw new RangeError('Ejecta thickness needs a positive rim radius and distance')
  return .14 * rimRadiusM ** .74 * (distanceM / rimRadiusM) ** -3
}

/** Ejecta thickness at distance r from the crater centre, m, of Collins et al. 2005 eq. 47: D_tc⁴ / (112 r³). */
export function ejectaThicknessM(transientDiameterM: number, distanceM: number): number {
  if (!(transientDiameterM > 0 && distanceM > 0) || !Number.isFinite(transientDiameterM) || !Number.isFinite(distanceM)) throw new RangeError('Ejecta thickness needs a positive transient diameter and distance')
  return transientDiameterM ** 4 / (112 * distanceM ** 3)
}

export interface EjectaImpact {
  impactorDiameterM: number
  impactorDensityKgM3: number
  /** Impact speed at the surface, m/s. */
  speedMs: number
  gravityMs2: number
}

export interface EjectaOptions {
  /** Planet radius, m. Default Infinity (flat). */
  planetRadiusM?: number
  /** Launch elevation, degrees. Default 45. */
  elevationDeg?: number
  /** Bulk density of the deposit, kg/m³. Default the target's. */
  depositDensityKgM3?: number
  /** Launch positions tabulated between n₁a and n₂R. Default 512. */
  samples?: number
}

export interface EjectaDistribution {
  /** Transient (apparent) crater radius R, m. */
  craterRadiusM: number
  /** n₂ R: where launch speeds fall to zero, m. */
  outerLaunchM: number
  /** n₁ a: innermost launch position, m. */
  innerLaunchM: number
  /** Launch speed from position x, m/s (0 outside [n₁a, n₂R]). */
  speedAt(launchM: number): number
  /** Mass launched inside x, kg. */
  massWithin(launchM: number): number
  /** Mass launched faster than `speedMs`, kg. */
  massFasterThan(speedMs: number): number
  /** All ejected mass, kg (M(<n₂R)). */
  totalKg: number
  /** Mass faster than escape speed, kg (0 on a flat planet). */
  escapedKg: number
  /** Thickness of the deposit at distance r from the crater centre, m (from the launch law and ballistics). */
  thicknessAt(distanceM: number): number
  /** Mass landing beyond distance r from the crater centre, kg. */
  massBeyond(distanceM: number): number
  /** Fastest launch speed, m/s (at n₁a). */
  maxSpeedMs: number
  /** Outer radius of the continuous blanket, m: the final crater diameter (one crater radius beyond the rim). */
  continuousRadiusM: number
  target: CraterTarget
}

/** Housen–Holsapple launch distribution of a crater's ejecta with its ballistic deposit (see the module notes). */
export function ejectaDistribution(crater: Crater, impact: EjectaImpact, options: EjectaOptions = {}): EjectaDistribution {
  const target = craterTarget(crater.target)
  const {impactorDiameterM: L, impactorDensityKgM3: delta, speedMs: U, gravityMs2: g} = impact
  const Rp = options.planetRadiusM ?? Infinity, elevation = options.elevationDeg ?? 45, rhoB = options.depositDensityKgM3 ?? target.densityKgM3
  const count = options.samples ?? 512
  if (![L, delta, U, g, elevation, rhoB].every(Number.isFinite) || !(L > 0 && delta > 0 && U > 0 && g > 0 && rhoB > 0 && Rp > 0 && count >= 16))
    throw new RangeError('Ejecta needs positive impactor, speed, gravity, planet radius and deposit density, and at least 16 samples')
  const a = L / 2, m = delta * Math.PI / 6 * L ** 3, rho = target.densityKgM3, R = crater.transientDiameterM / 2
  const n2 = (crater.regime === 'gravity' ? target.n2Gravity ?? target.n2Strength : target.n2Strength ?? target.n2Gravity) ?? 1
  const inner = target.n1 * a, outer = n2 * R
  if (!(outer > inner)) throw new RangeError('Ejecta needs the crater wider than the impactor (n2 R > n1 a)')
  const densityTerm = (rho / delta) ** target.nu
  const speedAt = (x: number) => x < inner || x > outer ? 0 : U * target.C1 * (x / a * densityTerm) ** (-1 / target.mu) * (1 - x / outer) ** target.p
  const massWithin = (x: number) => 3 * target.k / (4 * Math.PI) * (rho / delta) * m * Math.max(0, (Math.min(x, outer) / a) ** 3 - target.n1 ** 3)
  const totalKg = massWithin(outer)
  const xs = new Float64Array(count), landing = new Float64Array(count), within = new Float64Array(count)
  for (let i = 0; i < count; i++) {
    const x = inner * (outer / inner) ** (i / (count - 1))
    xs[i] = x; within[i] = massWithin(x)
    const f = ballisticFlight(speedAt(x), elevation, g, Rp)
    landing[i] = f.escapes ? Infinity : x + f.rangeM
  }
  const vEscape = Number.isFinite(Rp) ? Math.sqrt(2 * g * Rp) : Infinity
  const massFasterThan = (v: number) => {
    if (!(v >= 0)) throw new RangeError('Ejecta speed must be non-negative')
    if (v <= 0) return totalKg
    if (v >= speedAt(inner)) return 0
    let lo = inner, hi = outer
    for (let i = 0; i < 100; i++) {const mid = .5 * (lo + hi); if (speedAt(mid) > v) lo = mid; else hi = mid}
    return massWithin(lo)
  }
  // Mass landing beyond r: launches whose landing distance exceeds r. Landing distance falls with x except near the
  // rim, where x itself dominates; count each tabulated launch interval whose landing lies beyond r.
  const massBeyond = (r: number) => {
    let sum = 0
    for (let i = 0; i + 1 < count; i++) {
      const dm = within[i + 1] - within[i], l0 = landing[i], l1 = landing[i + 1]
      if (!Number.isFinite(l0) && !Number.isFinite(l1)) continue
      if (Math.min(l0, l1) >= r) sum += dm
      else if (Math.max(l0, l1) > r) sum += dm * (Math.max(l0, l1) - r) / (Math.max(l0, l1) - Math.min(l0, l1))
    }
    return sum
  }
  const thicknessAt = (r: number) => {
    if (!(r > 0)) throw new RangeError('Ejecta thickness needs a positive distance')
    const h = 1e-3 * r, dm = massBeyond(r - h) - massBeyond(r + h)
    const area = Number.isFinite(Rp) ? 2 * Math.PI * Rp * Math.sin(r / Rp) * 2 * h : 2 * Math.PI * r * 2 * h
    return area > 0 ? dm / (area * rhoB) : 0
  }
  return {craterRadiusM: R, outerLaunchM: outer, innerLaunchM: inner, speedAt, massWithin, massFasterThan, totalKg,
    escapedKg: Number.isFinite(vEscape) ? massFasterThan(vEscape) : 0, thicknessAt, massBeyond, maxSpeedMs: speedAt(inner),
    continuousRadiusM: crater.finalDiameterM, target}
}

/**
 * Settings for `shockPlume` from a crater (0.49): the blanket over the continuous ejecta (radius the final crater
 * diameter) and the fallback's launch law with the target's μ. `minSpeed` is the launch speed at the transient rim over
 * the plume's edge speed `expansion` × `speedMs` (default 0.5, the plume's own default), clamped to [10⁻³, 0.99].
 */
export function plumeSettingsFromCrater(crater: Crater, ejecta: EjectaDistribution, speedMs: number, expansion = .5): {fallback: PlumeFallback, blanket: PlumeBlanketOptions} {
  if (!(speedMs > 0 && expansion > 0) || !Number.isFinite(speedMs) || !Number.isFinite(expansion)) throw new RangeError('Plume settings need a positive speed and expansion')
  const rim = ejecta.speedAt(ejecta.craterRadiusM), u = expansion * speedMs
  return {fallback: {mu: crater.target.mu, minSpeed: Math.min(.99, Math.max(1e-3, rim / u))}, blanket: {radiusM: crater.finalDiameterM}}
}
