// Miller cylindrical alone: the entry `@dajiaohuang/orbcraft/projections/miller`.
import {geoMiller, geoMillerRaw} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'
import {RAD} from '../../core/angles'

/** The formula by which the view culling knows the map (`ProjectionFrame`): d3-geo-projection's own, since 0.18.0 (docs/proj-0180.md). */
export const millerFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoMillerRaw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -2.3034125434], [3.1415926536, 2.3034125434]]
// The scale at the middle of the map for matchZoom (`centreScale`), the root of the product of the scales along the
// parallel and the meridian at the camera's latitude: x = λ and y = 1.25 ln tan(π/4 + 0.4φ), whose derivative is
// sec 0.8φ, so the product is sec 0.8φ sec φ.
/** The definition `/projections` holds for 'miller' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'miller', name: {en: 'Miller cylindrical', zh: '米勒圆柱'}, family: 'cylindrical', properties: ['compromise'],
  create: geoMiller, camera: 'longitude', centreScale: latitude => Math.sqrt(1 / Math.cos(.8 * latitude * RAD) / Math.cos(latitude * RAD)), frame: millerFrame, bounds: () => bounds,
}
/**
 * Makes 'miller' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('miller')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection miller is already registered' : 'miller')
  registered.set('miller', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
