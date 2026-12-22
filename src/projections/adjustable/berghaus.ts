// Formula adapted from d3-geo-projection 4.0.1 (ISC).
import {geoAzimuthalEquidistantRaw, type GeoRawProjection} from 'd3-geo'
import {acos, asin, halfPi, sqrt} from '../formulaMath'

const {abs, atan, atan2, cos, PI, round, sin, tan} = Math

export function geoBerghausRaw(lobes: number): GeoRawProjection {
  const k = 2 * PI / lobes
  const forward: GeoRawProjection = (lambda, phi) => {
    const point = geoAzimuthalEquidistantRaw(lambda, phi)
    if (abs(lambda) > halfPi) {
      const theta = atan2(point[1], point[0])
      const r = sqrt(point[0] * point[0] + point[1] * point[1])
      const theta0 = k * round((theta - halfPi) / k) + halfPi
      // Measure the angle from the lobe tip.
      const offset = theta - theta0
      const alpha = atan2(sin(offset), 2 - cos(offset))
      const adjusted = theta0 + asin(PI / r * sin(alpha)) - alpha
      point[0] = r * cos(adjusted)
      point[1] = r * sin(adjusted)
    }
    return point
  }
  forward.invert = (x, y) => {
    const r = sqrt(x * x + y * y)
    if (r > halfPi) {
      const theta = atan2(y, x)
      const theta0 = k * round((theta - halfPi) / k) + halfPi
      const s = theta > theta0 ? -1 : 1
      const a = r * cos(theta0 - theta)
      const cotAlpha = 1 / tan(s * acos((a - PI) / sqrt(PI * (PI - 2 * a) + r * r)))
      const adjusted = theta0 + 2 * atan((cotAlpha + s * sqrt(cotAlpha * cotAlpha - 3)) / 3)
      x = r * cos(adjusted)
      y = r * sin(adjusted)
    }
    return geoAzimuthalEquidistantRaw.invert!(x, y)
  }
  return forward
}
