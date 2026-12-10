// Transverse Mercator alone: the entry `@dajiaohuang/orbcraft/projections/transverse-mercator`.
import {geoTransverseMercator} from 'd3-geo'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'
import {transverseMercatorFrame} from '../../overlays/frames/transverse'

/** The formula by which the view culling knows the map (`ProjectionFrame`, a frame that reads its own bounds); the definition carries it. */
export {transverseMercatorFrame}
// π written out: Bun keeps `-Math.PI` in a bundle as if it could run code, and the call around it.
const PI = 3.141592653589793

const bounds: UnitBounds = [[-PI, -PI], [PI, PI]]
/** The definition `/projections` holds for 'transverse-mercator' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'transverse-mercator', name: {en: 'Transverse Mercator', zh: '横轴墨卡托'}, family: 'cylindrical', properties: ['conformal'],
  create: geoTransverseMercator, camera: 'rotate', frame: transverseMercatorFrame, bounds: () => bounds,
}
/** Makes 'transverse-mercator' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
