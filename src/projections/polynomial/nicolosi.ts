// Adapted from d3-geo-projection under the ISC license.
import {epsilon, halfPi, pi, sqrt} from '../formulaMath'

export function nicolosiRaw(lambda: number, phi: number): [number, number] {
  const sinPhi = Math.sin(phi)
  const cosPhi = Math.cos(phi)
  const longitudeSign = Math.sign(lambda)
  if (lambda === 0 || Math.abs(phi) === halfPi) return [0, phi]
  if (phi === 0) return [lambda, 0]
  if (Math.abs(lambda) === halfPi) return [lambda * cosPhi, halfPi * sinPhi]

  const b = pi / (2 * lambda) - (2 * lambda) / pi
  const c = (2 * phi) / pi
  const d = (1 - c * c) / (sinPhi - c)
  const b2 = b * b
  const d2 = d * d
  const b2d2 = 1 + b2 / d2
  const d2b2 = 1 + d2 / b2
  const mCenter = ((b * sinPhi) / d - b / 2) / b2d2
  const nCenter = ((d2 * sinPhi) / b2 + d / 2) / d2b2
  const m = mCenter * mCenter + (cosPhi * cosPhi) / b2d2
  const n = nCenter * nCenter - ((d2 * sinPhi * sinPhi) / b2 + d * sinPhi - 1) / d2b2
  return [
    halfPi * (mCenter + sqrt(m) * longitudeSign),
    halfPi * (nCenter + sqrt(n) * Math.sign(-phi * b) * longitudeSign),
  ]
}

nicolosiRaw.invert = (x: number, y: number): [number, number] => {
  x /= halfPi
  y /= halfPi
  const radius2 = x * x + y * y
  const pi2 = pi * pi
  const lambda = x ? (radius2 - 1 + sqrt((1 - radius2) * (1 - radius2) + 4 * (x * x))) / (2 * x) * halfPi : 0

  function residual(phi: number) {
    return radius2 * (pi * Math.sin(phi) - 2 * phi) * pi + 4 * phi * phi * (y - Math.sin(phi)) + 2 * pi * phi - pi2 * y
  }

  let phi = 0
  let remaining = 100
  let delta: number
  do {
    const before = residual(phi)
    const next = residual(phi + epsilon)
    const after = before === next ? before + epsilon : next
    delta = (-epsilon * before) / (before - after)
    phi -= delta
  } while (remaining-- > 0 && Math.abs(delta) > epsilon)
  return [lambda, remaining < 0 ? NaN : phi]
}
