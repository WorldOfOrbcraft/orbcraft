// Adapted from d3-geo-projection under the ISC license.
import {epsilon} from '../formulaMath'

export function ginzburg8Raw(lambda: number, phi: number): [number, number] {
  const lambda2 = lambda * lambda
  const phi2 = phi * phi
  return [lambda * (1 - 0.162388 * phi2) * (0.87 - 0.000952426 * lambda2 * lambda2), phi * (1 + phi2 / 12)]
}

ginzburg8Raw.invert = (x: number, y: number): [number, number] => {
  let lambda = x
  let phi = y
  let delta: number
  let phi2: number
  let remaining = 50
  do {
    phi2 = phi * phi
    delta = (phi * (1 + phi2 / 12) - y) / (1 + phi2 / 4)
    phi -= delta
  } while (Math.abs(delta) > epsilon && --remaining > 0)

  // Use the latitude squared from the last Newton step, as in the original inverse.
  x /= 1 - 0.162388 * phi2
  remaining = 50
  do {
    const lambda2 = lambda * lambda
    const lambda4 = lambda2 * lambda2
    delta = (lambda * (0.87 - 0.000952426 * lambda4) - x) / (0.87 - 0.00476213 * lambda4)
    lambda -= delta
  } while (Math.abs(delta) > epsilon && --remaining > 0)
  return [lambda, phi]
}
