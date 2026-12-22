// Hammer alone: the entry `@dajiaohuang/orbcraft/projections/hammer`.
import {hammerProjection} from '../hammer'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8284271248, -1.4142135624], [2.8284271248, 1.4142135624]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'hammer' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'hammer', name: {en: 'Hammer', zh: '哈默'}, family: 'miscellaneous', properties: ['equal-area'],
  create: hammerProjection, camera: 'rotate', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'hammer' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
