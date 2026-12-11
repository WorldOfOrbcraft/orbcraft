// Transverse Mercator alone: the entry `@dajiaohuang/orbcraft/projections/transverse-mercator`.
import {geoTransverseMercator} from 'd3-geo'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame} from '../../core/frames'
import {transverseMercatorFrame} from '../../overlays/frames/transverse'

/** The formula by which the view culling knows the map (`ProjectionFrame`, a frame that reads its own bounds); the definition carries it. */
export {transverseMercatorFrame}
// π written out: Bun keeps `-Math.PI` in a bundle as if it could run code, and the call around it.
const PI = 3.141592653589793

const bounds: UnitBounds = [[-PI, -PI], [PI, PI]]
// centreScale: the scale at [0, 0] as matchZoom measured it on the d3 projection until 0.15.5, in the fewest digits
// that keep its zoom within 5e-13 (docs/proj-0156.md).
/** The definition `/projections` holds for 'transverse-mercator' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'transverse-mercator', name: {en: 'Transverse Mercator', zh: '横轴墨卡托'}, family: 'cylindrical', properties: ['conformal'],
  create: geoTransverseMercator, camera: 'rotate', centreScale: 1.000000000005, frame: transverseMercatorFrame, bounds: () => bounds,
}
/**
 * Makes 'transverse-mercator' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('transverse-mercator')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection transverse-mercator is already registered' : 'transverse-mercator')
  registered.set('transverse-mercator', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
