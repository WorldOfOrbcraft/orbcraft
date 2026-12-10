// Eckert III alone: the entry `@dajiaohuang/orbcraft/projections/eckert-3`.
import {geoEckert3} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.6530008564, -1.3265004282], [2.6530008564, 1.3265004282]]
/** The definition `/projections` holds for 'eckert-3' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'eckert-3', name: {en: 'Eckert III', zh: '埃克特 III'}, family: 'pseudocylindrical', properties: [],
  create: geoEckert3, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'eckert-3' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
