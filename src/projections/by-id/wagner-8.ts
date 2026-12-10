// Wagner VIII alone: the entry `@dajiaohuang/orbcraft/projections/wagner-8`.
import {geoWagner} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8114810947, -1.5234277634], [2.8114810947, 1.5234277634]]
/** The definition `/projections` holds for 'wagner-8' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'wagner-8', name: {en: 'Wagner VIII', zh: '瓦格纳 VIII'}, family: 'miscellaneous', properties: [],
  create: geoWagner, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'wagner-8' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
