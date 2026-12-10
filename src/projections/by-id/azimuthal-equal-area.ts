// Lambert azimuthal equal-area alone: the entry `@dajiaohuang/orbcraft/projections/azimuthal-equal-area`. Its formulas are d3-geo 3.1.2's, written out
// on d3's public geoProjection operation for operation (a unit test holds every point and inverse to d3's, to the bit).
// They are written here and not shared with the other azimuthal maps, so that a page that loads this entry on demand
// loads one chunk: geoProjection and registerProjection are where a core projection is drawn already.
import {geoProjection, type GeoRawProjection} from 'd3-geo'
import type {ProjectionDefinition, UnitBounds} from '../../core/projection'
import {registerProjection} from '../../core/projectionRegistry'
import type {ProjectionFrame} from '../../core/frames'

const halfPi = 1.5707963267948966
const asin = (x: number) => x > 1 ? halfPi : x < -1 ? -halfPi : Math.asin(x)
const forward = (x: number, y: number): [number, number] => {
  const cx = Math.cos(x), cy = Math.cos(y), k = Math.sqrt(2 / (1 + cx * cy))
  if (k === Infinity) return [2, 0]
  return [k * cy * Math.sin(x), k * Math.sin(y)]
}
const invert = (x: number, y: number): [number, number] => {
  const z = Math.sqrt(x * x + y * y), c = 2 * asin(z / 2), sc = Math.sin(c), cc = Math.cos(c)
  return [Math.atan2(x * sc, z * cc), asin(z && y * sc / z)]
}

/** The forward formula and its inverse, also the formula of the frame by which the view culling knows the map. */
const azimuthalEqualAreaRaw: GeoRawProjection = /*#__PURE__*/ Object.assign(forward, {invert})
/** The formula by which the view culling knows the map (`ProjectionFrame`); the definition carries it. */
export const azimuthalEqualAreaFrame: ProjectionFrame = {shape: 'azimuthal', raw: azimuthalEqualAreaRaw}

// The disc of radius 2 sin(180° / 2) = 2, as a closed form: d3 clips the map at 180° − 0.001°, and measureUnitBounds
// measures 2.0000000144 (the error of its sampling of the clip circle); a unit test holds the two together.
const bounds: UnitBounds = [[-2, -2], [2, 2]]
/** The definition `/projections` holds for 'azimuthal-equal-area' (the same object). */
export const definition: ProjectionDefinition = {
  id: 'azimuthal-equal-area', name: {en: 'Lambert azimuthal equal-area', zh: '兰伯特方位等积'}, family: 'azimuthal', properties: ['equal-area'],
  create: () => geoProjection(azimuthalEqualAreaRaw).scale(124.75).clipAngle(180 - 1e-3), camera: 'rotate', frame: azimuthalEqualAreaFrame, bounds: () => bounds,
}
/** Makes 'azimuthal-equal-area' known to createProjection and the functions that take a ProjectionId; registering twice is harmless. */
export function register(): void {registerProjection(definition)}
