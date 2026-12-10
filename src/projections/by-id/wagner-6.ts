// Wagner VI alone: the entry `@dajiaohuang/orbcraft/projections/wagner-6`.
import {geoWagner6} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.5707963268], [3.1415926536, 1.5707963268]]
/** The definition `/projections` holds for 'wagner-6' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'wagner-6', name: {en: 'Wagner VI', zh: '瓦格纳 VI'}, family: 'pseudocylindrical', properties: [],
  create: geoWagner6, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'wagner-6' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
