// Braun stereographic cylindrical alone: the entry `@dajiaohuang/orbcraft/projections/braun`. Since 0.49 (docs/guides/projection-tools.md).
// Braun (1867): the cylindrical stereographic map with the equator standard, x = λ and y = 2 tan(φ/2).
// The scale at the middle of the map for matchZoom (`centreScale`): the root of 1 / cos φ along the parallel times
// 1 / cos²(φ/2) along the meridian.
import {cylindricalStereographicRaw} from '../cylindricalRaw'
import {standardParallelProjection} from '../standardParallel'
import {RAD} from '../../core/angles'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// No frame: the view culling judges this map by caps (the same picture as d3, without the formula's speed).

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -2], [3.1415926536, 2]]
/** The definition `/projections` holds for 'braun' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'braun', name: {en: 'Braun stereographic cylindrical', zh: '布劳恩立体圆柱'}, family: 'cylindrical', properties: ['compromise'],
  create: () => standardParallelProjection(cylindricalStereographicRaw, 0, 124.75), camera: 'longitude', centreScale: latitude => 1 / (Math.cos(latitude * RAD / 2) * Math.sqrt(Math.cos(latitude * RAD))), bounds: () => bounds,
}
/**
 * Makes 'braun' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
