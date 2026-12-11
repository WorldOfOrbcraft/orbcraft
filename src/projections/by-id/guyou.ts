// Guyou alone: the entry `@dajiaohuang/orbcraft/projections/guyou`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoGuyou} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1651034543, -1.5825517272], [3.1651034543, 1.5825517272]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'guyou' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'guyou', name: {en: 'Guyou', zh: '居尤'}, family: 'miscellaneous', properties: ['conformal'],
  create: geoGuyou, camera: 'rotate', centreScale: 1.207106780840304, bounds: () => bounds,
}
/**
 * Makes 'guyou' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('guyou')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection guyou is already registered' : 'guyou')
  registered.set('guyou', definition)
  forgetRange()
}
