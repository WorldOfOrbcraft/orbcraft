// Adapted from d3-geo-projection under the ISC license.
import {acos, epsilon, halfPi, pi, sqrt} from '../formulaMath'

const piOverSqrt2 = pi / Math.SQRT2

export function larriveeRaw(lambda: number, phi: number): [number, number] {
  return [lambda * (1 + sqrt(Math.cos(phi))) / 2, phi / (Math.cos(phi / 2) * Math.cos(lambda / 6))]
}

larriveeRaw.invert = (x: number, y: number): [number, number] => {
  const x0 = Math.abs(x)
  const y0 = Math.abs(y)
  let lambda = epsilon
  let phi = halfPi
  if (y0 < piOverSqrt2) phi *= y0 / piOverSqrt2
  else lambda += 6 * acos(piOverSqrt2 / y0)

  for (let i = 0; i < 25; i++) {
    const sinPhi = Math.sin(phi)
    const sqrtCosPhi = sqrt(Math.cos(phi))
    const sinHalfPhi = Math.sin(phi / 2)
    const cosHalfPhi = Math.cos(phi / 2)
    const sinSixthLambda = Math.sin(lambda / 6)
    const cosSixthLambda = Math.cos(lambda / 6)
    const fx = 0.5 * lambda * (1 + sqrtCosPhi) - x0
    const fy = phi / (cosHalfPhi * cosSixthLambda) - y0
    const xPhi = sqrtCosPhi ? -0.25 * lambda * sinPhi / sqrtCosPhi : 0
    const xLambda = 0.5 * (1 + sqrtCosPhi)
    const yPhi = (1 + 0.5 * phi * sinHalfPhi / cosHalfPhi) / (cosHalfPhi * cosSixthLambda)
    const yLambda = (phi / cosHalfPhi) * (sinSixthLambda / 6) / (cosSixthLambda * cosSixthLambda)
    const determinant = xPhi * yLambda - yPhi * xLambda
    const deltaPhi = (fx * yLambda - fy * xLambda) / determinant
    const deltaLambda = (fy * xPhi - fx * yPhi) / determinant
    phi -= deltaPhi
    lambda -= deltaLambda
    if (Math.abs(deltaPhi) < epsilon && Math.abs(deltaLambda) < epsilon) break
  }
  return [x < 0 ? -lambda : lambda, y < 0 ? -phi : phi]
}
