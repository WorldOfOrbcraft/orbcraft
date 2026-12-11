// Bottomley alone: the entry `@dajiaohuang/orbcraft/projections/bottomley`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoBottomley} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.7055139858, -1.5707963268], [2.7055139858, 1.5707963268]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'bottomley' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'bottomley', name: {en: 'Bottomley', zh: '博顿利'}, family: 'pseudoconic', properties: ['equal-area'],
  create: geoBottomley, camera: 'rotate', centreScale: 1.000000000005032, bounds: () => bounds,
}
/**
 * Makes 'bottomley' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('bottomley')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection bottomley is already registered' : 'bottomley')
  registered.set('bottomley', definition)
  forgetRange()
}
