// Bottomley alone: the entry `@dajiaohuang/orbcraft/projections/bottomley`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoBottomley} from '../adjustable/bottomley'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.7055139858, -1.5707963268], [2.7055139858, 1.5707963268]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'bottomley' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'bottomley', name: {en: 'Bottomley', zh: '博顿利'}, family: 'pseudoconic', properties: ['equal-area'],
  create: geoBottomley, camera: 'rotate', centreScale: 1.000000000005032, bounds: () => bounds,
}
/**
 * Makes 'bottomley' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
