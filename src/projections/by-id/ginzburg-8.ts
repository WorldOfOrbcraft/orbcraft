// Ginzburg VIII alone: the entry `@dajiaohuang/orbcraft/projections/ginzburg-8`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoGinzburg8} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.4417245044, -1.8937783756], [2.4417245044, 1.8937783756]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'ginzburg-8' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'ginzburg-8', name: {en: 'Ginzburg VIII', zh: '金兹堡 VIII'}, family: 'polyconic', properties: [],
  create: geoGinzburg8, camera: 'rotate', centreScale: 0.9327379053089999, bounds: () => bounds,
}
/**
 * Makes 'ginzburg-8' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('ginzburg-8')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection ginzburg-8 is already registered' : 'ginzburg-8')
  registered.set('ginzburg-8', definition)
  forgetRange()
}
