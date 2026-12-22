// Adapted from d3-geo-projection 4.0.1 under the ISC license. See LICENSE in this directory.
import {geoProjection, type GeoRawProjection} from 'd3-geo'
import {augustInverse} from './augustInverse'
import {epsilon, halfPi, sqrt} from '../formulaMath'

const eisenlohrK = 3 + 2 * Math.SQRT2

function eisenlohrForward(lambda: number, phi: number): [number, number] {
  lambda /= 2
  const s0 = Math.sin(lambda)
  const c0 = Math.cos(lambda)
  const k = sqrt(Math.cos(phi))
  phi /= 2
  const c1 = Math.cos(phi)
  const t = Math.sin(phi) / (c1 + Math.SQRT2 * c0 * k)
  const c = sqrt(2 / (1 + t * t))
  const v = sqrt((Math.SQRT2 * c1 + (c0 + s0) * k) / (Math.SQRT2 * c1 + (c0 - s0) * k))
  return [
    eisenlohrK * (c * (v - 1 / v) - 2 * Math.log(v)),
    eisenlohrK * (c * t * (v + 1 / v) - 2 * Math.atan(t))
  ]
}

function eisenlohrInverse(x: number, y: number): [number, number] | null | 0 {
  const point = augustInverse(x / 1.2, y * 1.065)
  if (!point) return null
  let [lambda, phi] = point
  let remaining = 20
  let deltaLambda: number, deltaPhi: number
  x /= eisenlohrK
  y /= eisenlohrK
  do {
    const halfLambda = lambda / 2
    const halfPhi = phi / 2
    const s0 = Math.sin(halfLambda)
    const c0 = Math.cos(halfLambda)
    const s1 = Math.sin(halfPhi)
    const c1 = Math.cos(halfPhi)
    const cos1 = Math.cos(phi)
    const k = sqrt(cos1)
    const t = s1 / (c1 + Math.SQRT2 * c0 * k)
    const t2 = t * t
    const c = sqrt(2 / (1 + t2))
    const v0 = (Math.SQRT2 * c1 + (c0 + s0) * k)
    const v1 = (Math.SQRT2 * c1 + (c0 - s0) * k)
    const v2 = v0 / v1
    const v = sqrt(v2)
    const vm1v = v - 1 / v
    const vp1v = v + 1 / v
    const fx = c * vm1v - 2 * Math.log(v) - x
    const fy = c * t * vp1v - 2 * Math.atan(t) - y
    const deltatDeltaLambda = s1 && Math.SQRT1_2 * k * s0 * t2 / s1
    const deltatDeltaPhi = (Math.SQRT2 * c0 * c1 + k) / (2 * (c1 + Math.SQRT2 * c0 * k) * (c1 + Math.SQRT2 * c0 * k) * k)
    const deltacDeltat = -0.5 * t * c * c * c
    const deltacDeltaLambda = deltacDeltat * deltatDeltaLambda
    const deltacDeltaPhi = deltacDeltat * deltatDeltaPhi
    const denominatorBase = 2 * c1 + Math.SQRT2 * k * (c0 - s0)
    const A = denominatorBase * denominatorBase * v
    const deltavDeltaLambda = (Math.SQRT2 * c0 * c1 * k + cos1) / A
    const deltavDeltaPhi = -(Math.SQRT2 * s0 * s1) / (k * A)
    const deltaxDeltaLambda = vm1v * deltacDeltaLambda - 2 * deltavDeltaLambda / v + c * (deltavDeltaLambda + deltavDeltaLambda / v2)
    const deltaxDeltaPhi = vm1v * deltacDeltaPhi - 2 * deltavDeltaPhi / v + c * (deltavDeltaPhi + deltavDeltaPhi / v2)
    const deltayDeltaLambda = t * vp1v * deltacDeltaLambda - 2 * deltatDeltaLambda / (1 + t2) + c * vp1v * deltatDeltaLambda + c * t * (deltavDeltaLambda - deltavDeltaLambda / v2)
    const deltayDeltaPhi = t * vp1v * deltacDeltaPhi - 2 * deltatDeltaPhi / (1 + t2) + c * vp1v * deltatDeltaPhi + c * t * (deltavDeltaPhi - deltavDeltaPhi / v2)
    const denominator = deltaxDeltaPhi * deltayDeltaLambda - deltayDeltaPhi * deltaxDeltaLambda
    if (!denominator) break
    deltaLambda = (fy * deltaxDeltaPhi - fx * deltayDeltaPhi) / denominator
    deltaPhi = (fx * deltayDeltaLambda - fy * deltaxDeltaLambda) / denominator
    lambda -= deltaLambda
    phi = Math.max(-halfPi, Math.min(halfPi, phi - deltaPhi))
  } while ((Math.abs(deltaLambda) > epsilon || Math.abs(deltaPhi) > epsilon) && --remaining > 0)
  return Math.abs(Math.abs(phi) - halfPi) < epsilon ? [0, phi] : remaining ? [lambda, phi] : 0
}

export const eisenlohrRaw = /* @__PURE__ */ Object.assign(eisenlohrForward, {invert: eisenlohrInverse})

export function geoEisenlohr() {
  return geoProjection(eisenlohrRaw as GeoRawProjection)
      .scale(62.5271)
}
