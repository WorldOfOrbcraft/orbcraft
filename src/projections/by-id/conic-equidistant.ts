// Equidistant conic alone: the entry `@dajiaohuang/orbcraft/projections/conic-equidistant`.
import {geoConicEquidistant} from 'd3-geo'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'
import {conicEquidistantFrame} from '../../overlays/frames/conic'

/** The formula by which the view culling knows the map (`ProjectionFrame`, a frame that reads its own bounds); the definition carries it. */
export {conicEquidistantFrame}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.6560100756, -2.0573571903], [3.6560100756, 1.5707963268]]
/** The definition `/projections` holds for 'conic-equidistant' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'conic-equidistant', name: {en: 'Equidistant conic', zh: '等距圆锥'}, family: 'conic', properties: ['equidistant'],
  create: geoConicEquidistant, camera: 'longitude', frame: conicEquidistantFrame, bounds: () => bounds,
}
/** Makes 'conic-equidistant' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
