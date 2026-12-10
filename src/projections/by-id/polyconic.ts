// American polyconic alone: the entry `@dajiaohuang/orbcraft/projections/polyconic`.
import {geoPolyconic} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -2.4076245433], [3.1415926536, 2.4076245433]]
/** The definition `/projections` holds for 'polyconic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'polyconic', name: {en: 'American polyconic', zh: '美国多圆锥'}, family: 'polyconic', properties: [],
  create: geoPolyconic, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'polyconic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
