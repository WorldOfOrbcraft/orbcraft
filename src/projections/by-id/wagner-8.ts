// Wagner VIII alone: the entry `@dajiaohuang/orbcraft/projections/wagner-8`.
import {geoWagner} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8114810947, -1.5234277634], [2.8114810947, 1.5234277634]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'wagner-8' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'wagner-8', name: {en: 'Wagner VIII', zh: '瓦格纳 VIII'}, family: 'miscellaneous', properties: [],
  create: geoWagner, camera: 'rotate', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'wagner-8' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
