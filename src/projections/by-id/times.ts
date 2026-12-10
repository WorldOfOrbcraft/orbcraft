// Times alone: the entry `@dajiaohuang/orbcraft/projections/times`.
import {geoTimes} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.3399210403, -1.70711], [2.3399210403, 1.70711]]
/** The definition `/projections` holds for 'times' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'times', name: {en: 'Times', zh: '泰晤士'}, family: 'pseudocylindrical', properties: [],
  create: geoTimes, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'times' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
