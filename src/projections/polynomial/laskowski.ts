// Adapted from d3-geo-projection under the ISC license.
import {epsilon, pi} from '../formulaMath'

export function laskowskiRaw(lambda: number, phi: number): [number, number] {
  const lambda2 = lambda * lambda
  const phi2 = phi * phi
  return [
    lambda * (0.975534 + phi2 * (-0.119161 + lambda2 * -0.0143059 + phi2 * -0.0547009)),
    phi * (1.00384 + lambda2 * (0.0802894 + phi2 * -0.02855 + lambda2 * 0.000199025) + phi2 * (0.0998909 + phi2 * -0.0491032)),
  ]
}

laskowskiRaw.invert = (x: number, y: number): [number, number] | 0 => {
  let lambda = Math.sign(x) * pi
  let phi = y / 2
  for (let i = 0; i < 50; i++) {
    const lambda2 = lambda * lambda
    const phi2 = phi * phi
    const lambdaPhi = lambda * phi
    const fx = lambda * (0.975534 + phi2 * (-0.119161 + lambda2 * -0.0143059 + phi2 * -0.0547009)) - x
    const fy = phi * (1.00384 + lambda2 * (0.0802894 + phi2 * -0.02855 + lambda2 * 0.000199025) + phi2 * (0.0998909 + phi2 * -0.0491032)) - y
    const xLambda = 0.975534 - phi2 * (0.119161 + 3 * lambda2 * 0.0143059 + phi2 * 0.0547009)
    const xPhi = -lambdaPhi * (2 * 0.119161 + 4 * 0.0547009 * phi2 + 2 * 0.0143059 * lambda2)
    const yLambda = lambdaPhi * (2 * 0.0802894 + 4 * 0.000199025 * lambda2 + 2 * -0.02855 * phi2)
    const yPhi = 1.00384 + lambda2 * (0.0802894 + 0.000199025 * lambda2) + phi2 * (3 * (0.0998909 - 0.02855 * lambda2) - 5 * 0.0491032 * phi2)
    const determinant = xPhi * yLambda - yPhi * xLambda
    const deltaLambda = (fy * xPhi - fx * yPhi) / determinant
    const deltaPhi = (fx * yLambda - fy * xLambda) / determinant
    lambda -= deltaLambda
    phi -= deltaPhi
    if (!(Math.abs(deltaLambda) > epsilon || Math.abs(deltaPhi) > epsilon)) return [lambda, phi]
  }
  return 0
}
