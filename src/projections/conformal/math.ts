// Adapted from d3-geo-projection 4.0.1 under the ISC license. See LICENSE in this directory.
import {sqrt} from '../formulaMath'

export function tanh(x: number): number {
  x = Math.exp(2 * x)
  return (x - 1) / (x + 1)
}

export function sinh(x: number): number {
  return (Math.exp(x) - Math.exp(-x)) / 2
}

export function cosh(x: number): number {
  return (Math.exp(x) + Math.exp(-x)) / 2
}

export function arsinh(x: number): number {
  return Math.log(x + sqrt(x * x + 1))
}

export function arcosh(x: number): number {
  return Math.log(x + sqrt(x * x - 1))
}
