// Unit-sphere vectors and great-circle arithmetic: the one implementation of the library (0.23.0). Angles only, no
// radius and no d3: `geodesy/sphere` adds radius checks and metres on top, `core/sphere.surfaceDistanceM` multiplies
// by the planet radius, the editor, content placing, nearest regions and locate use these directly.
// Positions are [longitude, latitude] in degrees, east and north positive; vectors are right-handed, Z north,
// X the prime meridian, Y 90° east. Bearings are degrees clockwise from north in [0, 360).
// Kept apart on purpose: `content/sphereSurface` (portableMath, bit-identical across engines) and three's Y-up
// `unitPosition`.
// Lengths are Math.sqrt of the sum of squares, not Math.hypot, which measured about five times slower in Bun 1.4 (JavaScriptCore): the
// operands are components of unit vectors, far from overflow, and squares of 1e-150 and above do not underflow.
import {DEG, RAD, wrapLongitude} from './angles'
import type {LonLat} from './types'

/** A 3-vector, a plain array or a slice of a Float64Array. */
export type Vec3 = [number, number, number]
type Writable = {[index: number]: number}
type Readable = ArrayLike<number>

/** The unit vector of a position; pass `into` (any 3-slot array) to write it there and allocate nothing. */
export function toUnitVector<T extends Writable = Vec3>(position: readonly number[], into?: T): T {
  const l = position[0] * RAD, p = position[1] * RAD, c = Math.cos(p)
  const out = (into ?? [0, 0, 0]) as T
  out[0] = c * Math.cos(l); out[1] = c * Math.sin(l); out[2] = Math.sin(p)
  return out
}
/** The position of a vector (any length but zero): longitude in [-180, 180], latitude in [-90, 90]. */
export function fromUnitVector(v: Readable): LonLat {
  return [Math.atan2(v[1], v[0]) * DEG, Math.atan2(v[2], Math.sqrt(v[0] * v[0] + v[1] * v[1])) * DEG]
}
export function cross3(a: Readable, b: Readable): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
export function dot3(a: Readable, b: Readable): number {return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]}
export function length3(a: Readable): number {return Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2])}
/**
 * The angle in radians between two vectors, atan2(|a×b|, a·b): full precision for vectors 1e-12 apart and
 * 1e-12 from opposite, where acos of the dot product returns 0 (a 6 cm arc on the Earth) or loses centimetres.
 */
export function vectorAngle(a: Readable, b: Readable): number {
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0]
  return Math.atan2(Math.sqrt(x * x + y * y + z * z), a[0] * b[0] + a[1] * b[1] + a[2] * b[2])
}
/**
 * The angle at the centre of the sphere between two positions, in radians: atan2 of the cross and dot products of
 * their unit vectors (the form Vincenty gives for the sphere), which keeps full precision for points a millimetre
 * apart and for points a millimetre from antipodal, where the haversine or the law of cosines lose it. 2.5 times
 * faster than d3's `geoDistance`; allocates nothing.
 */
export function centralAngle(a: readonly number[], b: readonly number[]): number {
  const p1 = a[1] * RAD, p2 = b[1] * RAD, dl = (b[0] - a[0]) * RAD
  const s1 = Math.sin(p1), c1 = Math.cos(p1), s2 = Math.sin(p2), c2 = Math.cos(p2), sl = Math.sin(dl), cl = Math.cos(dl)
  const u = c2 * sl, v = c1 * s2 - s1 * c2 * cl
  return Math.atan2(Math.sqrt(u * u + v * v), s1 * s2 + c1 * c2 * cl)
}
/** The initial bearing of the great circle from a to b. Undefined (0) for coincident points; from a pole, 0 means along the meridian of b's longitude measured as d3 and Snyder do (from the pole's own longitude). */
export function initialBearing(a: readonly number[], b: readonly number[]): number {
  const p1 = a[1] * RAD, p2 = b[1] * RAD, dl = (b[0] - a[0]) * RAD
  const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)
  const t = Math.atan2(y, x) * DEG
  return (t % 360 + 360) % 360
}
/**
 * The position reached from `start` along the great circle of the given initial bearing (degrees) after the given
 * angle (radians). The longitude is wrapped with `seam` (default `'east'`: a result on the antimeridian keeps its sign).
 * Rotation in the local tangent frame (0.23.0, from `adapters/thematic`): the same as the textbook asin/atan2 form
 * away from the poles, but the latitude comes from atan2 (no loss near ±90°) and a start at a pole is the limit of
 * starts approaching it, not the 0/0 the textbook form takes there.
 */
export function destinationByAngle(start: readonly number[], bearing: number, angle: number, seam: 'west' | 'east' = 'east'): LonLat {
  const p = start[1] * RAD, t = bearing * RAD, sp = Math.sin(p), cp = Math.cos(p), sa = Math.sin(angle), ca = Math.cos(angle)
  const north = Math.cos(t) * sa
  const x = cp * ca - sp * north, y = Math.sin(t) * sa, z = sp * ca + cp * north
  return [wrapLongitude(start[0] + Math.atan2(y, x) * DEG, seam), Math.atan2(z, Math.sqrt(x * x + y * y)) * DEG]
}
/**
 * A function of t giving the position at fraction t of the shorter great-circle arc from a to b, with the unit
 * vectors and the angle found once: for many positions along one arc. Same results as `interpolateGreatCircle`.
 */
export function greatCircleInterpolator(a: readonly number[], b: readonly number[]): (t: number) => LonLat {
  const u = toUnitVector(a), v = toUnitVector(b), s = length3(cross3(u, v)), omega = Math.atan2(s, dot3(u, v))
  const a0 = a[0], a1 = a[1]
  if (omega === 0) return () => [a0, a1]
  if (s < 1e-15) return () => [NaN, NaN]
  return t => {
    const ka = Math.sin((1 - t) * omega) / s, kb = Math.sin(t * omega) / s
    const x = ka * u[0] + kb * v[0], y = ka * u[1] + kb * v[1], z = ka * u[2] + kb * v[2]
    return [Math.atan2(y, x) * DEG, Math.atan2(z, Math.sqrt(x * x + y * y)) * DEG]
  }
}
/**
 * The position at fraction t (0 at a, 1 at b; values outside [0, 1] extend the arc) of the shorter great-circle arc
 * from a to b, the angle found with atan2 so arcs of 1e-12 rad still interpolate (acos returned an end there).
 * Coincident points give a; antipodal points have no single arc and give `[NaN, NaN]`. Allocates only the result.
 */
export function interpolateGreatCircle(a: readonly number[], b: readonly number[], t: number): LonLat {
  const l1 = a[0] * RAD, p1 = a[1] * RAD, l2 = b[0] * RAD, p2 = b[1] * RAD, c1 = Math.cos(p1), c2 = Math.cos(p2)
  const x1 = c1 * Math.cos(l1), y1 = c1 * Math.sin(l1), z1 = Math.sin(p1)
  const x2 = c2 * Math.cos(l2), y2 = c2 * Math.sin(l2), z2 = Math.sin(p2)
  const cx = y1 * z2 - z1 * y2, cy = z1 * x2 - x1 * z2, cz = x1 * y2 - y1 * x2
  const s = Math.sqrt(cx * cx + cy * cy + cz * cz), omega = Math.atan2(s, x1 * x2 + y1 * y2 + z1 * z2)
  if (omega === 0) return [a[0], a[1]]
  if (s < 1e-15) return [NaN, NaN]
  const ka = Math.sin((1 - t) * omega) / s, kb = Math.sin(t * omega) / s
  const x = ka * x1 + kb * x2, y = ka * y1 + kb * y2, z = ka * z1 + kb * z2
  return [Math.atan2(y, x) * DEG, Math.atan2(z, Math.sqrt(x * x + y * y)) * DEG]
}
