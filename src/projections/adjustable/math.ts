// Numerical conventions adapted from d3-geo-projection 4.0.1 (ISC).
import {epsilon} from '../formulaMath'

// Finite-difference Newton iteration with the reference step and stopping rule.
export function solve(f: (x: number) => number, y: number, x = 0): number {
  let steps = 100
  let delta: number
  do {
    const f0 = f(x)
    let f1 = f(x + epsilon)
    if (f0 === f1) f1 = f0 + epsilon
    delta = -epsilon * (f0 - y) / (f0 - f1)
    x -= delta
  } while (steps-- > 0 && Math.abs(delta) > epsilon)
  return steps < 0 ? NaN : x
}
