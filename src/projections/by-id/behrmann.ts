// Behrmann (equal-area cylindrical, 30°) alone: the entry `@dajiaohuang/orbcraft/projections/behrmann`.
import {geoCylindricalEqualArea} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.7206990464, -1.1547005384], [2.7206990464, 1.1547005384]]
// The scale at the middle of the map for matchZoom (`centreScale`): the map is equal-area, so the root of the product
// of its two principal scales is 1 at every latitude.
/** The definition `/projections` holds for 'behrmann' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'behrmann', name: {en: 'Behrmann (equal-area cylindrical, 30°)', zh: '贝尔曼等积圆柱（30°）'}, family: 'cylindrical', properties: ['equal-area'],
  create: () => geoCylindricalEqualArea().parallel(30), camera: 'longitude', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'behrmann' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('behrmann')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection behrmann is already registered' : 'behrmann')
  registered.set('behrmann', definition)
  forgetRange()
}
