// Loximuthal alone: the entry `@dajiaohuang/orbcraft/projections/loximuthal`.
import {geoLoximuthal} from '../world/loximuthal'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.9393222956, -1.5707963268], [2.9393222956, 1.5707963268]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'loximuthal' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'loximuthal', name: {en: 'Loximuthal', zh: '等斜航向'}, family: 'pseudocylindrical', properties: [],
  create: geoLoximuthal, camera: 'rotate', centreScale: .9566038506624, bounds: () => bounds,
}
/**
 * Makes 'loximuthal' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
