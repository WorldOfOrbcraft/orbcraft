// Nell–Hammer alone: the entry `@dajiaohuang/orbcraft/projections/nell-hammer`.
import {geoNellHammer, geoNellHammerRaw} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`): d3-geo-projection's own, since 0.18.0 (docs/proj-0180.md). */
export const nellHammerFrame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoNellHammerRaw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.1415926536], [3.1415926536, 1.1415926536]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'nell-hammer' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'nell-hammer', name: {en: 'Nell–Hammer', zh: '内尔-哈默'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoNellHammer, camera: 'rotate', centreScale: 1, frame: nellHammerFrame, bounds: () => bounds,
}
/**
 * Makes 'nell-hammer' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('nell-hammer')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection nell-hammer is already registered' : 'nell-hammer')
  registered.set('nell-hammer', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
