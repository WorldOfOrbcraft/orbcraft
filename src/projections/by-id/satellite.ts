// Satellite (vertical perspective, distance 2) alone: the entry `@dajiaohuang/orbcraft/projections/satellite`.
import {geoSatellite} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-0.57735026919, -0.57735026919], [0.57735026919, 0.57735026919]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'satellite' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'satellite', name: {en: 'Satellite (vertical perspective, distance 2)', zh: '卫星（透视，距离 2 倍半径）'}, family: 'azimuthal', properties: [],
  create: geoSatellite, camera: 'rotate', centreScale: .999999999998, bounds: () => bounds,
}
/**
 * Makes 'satellite' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('satellite')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection satellite is already registered' : 'satellite')
  registered.set('satellite', definition)
  forgetRange()
}
