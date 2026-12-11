// August epicycloidal alone: the entry `@dajiaohuang/orbcraft/projections/august`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoAugust} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-5.3333333334, -3.7712361664], [5.3333333334, 3.7712361664]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'august' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'august', name: {en: 'August epicycloidal', zh: '奥古斯特外摆线'}, family: 'miscellaneous', properties: ['conformal'],
  create: geoAugust, camera: 'rotate', centreScale: 1.0000000000002538, bounds: () => bounds,
}
/**
 * Makes 'august' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('august')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection august is already registered' : 'august')
  registered.set('august', definition)
  forgetRange()
}
