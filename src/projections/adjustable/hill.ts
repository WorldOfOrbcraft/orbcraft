// Formula adapted from d3-geo-projection 4.0.1 (ISC).
import {geoProjectionMutator, type GeoProjection, type GeoRawProjection} from 'd3-geo'
import {acos, asin, epsilon2, halfPi, sqrt} from '../formulaMath'

const {abs, atan2, cos, PI, sin} = Math

function hillRaw(K: number): GeoRawProjection {
  const L = 1 + K
  const Bt = asin(sin(1 / L))
  const B = PI + 4 * Bt * L
  const A = 2 * sqrt(PI / B)
  const rho0 = 0.5 * A * (L + sqrt(K * (2 + K)))
  const K2 = K * K
  const L2 = L * L

  const forward: GeoRawProjection = (lambda, phi) => {
    const t = 1 - sin(phi)
    let rho: number
    let omega: number
    if (t && t < 2) {
      let theta = halfPi - phi
      let steps = 25
      let delta: number
      let angle: number
      let C: number
      do {
        const sinTheta = sin(theta)
        const cosTheta = cos(theta)
        angle = Bt + atan2(sinTheta, L - cosTheta)
        C = 1 + L2 - 2 * L * cosTheta
        delta = (theta - K2 * Bt - L * sinTheta + C * angle - 0.5 * t * B) / (2 * L * sinTheta * angle)
        theta -= delta
      } while (abs(delta) > epsilon2 && --steps > 0)
      rho = A * sqrt(C)
      omega = lambda * angle / PI
    } else {
      rho = A * (K + t)
      omega = lambda * Bt / PI
    }
    return [rho * sin(omega), rho0 - rho * cos(omega)]
  }
  forward.invert = (x, y) => {
    const dy = y - rho0
    const rho2 = x * x + dy * dy
    const cosTheta = (1 + L2 - rho2 / (A * A)) / (2 * L)
    const theta = acos(cosTheta)
    const sinTheta = sin(theta)
    const angle = Bt + atan2(sinTheta, L - cosTheta)
    return [
      asin(x / sqrt(rho2)) * PI / angle,
      asin(1 - 2 * (theta - K2 * Bt - L * sinTheta + (1 + L2 - 2 * L * cosTheta) * angle) / B),
    ]
  }
  return forward
}

interface Hill extends GeoProjection {
  ratio(): number
  ratio(value: number): Hill
}

export function geoHill(): Hill {
  const mutate: (K: number) => GeoProjection = geoProjectionMutator(hillRaw)
  let K = 1
  const projection = mutate(K).scale(167.774).center([0, 18.67]) as Hill

  function ratio(): number
  function ratio(value: number): Hill
  function ratio(value?: number) {
    if (!arguments.length) return K
    K = Number(value)
    mutate(K)
    return projection
  }

  projection.ratio = ratio
  return projection
}
