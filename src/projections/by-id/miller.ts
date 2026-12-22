// Miller cylindrical alone: the entry `@dajiaohuang/orbcraft/projections/miller`.
import {geoProjection} from 'd3-geo'
import {millerRaw} from '../analyticRaw'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'
import {RAD} from '../../core/angles'

const raw = /* @__PURE__ */ millerRaw()

/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const millerFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -2.3034125434], [3.1415926536, 2.3034125434]]
// The scale at the middle of the map for matchZoom (`centreScale`), the root of the product of the scales along the
// parallel and the meridian at the camera's latitude: x = λ and y = 1.25 ln tan(π/4 + 0.4φ), whose derivative is
// sec 0.8φ, so the product is sec 0.8φ sec φ.
/** The definition `/projections` holds for 'miller' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'miller', name: {en: 'Miller cylindrical', zh: '米勒圆柱'}, family: 'cylindrical', properties: ['compromise'],
  create: () => geoProjection(raw).scale(108.318), camera: 'longitude', centreScale: latitude => Math.sqrt(1 / Math.cos(.8 * latitude * RAD) / Math.cos(latitude * RAD)), frame: millerFrame, bounds: () => bounds,
}
/**
 * Makes 'miller' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
