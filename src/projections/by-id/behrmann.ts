// Behrmann (equal-area cylindrical, 30°) alone: the entry `@dajiaohuang/orbcraft/projections/behrmann`.
import {geoCylindricalEqualArea} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.7206990464, -1.1547005384], [2.7206990464, 1.1547005384]]
/** The definition `/projections` holds for 'behrmann' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'behrmann', name: {en: 'Behrmann (equal-area cylindrical, 30°)', zh: '贝尔曼等积圆柱（30°）'}, family: 'cylindrical', properties: ['equal-area'],
  create: () => geoCylindricalEqualArea().parallel(30), camera: 'longitude', bounds: () => bounds,
}
/** Makes 'behrmann' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
