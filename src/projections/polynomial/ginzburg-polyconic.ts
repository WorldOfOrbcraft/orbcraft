// Adapted from d3-geo-projection under the ISC license.
import {asin, epsilon, pi, sqrt} from '../formulaMath'

export function ginzburgPolyconic(a: number, b: number, c: number, d: number, e: number, f: number, g: number, h = 0) {
  function forward(lambda: number, phi: number): [number, number] {
    if (!phi) return [a * lambda / pi, 0]
    const phi2 = phi * phi
    const xB = a + phi2 * (b + phi2 * (c + phi2 * d))
    const yB = phi * (e - 1 + phi2 * (f - h + phi2 * g))
    const m = (xB * xB + yB * yB) / (2 * yB)
    const alpha = lambda * asin(xB / m) / pi
    return [m * Math.sin(alpha), phi * (1 + phi2 * h) + m * (1 - Math.cos(alpha))]
  }

  forward.invert = (x: number, y: number): [number, number] => {
    let lambda = pi * x / a
    let phi = y
    for (let i = 0; i < 50; i++) {
      const phi2 = phi * phi
      const xB = a + phi2 * (b + phi2 * (c + phi2 * d))
      const yB = phi * (e - 1 + phi2 * (f - h + phi2 * g))
      const p = xB * xB + yB * yB
      const q = 2 * yB
      const m = p / q
      const m2 = m * m
      const alphaLambda = asin(xB / m) / pi
      const alpha = lambda * alphaLambda
      const xB2 = xB * xB
      const xBPhi = (2 * b + phi2 * (4 * c + phi2 * 6 * d)) * phi
      // Match the upstream Jacobian. The Ginzburg VI entry polishes this inverse.
      const yBPhi = e + phi2 * (3 * f + phi2 * 5 * g)
      const pPhi = 2 * (xB * xBPhi + yB * (yBPhi - 1))
      const qPhi = 2 * (yBPhi - 1)
      const mPhi = (pPhi * q - p * qPhi) / (q * q)
      const cosAlpha = Math.cos(alpha)
      const sinAlpha = Math.sin(alpha)
      const mCosAlpha = m * cosAlpha
      const mSinAlpha = m * sinAlpha
      const alphaPhi = ((lambda / pi) * (1 / sqrt(1 - xB2 / m2)) * (xBPhi * m - xB * mPhi)) / m2
      const fx = mSinAlpha - x
      const fy = phi * (1 + phi2 * h) + m - mCosAlpha - y
      const xPhi = mPhi * sinAlpha + mCosAlpha * alphaPhi
      const xLambda = mCosAlpha * alphaLambda
      const yPhi = 1 + mPhi - (mPhi * cosAlpha - mSinAlpha * alphaPhi)
      const yLambda = mSinAlpha * alphaLambda
      const determinant = xPhi * yLambda - yPhi * xLambda
      if (!determinant) break
      const deltaLambda = (fy * xPhi - fx * yPhi) / determinant
      const deltaPhi = (fx * yLambda - fy * xLambda) / determinant
      lambda -= deltaLambda
      phi -= deltaPhi
      if (!(Math.abs(deltaLambda) > epsilon || Math.abs(deltaPhi) > epsilon)) break
    }
    return [lambda, phi]
  }

  return forward
}
