// Behrmann (equal-area cylindrical, 30°) alone: the entry `@dajiaohuang/orbcraft/projections/behrmann`.
import {cylindricalEqualAreaRaw} from '../cylindricalRaw'
import {standardParallelProjection} from '../standardParallel'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.7206990464, -1.1547005384], [2.7206990464, 1.1547005384]]
// The scale at the middle of the map for matchZoom (`centreScale`): the map is equal-area, so the root of the product
// of its two principal scales is 1 at every latitude.
/** The definition `/projections` holds for 'behrmann' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'behrmann', name: {en: 'Behrmann (equal-area cylindrical, 30°)', zh: '贝尔曼等积圆柱（30°）'}, family: 'cylindrical', properties: ['equal-area'],
  create: () => standardParallelProjection(cylindricalEqualAreaRaw, 30, 195.044), camera: 'longitude', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'behrmann' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
