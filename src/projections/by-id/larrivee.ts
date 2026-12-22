// Larrivée alone: the entry `@dajiaohuang/orbcraft/projections/larrivee`.
// Since 0.18.0 (docs/proj-0180.md).
import {geoProjection} from 'd3-geo'
import {larriveeRaw} from '../polynomial/larrivee'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -2.5650996604], [3.1415926536, 2.5650996604]]
// centreScale: measureCentreScale(create, 'rotate'), to the bit.
/** The definition `/projections` holds for 'larrivee' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'larrivee', name: {en: 'Larrivée', zh: '拉里韦'}, family: 'miscellaneous', properties: [],
  create: () => geoProjection(larriveeRaw).scale(97.2672), camera: 'rotate', centreScale: 1.0000000000001905, bounds: () => bounds,
}
/**
 * Makes 'larrivee' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
