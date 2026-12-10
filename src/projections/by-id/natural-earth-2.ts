// Natural Earth II alone: the entry `@dajiaohuang/orbcraft/projections/natural-earth-2`.
import {geoNaturalEarth2} from 'd3-geo-projection'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.6615258802, -1.4242291688], [2.6615258802, 1.4242291688]]
/** The definition `/projections` holds for 'natural-earth-2' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'natural-earth-2', name: {en: 'Natural Earth II', zh: '自然地球 II'}, family: 'pseudocylindrical', properties: ['compromise'],
  create: geoNaturalEarth2, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'natural-earth-2' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
