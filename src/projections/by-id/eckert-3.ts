// Eckert III alone: the entry `@dajiaohuang/orbcraft/projections/eckert-3`.
import {geoEckert3} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.6530008564, -1.3265004282], [2.6530008564, 1.3265004282]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'eckert-3' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'eckert-3', name: {en: 'Eckert III', zh: '埃克特 III'}, family: 'pseudocylindrical', properties: [],
  create: geoEckert3, camera: 'rotate', centreScale: .8444764006315, bounds: () => bounds,
}
/**
 * Makes 'eckert-3' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('eckert-3')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection eckert-3 is already registered' : 'eckert-3')
  registered.set('eckert-3', definition)
  forgetRange()
}
