// Adapted from d3-geo-projection 4.0.1, Mike Bostock. See NOTICE.md.
import {geoProjection} from 'd3-geo'
import {pi, halfPi, epsilon, asin, acos, sqrt} from '../formulaMath'

function vanDerGrintenRaw(lambda: number, phi: number): [number, number] {
  if (Math.abs(phi) < epsilon) return [lambda, 0]
  var sinTheta = Math.abs(phi / halfPi),
      theta = asin(sinTheta)
  if (Math.abs(lambda) < epsilon || Math.abs(Math.abs(phi) - halfPi) < epsilon) return [0, Math.sign(phi) * pi * Math.tan(theta / 2)]
  var cosTheta = Math.cos(theta),
      A = Math.abs(pi / lambda - lambda / pi) / 2,
      A2 = A * A,
      G = cosTheta / (sinTheta + cosTheta - 1),
      P = G * (2 / sinTheta - 1),
      P2 = P * P,
      P2_A2 = P2 + A2,
      G_P2 = G - P2,
      Q = A2 + G
  return [
    Math.sign(lambda) * pi * (A * G_P2 + sqrt(A2 * G_P2 * G_P2 - P2_A2 * (G * G - P2))) / P2_A2,
    Math.sign(phi) * pi * (P * Q - A * sqrt((A2 + 1) * P2_A2 - Q * Q)) / P2_A2
  ]
}

vanDerGrintenRaw.invert = function(x: number, y: number): [number, number] {
  if (Math.abs(y) < epsilon) return [x, 0]
  if (Math.abs(x) < epsilon) return [0, halfPi * Math.sin(2 * Math.atan(y / pi))]
  var x2 = (x /= pi) * x,
      y2 = (y /= pi) * y,
      x2_y2 = x2 + y2,
      z = x2_y2 * x2_y2,
      c1 = -Math.abs(y) * (1 + x2_y2),
      c2 = c1 - 2 * y2 + x2,
      c3 = -2 * c1 + 1 + 2 * y2 + z,
      d = y2 / c3 + (2 * c2 * c2 * c2 / (c3 * c3 * c3) - 9 * c1 * c2 / (c3 * c3)) / 27,
      a1 = (c1 - c2 * c2 / (3 * c3)) / c3,
      m1 = 2 * sqrt(-a1 / 3),
      theta1 = acos(3 * d / (a1 * m1)) / 3
  return [
    pi * (x2_y2 - 1 + sqrt(1 + 2 * (x2 - y2) + z)) / (2 * x),
    Math.sign(y) * pi * (-m1 * Math.cos(theta1 + pi / 3) - c2 / (3 * c3))
  ]
}

export function geoVanDerGrinten() {
  return geoProjection(vanDerGrintenRaw)
      .scale(79.4183)
}
