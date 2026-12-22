// Adapted from d3-geo-projection 4.0.1 under the ISC license. See LICENSE in this directory.
import {geoProjectionMutator, type GeoProjection, type GeoRawProjection} from 'd3-geo'
import {asin, epsilon, halfPi} from '../formulaMath'

interface LagrangeProjection extends GeoProjection {
  spacing(): number
  spacing(value: number): this
}

export function lagrangeRaw(n: number) {

  function forward(lambda: number, phi: number): [number, number] {
    if (Math.abs(Math.abs(phi) - halfPi) < epsilon) return [0, phi < 0 ? -2 : 2]
    const sinPhi = Math.sin(phi)
    const v = Math.pow((1 + sinPhi) / (1 - sinPhi), n / 2)
    lambda *= n
    const c = 0.5 * (v + 1 / v) + Math.cos(lambda)
    return [
      2 * Math.sin(lambda) / c,
      (v - 1 / v) / c
    ]
  }

  forward.invert = function(x: number, y: number): [number, number] | null {
    const y0 = Math.abs(y)
    if (Math.abs(y0 - 2) < epsilon) return x ? null : [0, Math.sign(y) * halfPi]
    if (y0 > 2) return null

    x /= 2
    y /= 2
    const x2 = x * x
    const y2 = y * y
    let t = 2 * y / (1 + x2 + y2) // tanh(nPhi)
    t = Math.pow((1 + t) / (1 - t), 1 / n)
    return [
      Math.atan2(2 * x, 1 - x2 - y2) / n,
      asin((t - 1) / (t + 1))
    ]
  }

  return forward
}

export function geoLagrange(): LagrangeProjection {
  let spacing = 0.5
  const mutate: (value: number) => GeoProjection = geoProjectionMutator(value => lagrangeRaw(value) as GeoRawProjection)
  const projection = mutate(spacing).scale(124.75) as LagrangeProjection
  function setSpacing(): number
  function setSpacing(value: number): LagrangeProjection
  function setSpacing(value?: number): number | LagrangeProjection {
    if (arguments.length === 0) return spacing
    spacing = +value!
    mutate(spacing)
    return projection
  }
  projection.spacing = setSpacing
  return projection
}
