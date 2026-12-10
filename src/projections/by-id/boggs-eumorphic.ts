// Boggs eumorphic alone: the entry `@dajiaohuang/orbcraft/projections/boggs-eumorphic`.
import {geoBoggs} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.9809051428, -1.4904481262], [2.9809051428, 1.4904481262]]
/** The definition `/projections` holds for 'boggs-eumorphic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'boggs-eumorphic', name: {en: 'Boggs eumorphic', zh: '博格斯等积'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoBoggs, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'boggs-eumorphic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
