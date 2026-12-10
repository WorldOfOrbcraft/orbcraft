// Gnomonic alone: the entry `@dajiaohuang/orbcraft/projections/gnomonic`. Its formulas are d3-geo 3.1.2's, written out
// on d3's public geoProjection operation for operation (a unit test holds every point and inverse to d3's, to the bit).
// They are written here and not shared with the other azimuthal maps, so that a page that loads this entry on demand
// loads one chunk: geoProjection and registerProjection are where a core projection is drawn already.
import {geoProjection, type GeoRawProjection} from 'd3-geo'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const halfPi = 1.5707963267948966
const asin = (x: number) => x > 1 ? halfPi : x < -1 ? -halfPi : Math.asin(x)
const forward = (x: number, y: number): [number, number] => {const cy = Math.cos(y), k = Math.cos(x) * cy; return [cy * Math.sin(x) / k, Math.sin(y) / k]}
const invert = (x: number, y: number): [number, number] => {
  const z = Math.sqrt(x * x + y * y), c = Math.atan(z), sc = Math.sin(c), cc = Math.cos(c)
  return [Math.atan2(x * sc, z * cc), asin(z && y * sc / z)]
}

/** The forward formula and its inverse, also the formula of the frame by which the view culling knows the map. */
const gnomonicRaw: GeoRawProjection = /*#__PURE__*/ Object.assign(forward, {invert})
/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const gnomonicFrame: ProjectionFrame = {shape: 'azimuthal', raw: gnomonicRaw}

// The disc of radius tan 60° = √3, as a closed form, out to the clip angle (measureUnitBounds measures 1.7320507378,
// inside it); a unit test holds the two together.
const bounds: UnitBounds = [[-1.7320508075688772, -1.7320508075688772], [1.7320508075688772, 1.7320508075688772]]
/** The definition `/projections` holds for 'gnomonic' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'gnomonic', name: {en: 'Gnomonic', zh: '心射'}, family: 'azimuthal', properties: [],
  create: () => geoProjection(gnomonicRaw).scale(144.049).clipAngle(60), camera: 'rotate', frame: gnomonicFrame, bounds: () => bounds,
}
/** Makes 'gnomonic' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
