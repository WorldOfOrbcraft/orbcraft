// Robinson alone: the entry `@dajiaohuang/orbcraft/projections/robinson`.
import {geoRobinson} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'

// As d3-geo-projection 4.0.0 has it, step for step, so that a map made with it is known by its numbers.
const PI = 3.141592653589793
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
/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const robinsonFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: robinsonRaw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.593415794], [3.1415926536, 1.593415794]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'robinson' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'robinson', name: {en: 'Robinson', zh: '罗宾森'}, family: 'pseudocylindrical', properties: ['compromise'],
  create: geoRobinson, camera: 'rotate', centreScale: 1.063987969857, frame: robinsonFrame, bounds: () => bounds,
}
/**
 * Makes 'robinson' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('robinson')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection robinson is already registered' : 'robinson')
  registered.set('robinson', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
