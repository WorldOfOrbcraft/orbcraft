// Wagner VII alone: the entry `@dajiaohuang/orbcraft/projections/wagner-7`.
import {geoWagner7} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.6672334515, -1.4452658064], [2.6672334515, 1.4452658064]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'wagner-7' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'wagner-7', name: {en: 'Wagner VII', zh: '瓦格纳 VII'}, family: 'miscellaneous', properties: ['equal-area'],
  create: geoWagner7, camera: 'rotate', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'wagner-7' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('wagner-7')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection wagner-7 is already registered' : 'wagner-7')
  registered.set('wagner-7', definition)
  forgetRange()
}
