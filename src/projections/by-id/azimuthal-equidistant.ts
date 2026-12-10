// Azimuthal equidistant alone: the entry `@dajiaohuang/orbcraft/projections/azimuthal-equidistant`. Its formulas are d3-geo 3.1.2's, written out
// on d3's public geoProjection operation for operation (a unit test holds every point and inverse to d3's, to the bit).
// They are written here and not shared with the other azimuthal maps, so that a page that loads this entry on demand
// loads one chunk: geoProjection and registerProjection are where a core projection is drawn already.
import {geoProjection, type GeoRawProjection} from 'd3-geo'
import {registerProjection, type ProjectionDefinition, type UnitBounds} from '../../core/projection'
import type {ProjectionFrame} from '../../core/frames'

const halfPi = 1.5707963267948966
const asin = (x: number) => x > 1 ? halfPi : x < -1 ? -halfPi : Math.asin(x)
const pi = 3.141592653589793
const acos = (x: number) => x > 1 ? 0 : x < -1 ? pi : Math.acos(x)
const forward = (x: number, y: number): [number, number] => {
  const cx = Math.cos(x), cy = Math.cos(y), c = acos(cx * cy), k = c && c / Math.sin(c)
  if (k === Infinity) return [2, 0]
  return [k * cy * Math.sin(x), k * Math.sin(y)]
}
const invert = (x: number, y: number): [number, number] => {
  const z = Math.sqrt(x * x + y * y), c = z, sc = Math.sin(c), cc = Math.cos(c)
  return [Math.atan2(x * sc, z * cc), asin(z && y * sc / z)]
}

/** The forward formula and its inverse, also the formula of the frame by which the view culling knows the map. */
const azimuthalEquidistantRaw: GeoRawProjection = /*#__PURE__*/ Object.assign(forward, {invert})
/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const azimuthalEquidistantFrame: ProjectionFrame = {shape: 'azimuthal', raw: azimuthalEquidistantRaw}

// measureUnitBounds(create) to 11 significant digits, outward: a unit test measures it again.
const bounds: UnitBounds = [[-3.1415752056, -3.1415752056], [3.1415752056, 3.1415752056]]
/** The definition `/projections` holds for 'azimuthal-equidistant' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'azimuthal-equidistant', name: {en: 'Azimuthal equidistant', zh: '方位等距'}, family: 'azimuthal', properties: ['equidistant'],
  create: () => geoProjection(azimuthalEquidistantRaw).scale(79.4188).clipAngle(180 - 1e-3), camera: 'rotate', frame: azimuthalEquidistantFrame, bounds: () => bounds,
}
/** Makes 'azimuthal-equidistant' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
