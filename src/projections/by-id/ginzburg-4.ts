// Ginzburg IV alone: the entry `@dajiaohuang/orbcraft/projections/ginzburg-4`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoProjection} from 'd3-geo'
import {ginzburg4Raw} from '../polynomial/ginzburg-4'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.8284000001, -1.6633842109], [2.8284000001, 1.6633842109]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'ginzburg-4' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'ginzburg-4', name: {en: 'Ginzburg IV', zh: '金兹堡 IV'}, family: 'polyconic', properties: [],
  create: () => geoProjection(ginzburg4Raw).scale(149.995), camera: 'rotate', centreScale: 0.9488454468891304, bounds: () => bounds,
}
/**
 * Makes 'ginzburg-4' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
