// Auxiliary latitudes of an ellipsoid of revolution (0.49), for the rhumb lines and transverse Mercator of `/geodesy`:
// the meridian arc and its inverse, and the isometric (conformal) latitude. Series in the third flattening
// n = f / (2 − f) to sixth order, as in C. F. F. Karney, "Transverse Mercator with an accuracy of a few nanometers",
// J. Geodesy 85 (2011) 475-485 (doi:10.1007/s00190-011-0445-3), eqs. (14) and (35)-(36); and his tan χ of tan φ
// (`taupf`, `tauf`, eqs. (7)-(9) and (19)-(21)), exact for every latitude. Oblate and spherical bodies (0 ≤ f < 1).
import type {EllipsoidShape} from './ellipsoid'

/** The constants of an ellipsoid that the auxiliary latitudes take. */
export interface Auxiliary {
  readonly a: number
  readonly f: number
  /** First eccentricity squared, and eccentricity. */
  readonly e2: number
  readonly e: number
  /** Third flattening. */
  readonly n: number
  /** The rectifying radius: a quarter meridian is A π / 2. */
  readonly A: number
  /** Meridian arc: M(φ) = A (φ + Σ c_k sin 2kφ), k = 1..6. */
  readonly arc: Float64Array
  /** Its inverse: φ = μ + Σ d_k sin 2kμ, μ = M / A (the start of a Newton solve). */
  readonly foot: Float64Array
}

/**
 * The constants of an ellipsoid (a in metres, flattening f).
 * @throws RangeError for a radius that is not a positive number, or a flattening outside [0, 1)
 */
export function auxiliary(shape: EllipsoidShape): Auxiliary {
  const {a, f} = shape
  if (!(a > 0) || !Number.isFinite(a)) throw new RangeError('The equatorial radius must be a positive number of metres')
  if (!(f >= 0 && f < 1)) throw new RangeError('Only oblate ellipsoids and spheres (0 <= f < 1) are supported')
  const n = f / (2 - f), n2 = n * n, n3 = n2 * n, n4 = n3 * n, n5 = n4 * n, n6 = n5 * n, e2 = f * (2 - f)
  // Helmert's expansion of the meridian arc in n (Karney 2011, eq. 14 and its arc series).
  const arc = Float64Array.of(
    -3 / 2 * n + 9 / 16 * n3 - 3 / 32 * n5,
    15 / 16 * n2 - 15 / 32 * n4 + 135 / 2048 * n6,
    -35 / 48 * n3 + 105 / 256 * n5,
    315 / 512 * n4 - 189 / 512 * n6,
    -693 / 1280 * n5,
    1001 / 2048 * n6)
  const foot = Float64Array.of(
    3 / 2 * n - 27 / 32 * n3 + 269 / 512 * n5,
    21 / 16 * n2 - 55 / 32 * n4,
    151 / 96 * n3 - 417 / 128 * n5,
    1097 / 512 * n4,
    8011 / 2560 * n5,
    293393 / 61440 * n6)
  return {a, f, e2, e: Math.sqrt(e2), n, A: a / (1 + n) * (1 + n2 / 4 + n4 / 64 + n6 / 256), arc, foot}
}

/** Σ c_k sin 2kx by Clenshaw's sum. */
function sines(c: Float64Array, x: number): number {
  const y = 2 * Math.cos(2 * x)
  let b1 = 0, b2 = 0
  for (let k = c.length - 1; k >= 0; k--) { const t = y * b1 - b2 + c[k]; b2 = b1; b1 = t }
  return b1 * Math.sin(2 * x)
}

/** The distance in metres along the meridian from the equator to latitude φ (radians). */
export function meridianArc(aux: Auxiliary, phi: number): number {
  return aux.A * (phi + sines(aux.arc, phi))
}
/** The radius of curvature of the meridian at φ (radians), metres. */
export function meridianRadius(aux: Auxiliary, phi: number): number {
  const s = Math.sin(phi), w = 1 - aux.e2 * s * s
  return aux.a * (1 - aux.e2) / (w * Math.sqrt(w))
}
/** The radius of curvature in the prime vertical at φ (radians), metres; N cos φ is the radius of the parallel. */
export function primeVerticalRadius(aux: Auxiliary, phi: number): number {
  const s = Math.sin(phi)
  return aux.a / Math.sqrt(1 - aux.e2 * s * s)
}

/** The latitude (radians) at a meridian distance in metres from the equator, within a quarter meridian. */
export function meridianLatitude(aux: Auxiliary, m: number): number {
  const mu = m / aux.A
  let phi = mu + sines(aux.foot, mu)
  // Newton's method on M(φ) − m from the series' start, to round-off (tests/unit/geodesy-0490.spec.ts).
  for (let i = 0; i < 3; i++) phi -= (meridianArc(aux, phi) - m) / meridianRadius(aux, phi)
  return phi
}

/** tan χ of tan φ: the conformal latitude's tangent (Karney 2011, eq. 7, his τ′ of τ). */
export function conformalTan(aux: Auxiliary, tau: number): number {
  const tau1 = Math.hypot(1, tau), sigma = Math.sinh(aux.e * Math.atanh(aux.e * tau / tau1))
  return Math.hypot(1, sigma) * tau - sigma * tau1
}
/** tan φ of tan χ by Newton's method (Karney 2011, eqs. 19-21): to round-off in at most three steps. */
export function geodeticTan(aux: Auxiliary, taup: number): number {
  const e2m = 1 - aux.e2, tol = Math.sqrt(Number.EPSILON) / 10
  let tau = taup / e2m
  if (!Number.isFinite(tau)) return taup
  for (let i = 0; i < 5; i++) {
    const taupa = conformalTan(aux, tau), dtau = (taup - taupa) * (1 + e2m * tau * tau) / (e2m * Math.hypot(1, tau) * Math.hypot(1, taupa))
    tau += dtau
    if (!(Math.abs(dtau) >= tol * Math.max(1, Math.abs(tau)))) break
  }
  return tau
}
/** The isometric latitude ψ of φ (radians): asinh(tan χ), infinite at the poles. */
export function isometricLatitude(aux: Auxiliary, phi: number): number {
  if (Math.abs(phi) >= Math.PI / 2) return phi > 0 ? Infinity : -Infinity
  return Math.asinh(conformalTan(aux, Math.tan(phi)))
}
/** The latitude (radians) of an isometric latitude ψ. */
export function isometricInverse(aux: Auxiliary, psi: number): number {
  return Math.atan(geodeticTan(aux, Math.sinh(psi)))
}
