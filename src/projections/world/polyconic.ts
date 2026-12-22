// Adapted from d3-geo-projection 4.0.1, Mike Bostock. See NOTICE.md.
import {geoProjection} from 'd3-geo'
import {halfPi, epsilon, asin, acos} from '../formulaMath'

function polyconicRaw(lambda: number, phi: number): [number, number] {
  if (Math.abs(phi) < epsilon) return [lambda, 0]
  var tanPhi = Math.tan(phi),
      k = lambda * Math.sin(phi)
  return [
    Math.sin(k) / tanPhi,
    phi + (1 - Math.cos(k)) / tanPhi
  ]
}

polyconicRaw.invert = function(x: number, y: number): [number, number] {
  if (Math.abs(y) < epsilon) return [x, 0]
  var k = x * x + y * y,
      phi = y * 0.5,
      i = 10, delta
  do {
    var tanPhi = Math.tan(phi),
        secPhi = 1 / Math.cos(phi),
        j = k - 2 * y * phi + phi * phi
    phi -= delta = (tanPhi * j + 2 * (phi - y)) / (2 + j * secPhi * secPhi + 2 * (phi - y) * tanPhi)
  } while (Math.abs(delta) > epsilon && --i > 0)
  tanPhi = Math.tan(phi)
  return [
    (Math.abs(y) < Math.abs(phi + 1 / tanPhi) ? asin(x * tanPhi) : Math.sign(y) * Math.sign(x) * (acos(Math.abs(x * tanPhi)) + halfPi)) / Math.sin(phi),
    phi
  ]
}

export function geoPolyconic() {
  return geoProjection(polyconicRaw)
      .scale(103.74)
}
