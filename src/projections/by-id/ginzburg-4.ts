// Ginzburg IV alone: the entry `@dajiaohuang/orbcraft/projections/ginzburg-4`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoGinzburg4} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8284000001, -1.6633842109], [2.8284000001, 1.6633842109]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'ginzburg-4' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'ginzburg-4', name: {en: 'Ginzburg IV', zh: '金兹堡 IV'}, family: 'polyconic', properties: [],
  create: geoGinzburg4, camera: 'rotate', centreScale: 0.9488454468891304, bounds: () => bounds,
}
/**
 * Makes 'ginzburg-4' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('ginzburg-4')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection ginzburg-4 is already registered' : 'ginzburg-4')
  registered.set('ginzburg-4', definition)
  forgetRange()
}
