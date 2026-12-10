// Van der Grinten alone: the entry `@dajiaohuang/orbcraft/projections/van-der-grinten`.
import {geoVanDerGrinten} from 'd3-geo-projection'
import {registerProjection, type ProjectionDefinition, type UnitBounds} from '../../core/projection'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -3.1415926536], [3.1415926536, 3.1415926536]]
/** The definition `/projections` holds for 'van-der-grinten' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'van-der-grinten', name: {en: 'Van der Grinten', zh: '范德格林滕'}, family: 'polyconic', properties: [],
  create: geoVanDerGrinten, camera: 'rotate', bounds: () => bounds,
}
/** Makes 'van-der-grinten' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
