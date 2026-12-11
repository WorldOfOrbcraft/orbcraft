// Kavrayskiy VII alone: the entry `@dajiaohuang/orbcraft/projections/kavrayskiy-7`.
import {geoKavrayskiy7, geoKavrayskiy7Raw} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`): d3-geo-projection's own, since 0.18.0 (docs/proj-0180.md). */
export const kavrayskiy7Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoKavrayskiy7Raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.7206990464, -1.5707963268], [2.7206990464, 1.5707963268]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'kavrayskiy-7' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'kavrayskiy-7', name: {en: 'Kavrayskiy VII', zh: '卡夫赖斯基 VII'}, family: 'pseudocylindrical', properties: [],
  create: geoKavrayskiy7, camera: 'rotate', centreScale: .930604859102, frame: kavrayskiy7Frame, bounds: () => bounds,
}
/**
 * Makes 'kavrayskiy-7' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('kavrayskiy-7')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection kavrayskiy-7 is already registered' : 'kavrayskiy-7')
  registered.set('kavrayskiy-7', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
