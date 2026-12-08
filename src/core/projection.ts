// Derived from Homo shared/map.ts and Evo src/utils/mapProjection.ts.
import {geoEqualEarth, geoMercator, geoOrthographic, geoEquirectangular, geoNaturalEarth1, type GeoProjection} from 'd3-geo'
import {DEFAULT_ZOOM_LIMITS, type Camera, type Pixel, type LonLat, type ProjectionId, type Viewport, type ZoomLimits} from './types'

export const projections: readonly ProjectionId[] = ['equal-earth', 'mercator', 'orthographic', 'equirectangular', 'natural-earth']
export const MERCATOR_LATITUDE_LIMIT = 85.0511287798066
/** Wrap an angle into [start, start + period), e.g. `wrapAngle(-10)` is 350 and `wrapAngle(x, 2 * Math.PI)` wraps radians. */
export function wrapAngle(value: number, period = 360, start = 0): number {const r = (value - start) % period; const wrapped = (r < 0 ? r + period : r) + start; return wrapped >= start + period ? start : wrapped}
/** Wrap an angle into (-period / 2, period / 2], e.g. a signed anomaly or heading difference. */
export function wrapSigned(value: number, period = 360): number {const half = period / 2; const r = value % period; const wrapped = r > half ? r - period : r <= -half ? r + period : r; return wrapped === 0 ? 0 : wrapped}
export function wrapLongitude(value: number): number {return ((value + 180) % 360 + 360) % 360 - 180}
export function normalizeCamera(camera: Camera, kind: ProjectionId, limits: ZoomLimits = DEFAULT_ZOOM_LIMITS): Camera {
  const cap = kind === 'mercator' ? MERCATOR_LATITUDE_LIMIT : 90
  return {longitude: wrapLongitude(camera.longitude), latitude: Math.max(-cap, Math.min(cap, camera.latitude)), zoom: Math.max(limits.min, Math.min(limits.max, camera.zoom))}
}
export function createProjection(kind: ProjectionId, camera: Camera, viewport: Viewport): GeoProjection {
  const {longitude, latitude, zoom} = normalizeCamera(camera, kind)
  const worldWidth = 256 * 2 ** zoom
  const projection = kind === 'equal-earth' ? geoEqualEarth() : kind === 'mercator' ? geoMercator() : kind === 'orthographic' ? geoOrthographic() : kind === 'natural-earth' ? geoNaturalEarth1() : geoEquirectangular()
  const divisor = kind === 'equal-earth' ? 5.413259967393 : kind === 'orthographic' ? Math.PI : kind === 'natural-earth' ? 5.471 : 2 * Math.PI
  projection.rotate(kind === 'mercator' ? [-longitude, 0, 0] : [-longitude, -latitude, 0])
    .center(kind === 'mercator' ? [0, latitude] : [0, 0])
    .scale(worldWidth / divisor).translate([viewport.width / 2, viewport.height / 2]).precision(.5)
    .clipExtent([[0, 0], [viewport.width, viewport.height]])
  if (kind === 'orthographic') projection.clipAngle(90)
  if (kind === 'mercator') {
    const north = projection([longitude, MERCATOR_LATITUDE_LIMIT])!, south = projection([longitude, -MERCATOR_LATITUDE_LIMIT])!
    projection.clipExtent([[Math.max(0, viewport.width / 2 - worldWidth / 2), Math.max(0, north[1])], [Math.min(viewport.width, viewport.width / 2 + worldWidth / 2), Math.min(viewport.height, south[1])]])
  }
  return projection
}
/** Share the projection clip stream with vector paths; direct calls do not clip. */
export function visiblePointProjector(projection: GeoProjection): (point: LonLat) => Pixel | null {
  let result: Pixel | null = null
  const stream = projection.stream({point(x, y) {result = [x, y]}, lineStart() {}, lineEnd() {}, polygonStart() {}, polygonEnd() {}, sphere() {}})
  return point => {result = null; stream.point(point[0], point[1]); return result}
}
export function invertPoint(projection: GeoProjection, kind: ProjectionId, pixel: Pixel, projectVisible = visiblePointProjector(projection)): LonLat | null {
  // Runs once per raster pixel: no closures or extra arrays on this path.
  const point = projection.invert!(pixel)
  if (!point) return null
  const longitude = point[0], latitude = point[1]
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || (point.length > 2 && !point.every(Number.isFinite))) return null
  const absolute = Math.abs(latitude)
  if (absolute > 90 || (kind === 'mercator' && absolute > MERCATOR_LATITUDE_LIMIT)) return null
  const visible = projectVisible(point)
  if (!visible) return null
  // The root of the squares rather than Math.hypot, which takes ten times as long.
  const dx = visible[0] - pixel[0], dy = visible[1] - pixel[1]
  if (Math.sqrt(dx * dx + dy * dy) > .1) return null
  // d3 returns a fresh array; reuse it for the wrapped result.
  point[0] = wrapLongitude(longitude)
  return point as LonLat
}
export function panCamera(camera: Camera, kind: ProjectionId, viewport: Viewport, dx: number, dy: number, limits: ZoomLimits = DEFAULT_ZOOM_LIMITS): Camera {
  let next = camera
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 24))
  for (let i = 0; i < steps; i++) {
    const point = invertPoint(createProjection(kind, next, viewport), kind, [viewport.width / 2 - dx / steps, viewport.height / 2 - dy / steps])
    if (point) next = normalizeCamera({...next, longitude: point[0], latitude: point[1]}, kind, limits)
  }
  return next
}
export function zoomCamera(camera: Camera, kind: ProjectionId, viewport: Viewport, zoom: number, anchor: Pixel, limits: ZoomLimits = DEFAULT_ZOOM_LIMITS): Camera {
  const point = invertPoint(createProjection(kind, camera, viewport), kind, anchor)
  let next = normalizeCamera({...camera, zoom}, kind, limits)
  if (!point) return next
  for (let i = 0; i < 10; i++) {
    const pixel = createProjection(kind, next, viewport)(point)!
    const dx = anchor[0] - pixel[0], dy = anchor[1] - pixel[1]
    if (Math.hypot(dx, dy) < .05) break
    next = panCamera(next, kind, viewport, dx, dy, limits)
  }
  return next
}

/** `longitude` shifted by whole turns to lie within 180 degrees of `reference`
 * (a difference of exactly ±180 is kept), e.g. to unwrap points near a camera centre.
 */
export function nearestLongitude(longitude: number, reference: number): number {
  const difference = longitude - reference
  if (difference > 180) return longitude - 360 * Math.ceil((difference - 180) / 360)
  if (difference < -180) return longitude + 360 * Math.ceil((-180 - difference) / 360)
  return longitude
}

/** Degrees east of the antimeridian in [0, 360): `((longitude + 180) % 360 + 360) % 360`,
 * e.g. to index a global grid whose first column starts at -180.
 */
export function antimeridianOffset(longitude: number): number {
  return ((longitude + 180) % 360 + 360) % 360
}
