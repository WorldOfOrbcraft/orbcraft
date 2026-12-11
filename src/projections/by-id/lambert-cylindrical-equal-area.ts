// Lambert cylindrical equal-area alone: the entry `@dajiaohuang/orbcraft/projections/lambert-cylindrical-equal-area`.
import {geoCylindricalEqualArea} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1], [3.1415926536, 1]]
// The scale at the middle of the map for matchZoom (`centreScale`): the map is equal-area, so the root of the product
// of its two principal scales is 1 at every latitude.
/** The definition `/projections` holds for 'lambert-cylindrical-equal-area' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'lambert-cylindrical-equal-area', name: {en: 'Lambert cylindrical equal-area', zh: '兰伯特等积圆柱'}, family: 'cylindrical', properties: ['equal-area'],
  create: () => geoCylindricalEqualArea().parallel(0), camera: 'longitude', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'lambert-cylindrical-equal-area' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('lambert-cylindrical-equal-area')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection lambert-cylindrical-equal-area is already registered' : 'lambert-cylindrical-equal-area')
  registered.set('lambert-cylindrical-equal-area', definition)
  forgetRange()
}
