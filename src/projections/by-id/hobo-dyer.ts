// Hobo–Dyer (equal-area cylindrical, 37.5°) alone: the entry `@dajiaohuang/orbcraft/projections/hobo-dyer`. Since 0.49 (docs/guides/projection-tools.md).
// Standard parallel 37°30′ (Hobo–Dyer, 2002).
// The scale at the middle of the map for matchZoom (`centreScale`): the map is equal-area, so the root of the product
// of its two principal scales is 1 at every latitude.
import {cylindricalEqualAreaRaw} from '../cylindricalRaw'
import {standardParallelProjection} from '../standardParallel'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.4923930256, -1.2604724141], [2.4923930256, 1.2604724141]]
/** The definition `/projections` holds for 'hobo-dyer' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'hobo-dyer', name: {en: 'Hobo–Dyer (equal-area cylindrical, 37.5°)', zh: '霍博-戴尔等积圆柱（37.5°）'}, family: 'cylindrical', properties: ['equal-area'],
  create: () => standardParallelProjection(cylindricalEqualAreaRaw, 37.5, 195.044), camera: 'longitude', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'hobo-dyer' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
