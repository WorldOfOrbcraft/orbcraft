// Wagner IV alone: the entry `@dajiaohuang/orbcraft/projections/wagner-4`.
import {geoWagner4} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.7114933509, -1.3557466755], [2.7114933509, 1.3557466755]]
/** The definition `/projections` holds for 'wagner-4' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'wagner-4', name: {en: 'Wagner IV', zh: '瓦格纳 IV'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoWagner4, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'wagner-4' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
