// Gall stereographic alone: the entry `@dajiaohuang/orbcraft/projections/gall-stereographic`.
import {geoCylindricalStereographic} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {RAD} from '../../core/angles'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.2214414691, -1.7071067812], [2.2214414691, 1.7071067812]]
// The scale at the middle of the map for matchZoom (`centreScale`), the root of the product of the scales along the
// parallel and the meridian at the camera's latitude: d3 draws x = λ cos 45° and y = (1 + cos 45°) tan(φ/2), so the
// product is cos 45° (1 + cos 45°) / (2 cos²(φ/2) cos φ).
const COS45 = Math.cos(Math.PI / 4)
/** The definition `/projections` holds for 'gall-stereographic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'gall-stereographic', name: {en: 'Gall stereographic', zh: '高尔立体圆柱'}, family: 'cylindrical', properties: ['compromise'],
  create: () => geoCylindricalStereographic().parallel(45), camera: 'longitude', centreScale: latitude => Math.sqrt(COS45 * (1 + COS45) / 2 / Math.cos(latitude * RAD)) / Math.cos(latitude * RAD / 2), bounds: () => bounds,
}
/**
 * Makes 'gall-stereographic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('gall-stereographic')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection gall-stereographic is already registered' : 'gall-stereographic')
  registered.set('gall-stereographic', definition)
  forgetRange()
}
