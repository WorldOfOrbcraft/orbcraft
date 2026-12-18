// Wagner VI alone: the entry `@dajiaohuang/orbcraft/projections/wagner-6`.
import {geoWagner6, geoWagner6Raw} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`): d3-geo-projection's own, since 0.18.0 (docs/proj-0180.md). */
export const wagner6Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoWagner6Raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.5707963268], [3.1415926536, 1.5707963268]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'wagner-6' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'wagner-6', name: {en: 'Wagner VI', zh: '瓦格纳 VI'}, family: 'pseudocylindrical', properties: [],
  create: geoWagner6, camera: 'rotate', centreScale: 1, frame: wagner6Frame, bounds: () => bounds,
}
/**
 * Makes 'wagner-6' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
