// Albers equal-area conic alone: the entry `@dajiaohuang/orbcraft/projections/conic-equal-area`.
import {geoConicEqualArea} from 'd3-geo'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame} from '../../core/frames'
import {conicEqualAreaFrame} from '../../overlays/frames/conic'

/** The formula by which the view culling knows the map (`ProjectionFrame`, a frame that reads its own bounds); the definition carries it. */
export {conicEqualAreaFrame}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.0851005145, -2.1328206678], [3.0851005145, 0.84529946163]]
// The scale at the middle of the map for matchZoom (`centreScale`): the map is equal-area, so the root of the product
// of its two principal scales is 1 at every latitude.
/** The definition `/projections` holds for 'conic-equal-area' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'conic-equal-area', name: {en: 'Albers equal-area conic', zh: '阿尔伯斯等积圆锥'}, family: 'conic', properties: ['equal-area'],
  create: geoConicEqualArea, camera: 'longitude', centreScale: 1, frame: conicEqualAreaFrame, bounds: () => bounds,
}
/**
 * Makes 'conic-equal-area' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('conic-equal-area')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection conic-equal-area is already registered' : 'conic-equal-area')
  registered.set('conic-equal-area', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
