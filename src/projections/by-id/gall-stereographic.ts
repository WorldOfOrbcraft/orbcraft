// Gall stereographic alone: the entry `@dajiaohuang/orbcraft/projections/gall-stereographic`.
import {cylindricalStereographicRaw} from '../cylindricalRaw'
import {standardParallelProjection} from '../standardParallel'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'
import {RAD} from '../../core/angles'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.2214414691, -1.7071067812], [2.2214414691, 1.7071067812]]
// The scale at the middle of the map for matchZoom (`centreScale`), the root of the product of the scales along the
// parallel and the meridian at the camera's latitude: d3 draws x = λ cos 45° and y = (1 + cos 45°) tan(φ/2), so the
// product is cos 45° (1 + cos 45°) / (2 cos²(φ/2) cos φ).
const COS45 = Math.cos(Math.PI / 4)
/** The definition `/projections` holds for 'gall-stereographic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'gall-stereographic', name: {en: 'Gall stereographic', zh: '高尔立体圆柱'}, family: 'cylindrical', properties: ['compromise'],
  create: () => standardParallelProjection(cylindricalStereographicRaw, 45, 124.75), camera: 'longitude', centreScale: latitude => Math.sqrt(COS45 * (1 + COS45) / 2 / Math.cos(latitude * RAD)) / Math.cos(latitude * RAD / 2), bounds: () => bounds,
}
/**
 * Makes 'gall-stereographic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
