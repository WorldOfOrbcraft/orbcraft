// McBryde–Thomas flat-polar sinusoidal alone: the entry `@dajiaohuang/orbcraft/projections/mt-flat-polar-sinusoidal`.
import {geoMtFlatPolarSinusoidal} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8795721221, -1.4397860611], [2.8795721221, 1.4397860611]]
/** The definition `/projections` holds for 'mt-flat-polar-sinusoidal' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'mt-flat-polar-sinusoidal', name: {en: 'McBryde–Thomas flat-polar sinusoidal', zh: '麦克布赖德-托马斯平极正弦'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoMtFlatPolarSinusoidal, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'mt-flat-polar-sinusoidal' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
