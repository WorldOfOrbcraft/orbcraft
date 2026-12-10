// Eckert II alone: the entry `@dajiaohuang/orbcraft/projections/eckert-2`.
import {geoEckert2} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8944050183, -1.4472025092], [2.8944050183, 1.4472025092]]
/** The definition `/projections` holds for 'eckert-2' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'eckert-2', name: {en: 'Eckert II', zh: '埃克特 II'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoEckert2, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'eckert-2' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
