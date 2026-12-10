// d3-geo's four azimuthal projections of the catalogue, written out on its public geoProjection with the raw functions,
// scales and clip angles of d3-geo 3.1.2, operation for operation (a unit test holds every point and inverse to d3's,
// to the bit). d3-geo is one module: a lazy chunk that took geoAzimuthalEqualArea from it left that code, and the
// helpers under it, in the chunk of the page that loads d3-geo first. geoProjection is there already wherever a core
// projection is drawn, so a page that loads one of these later leaves nothing of them in its first chunk.
import {geoProjection, type GeoRawProjection} from 'd3-geo'

const {acos: mathAcos, asin: mathAsin, atan, atan2, cos, sin, sqrt} = Math
const halfPi = 1.5707963267948966, pi = 3.141592653589793
const acos = (x: number) => x > 1 ? 0 : x < -1 ? pi : mathAcos(x)
const asin = (x: number) => x > 1 ? halfPi : x < -1 ? -halfPi : mathAsin(x)

function azimuthalRaw(scale: (cxcy: number) => number) {
  return (x: number, y: number): [number, number] => {
    const cx = cos(x), cy = cos(y), k = scale(cx * cy)
    if (k === Infinity) return [2, 0]
    return [k * cy * sin(x), k * sin(y)]
  }
}
function azimuthalInvert(angle: (z: number) => number) {
  return (x: number, y: number): [number, number] => {
    const z = sqrt(x * x + y * y), c = angle(z), sc = sin(c), cc = cos(c)
    return [atan2(x * sc, z * cc), asin(z && y * sc / z)]
  }
}
const raw = (forward: (x: number, y: number) => [number, number], invert: (x: number, y: number) => [number, number]): GeoRawProjection =>
  Object.assign(forward, {invert})

// The forward formulas, also the formulas of the frames by which the view culling knows these maps (`ProjectionFrame`):
// d3's own, to the bit, so that a map d3 makes of them is known by them too.
export const azimuthalEqualAreaRaw = /*#__PURE__*/ raw(/*#__PURE__*/ azimuthalRaw(cxcy => sqrt(2 / (1 + cxcy))), /*#__PURE__*/ azimuthalInvert(z => 2 * asin(z / 2)))
export const azimuthalEquidistantRaw = /*#__PURE__*/ raw(/*#__PURE__*/ azimuthalRaw(c => (c = acos(c)) && c / sin(c)), /*#__PURE__*/ azimuthalInvert(z => z))
export const stereographicRaw = /*#__PURE__*/ raw((x, y) => {const cy = cos(y), k = 1 + cos(x) * cy; return [cy * sin(x) / k, sin(y) / k]}, /*#__PURE__*/ azimuthalInvert(z => 2 * atan(z)))
export const gnomonicRaw = /*#__PURE__*/ raw((x, y) => {const cy = cos(y), k = cos(x) * cy; return [cy * sin(x) / k, sin(y) / k]}, /*#__PURE__*/ azimuthalInvert(atan))

export const azimuthalEqualArea = () => geoProjection(azimuthalEqualAreaRaw).scale(124.75).clipAngle(180 - 1e-3)
export const azimuthalEquidistant = () => geoProjection(azimuthalEquidistantRaw).scale(79.4188).clipAngle(180 - 1e-3)
export const stereographic = () => geoProjection(stereographicRaw).scale(250).clipAngle(142)
export const gnomonic = () => geoProjection(gnomonicRaw).scale(144.049).clipAngle(60)
