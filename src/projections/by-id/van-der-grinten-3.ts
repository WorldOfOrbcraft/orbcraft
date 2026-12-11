// Van der Grinten III alone: the entry `@dajiaohuang/orbcraft/projections/van-der-grinten-3`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoVanDerGrinten3} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -3.1415926536], [3.1415926536, 3.1415926536]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'van-der-grinten-3' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'van-der-grinten-3', name: {en: 'Van der Grinten III', zh: '范德格林滕 III'}, family: 'polyconic', properties: [],
  create: geoVanDerGrinten3, camera: 'rotate', centreScale: 1.0000000000001543, bounds: () => bounds,
}
/**
 * Makes 'van-der-grinten-3' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('van-der-grinten-3')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection van-der-grinten-3 is already registered' : 'van-der-grinten-3')
  registered.set('van-der-grinten-3', definition)
  forgetRange()
}
