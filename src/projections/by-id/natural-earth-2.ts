// Natural Earth II alone: the entry `@dajiaohuang/orbcraft/projections/natural-earth-2`.
import {geoNaturalEarth2} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.6615258802, -1.4242291688], [2.6615258802, 1.4242291688]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'natural-earth-2' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'natural-earth-2', name: {en: 'Natural Earth II', zh: '自然地球 II'}, family: 'pseudocylindrical', properties: ['compromise'],
  create: geoNaturalEarth2, camera: 'rotate', centreScale: .9258575795985, bounds: () => bounds,
}
/**
 * Makes 'natural-earth-2' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('natural-earth-2')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection natural-earth-2 is already registered' : 'natural-earth-2')
  registered.set('natural-earth-2', definition)
  forgetRange()
}
