// Equidistant conic alone: the entry `@dajiaohuang/orbcraft/projections/conic-equidistant`.
import {geoConicEquidistant} from 'd3-geo'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame} from '../../core/frames'
import {conicEquidistantFrame} from '../../core/framesConic'
import {RAD} from '../../core/angles'

/** The formula by which the view culling knows the map (`ProjectionFrame`, a frame that reads its own bounds); the definition carries it. */
export {conicEquidistantFrame}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.6560100756, -2.0573571903], [3.6560100756, 1.5707963268]]
// The scale at the middle of the map for matchZoom (`centreScale`) at the camera's latitude, as d3 makes the cone of
// its default parallels (0°, 60°): n = (1 − cos 60°) / (π/3) and ρ = 1/n − φ; the scale along the meridian is 1 and
// along the parallel n ρ / cos φ, and the root of their product is the scale.
const Y1 = 60 * RAD, N = (1 - Math.cos(Y1)) / Y1
/** The definition `/projections` holds for 'conic-equidistant' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'conic-equidistant', name: {en: 'Equidistant conic', zh: '等距圆锥'}, family: 'conic', properties: ['equidistant'],
  create: geoConicEquidistant, camera: 'longitude', centreScale: latitude => Math.sqrt(N * (1 / N - latitude * RAD) / Math.cos(latitude * RAD)), frame: conicEquidistantFrame, bounds: () => bounds,
}
/**
 * Makes 'conic-equidistant' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('conic-equidistant')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection conic-equidistant is already registered' : 'conic-equidistant')
  registered.set('conic-equidistant', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
