// Adapted from d3-geo-projection 4.0.1, Mike Bostock. See NOTICE.md.
import {geoProjection} from 'd3-geo'
import {pi, halfPi, epsilon, asin, sqrt} from '../formulaMath'

function vanDerGrinten3Raw(lambda: number, phi: number): [number, number] {
  if (Math.abs(phi) < epsilon) return [lambda, 0]
  var sinTheta = phi / halfPi,
      theta = asin(sinTheta)
  if (Math.abs(lambda) < epsilon || Math.abs(Math.abs(phi) - halfPi) < epsilon) return [0, pi * Math.tan(theta / 2)]
  var A = (pi / lambda - lambda / pi) / 2,
      y1 = sinTheta / (1 + Math.cos(theta))
  return [
    pi * (Math.sign(lambda) * sqrt(A * A + 1 - y1 * y1) - A),
    pi * y1
  ]
}

vanDerGrinten3Raw.invert = function(x: number, y: number): [number, number] {
  if (!y) return [x, 0]
  var y1 = y / pi,
      A = (pi * pi * (1 - y1 * y1) - x * x) / (2 * pi * x)
  return [
    x ? pi * (Math.sign(x) * sqrt(A * A + 1) - A) : 0,
    halfPi * Math.sin(2 * Math.atan(y1))
  ]
}

export function geoVanDerGrinten3() {
  return geoProjection(vanDerGrinten3Raw)
        .scale(79.4183)
}
