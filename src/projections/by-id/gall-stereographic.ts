// Gall stereographic alone: the entry `@dajiaohuang/orbcraft/projections/gall-stereographic`.
import {geoCylindricalStereographic} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.2214414691, -1.7071067812], [2.2214414691, 1.7071067812]]
/** The definition `/projections` holds for 'gall-stereographic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'gall-stereographic', name: {en: 'Gall stereographic', zh: '高尔立体圆柱'}, family: 'cylindrical', properties: ['compromise'],
  create: () => geoCylindricalStereographic().parallel(45), camera: 'longitude', bounds: () => bounds,
}
/** Makes 'gall-stereographic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
