// Tobler hyperelliptical alone: the entry `@dajiaohuang/orbcraft/projections/hyperelliptical`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoHyperelliptical} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.5708393934], [3.1415926536, 1.5708393934]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'hyperelliptical' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'hyperelliptical', name: {en: 'Tobler hyperelliptical', zh: '托布勒超椭圆'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoHyperelliptical, camera: 'rotate', centreScale: 1.1522707498405351, bounds: () => bounds,
}
/**
 * Makes 'hyperelliptical' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('hyperelliptical')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection hyperelliptical is already registered' : 'hyperelliptical')
  registered.set('hyperelliptical', definition)
  forgetRange()
}
