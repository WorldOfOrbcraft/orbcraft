// Adapted from d3-geo-projection 4.0.1, Mike Bostock. See NOTICE.md.
import {geoProjection} from 'd3-geo'
import {pi, halfPi, epsilon, asin, sqrt} from '../formulaMath'

function vanDerGrinten2Raw(lambda: number, phi: number): [number, number] {
  if (Math.abs(phi) < epsilon) return [lambda, 0]
  var sinTheta = Math.abs(phi / halfPi),
      theta = asin(sinTheta)
  if (Math.abs(lambda) < epsilon || Math.abs(Math.abs(phi) - halfPi) < epsilon) return [0, Math.sign(phi) * pi * Math.tan(theta / 2)]
  var cosTheta = Math.cos(theta),
      A = Math.abs(pi / lambda - lambda / pi) / 2,
      A2 = A * A,
      x1 = cosTheta * (sqrt(1 + A2) - A * cosTheta) / (1 + A2 * sinTheta * sinTheta)
  return [
    Math.sign(lambda) * pi * x1,
    Math.sign(phi) * pi * sqrt(1 - x1 * (2 * A + x1))
  ]
}

vanDerGrinten2Raw.invert = function(x: number, y: number): [number, number] {
  if (!x) return [0, halfPi * Math.sin(2 * Math.atan(y / pi))]
  var x1 = Math.abs(x / pi),
      A = (1 - x1 * x1 - (y /= pi) * y) / (2 * x1),
      A2 = A * A,
      B = sqrt(A2 + 1)
  return [
    Math.sign(x) * pi * (B - A),
    Math.sign(y) * halfPi * Math.sin(2 * Math.atan2(sqrt((1 - 2 * A * x1) * (A + B) - x1), sqrt(B + A + x1)))
  ]
}

export function geoVanDerGrinten2() {
  return geoProjection(vanDerGrinten2Raw)
      .scale(79.4183)
}
