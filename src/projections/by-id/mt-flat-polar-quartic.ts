// McBryde–Thomas flat-polar quartic alone: the entry `@dajiaohuang/orbcraft/projections/mt-flat-polar-quartic`.
import {geoMtFlatPolarQuartic} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.2214414691, -1.3256542962], [2.2214414691, 1.3256542962]]
/** The definition `/projections` holds for 'mt-flat-polar-quartic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'mt-flat-polar-quartic', name: {en: 'McBryde–Thomas flat-polar quartic', zh: '麦克布赖德-托马斯平极四次'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoMtFlatPolarQuartic, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'mt-flat-polar-quartic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
