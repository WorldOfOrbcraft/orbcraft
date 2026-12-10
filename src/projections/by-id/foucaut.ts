// Foucaut stereographic equivalent alone: the entry `@dajiaohuang/orbcraft/projections/foucaut`.
import {geoFoucaut} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.5449077019, -1.772453851], [3.5449077019, 1.772453851]]
/** The definition `/projections` holds for 'foucaut' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'foucaut', name: {en: 'Foucaut stereographic equivalent', zh: '富科等积'}, family: 'pseudocylindrical', properties: ['equal-area'],
  create: geoFoucaut, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'foucaut' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
