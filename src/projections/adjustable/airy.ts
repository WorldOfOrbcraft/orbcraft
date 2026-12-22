// Formula adapted from d3-geo-projection 4.0.1 (ISC).
import {geoProjectionMutator, type GeoProjection, type GeoRawProjection} from 'd3-geo'
import {DEG as degrees, RAD as radians} from '../../core/angles'
import {asin, epsilon, halfPi, sqrt} from '../formulaMath'

const {abs, atan2, cos, log, sin, tan} = Math

function airyRaw(beta: number): GeoRawProjection {
  const tanHalfBeta = tan(beta / 2)
  const b = 2 * log(cos(beta / 2)) / (tanHalfBeta * tanHalfBeta)
  const forward: GeoRawProjection = (lambda, phi) => {
    const cosPhi = cos(phi)
    const cosZ = cosPhi * cos(lambda)
    const k = -((1 - cosZ ? log((1 + cosZ) / 2) / (1 - cosZ) : -0.5) + b / (1 + cosZ))
    return [k * cosPhi * sin(lambda), k * sin(phi)]
  }
  forward.invert = (x, y) => {
    const r = sqrt(x * x + y * y)
    if (!r) return [0, 0]
    let z = -beta / 2
    let steps = 50
    let delta: number
    do {
      const cosHalfZ = cos(z / 2)
      const sinHalfZ = sin(z / 2)
      const tanHalfZ = sinHalfZ / cosHalfZ
      const logSecHalfZ = -log(abs(cosHalfZ))
      delta = (2 / tanHalfZ * logSecHalfZ - b * tanHalfZ - r)
        / (-logSecHalfZ / (sinHalfZ * sinHalfZ) + 1 - b / (2 * cosHalfZ * cosHalfZ))
        * (cosHalfZ < 0 ? 0.7 : 1)
      z -= delta
    } while (abs(delta) > epsilon && --steps > 0)
    const sinZ = sin(z)
    return [atan2(x * sinZ, r * cos(z)), asin(y * sinZ / r)]
  }
  return forward
}

interface Airy extends GeoProjection {
  radius(): number
  radius(value: number): Airy
}

export function geoAiry(): Airy {
  const mutate: (beta: number) => GeoProjection = geoProjectionMutator(airyRaw)
  let beta = halfPi
  const projection = mutate(beta).scale(179.976).clipAngle(147) as Airy
  function radius(): number
  function radius(value: number): Airy
  function radius(value?: number) {
    if (!arguments.length) return beta * degrees
    beta = Number(value) * radians
    mutate(beta)
    return projection
  }
  projection.radius = radius
  return projection
}
