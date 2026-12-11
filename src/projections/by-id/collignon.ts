// Collignon alone: the entry `@dajiaohuang/orbcraft/projections/collignon`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoCollignon} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-5.0132565493, -1.772453851], [5.0132565493, 0.73417442373]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'collignon' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'collignon', name: {en: 'Collignon', zh: '科利尼翁'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoCollignon, camera: 'rotate', centreScale: 1.0000000000368634, bounds: () => bounds,
}
/**
 * Makes 'collignon' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('collignon')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection collignon is already registered' : 'collignon')
  registered.set('collignon', definition)
  forgetRange()
}
