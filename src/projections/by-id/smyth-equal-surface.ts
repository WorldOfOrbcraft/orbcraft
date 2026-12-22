// Smyth equal-surface (equal-area cylindrical, 37.07°) alone: the entry `@dajiaohuang/orbcraft/projections/smyth-equal-surface`. Since 0.49 (docs/guides/projection-tools.md).
// Smyth equal-surface (Craster rectangular): the standard parallel at which the map is twice as wide as high,
// arccos √(2/π) = 37°04′17″.
// The scale at the middle of the map for matchZoom (`centreScale`): the map is equal-area, so the root of the product
// of its two principal scales is 1 at every latitude.
import {cylindricalEqualAreaRaw} from '../cylindricalRaw'
import {standardParallelProjection} from '../standardParallel'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.5066282747, -1.2533141374], [2.5066282747, 1.2533141374]]
/** The definition `/projections` holds for 'smyth-equal-surface' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'smyth-equal-surface', name: {en: 'Smyth equal-surface (equal-area cylindrical, 37.07°)', zh: '史密斯等面圆柱（37.07°）'}, family: 'cylindrical', properties: ['equal-area'],
  create: () => standardParallelProjection(cylindricalEqualAreaRaw, 37.071435021042824, 195.044), camera: 'longitude', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'smyth-equal-surface' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
