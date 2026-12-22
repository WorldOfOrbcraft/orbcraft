// Formula adapted from d3-geo-projection 4.0.1 (ISC).
import {geoProjectionMutator, type GeoProjection, type GeoRawProjection} from 'd3-geo'
import {DEG as degrees, RAD as radians} from '../../core/angles'
import {asin, sqrt} from '../formulaMath'
import {solve} from './math'

const {cos, PI, sign, sin} = Math

function hufnagelRaw(a: number, b: number, psiMax: number, ratio: number): GeoRawProjection {
  if (psiMax === 0) {
    const k = sqrt(ratio / PI)
    const cylindrical: GeoRawProjection = (lambda, phi) => [lambda * k, sin(phi) / k]
    cylindrical.invert = (x, y) => [x / k, asin(y * k)]
    return cylindrical
  }

  function area(psi: number): number {
    return 2 * psi + (1 + a - b / 2) * sin(2 * psi)
      + ((a + b) / 2) * sin(4 * psi) + (b / 2) * sin(6 * psi)
  }

  function radius(psi: number): number {
    return sqrt(1 + a * cos(2 * psi) + b * cos(4 * psi))
  }

  const k = sqrt(4 * PI / area(psiMax))
  const c = sqrt(ratio * sin(psiMax)
    * sqrt((1 + a * cos(2 * psiMax) + b * cos(4 * psiMax)) / (1 + a + b)))
  const mapping = (t: number) => area(t * psiMax) / psiMax
  const inverseMapping = (psi: number) => radius(psi) * sin(psi)
  const normalization = psiMax * mapping(1)

  const forward: GeoRawProjection = (lambda, phi) => {
    let psi = psiMax * solve(mapping, (normalization * sin(phi)) / psiMax, phi / PI)
    if (Number.isNaN(psi)) psi = psiMax * sign(phi)
    const kr = k * radius(psi)
    return [((kr * c * lambda) / PI) * cos(psi), (kr / c) * sin(psi)]
  }
  forward.invert = (x, y) => {
    const psi = solve(inverseMapping, (y * c) / k)
    return [
      (x * PI) / (cos(psi) * k * c * radius(psi)),
      asin((psiMax * mapping(psi / psiMax)) / normalization),
    ]
  }
  return forward
}

interface Hufnagel extends GeoProjection {
  a(): number
  a(value: number): Hufnagel
  b(): number
  b(value: number): Hufnagel
  psiMax(): number
  psiMax(value: number): Hufnagel
  ratio(): number
  ratio(value: number): Hufnagel
}

export function geoHufnagel(): Hufnagel {
  const mutate: (a: number, b: number, psiMax: number, ratio: number) => GeoProjection = geoProjectionMutator(hufnagelRaw)
  let a = 1
  let b = 0
  let psiMax = 45 * radians
  let ratio = 2
  const projection = mutate(a, b, psiMax, ratio).scale(180.739) as Hufnagel

  function setA(): number
  function setA(value: number): Hufnagel
  function setA(value?: number) {
    if (!arguments.length) return a
    a = Number(value)
    mutate(a, b, psiMax, ratio)
    return projection
  }

  function setB(): number
  function setB(value: number): Hufnagel
  function setB(value?: number) {
    if (!arguments.length) return b
    b = Number(value)
    mutate(a, b, psiMax, ratio)
    return projection
  }

  function setPsiMax(): number
  function setPsiMax(value: number): Hufnagel
  function setPsiMax(value?: number) {
    if (!arguments.length) return psiMax * degrees
    psiMax = Number(value) * radians
    mutate(a, b, psiMax, ratio)
    return projection
  }

  function setRatio(): number
  function setRatio(value: number): Hufnagel
  function setRatio(value?: number) {
    if (!arguments.length) return ratio
    ratio = Number(value)
    mutate(a, b, psiMax, ratio)
    return projection
  }

  projection.a = setA
  projection.b = setB
  projection.psiMax = setPsiMax
  projection.ratio = setRatio
  return projection
}
