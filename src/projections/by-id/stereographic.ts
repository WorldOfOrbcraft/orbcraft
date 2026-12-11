// Stereographic alone: the entry `@dajiaohuang/orbcraft/projections/stereographic`. Its formulas are d3-geo 3.1.2's, written out
// on d3's public geoProjection operation for operation (a unit test holds every point and inverse to d3's, to the bit).
// They are written here and not shared with the other azimuthal maps, so that a page that loads this entry on demand
// loads one chunk: geoProjection and registerProjection are where a core projection is drawn already.
import {geoProjection, type GeoRawProjection} from 'd3-geo'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {forgetRange, registered, nodeEnvWritten} from '../../core/projectionRegistry'
import {registerProjectionFrame, type ProjectionFrame} from '../../core/frames'

const halfPi = 1.5707963267948966
const asin = (x: number) => x > 1 ? halfPi : x < -1 ? -halfPi : Math.asin(x)
const forward = (x: number, y: number): [number, number] => {const cy = Math.cos(y), k = 1 + Math.cos(x) * cy; return [cy * Math.sin(x) / k, Math.sin(y) / k]}
const invert = (x: number, y: number): [number, number] => {
  const z = Math.sqrt(x * x + y * y), c = 2 * Math.atan(z), sc = Math.sin(c), cc = Math.cos(c)
  return [Math.atan2(x * sc, z * cc), asin(z && y * sc / z)]
}

/** The forward formula and its inverse, also the formula of the frame by which the view culling knows the map. */
const stereographicRaw: GeoRawProjection = /*#__PURE__*/ Object.assign(forward, {invert})
/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const stereographicFrame: ProjectionFrame = {shape: 'azimuthal', raw: stereographicRaw}

// The disc of radius tan(142° / 2), as a closed form, out to the clip angle (measureUnitBounds measures
// 2.9042107954, inside it); a unit test holds the two together.
const bounds: UnitBounds = [[-2.904210877675822, -2.904210877675822], [2.904210877675822, 2.904210877675822]]
// centreScale: the scale at the middle of the disc, as matchZoom's table has it (src/core/projection.ts).
/** The definition `/projections` holds for 'stereographic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'stereographic', name: {en: 'Stereographic', zh: '球面投影（立体）'}, family: 'azimuthal', properties: ['conformal'],
  create: () => geoProjection(stereographicRaw).scale(250).clipAngle(142), camera: 'rotate', centreScale: .5, frame: stereographicFrame, bounds: () => bounds,
}
/**
 * Makes 'stereographic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless.
 * What registerProjection does for it, written here so that a page that may register it carries none of that code
 * before it does (registerProjection, in the module createProjection reads, would ride in the page's first chunk).
 */
export function register(): void {
  const existing = registered.get('stereographic')
  if (existing && existing !== definition) throw Error((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' ? 'Projection stereographic is already registered' : 'stereographic')
  registered.set('stereographic', definition)
  forgetRange()
  registerProjectionFrame(definition.frame!)
}
