// Patterson alone: the entry `@dajiaohuang/orbcraft/projections/patterson`.
import {geoPatterson} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.7908571833], [3.1415926536, 1.7908571833]]
/** The definition `/projections` holds for 'patterson' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'patterson', name: {en: 'Patterson', zh: '帕特森'}, family: 'cylindrical', properties: ['compromise'],
  create: geoPatterson, camera: 'longitude', bounds: () => bounds,
}
/** Makes 'patterson' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
