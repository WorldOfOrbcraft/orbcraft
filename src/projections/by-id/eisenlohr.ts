// Eisenlohr alone: the entry `@dajiaohuang/orbcraft/projections/eisenlohr`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoEisenlohr} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-6.211237931, -3.991617296], [6.211237931, 3.991617296]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'eisenlohr' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'eisenlohr', name: {en: 'Eisenlohr', zh: '艾森洛尔'}, family: 'miscellaneous', properties: ['conformal'],
  create: geoEisenlohr, camera: 'rotate', centreScale: 0.9999999997766522, bounds: () => bounds,
}
/**
 * Makes 'eisenlohr' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('eisenlohr')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection eisenlohr is already registered' : 'eisenlohr')
  registered.set('eisenlohr', definition)
  forgetRange()
}
