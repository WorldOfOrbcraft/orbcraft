// Rectangular polyconic alone: the entry `@dajiaohuang/orbcraft/projections/rectangular-polyconic`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoRectangularPolyconic} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.9014704144], [3.1415926536, 1.9014704144]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'rectangular-polyconic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'rectangular-polyconic', name: {en: 'Rectangular polyconic', zh: '矩形多圆锥'}, family: 'polyconic', properties: [],
  create: geoRectangularPolyconic, camera: 'rotate', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'rectangular-polyconic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('rectangular-polyconic')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection rectangular-polyconic is already registered' : 'rectangular-polyconic')
  registered.set('rectangular-polyconic', definition)
  forgetRange()
}
