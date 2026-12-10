// Miller cylindrical alone: the entry `@dajiaohuang/orbcraft/projections/miller`.
import {geoMiller} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -2.3034125434], [3.1415926536, 2.3034125434]]
/** The definition `/projections` holds for 'miller' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'miller', name: {en: 'Miller cylindrical', zh: '米勒圆柱'}, family: 'cylindrical', properties: ['compromise'],
  create: geoMiller, camera: 'longitude', bounds: () => bounds,
}
/** Makes 'miller' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
