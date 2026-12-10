// McBryde–Thomas flat-polar parabolic alone: the entry `@dajiaohuang/orbcraft/projections/mt-flat-polar-parabolic`.
import {geoMtFlatPolarParabolic} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.908549624, -1.3887301497], [2.908549624, 1.3887301497]]
/** The definition `/projections` holds for 'mt-flat-polar-parabolic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'mt-flat-polar-parabolic', name: {en: 'McBryde–Thomas flat-polar parabolic', zh: '麦克布赖德-托马斯平极抛物线'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoMtFlatPolarParabolic, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'mt-flat-polar-parabolic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
