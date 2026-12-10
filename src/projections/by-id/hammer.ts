// Hammer alone: the entry `@dajiaohuang/orbcraft/projections/hammer`.
import {geoHammer} from 'd3-geo-projection'
import {registerProjection, type ProjectionDefinition, type UnitBounds} from '../../core/projection'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8284271248, -1.4142135624], [2.8284271248, 1.4142135624]]
/** The definition `/projections` holds for 'hammer' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'hammer', name: {en: 'Hammer', zh: '哈默'}, family: 'miscellaneous', properties: ['equal-area'],
  create: geoHammer, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'hammer' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
