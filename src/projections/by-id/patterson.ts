// Patterson alone: the entry `@dajiaohuang/orbcraft/projections/patterson`.
import {geoPatterson, geoPattersonRaw} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'
import {RAD} from '../../core/angles'

/** The formula by which the view culling knows the map (`ProjectionFrame`): d3-geo-projection's own, since 0.18.0 (docs/proj-0180.md). */
export const pattersonFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoPattersonRaw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.7908571833], [3.1415926536, 1.7908571833]]
// The scale at the middle of the map for matchZoom (`centreScale`), the root of the product of the scales along the
// parallel and the meridian at the camera's latitude: x = λ and y is d3's polynomial in φ, whose derivative is
// 1.0148 + φ⁴ (5 · 0.23185 + φ² (7 · −0.14499 + 9 · 0.02406 φ²)); the product is that times sec φ.
/** The definition `/projections` holds for 'patterson' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'patterson', name: {en: 'Patterson', zh: '帕特森'}, family: 'cylindrical', properties: ['compromise'],
  create: geoPatterson, camera: 'longitude', centreScale: latitude => {const p = latitude * RAD, p2 = p * p; return Math.sqrt((1.0148 + p2 * p2 * (1.15925 + p2 * (-1.01493 + .21654 * p2))) / Math.cos(p))}, frame: pattersonFrame, bounds: () => bounds,
}
/**
 * Makes 'patterson' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('patterson')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection patterson is already registered' : 'patterson')
  registered.set('patterson', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
