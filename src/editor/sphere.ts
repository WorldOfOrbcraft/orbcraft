// Minimal unit-sphere vector arithmetic for the editor (no planet radius: angles only). Since 0.23.0 these are names
// for core/sphereMath, the library's one implementation; the editor's names stay exported from here.
import type {Position} from '../core/geojson'
import {cross3, dot3, fromUnitVector, interpolateGreatCircle, toUnitVector, vectorAngle} from '../core/sphereMath'
import type {LonLat} from '../core/types'

export type Vec = [number, number, number]
export const toVector = (p: Position): Vec => toUnitVector(p)
export const toLonLat = (v: Vec): LonLat => fromUnitVector(v)
export const cross = cross3
export const dot = dot3
export const norm = (a: Vec): Vec => {const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]}
/**
 * The point a fraction `t` of the way along the shorter great-circle arc from `a` to `b` (`interpolateGreatCircle`).
 * Since 0.23.0 the angle is found with atan2: arcs under ~1e-8 rad (6 cm on the Earth) interpolate instead of
 * returning `a`, and antipodal ends, which have no single arc, give `[NaN, NaN]` (before, a point picked by rounding).
 */
export const slerp = (a: LonLat, b: LonLat, t: number): LonLat => interpolateGreatCircle(a, b, t)
/** The angle in radians between two points, seen from the centre. */
export const angleBetween = (a: Position, b: Position) => vectorAngle(toUnitVector(a), toUnitVector(b))
/** Whether the great-circle arcs a-b and c-d (each shorter than half a turn) share a point, ends included. */
export function arcsMeet(a: Position, b: Position, c: Position, d: Position): boolean {
  const A = toVector(a), B = toVector(b), C = toVector(c), D = toVector(d)
  const n1 = cross(A, B), n2 = cross(C, D), line = cross(n1, n2), eps = 1e-12
  const within = (p: Vec, s: Vec, e: Vec, n: Vec) => dot(cross(s, p), n) >= -eps && dot(cross(p, e), n) >= -eps && dot(p, s) + dot(p, e) > 0
  if (Math.hypot(...line) < 1e-12) {
    // On one great circle (or a degenerate arc): they meet if an end of one lies on the other.
    const onArc = (p: Vec, s: Vec, e: Vec) => {const n = cross(s, e); return Math.hypot(...n) < eps ? dot(p, s) > 1 - 1e-12 : Math.abs(dot(p, n)) < 1e-9 && within(p, s, e, n)}
    return onArc(C, A, B) || onArc(D, A, B) || onArc(A, C, D) || onArc(B, C, D)
  }
  const p = norm(line)
  for (const q of [p, [-p[0], -p[1], -p[2]] as Vec]) if (within(q, A, B, n1) && within(q, C, D, n2)) return true
  return false
}
