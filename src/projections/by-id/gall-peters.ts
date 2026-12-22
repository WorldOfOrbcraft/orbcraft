// Gall–Peters (equal-area cylindrical, 45°) alone: the entry `@dajiaohuang/orbcraft/projections/gall-peters`.
import {cylindricalEqualAreaRaw} from '../cylindricalRaw'
import {standardParallelProjection} from '../standardParallel'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.2214414691, -1.4142135624], [2.2214414691, 1.4142135624]]
// The scale at the middle of the map for matchZoom (`centreScale`): the map is equal-area, so the root of the product
// of its two principal scales is 1 at every latitude.
/** The definition `/projections` holds for 'gall-peters' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'gall-peters', name: {en: 'Gall–Peters (equal-area cylindrical, 45°)', zh: '高尔-彼得斯等积圆柱（45°）'}, family: 'cylindrical', properties: ['equal-area'],
  create: () => standardParallelProjection(cylindricalEqualAreaRaw, 45, 195.044), camera: 'longitude', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'gall-peters' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
