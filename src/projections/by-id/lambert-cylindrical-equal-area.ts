// Lambert cylindrical equal-area alone: the entry `@dajiaohuang/orbcraft/projections/lambert-cylindrical-equal-area`.
import {cylindricalEqualAreaRaw} from '../cylindricalRaw'
import {standardParallelProjection} from '../standardParallel'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -1], [3.1415926536, 1]]
// The scale at the middle of the map for matchZoom (`centreScale`): the map is equal-area, so the root of the product
// of its two principal scales is 1 at every latitude.
/** The definition `/projections` holds for 'lambert-cylindrical-equal-area' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'lambert-cylindrical-equal-area', name: {en: 'Lambert cylindrical equal-area', zh: '兰伯特等积圆柱'}, family: 'cylindrical', properties: ['equal-area'],
  create: () => standardParallelProjection(cylindricalEqualAreaRaw, 0, 195.044), camera: 'longitude', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'lambert-cylindrical-equal-area' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
