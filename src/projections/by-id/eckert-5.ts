// Eckert V alone: the entry `@dajiaohuang/orbcraft/projections/eckert-5`.
import {geoEckert5, geoEckert5Raw} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`): d3-geo-projection's own, since 0.18.0 (docs/proj-0180.md). */
export const eckert5Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoEckert5Raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.7709649676, -1.3854824838], [2.7709649676, 1.3854824838]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'eckert-5' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'eckert-5', name: {en: 'Eckert V', zh: '埃克特 V'}, family: 'pseudocylindrical', properties: [],
  create: geoEckert5, camera: 'rotate', centreScale: .882025543449, frame: eckert5Frame, bounds: () => bounds,
}
/**
 * Makes 'eckert-5' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('eckert-5')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection eckert-5 is already registered' : 'eckert-5')
  registered.set('eckert-5', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
