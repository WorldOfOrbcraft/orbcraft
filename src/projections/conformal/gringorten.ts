// Adapted from d3-geo-projection 4.0.1 under the ISC license. See LICENSE in this directory.
import {asin, epsilon, epsilon2, halfPi, pi, sqrt} from '../formulaMath'

function gringortenForward(lambda: number, phi: number): [number, number] {
  const sLambda = Math.sign(lambda)
  const sPhi = Math.sign(phi)
  const cosPhi = Math.cos(phi)
  const x = Math.cos(lambda) * cosPhi
  const y = Math.sin(lambda) * cosPhi
  const z = Math.sin(sPhi * phi)
  lambda = Math.abs(Math.atan2(y, z))
  phi = asin(x)
  if (Math.abs(lambda - halfPi) > epsilon) lambda %= halfPi
  const point = gringortenHexadecant(lambda > pi / 4 ? halfPi - lambda : lambda, phi)
  if (lambda > pi / 4) {
    const x = point[0]
    point[0] = -point[1]
    point[1] = -x
  }
  point[0] *= sLambda
  point[1] *= -sPhi
  return point
}

function gringortenInverse(x: number, y: number): [number, number] {
  if (Math.abs(x) > 1) x = Math.sign(x) * 2 - x
  if (Math.abs(y) > 1) y = Math.sign(y) * 2 - y
  const sx = Math.sign(x)
  const sy = Math.sign(y)
  const x0 = -sx * x
  const y0 = -sy * y
  const t = y0 / x0 < 1
  const p = gringortenHexadecantInvert(t ? y0 : x0, t ? x0 : y0)!
  let lambda = p[0]
  const phi = p[1]
  const cosPhi = Math.cos(phi)
  if (t) lambda = -halfPi - lambda
  return [sx * (Math.atan2(Math.sin(lambda) * cosPhi, -Math.sin(phi)) + pi), sy * asin(Math.cos(lambda) * cosPhi)]
}

export const gringortenRaw = /* @__PURE__ */ Object.assign(gringortenForward, {invert: gringortenInverse})

function gringortenHexadecant(lambda: number, phi: number): [number, number] {
  if (phi === halfPi) return [0, 0]

  const sinPhi = Math.sin(phi)
  const r = sinPhi * sinPhi
  const r2 = r * r
  const j = 1 + r2
  const k = 1 + 3 * r2
  const q = 1 - r2
  const z = asin(1 / sqrt(j))
  const v = q + r * j * z
  const p2 = (1 - sinPhi) / v
  const p = sqrt(p2)
  const a2 = p2 * j
  const a = sqrt(a2)
  const h = p * q
  let x: number, i: number

  if (lambda === 0) return [0, -(h + r * a)]

  const cosPhi = Math.cos(phi)
  const secPhi = 1 / cosPhi
  const drdPhi = 2 * sinPhi * cosPhi
  const dvdPhi = (-3 * r + z * k) * drdPhi
  const dp2dPhi = (-v * cosPhi - (1 - sinPhi) * dvdPhi) / (v * v)
  const dpdPhi = (0.5 * dp2dPhi) / p
  const dhdPhi = q * dpdPhi - 2 * r * p * drdPhi
  const dra2dPhi = r * j * dp2dPhi + p2 * k * drdPhi
  const mu = -secPhi * drdPhi
  const nu = -secPhi * dra2dPhi
  const zeta = -2 * secPhi * dhdPhi
  const lambda1 = 4 * lambda / pi

  // Slower but accurate bisection method.
  if (lambda > 0.222 * pi || phi < pi / 4 && lambda > 0.175 * pi) {
    x = (h + r * sqrt(a2 * (1 + r2) - h * h)) / (1 + r2)
    if (lambda > pi / 4) return [x, x]
    let x1 = x, x0 = 0.5 * x
    x = 0.5 * (x0 + x1)
    i = 50
    do {
      const g = sqrt(a2 - x * x)
      const f = (x * (zeta + mu * g) + nu * asin(x / a)) - lambda1
      if (!f) break
      if (f < 0) x0 = x
      else x1 = x
      x = 0.5 * (x0 + x1)
    } while (Math.abs(x1 - x0) > epsilon && --i > 0)
  }

  // Newton-Raphson.
  else {
    x = epsilon
    i = 25
    let delta: number
    do {
      const x2 = x * x
      const g2 = sqrt(a2 - x2)
      const zetaMug = zeta + mu * g2
      const f2 = x * zetaMug + nu * asin(x / a) - lambda1
      const df = zetaMug + (nu - mu * x2) / g2
      x -= delta = g2 ? f2 / df : 0
    } while (Math.abs(delta) > epsilon && --i > 0)
  }

  return [x, -h - r * sqrt(a2 - x * x)]
}

function gringortenHexadecantInvert(x: number, y: number): [number, number] | null {
  let x0 = 0, x1 = 1, r = 0.5, i = 50
  let r2: number, sinPhi: number, z: number, v: number, p2: number, p: number, a2: number, g: number

  while (true) {
    r2 = r * r
    sinPhi = sqrt(r)
    z = asin(1 / sqrt(1 + r2))
    v = (1 - r2) + r * (1 + r2) * z
    p2 = (1 - sinPhi) / v
    p = sqrt(p2)
    a2 = p2 * (1 + r2)
    const h = p * (1 - r2)
    const g2 = a2 - x * x
    g = sqrt(g2)
    const y0 = y + h + r * g
    if (Math.abs(x1 - x0) < epsilon2 || --i === 0 || y0 === 0) break
    if (y0 > 0) x0 = r
    else x1 = r
    r = 0.5 * (x0 + x1)
  }

  if (!i) return null

  const phi = asin(sinPhi)
  const cosPhi = Math.cos(phi)
  const secPhi = 1 / cosPhi
  const drdPhi = 2 * sinPhi * cosPhi
  const dvdPhi = (-3 * r + z * (1 + 3 * r2)) * drdPhi
  const dp2dPhi = (-v * cosPhi - (1 - sinPhi) * dvdPhi) / (v * v)
  const dpdPhi = 0.5 * dp2dPhi / p
  const dhdPhi = (1 - r2) * dpdPhi - 2 * r * p * drdPhi
  const zeta = -2 * secPhi * dhdPhi
  const mu = -secPhi * drdPhi
  const nu = -secPhi * (r * (1 + r2) * dp2dPhi + p2 * (1 + 3 * r2) * drdPhi)

  return [pi / 4 * (x * (zeta + mu * g) + nu * asin(x / sqrt(a2))), phi]
}
