// Lambert cylindrical equal-area alone: the entry `@dajiaohuang/orbcraft/projections/lambert-cylindrical-equal-area`.
import {geoCylindricalEqualArea} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1], [3.1415926536, 1]]
/** The definition `/projections` holds for 'lambert-cylindrical-equal-area' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'lambert-cylindrical-equal-area', name: {en: 'Lambert cylindrical equal-area', zh: '兰伯特等积圆柱'}, family: 'cylindrical', properties: ['equal-area'],
  create: () => geoCylindricalEqualArea().parallel(0), camera: 'longitude', bounds: () => bounds,
}
/** Makes 'lambert-cylindrical-equal-area' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
