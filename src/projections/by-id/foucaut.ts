// Foucaut stereographic equivalent alone: the entry `@dajiaohuang/orbcraft/projections/foucaut`.
import {geoFoucaut, geoFoucautRaw} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`): d3-geo-projection's own, since 0.18.0 (docs/proj-0180.md). */
export const foucautFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoFoucautRaw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.5449077019, -1.772453851], [3.5449077019, 1.772453851]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'foucaut' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'foucaut', name: {en: 'Foucaut stereographic equivalent', zh: '富科等积'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoFoucaut, camera: 'rotate', centreScale: 1, frame: foucautFrame, bounds: () => bounds,
}
/**
 * Makes 'foucaut' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('foucaut')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection foucaut is already registered' : 'foucaut')
  registered.set('foucaut', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
