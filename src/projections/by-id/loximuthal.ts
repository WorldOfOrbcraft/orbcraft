// Loximuthal alone: the entry `@dajiaohuang/orbcraft/projections/loximuthal`.
import {geoLoximuthal} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.9393051376, -1.5707963268], [2.9393051376, 1.5707963268]]
/** The definition `/projections` holds for 'loximuthal' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'loximuthal', name: {en: 'Loximuthal', zh: '等斜航向'}, family: 'pseudocylindrical', properties: [],
  create: geoLoximuthal, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'loximuthal' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
