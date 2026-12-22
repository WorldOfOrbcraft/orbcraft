// American polyconic alone: the entry `@dajiaohuang/orbcraft/projections/polyconic`.
import {geoPolyconic} from '../world/polyconic'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -2.4076333597], [3.1415926536, 2.4076333597]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'polyconic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'polyconic', name: {en: 'American polyconic', zh: '美国多圆锥'}, family: 'polyconic', properties: [],
  create: geoPolyconic, camera: 'rotate', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'polyconic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
