// Adapted from d3-geo-projection 4.0.1 under the ISC license. See LICENSE in this directory.
import {geoProjection, type GeoRawProjection} from 'd3-geo'
import {sqrt} from '../formulaMath'
import {augustInverse} from './augustInverse'

function augustForward(lambda: number, phi: number): [number, number] {
  lambda /= 2
  const tanPhi = Math.tan(phi / 2)
  const k = sqrt(1 - tanPhi * tanPhi)
  const c = 1 + k * Math.cos(lambda)
  const x = Math.sin(lambda) * k / c
  const y = tanPhi / c
  const x2 = x * x
  const y2 = y * y
  return [
    4 / 3 * x * (3 + x2 - 3 * y2),
    4 / 3 * y * (3 + 3 * x2 - y2)
  ]
}

const augustRaw = /* @__PURE__ */ Object.assign(augustForward, {invert: augustInverse})

export function geoAugust() {
  return geoProjection(augustRaw as GeoRawProjection)
      .scale(66.1603)
}
