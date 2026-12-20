// Geocentric coordinates and datum transformations (0.49): geodetic ↔ Earth-centred Earth-fixed (ECEF) on an
// ellipsoid of revolution, and the seven-parameter Helmert transformation between two geocentric frames.
//
// - Geodetic to geocentric: IOGP Guidance Note 7-2 (EPSG method 9602), closed form.
// - Geocentric to geodetic: H. Vermeille, "An analytical method to transform geocentric into geodetic coordinates",
//   J. Geodesy 85 (2011) 105-117 (doi:10.1007/s00190-010-0419-x), closed form, for points outside the evolute near the
//   centre (|p| > ~45 km on Earth); a Newton step on the latitude takes the round trip to 10⁻⁹ m.
// - Helmert: EPSG methods 1033/9606 (position vector) and 1032/9607 (coordinate frame rotation), the small-angle
//   matrix of Guidance Note 7-2 (sect. 4.3.3) as EPSG defines them, or (`exact: true`) the orthogonal rotation of the
//   three angles, which agrees to 10⁻¹¹ relative for the arc-seconds of real datums. The inverse solves the same matrix
//   exactly rather than changing the signs, which GN 7-2 notes is only approximate.
//
// Parameters are the user's: published sets are data and stay with the application or world pack that cites them.
// Longitudes and latitudes are degrees (east and north positive), heights metres above the ellipsoid.
import {RAD, DEG} from '../core/angles'
import type {EllipsoidShape} from './ellipsoid'

/** A geodetic position: longitude and latitude in degrees, height above the ellipsoid in metres (default 0). */
export type GeodeticPosition = readonly [number, number] | readonly [number, number, number]
/** Earth-centred, body-fixed Cartesian coordinates in metres: X towards 0° E on the equator, Z towards the north pole. */
export type Geocentric = [number, number, number]

/** A seven-parameter Helmert transformation. */
export interface HelmertParameters {
  /** Translations, metres. */
  tx: number; ty: number; tz: number
  /** Rotations, arc-seconds. */
  rx: number; ry: number; rz: number
  /** Scale difference, parts per million. */
  ds: number
  /**
   * How the rotations are signed: `position-vector` (EPSG 9606, also IERS and ISO 19111's "Bursa–Wolf" as published
   * for ITRF) or `coordinate-frame` (EPSG 9607, the same transformation with the rotations negated).
   */
  convention: 'position-vector' | 'coordinate-frame'
}
/** Options of `helmert`. */
export interface HelmertOptions {
  /** The orthogonal rotation of the three angles instead of EPSG's small-angle matrix. Default false. */
  exact?: boolean
}

function shapeOf(shape: EllipsoidShape) {
  const {a, f} = shape
  if (!(a > 0) || !Number.isFinite(a)) throw new RangeError('The equatorial radius must be a positive number of metres')
  if (!(f >= 0 && f < 1)) throw new RangeError('Only oblate ellipsoids and spheres (0 <= f < 1) are supported')
  return {a, e2: f * (2 - f)}
}

/** The geocentric coordinates of a geodetic position (EPSG 9602). */
export function geodeticToGeocentric(shape: EllipsoidShape, position: GeodeticPosition): Geocentric {
  const {a, e2} = shapeOf(shape), lam = position[0] * RAD, phi = position[1] * RAD, h = position[2] ?? 0
  const s = Math.sin(phi), c = Math.cos(phi), n = a / Math.sqrt(1 - e2 * s * s)
  return [(n + h) * c * Math.cos(lam), (n + h) * c * Math.sin(lam), (n * (1 - e2) + h) * s]
}

/** The geodetic position [longitude, latitude, height] of geocentric coordinates (Vermeille 2011, with a Newton step). */
export function geocentricToGeodetic(shape: EllipsoidShape, xyz: readonly [number, number, number]): [number, number, number] {
  const {a, e2} = shapeOf(shape), [x, y, z] = xyz, w = Math.hypot(x, y), lam = Math.atan2(y, x)
  if (e2 === 0) {
    const r = Math.hypot(w, z)
    return [lam * DEG, Math.atan2(z, w) * DEG, r - a]
  }
  const e4 = e2 * e2, p = w * w / (a * a), q = (1 - e2) / (a * a) * z * z, r = (p + q - e4) / 6
  let phi: number
  if (r > 0 || q > 0) {
    const s = e4 * p * q / (4 * r * r * r), t = Math.cbrt(1 + s + Math.sqrt(s * (2 + s)))
    const u = r * (1 + t + 1 / t), v = Math.sqrt(u * u + e4 * q), ww = e2 * (u + v - q) / (2 * v)
    const k = Math.sqrt(u + v + ww * ww) - ww, d = k * w / (k + e2)
    phi = 2 * Math.atan2(z, d + Math.hypot(d, z))
  } else phi = Math.atan2(z, w * (1 - e2))
  // One Newton step on tan φ = (z + e² N sin φ) / w, to round-off.
  for (let i = 0; i < 2; i++) {
    const s = Math.sin(phi), n = a / Math.sqrt(1 - e2 * s * s)
    phi = Math.atan2(z + e2 * n * s, w)
  }
  const s = Math.sin(phi), c = Math.cos(phi), n = a / Math.sqrt(1 - e2 * s * s)
  // The height along the normal, by whichever of the two forms is better conditioned at this latitude.
  const h = Math.abs(c) > 0.5 ? w / c - n : z / s - n * (1 - e2)
  return [lam * DEG, phi * DEG, h]
}

const SECOND = RAD / 3600

/** The rotation matrix of a set, as `helmert` applies it to a column vector. */
function matrix(parameters: HelmertParameters, exact: boolean): number[] {
  const sign = parameters.convention === 'coordinate-frame' ? -1 : 1
  const rx = sign * parameters.rx * SECOND, ry = sign * parameters.ry * SECOND, rz = sign * parameters.rz * SECOND
  if (!exact) return [1, -rz, ry, rz, 1, -rx, -ry, rx, 1]
  // R = Rz(rz) · Ry(ry) · Rx(rx) as rotations of the position vector: to first order the matrix above.
  const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry), cz = Math.cos(rz), sz = Math.sin(rz)
  return [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx,
    sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx,
    -sy, cy * sx, cy * cx]
}

function check(parameters: HelmertParameters) {
  for (const key of ['tx', 'ty', 'tz', 'rx', 'ry', 'rz', 'ds'] as const) if (!Number.isFinite(parameters[key])) throw new RangeError(`The Helmert parameter ${key} must be a number`)
  if (parameters.convention !== 'position-vector' && parameters.convention !== 'coordinate-frame') throw new RangeError('The Helmert convention is position-vector or coordinate-frame')
}

/** Geocentric coordinates of the source frame in the target frame: X_t = T + (1 + ds · 10⁻⁶) R X_s. */
export function helmert(parameters: HelmertParameters, xyz: readonly [number, number, number], options: HelmertOptions = {}): Geocentric {
  check(parameters)
  const m = matrix(parameters, options.exact === true), k = 1 + parameters.ds * 1e-6, [x, y, z] = xyz
  return [parameters.tx + k * (m[0] * x + m[1] * y + m[2] * z), parameters.ty + k * (m[3] * x + m[4] * y + m[5] * z), parameters.tz + k * (m[6] * x + m[7] * y + m[8] * z)]
}

/** The inverse of `helmert` with the same parameters, solved exactly (the 3 × 3 matrix inverted), not by changing signs. */
export function helmertInverse(parameters: HelmertParameters, xyz: readonly [number, number, number], options: HelmertOptions = {}): Geocentric {
  check(parameters)
  const m = matrix(parameters, options.exact === true), k = 1 + parameters.ds * 1e-6
  const x = (xyz[0] - parameters.tx) / k, y = (xyz[1] - parameters.ty) / k, z = (xyz[2] - parameters.tz) / k
  // Cramer's rule on the matrix (orthogonal when exact, nearly so otherwise).
  const c0 = m[4] * m[8] - m[5] * m[7], c1 = m[5] * m[6] - m[3] * m[8], c2 = m[3] * m[7] - m[4] * m[6]
  const det = m[0] * c0 + m[1] * c1 + m[2] * c2
  return [
    (c0 * x + (m[2] * m[7] - m[1] * m[8]) * y + (m[1] * m[5] - m[2] * m[4]) * z) / det,
    (c1 * x + (m[0] * m[8] - m[2] * m[6]) * y + (m[2] * m[3] - m[0] * m[5]) * z) / det,
    (c2 * x + (m[1] * m[6] - m[0] * m[7]) * y + (m[0] * m[4] - m[1] * m[3]) * z) / det,
  ]
}

/**
 * A geodetic position on the source ellipsoid in the target datum: geodetic → geocentric → Helmert → geodetic on the
 * target ellipsoid. Returns [longitude, latitude, height]. `inverse: true` runs the transformation backwards.
 */
export function transformDatum(from: EllipsoidShape, to: EllipsoidShape, parameters: HelmertParameters, position: GeodeticPosition, options: HelmertOptions & {inverse?: boolean} = {}): [number, number, number] {
  const xyz = geodeticToGeocentric(options.inverse ? to : from, position)
  const moved = options.inverse ? helmertInverse(parameters, xyz, options) : helmert(parameters, xyz, options)
  return geocentricToGeodetic(options.inverse ? from : to, moved)
}
