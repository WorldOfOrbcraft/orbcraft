// Gall–Peters (equal-area cylindrical, 45°) alone: the entry `@dajiaohuang/orbcraft/projections/gall-peters`.
import {geoCylindricalEqualArea} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.2214414691, -1.4142135624], [2.2214414691, 1.4142135624]]
/** The definition `/projections` holds for 'gall-peters' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'gall-peters', name: {en: 'Gall–Peters (equal-area cylindrical, 45°)', zh: '高尔-彼得斯等积圆柱（45°）'}, family: 'cylindrical', properties: ['equal-area'],
  create: () => geoCylindricalEqualArea().parallel(45), camera: 'longitude', bounds: () => bounds,
}
/** Makes 'gall-peters' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
