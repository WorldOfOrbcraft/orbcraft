// Balthasart (equal-area cylindrical, 50°) alone: the entry `@dajiaohuang/orbcraft/projections/balthasart`. Since 0.49 (docs/guides/projection-tools.md).
// Standard parallel 50° (Balthasart, 1935).
// The scale at the middle of the map for matchZoom (`centreScale`): the map is equal-area, so the root of the product
// of its two principal scales is 1 at every latitude.
import {cylindricalEqualAreaRaw} from '../cylindricalRaw'
import {standardParallelProjection} from '../standardParallel'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.0193768325, -1.5557238269], [2.0193768325, 1.5557238269]]
/** The definition `/projections` holds for 'balthasart' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'balthasart', name: {en: 'Balthasart (equal-area cylindrical, 50°)', zh: '巴尔塔萨尔等积圆柱（50°）'}, family: 'cylindrical', properties: ['equal-area'],
  create: () => standardParallelProjection(cylindricalEqualAreaRaw, 50, 195.044), camera: 'longitude', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'balthasart' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
