// Formula adapted from d3-geo-projection 4.0.1 (ISC).
import {geoProjectionMutator, type GeoProjection, type GeoRawProjection} from 'd3-geo'
import {halfPi, sqrt} from '../formulaMath'
import {solve} from './math'

const {cos, PI, sin} = Math

function foucautSinusoidalRaw(alpha: number): GeoRawProjection {
  const beta = 1 - alpha
  const equatorial = longitude(PI, cos(0)) - longitude(-PI, cos(0))
  const polar = meridian(halfPi) - meridian(-halfPi)
  const ratio = sqrt(2 * polar / equatorial)

  function longitude(lambda: number, cosPhi: number): number {
    return cosPhi / (beta + alpha * cosPhi) * lambda
  }

  function meridian(phi: number): number {
    return beta * phi + alpha * sin(phi)
  }

  const forward: GeoRawProjection = (lambda, phi) => [longitude(lambda, cos(phi)) * ratio, meridian(phi) / ratio]
  const forwardMeridian = (phi: number) => meridian(phi) / ratio
  forward.invert = (x, y) => {
    const phi = solve(forwardMeridian, y)
    return [x / ratio * (alpha + beta / cos(phi)), phi]
  }
  return forward
}

interface FoucautSinusoidal extends GeoProjection {
  alpha(): number
  alpha(value: number): FoucautSinusoidal
}

export function geoFoucautSinusoidal(): FoucautSinusoidal {
  const mutate: (alpha: number) => GeoProjection = geoProjectionMutator(foucautSinusoidalRaw)
  let alpha = 0.5
  const projection = mutate(alpha).scale(168.725) as FoucautSinusoidal

  function setAlpha(): number
  function setAlpha(value: number): FoucautSinusoidal
  function setAlpha(value?: number) {
    if (!arguments.length) return alpha
    alpha = Number(value)
    mutate(alpha)
    return projection
  }

  projection.alpha = setAlpha
  return projection
}
