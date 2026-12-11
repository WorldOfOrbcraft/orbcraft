// Ginzburg V alone: the entry `@dajiaohuang/orbcraft/projections/ginzburg-5`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoGinzburg5} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.583819, -1.6208682345], [2.583819, 1.6208682345]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'ginzburg-5' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'ginzburg-5', name: {en: 'Ginzburg V', zh: '金兹堡 V'}, family: 'polyconic', properties: [],
  create: geoGinzburg5, camera: 'rotate', centreScale: 0.9068931203893411, bounds: () => bounds,
}
/**
 * Makes 'ginzburg-5' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('ginzburg-5')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection ginzburg-5 is already registered' : 'ginzburg-5')
  registered.set('ginzburg-5', definition)
  forgetRange()
}
