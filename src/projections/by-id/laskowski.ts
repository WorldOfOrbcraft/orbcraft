// Laskowski tri-optimal alone: the entry `@dajiaohuang/orbcraft/projections/laskowski`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoLaskowski} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.0647304478, -1.7834447418], [3.0647304478, 1.7834447418]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'laskowski' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'laskowski', name: {en: 'Laskowski tri-optimal', zh: '拉斯科夫斯基三优'}, family: 'miscellaneous', properties: ['compromise'],
  create: geoLaskowski, camera: 'rotate', centreScale: 0.9895857974730119, bounds: () => bounds,
}
/**
 * Makes 'laskowski' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('laskowski')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection laskowski is already registered' : 'laskowski')
  registered.set('laskowski', definition)
  forgetRange()
}
