// Ginzburg IX alone: the entry `@dajiaohuang/orbcraft/projections/ginzburg-9`. Since 0.49 (docs/guides/projection-tools.md).
// d3-geo-projection's Ginzburg IX.
import {geoProjection} from 'd3-geo'
import {ginzburg9Raw} from '../polynomial/ginzburg-9'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.6516, -1.903312952], [2.6516, 1.903312952]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'ginzburg-9' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'ginzburg-9', name: {en: 'Ginzburg IX', zh: '金兹堡 IX'}, family: 'polyconic', properties: [],
  create: () => geoProjection(ginzburg9Raw).scale(131.087), camera: 'rotate', centreScale: 0.9187113225627186, bounds: () => bounds,
}
/**
 * Makes 'ginzburg-9' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
