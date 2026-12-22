// Formula adapted from d3-geo-projection 4.0.1 (ISC).
import {geoProjectionMutator, type GeoProjection, type GeoRawProjection} from 'd3-geo'
import {halfPi, sqrt} from '../formulaMath'

const {atan2, cos, sin} = Math

function bottomleyRaw(sinPsi: number): GeoRawProjection {
  const forward: GeoRawProjection = (lambda, phi) => {
    const rho = halfPi - phi
    const eta = rho ? lambda * sinPsi * sin(rho) / rho : rho
    return [rho * sin(eta) / sinPsi, halfPi - rho * cos(eta)]
  }
  forward.invert = (x, y) => {
    const x1 = x * sinPsi
    const y1 = halfPi - y
    const rho = sqrt(x1 * x1 + y1 * y1)
    const eta = atan2(x1, y1)
    return [(rho ? rho / sin(rho) : 1) * eta / sinPsi, halfPi - rho]
  }
  return forward
}

interface Bottomley extends GeoProjection {
  fraction(): number
  fraction(value: number): Bottomley
}

export function geoBottomley(): Bottomley {
  const mutate: (sinPsi: number) => GeoProjection = geoProjectionMutator(bottomleyRaw)
  let sinPsi = 0.5
  const projection = mutate(sinPsi).scale(158.837) as Bottomley

  function fraction(): number
  function fraction(value: number): Bottomley
  function fraction(value?: number) {
    if (!arguments.length) return sinPsi
    sinPsi = Number(value)
    mutate(sinPsi)
    return projection
  }

  projection.fraction = fraction
  return projection
}
