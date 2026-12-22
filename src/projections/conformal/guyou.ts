// Adapted from d3-geo-projection 4.0.1 under the ISC license. See LICENSE in this directory.
import {geoProjection, type GeoRawProjection} from 'd3-geo'
import {ellipticF, ellipticFi, ellipticJi} from './elliptic'
import {halfPi, pi, sqrt} from '../formulaMath'

const complementaryModulus = (Math.SQRT2 - 1) / (Math.SQRT2 + 1)
const modulus = /* @__PURE__ */ sqrt(1 - complementaryModulus * complementaryModulus)
const parameter = modulus * modulus
const quarterPeriod = /* @__PURE__ */ ellipticF(halfPi, parameter)
const radiusFactor = /* @__PURE__ */ sqrt(complementaryModulus)

function guyouForward(lambda: number, phi: number): [number, number] {
  const psi = Math.log(Math.tan(pi / 4 + Math.abs(phi) / 2))
  const r = Math.exp(-psi) / radiusFactor
  const [real, imaginary] = guyouComplexAtan(r * Math.cos(-lambda), r * Math.sin(-lambda))
  const [u, v] = ellipticFi(real, imaginary, parameter)
  return [-v, (phi >= 0 ? 1 : -1) * (0.5 * quarterPeriod - u)]
}

function guyouComplexAtan(x: number, y: number): [number, number] {
  const x2 = x * x
  const y_1 = y + 1
  const t = 1 - x2 - y * y
  return [
    0.5 * ((x >= 0 ? halfPi : -halfPi) - Math.atan2(t, 2 * x)),
    -0.25 * Math.log(t * t + 4 * x2) + 0.5 * Math.log(y_1 * y_1 + x2)
  ]
}

function guyouComplexDivide(a: [number, number], b: [number, number]): [number, number] {
  const denominator = b[0] * b[0] + b[1] * b[1]
  return [
    (a[0] * b[0] + a[1] * b[1]) / denominator,
    (a[1] * b[0] - a[0] * b[1]) / denominator
  ]
}

function guyouInverse(x: number, y: number): [number, number] {
  const [sn, cn] = ellipticJi(0.5 * quarterPeriod - y, -x, parameter)
  const [real, imaginary] = guyouComplexDivide(sn, cn)
  const magnitude = complementaryModulus * real * real + complementaryModulus * imaginary * imaginary
  return [
    -Math.atan2(imaginary, real),
    2 * Math.atan(Math.exp(-0.5 * Math.log(magnitude))) - halfPi
  ]
}

export const guyouRaw = /* @__PURE__ */ Object.assign(guyouForward, {invert: guyouInverse})

export function geoGuyou() {
  return geoProjection(squareRaw(guyouRaw))
      .scale(151.496)
}

function squareRaw(project: typeof guyouRaw): GeoRawProjection {
  const dx = project(halfPi, 0)[0] - project(-halfPi, 0)[0]

  function projectSquare(lambda: number, phi: number): [number, number] {
    const s = lambda > 0 ? -0.5 : 0.5
    const point = project(lambda + s * pi, phi)
    point[0] -= s * dx
    return point
  }

  projectSquare.invert = function(x: number, y: number): [number, number] {
    const s = x > 0 ? -0.5 : 0.5
    const location = project.invert(x + s * dx, y)
    let lambda = location[0] - s * pi
    if (lambda < -pi) lambda += 2 * pi
    else if (lambda > pi) lambda -= 2 * pi
    location[0] = lambda
    return location
  }

  return projectSquare
}
