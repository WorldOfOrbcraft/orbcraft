// Van der Grinten alone: the entry `@dajiaohuang/orbcraft/projections/van-der-grinten`.
import {geoVanDerGrinten} from '../world/vanDerGrinten'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerEntry} from '../../core/projectionRegistry'

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415926536, -3.1415926536], [3.1415926536, 3.1415926536]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'van-der-grinten' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'van-der-grinten', name: {en: 'Van der Grinten', zh: '范德格林滕'}, family: 'polyconic', properties: [],
  create: geoVanDerGrinten, camera: 'rotate', centreScale: 1, bounds: () => bounds,
}
/**
 * Makes 'van-der-grinten' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 */
export function register(): void {registerEntry(definition)}
