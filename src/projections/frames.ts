// The frames of the catalogue's maps whose formula the view culling knows (`ProjectionFrame`), one unit a map.
// The constants are written out, not computed: nothing here runs at the top of the module.
import {geoAzimuthalEqualAreaRaw, geoAzimuthalEquidistantRaw, geoGnomonicRaw, geoStereographicRaw} from 'd3-geo'
import type {ProjectionFrame} from '../core/frames'

export const stereographicFrame: ProjectionFrame = {shape: 'azimuthal', raw: geoStereographicRaw}
export const azimuthalEqualAreaFrame: ProjectionFrame = {shape: 'azimuthal', raw: geoAzimuthalEqualAreaRaw}
export const azimuthalEquidistantFrame: ProjectionFrame = {shape: 'azimuthal', raw: geoAzimuthalEquidistantRaw}
/** Known only under a clip circle narrower than a quarter turn: beyond it s is not positive. */
export const gnomonicFrame: ProjectionFrame = {shape: 'azimuthal', raw: geoGnomonicRaw}

// As d3-geo-projection 4.0.0 has them, step for step, so that a map made with it is known by its numbers.
// √2 / (π / 2), 2 + π / 2, 2 / √(π (4 + π)) and 2 √(π / (4 + π)), as JavaScript computes them.
const MOLLWEIDE_X = 0.9003163161571062, SQRT2 = 1.4142135623730951
const ECKERT4_K = 3.5707963267948966, ECKERT4_X = 0.42223820031577125, ECKERT4_Y = 1.3265004281770023, PI = 3.141592653589793

function sinusoidalRaw(lambda: number, phi: number): [number, number] {
  return [lambda * Math.cos(phi), phi]
}
function mollweideRaw(lambda: number, phi: number): [number, number] {
  const p = PI * Math.sin(phi)
  let i = 30, delta
  do phi -= delta = (phi + Math.sin(phi) - p) / (1 + Math.cos(phi))
  while (Math.abs(delta) > 1e-6 && --i > 0)
  phi /= 2
  return [MOLLWEIDE_X * lambda * Math.cos(phi), SQRT2 * Math.sin(phi)]
}
function eckert4Raw(lambda: number, phi: number): [number, number] {
  const k = ECKERT4_K * Math.sin(phi)
  phi /= 2
  for (let i = 0, delta = Infinity; i < 10 && Math.abs(delta) > 1e-6; i++) {
    const cosPhi = Math.cos(phi)
    phi -= delta = (phi + Math.sin(phi) * (cosPhi + 2) - k) / (2 * cosPhi * (1 + cosPhi))
  }
  return [ECKERT4_X * lambda * (1 + Math.cos(phi)), ECKERT4_Y * Math.sin(phi)]
}
// d3-geo-projection's table, its y column times 1.593415793900743.
const ROBINSON = [
  0.9986, -0.09879177922184607, 1, 0, 0.9986, 0.09879177922184607, 0.9954, 0.19758355844369213, 0.99, 0.2963753376655382,
  0.9822, 0.39516711688738426, 0.973, 0.4939588961092303, 0.96, 0.5927506753310764, 0.9427, 0.6915424545529224,
  0.9216, 0.7900155506159884, 0.8962, 0.887691938782104, 0.8679, 0.984093594313099, 0.835, 1.0785831508914128,
  0.7986, 1.1705232421994858, 0.7597, 1.2592765019197572, 0.7186, 1.3440462221552767, 0.6732, 1.4238763534297039,
  0.6213, 1.496854796790358, 0.5722, 1.5553331564265152, 0.5322, 1.593415793900743,
]
function robinsonRaw(lambda: number, phi: number): [number, number] {
  const i = Math.min(18, Math.abs(phi) * 36 / PI), i0 = Math.floor(i), di = i - i0
  const ax = ROBINSON[i0 * 2], ay = ROBINSON[i0 * 2 + 1], bx = ROBINSON[i0 * 2 + 2], by = ROBINSON[i0 * 2 + 3]
  const c = Math.min(19, i0 + 2) * 2, cx = ROBINSON[c], cy = ROBINSON[c + 1]
  return [
    lambda * (bx + di * (cx - ax) / 2 + di * di * (cx - 2 * bx + ax) / 2),
    Math.sign(phi) * (by + di * (cy - ay) / 2 + di * di * (cy - 2 * by + ay) / 2),
  ]
}
export const sinusoidalFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: sinusoidalRaw}
export const mollweideFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: mollweideRaw}
export const eckert4Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw: eckert4Raw}
export const robinsonFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: robinsonRaw}
