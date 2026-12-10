// Satellite (vertical perspective, distance 2) alone: the entry `@dajiaohuang/orbcraft/projections/satellite`.
import {geoSatellite} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-0.57735026919, -0.57735026919], [0.57735026919, 0.57735026919]]
/** The definition `/projections` holds for 'satellite' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'satellite', name: {en: 'Satellite (vertical perspective, distance 2)', zh: '卫星（透视，距离 2 倍半径）'}, family: 'azimuthal', properties: [],
  create: geoSatellite, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'satellite' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
