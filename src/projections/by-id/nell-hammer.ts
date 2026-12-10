// Nell–Hammer alone: the entry `@dajiaohuang/orbcraft/projections/nell-hammer`.
import {geoNellHammer} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.1415926536], [3.1415926536, 1.1415926536]]
/** The definition `/projections` holds for 'nell-hammer' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'nell-hammer', name: {en: 'Nell–Hammer', zh: '内尔-哈默'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoNellHammer, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'nell-hammer' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
