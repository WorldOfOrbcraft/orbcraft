// Trystan Edwards (equal-area cylindrical, 37.4°) alone: the entry `@dajiaohuang/orbcraft/projections/trystan-edwards`. Since 0.49 (docs/guides/projection-tools.md).
// Standard parallel 37°24′ (Trystan Edwards, 1953).
// The scale at the middle of the map for matchZoom (`centreScale`): the map is equal-area, so the root of the product
// of its two principal scales is 1 at every latitude.
import {cylindricalEqualAreaRaw} from '../cylindricalRaw'
import {standardParallelProjection} from '../standardParallel'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.4957271358, -1.2587885144], [2.4957271358, 1.2587885144]]
/** The definition `/projections` holds for 'trystan-edwards' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'trystan-edwards', name: {en: 'Trystan Edwards (equal-area cylindrical, 37.4°)', zh: '特里斯坦·爱德华兹等积圆柱（37.4°）'}, family: 'cylindrical', properties: ['equal-area'],
  create: () => standardParallelProjection(cylindricalEqualAreaRaw, 37.4, 195.044), camera: 'longitude', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'trystan-edwards' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
