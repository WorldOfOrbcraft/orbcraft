// Loximuthal alone: the entry `@dajiaohuang/orbcraft/projections/loximuthal`.
import {geoLoximuthal} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.9393222956, -1.5707963268], [2.9393222956, 1.5707963268]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'loximuthal' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'loximuthal', name: {en: 'Loximuthal', zh: '等斜航向'}, family: 'pseudocylindrical', properties: [],
  create: geoLoximuthal, camera: 'rotate', centreScale: .9566038506624, bounds: () => bounds,
}
/**
 * Makes 'loximuthal' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('loximuthal')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection loximuthal is already registered' : 'loximuthal')
  registered.set('loximuthal', definition)
  forgetRange()
}
