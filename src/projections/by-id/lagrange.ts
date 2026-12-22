// Lagrange alone: the entry `@dajiaohuang/orbcraft/projections/lagrange`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoLagrange} from '../conformal/lagrange'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2, -2], [2, 2]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'lagrange' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'lagrange', name: {en: 'Lagrange', zh: '拉格朗日'}, family: 'polyconic', properties: ['conformal'],
  create: geoLagrange, camera: 'rotate', centreScale: 0.49999999998659433, bounds: () => bounds,
}
/**
 * Makes 'lagrange' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
