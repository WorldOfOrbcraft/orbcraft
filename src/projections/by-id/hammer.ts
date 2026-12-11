// Hammer alone: the entry `@dajiaohuang/orbcraft/projections/hammer`.
import {geoHammer} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8284271248, -1.4142135624], [2.8284271248, 1.4142135624]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'hammer' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'hammer', name: {en: 'Hammer', zh: '哈默'}, family: 'miscellaneous', properties: ['equal-area'],
  create: geoHammer, camera: 'rotate', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'hammer' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('hammer')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection hammer is already registered' : 'hammer')
  registered.set('hammer', definition)
  forgetRange()
}
