// Adapted from d3-geo-projection 4.0.1, Mike Bostock. See NOTICE.md.
import {standardParallelProjection} from '../standardParallel'
import {sinusoidalRaw} from '../sinusoidalRaw'
import {sqrt} from '../formulaMath'

function bonneRaw(phi0: number) {
  if (!phi0) return sinusoidalRaw()
  var cotPhi0 = 1 / Math.tan(phi0)

  function forward(lambda: number, phi: number): [number, number] {
    var rho = cotPhi0 + phi0 - phi,
        e = rho ? lambda * Math.cos(phi) / rho : rho
    return [rho * Math.sin(e), cotPhi0 - rho * Math.cos(e)]
  }

  forward.invert = function(x: number, y: number): [number, number] {
    var rho = sqrt(x * x + (y = cotPhi0 - y) * y),
        phi = cotPhi0 + phi0 - rho
    return [rho / Math.cos(phi) * Math.atan2(x, y), phi]
  }

  return forward
}

export function geoBonne() {
  return standardParallelProjection(bonneRaw, 45, 123.082).center([0, 26.1441])
}
