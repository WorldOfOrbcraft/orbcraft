// Winkel tripel alone: the entry `@dajiaohuang/orbcraft/projections/winkel-tripel`.
import {geoWinkel3} from 'd3-geo-projection'
import {registerProjection, type ProjectionDefinition, type UnitBounds} from '../../core/projection'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.5707963268, -1.5707963268], [2.5707963268, 1.5707963268]]
/** The definition `/projections` holds for 'winkel-tripel' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'winkel-tripel', name: {en: 'Winkel tripel', zh: '温克尔三重'}, family: 'miscellaneous', properties: ['compromise'],
  create: geoWinkel3, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'winkel-tripel' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
