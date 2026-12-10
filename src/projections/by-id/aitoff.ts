// Aitoff alone: the entry `@dajiaohuang/orbcraft/projections/aitoff`.
import {geoAitoff} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.5707963268], [3.1415926536, 1.5707963268]]
/** The definition `/projections` holds for 'aitoff' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'aitoff', name: {en: 'Aitoff', zh: '艾托夫'}, family: 'miscellaneous', properties: [],
  create: geoAitoff, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'aitoff' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
