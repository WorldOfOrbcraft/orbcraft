// Eckert I alone: the entry `@dajiaohuang/orbcraft/projections/eckert-1`.
import {geoEckert1} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8944050183, -1.4472025092], [2.8944050183, 1.4472025092]]
/** The definition `/projections` holds for 'eckert-1' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'eckert-1', name: {en: 'Eckert I', zh: '埃克特 I'}, family: 'pseudocylindrical', properties: [],
  create: geoEckert1, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'eckert-1' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
