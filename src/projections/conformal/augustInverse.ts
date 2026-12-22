// Adapted from d3-geo-projection 4.0.1 under the ISC license. See LICENSE in this directory.
import {asin, sqrt} from '../formulaMath'
import {arcosh, arsinh, cosh, sinh} from './math'

export function augustInverse(x: number, y: number): [number, number] | null {
  x *= 3 / 8
  y *= 3 / 8
  if (!x && Math.abs(y) > 1) return null
  const x2 = x * x
  const y2 = y * y
  const s = 1 + x2 + y2
  const sin3Eta = sqrt((s - sqrt(s * s - 4 * y * y)) / 2)
  const eta = asin(sin3Eta) / 3
  const xi = sin3Eta ? arcosh(Math.abs(y / sin3Eta)) / 3 : arsinh(Math.abs(x)) / 3
  const cosEta = Math.cos(eta)
  const coshXi = cosh(xi)
  const d = coshXi * coshXi - cosEta * cosEta
  return [
    Math.sign(x) * 2 * Math.atan2(sinh(xi) * cosEta, 0.25 - d),
    Math.sign(y) * 2 * Math.atan2(coshXi * Math.sin(eta), 0.25 + d)
  ]
}
