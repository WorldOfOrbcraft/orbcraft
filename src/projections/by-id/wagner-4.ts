// Wagner IV alone: the entry `@dajiaohuang/orbcraft/projections/wagner-4`.
import {geoWagner4, geoWagner4Raw} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

/** The formula by which the view culling knows the map (`ProjectionFrame`): d3-geo-projection's own, since 0.18.0 (docs/proj-0180.md). */
export const wagner4Frame: ProjectionFrame = {shape: 'pseudocylindrical', raw: geoWagner4Raw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.7114933509, -1.3557466755], [2.7114933509, 1.3557466755]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'wagner-4' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'wagner-4', name: {en: 'Wagner IV', zh: '瓦格纳 IV'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoWagner4, camera: 'rotate', centreScale: 1, frame: wagner4Frame, bounds: () => bounds,
}
/**
 * Makes 'wagner-4' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
