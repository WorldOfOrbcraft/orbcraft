// Adapted from d3-geo-projection 4.0.1 under the ISC license. See LICENSE in this directory.
import {asin, epsilon, halfPi, pi, quarterPi, sqrt} from '../formulaMath'
import {cosh, sinh, tanh} from './math'

// Returns [sn, cn, dn](u + iv|m).
export function ellipticJi(u: number, v: number, m: number): [[number, number], [number, number], [number, number]] {
  if (!u) {
    const b = ellipticJ(v, 1 - m)
    return [
      [0, b[0] / b[1]],
      [1 / b[1], 0],
      [b[2] / b[1], 0]
    ]
  }
  const a = ellipticJ(u, m)
  if (!v) return [[a[0], 0], [a[1], 0], [a[2], 0]]
  const b = ellipticJ(v, 1 - m)
  const c = b[1] * b[1] + m * a[0] * a[0] * b[0] * b[0]
  return [
    [a[0] * b[2] / c, a[1] * a[2] * b[0] * b[1] / c],
    [a[1] * b[1] / c, -a[0] * a[2] * b[0] * b[2] / c],
    [a[2] * b[1] * b[2] / c, -m * a[0] * a[1] * b[0] / c]
  ]
}

// Returns [sn, cn, dn, ph](u|m).
function ellipticJ(u: number, m: number): [number, number, number, number] {
  let ai: number, b: number, phi: number, t: number, twon: number
  if (m < epsilon) {
    t = Math.sin(u)
    b = Math.cos(u)
    ai = m * (u - t * b) / 4
    return [
      t - ai * b,
      b + ai * t,
      1 - m * t * t / 2,
      u - ai
    ]
  }
  if (m >= 1 - epsilon) {
    ai = (1 - m) / 4
    b = cosh(u)
    t = tanh(u)
    phi = 1 / b
    twon = b * sinh(u)
    return [
      t + ai * (twon - u) / (b * b),
      phi - ai * t * phi * (twon - u),
      phi + ai * t * phi * (twon + u),
      2 * Math.atan(Math.exp(u)) - halfPi + ai * (twon - u) / b
    ]
  }

  const a = [1, 0, 0, 0, 0, 0, 0, 0, 0]
  const c = [sqrt(m), 0, 0, 0, 0, 0, 0, 0, 0]
  let i = 0
  b = sqrt(1 - m)
  twon = 1

  while (Math.abs(c[i] / a[i]) > epsilon && i < 8) {
    ai = a[i++]
    c[i] = (ai - b) / 2
    a[i] = (ai + b) / 2
    b = sqrt(ai * b)
    twon *= 2
  }

  phi = twon * a[i] * u
  do {
    t = c[i] * Math.sin(b = phi) / a[i]
    phi = (asin(t) + phi) / 2
  } while (--i)

  return [Math.sin(phi), t = Math.cos(phi), t / Math.cos(phi - b), phi]
}

// Calculate F(phi+iPsi|m).
// See Abramowitz and Stegun, 17.4.11.
export function ellipticFi(phi: number, psi: number, m: number): [number, number] {
  const r = Math.abs(phi)
  const i = Math.abs(psi)
  const sinhPsi = sinh(i)
  if (r) {
    const cscPhi = 1 / Math.sin(r)
    const cotPhi2 = 1 / (Math.tan(r) * Math.tan(r))
    const b = -(cotPhi2 + m * (sinhPsi * sinhPsi * cscPhi * cscPhi) - 1 + m)
    const c = (m - 1) * cotPhi2
    const cotLambda2 = (-b + sqrt(b * b - 4 * c)) / 2
    return [
      ellipticF(Math.atan(1 / sqrt(cotLambda2)), m) * Math.sign(phi),
      ellipticF(Math.atan(sqrt((cotLambda2 / cotPhi2 - 1) / m)), 1 - m) * Math.sign(psi)
    ]
  }
  return [
    0,
    ellipticF(Math.atan(sinhPsi), 1 - m) * Math.sign(psi)
  ]
}

// Calculate F(phi|m) where m = k² = sin²α.
// See Abramowitz and Stegun, 17.6.7.
export function ellipticF(phi: number, m: number): number {
  if (!m) return phi
  if (m === 1) return Math.log(Math.tan(phi / 2 + quarterPi))
  let a = 1
  let b = sqrt(1 - m)
  let c = sqrt(m)
  let i = 0
  for (; Math.abs(c) > epsilon; i++) {
    if (phi % pi) {
      let dPhi = Math.atan(b * Math.tan(phi) / a)
      if (dPhi < 0) dPhi += pi
      phi += dPhi + ~~(phi / pi) * pi
    } else phi += phi
    c = (a + b) / 2
    b = sqrt(a * b)
    c = ((a = c) - b) / 2
  }
  return phi / (Math.pow(2, i) * a)
}
