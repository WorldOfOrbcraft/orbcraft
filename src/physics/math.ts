// Small vector, quaternion and symmetric-matrix helpers of orbcraft/physics, shared by the TypeScript backend and the
// public modules (the Rust kernel has the same functions). Dot, cross and length are core/sphereMath's.
import {cross3, dot3, length3} from '../core/sphereMath'

export type V = [number, number, number]
export type Q = [number, number, number, number]
export type S = [number, number, number, number, number, number]
export type M = [number, number, number, number, number, number, number, number, number]

export const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const scale = (a: V, s: number): V => [a[0] * s, a[1] * s, a[2] * s]
export const symMul = (s: S, v: V): V => [s[0] * v[0] + s[3] * v[1] + s[4] * v[2], s[3] * v[0] + s[1] * v[1] + s[5] * v[2], s[4] * v[0] + s[5] * v[1] + s[2] * v[2]]
export function rotate(q: Q, v: V): V {
  const x = q[0], y = q[1], z = q[2], w = q[3]
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0])
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)]
}
export const unrotate = (q: Q, v: V) => rotate([-q[0], -q[1], -q[2], q[3]], v)
export function matrix(q: Q): M {
  const x = q[0], y = q[1], z = q[2], w = q[3]
  return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]
}
/** R S Rᵀ */
export function rotateSym(q: Q, s: S): S {
  const r = matrix(q)
  const f: M = [s[0], s[3], s[4], s[3], s[1], s[5], s[4], s[5], s[2]]
  const a = [0, 0, 0, 0, 0, 0, 0, 0, 0]
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) a[3 * i + j] = r[3 * i] * f[j] + r[3 * i + 1] * f[3 + j] + r[3 * i + 2] * f[6 + j]
  const e = (i: number, j: number) => a[3 * i] * r[3 * j] + a[3 * i + 1] * r[3 * j + 1] + a[3 * i + 2] * r[3 * j + 2]
  return [e(0, 0), e(1, 1), e(2, 2), e(0, 1), e(0, 2), e(1, 2)]
}
/** Solve m x = b for a general 3×3 (row-major) by Cramer's rule; zeros where singular. */
export function solve3(m: M, b: V): V {
  const c0 = m[4] * m[8] - m[5] * m[7], c1 = m[5] * m[6] - m[3] * m[8], c2 = m[3] * m[7] - m[4] * m[6]
  const det = m[0] * c0 + m[1] * c1 + m[2] * c2
  if (det === 0 || !Number.isFinite(det)) return [0, 0, 0]
  const x = (b[0] * c0 + m[1] * (m[5] * b[2] - b[1] * m[8]) + m[2] * (b[1] * m[7] - m[4] * b[2])) / det
  const y = (m[0] * (b[1] * m[8] - m[5] * b[2]) + b[0] * c1 + m[2] * (m[3] * b[2] - b[1] * m[6])) / det
  const z = (m[0] * (m[4] * b[2] - b[1] * m[7]) + m[1] * (b[1] * m[6] - m[3] * b[2]) + b[0] * c2) / det
  return [x, y, z]
}

export const dot: (a: V, b: V) => number = dot3
export const cross: (a: V, b: V) => V = cross3
export const len: (a: V) => number = length3
/** q ⊗ r (apply r, then q). */
export function multiply(q: Q, r: Q): Q {
  return [q[3] * r[0] + q[0] * r[3] + q[1] * r[2] - q[2] * r[1], q[3] * r[1] - q[0] * r[2] + q[1] * r[3] + q[2] * r[0],
    q[3] * r[2] + q[0] * r[1] - q[1] * r[0] + q[2] * r[3], q[3] * r[3] - q[0] * r[0] - q[1] * r[1] - q[2] * r[2]]
}
/** The inverse of a symmetric 3×3 (zeros where singular). */
export function invertSym(s: S): S {
  const c0 = s[1] * s[2] - s[5] * s[5], c1 = s[5] * s[4] - s[3] * s[2], c2 = s[3] * s[5] - s[1] * s[4]
  const det = s[0] * c0 + s[3] * c1 + s[4] * c2
  if (det === 0 || !Number.isFinite(det)) return [0, 0, 0, 0, 0, 0]
  return [c0 / det, (s[0] * s[2] - s[4] * s[4]) / det, (s[0] * s[1] - s[3] * s[3]) / det, c1 / det, c2 / det, (s[3] * s[4] - s[0] * s[5]) / det]
}
