// Eckert VI alone: the entry `@dajiaohuang/orbcraft/projections/eckert-6`.
import {geoEckert6} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.7709649676, -1.3854824838], [2.7709649676, 1.3854824838]]
/** The definition `/projections` holds for 'eckert-6' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'eckert-6', name: {en: 'Eckert VI', zh: '埃克特 VI'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoEckert6, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'eckert-6' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
