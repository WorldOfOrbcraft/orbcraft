// Ginzburg VIII alone: the entry `@dajiaohuang/orbcraft/projections/ginzburg-8`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoProjection} from 'd3-geo'
import {ginzburg8Raw} from '../polynomial/ginzburg-8'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.4417245044, -1.8937783756], [2.4417245044, 1.8937783756]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'ginzburg-8' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'ginzburg-8', name: {en: 'Ginzburg VIII', zh: '金兹堡 VIII'}, family: 'polyconic', properties: [],
  create: () => geoProjection(ginzburg8Raw).scale(131.747), camera: 'rotate', centreScale: 0.9327379053089999, bounds: () => bounds,
}
/**
 * Makes 'ginzburg-8' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
