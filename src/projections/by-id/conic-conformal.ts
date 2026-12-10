// Lambert conformal conic alone: the entry `@dajiaohuang/orbcraft/projections/conic-conformal`.
import {geoConicConformal} from 'd3-geo'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'
import {conicConformalFrame} from '../../overlays/frames/conic'

/** The formula by which the view culling knows the map (`ProjectionFrame`, a frame that reads its own bounds); the definition carries it. */
export {conicConformalFrame}

// measureUnitBounds(create, latitudeRange) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-4.4036694751, -2.279507057], [4.4036694751, 2.1241624181]]
/** The definition `/projections` holds for 'conic-conformal' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'conic-conformal', name: {en: 'Lambert conformal conic', zh: '兰伯特等角圆锥'}, family: 'conic', properties: ['conformal'],
  create: geoConicConformal, camera: 'longitude', frame: conicConformalFrame, latitudeRange: [-60, 85], bounds: () => bounds,
}
/** Makes 'conic-conformal' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
