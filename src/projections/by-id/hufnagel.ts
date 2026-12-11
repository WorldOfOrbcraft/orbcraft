// Hufnagel alone: the entry `@dajiaohuang/orbcraft/projections/hufnagel`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoHufnagel} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.6530008564, -1.3265004282], [2.6530008564, 1.3265004282]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'hufnagel' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'hufnagel', name: {en: 'Hufnagel', zh: '胡夫纳格尔'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoHufnagel, camera: 'rotate', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'hufnagel' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('hufnagel')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection hufnagel is already registered' : 'hufnagel')
  registered.set('hufnagel', definition)
  forgetRange()
}
