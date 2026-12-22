// Patterson alone: the entry `@dajiaohuang/orbcraft/projections/patterson`.
import {geoProjection} from 'd3-geo'
import {pattersonRaw} from '../analyticRaw'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'
import {RAD} from '../../core/angles'

const raw = /* @__PURE__ */ pattersonRaw()

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const pattersonFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.7908571833], [3.1415926536, 1.7908571833]]
// The scale at the middle of the map for matchZoom (`centreScale`), the root of the product of the scales along the
// parallel and the meridian at the camera's latitude: x = λ and y is d3's polynomial in φ, whose derivative is
// 1.0148 + φ⁴ (5 · 0.23185 + φ² (7 · −0.14499 + 9 · 0.02406 φ²)); the product is that times sec φ.
/** The definition `/projections` holds for 'patterson' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'patterson', name: {en: 'Patterson', zh: '帕特森'}, family: 'cylindrical', properties: ['compromise'],
  create: () => geoProjection(raw).scale(139.319), camera: 'longitude', centreScale: latitude => {const p = latitude * RAD, p2 = p * p; return Math.sqrt((1.0148 + p2 * p2 * (1.15925 + p2 * (-1.01493 + .21654 * p2))) / Math.cos(p))}, frame: pattersonFrame, bounds: () => bounds,
}
/**
 * Makes 'patterson' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
