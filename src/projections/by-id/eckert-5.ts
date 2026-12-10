// Eckert V alone: the entry `@dajiaohuang/orbcraft/projections/eckert-5`.
import {geoEckert5} from 'd3-geo-projection'
import {registerProjection, type ProjectionDefinition, type UnitBounds} from '../../core/projection'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.7709649676, -1.3854824838], [2.7709649676, 1.3854824838]]
/** The definition `/projections` holds for 'eckert-5' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'eckert-5', name: {en: 'Eckert V', zh: '埃克特 V'}, family: 'pseudocylindrical', properties: [],
  create: geoEckert5, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'eckert-5' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
