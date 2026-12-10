// Minimal unit-sphere vector arithmetic for the editor (no planet radius: angles only).
import type {Position} from 'geojson'
import type {LonLat} from '../core/types'

const RAD = Math.PI / 180
export type Vec = [number, number, number]
export function toVector([lon, lat]: Position): Vec {
  const c = Math.cos(lat * RAD)
  return [c * Math.cos(lon * RAD), c * Math.sin(lon * RAD), Math.sin(lat * RAD)]
}
export function toLonLat([x, y, z]: Vec): LonLat {
  return [Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD]
}
export const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const norm = (a: Vec): Vec => {const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]}
/** The point a fraction `t` of the way along the shorter great-circle arc from `a` to `b`. */
export function slerp(a: LonLat, b: LonLat, t: number): LonLat {
  const u = toVector(a), v = toVector(b), angle = Math.acos(Math.max(-1, Math.min(1, dot(u, v))))
  if (angle < 1e-12) return [a[0], a[1]]
  const s = Math.sin(angle), p = Math.sin((1 - t) * angle) / s, q = Math.sin(t * angle) / s
  return toLonLat([u[0] * p + v[0] * q, u[1] * p + v[1] * q, u[2] * p + v[2] * q])
}
/** The angle in radians between two points, seen from the centre. */
export const angleBetween = (a: Position, b: Position) => {const u = toVector(a), v = toVector(b); return Math.atan2(Math.hypot(...cross(u, v)), dot(u, v))}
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
