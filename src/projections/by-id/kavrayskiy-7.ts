// Kavrayskiy VII alone: the entry `@dajiaohuang/orbcraft/projections/kavrayskiy-7`.
import {geoKavrayskiy7} from 'd3-geo-projection'
import {registerProjection, type ProjectionDefinition, type UnitBounds} from '../../core/projection'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-2.7206990464, -1.5707963268], [2.7206990464, 1.5707963268]]
/** The definition `/projections` holds for 'kavrayskiy-7' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'kavrayskiy-7', name: {en: 'Kavrayskiy VII', zh: '卡夫赖斯基 VII'}, family: 'pseudocylindrical', properties: [],
  create: geoKavrayskiy7, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'kavrayskiy-7' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
