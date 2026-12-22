// Adapted from d3-geo-projection 4.0.1, Mike Bostock. See NOTICE.md.
import {standardParallelProjection} from '../standardParallel'
import {halfPi, quarterPi, epsilon} from '../formulaMath'

function loximuthalRaw(phi0: number) {
  var cosPhi0 = Math.cos(phi0),
      tanPhi0 = Math.tan(quarterPi + phi0 / 2)

  function forward(lambda: number, phi: number): [number, number] {
    const y = phi - phi0, angle = quarterPi + phi / 2
    const x = Math.abs(y) < epsilon ? lambda * cosPhi0
            : Math.abs(angle) < epsilon || Math.abs(Math.abs(angle) - halfPi) < epsilon
            ? 0 : lambda * y / Math.log(Math.tan(angle) / tanPhi0)
    return [x, y]
  }

  forward.invert = function(x: number, y: number): [number, number] {
    var lambda,
        phi = y + phi0
    return [
      Math.abs(y) < epsilon ? x / cosPhi0
          : (Math.abs(lambda = quarterPi + phi / 2) < epsilon || Math.abs(Math.abs(lambda) - halfPi) < epsilon) ? 0
          : x * Math.log(Math.tan(lambda) / tanPhi0) / y,
      phi
    ]
  }

  return forward
}

export function geoLoximuthal() {
  return standardParallelProjection(loximuthalRaw, 40, 158.837)
}
