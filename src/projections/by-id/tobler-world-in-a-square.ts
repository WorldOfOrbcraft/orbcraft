// Tobler's world in a square (equal-area cylindrical, 55.65°) alone: the entry `@dajiaohuang/orbcraft/projections/tobler-world-in-a-square`. Since 0.49 (docs/guides/projection-tools.md).
// The standard parallel at which the world is a square, arccos √(1/π) = 55°39′14″ (Tobler, 1986).
// The scale at the middle of the map for matchZoom (`centreScale`): the map is equal-area, so the root of the product
// of its two principal scales is 1 at every latitude.
import {cylindricalEqualAreaRaw} from '../cylindricalRaw'
import {standardParallelProjection} from '../standardParallel'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-1.772453851, -1.772453851], [1.772453851, 1.772453851]]
/** The definition `/projections` holds for 'tobler-world-in-a-square' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'tobler-world-in-a-square', name: {en: "Tobler's world in a square (equal-area cylindrical, 55.65°)", zh: '托布勒方形世界等积圆柱（55.65°）'}, family: 'cylindrical', properties: ['equal-area'],
  create: () => standardParallelProjection(cylindricalEqualAreaRaw, 55.65396654605534, 195.044), camera: 'longitude', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'tobler-world-in-a-square' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
