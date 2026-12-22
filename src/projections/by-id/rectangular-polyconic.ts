// Rectangular polyconic alone: the entry `@dajiaohuang/orbcraft/projections/rectangular-polyconic`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoRectangularPolyconic} from '../world/rectangularPolyconic'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1.9014704144], [3.1415926536, 1.9014704144]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'rectangular-polyconic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'rectangular-polyconic', name: {en: 'Rectangular polyconic', zh: '矩形多圆锥'}, family: 'polyconic', properties: [],
  create: geoRectangularPolyconic, camera: 'rotate', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'rectangular-polyconic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
