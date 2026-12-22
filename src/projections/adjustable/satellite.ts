// Formula adapted from d3-geo-projection 4.0.1 (ISC).
import {geoProjectionMutator, type GeoProjection, type GeoRawProjection} from 'd3-geo'
import {DEG as degrees, RAD as radians} from '../../core/angles'
import {acos, asin, sqrt} from '../formulaMath'

const {atan2, cos, sin} = Math
function satelliteVerticalRaw(distance: number) {
  function forward(lambda: number, phi: number): [number, number] {
    const cosPhi = cos(phi)
    const k = (distance - 1) / (distance - cosPhi * cos(lambda))
    return [k * cosPhi * sin(lambda), k * sin(phi)]
  }
  forward.invert = (x: number, y: number): [number, number] => {
    const rho2 = x * x + y * y
    const rho = sqrt(rho2)
    const sinC = (distance - sqrt(1 - rho2 * (distance + 1) / (distance - 1)))
      / ((distance - 1) / rho + rho / (distance - 1))
    return [atan2(x * sinC, rho * sqrt(1 - sinC * sinC)), rho ? asin(y * sinC / rho) : 0]
  }
  return forward
}

function satelliteRaw(distance: number, omega: number): GeoRawProjection {
  const vertical = satelliteVerticalRaw(distance)
  if (!omega) return vertical
  const cosOmega = cos(omega)
  const sinOmega = sin(omega)
  const forward: GeoRawProjection = (lambda, phi) => {
    const [x, y] = vertical(lambda, phi)
    const a = y * sinOmega / (distance - 1) + cosOmega
    return [x * cosOmega / a, y / a]
  }
  forward.invert = (x, y) => {
    const k = (distance - 1) / (distance - 1 - y * sinOmega)
    return vertical.invert(k * x, k * y * cosOmega)
  }
  return forward
}

interface Satellite extends GeoProjection {
  distance(): number
  distance(value: number): Satellite
  tilt(): number
  tilt(value: number): Satellite
}

export function geoSatellite(): Satellite {
  const mutate: (distance: number, omega: number) => GeoProjection = geoProjectionMutator(satelliteRaw)
  let distance = 2
  let omega = 0
  const projection = mutate(distance, omega).scale(432.147).clipAngle(acos(1 / distance) * degrees - 1e-6) as Satellite

  function setDistance(): number
  function setDistance(value: number): Satellite
  function setDistance(value?: number) {
    if (!arguments.length) return distance
    distance = Number(value)
    mutate(distance, omega)
    return projection
  }

  function tilt(): number
  function tilt(value: number): Satellite
  function tilt(value?: number) {
    if (!arguments.length) return omega * degrees
    omega = Number(value) * radians
    mutate(distance, omega)
    return projection
  }

  projection.distance = setDistance
  projection.tilt = tilt
  return projection
}
