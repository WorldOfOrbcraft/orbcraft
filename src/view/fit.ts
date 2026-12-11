import {createProjection, normalizeCamera, projectionDefinition} from '../core/projection'
import {MERCATOR_LATITUDE_LIMIT} from '../core/projectionRegistry'
import {DEFAULT_ZOOM_LIMITS, type Camera, type ProjectionId, type Viewport, type ZoomLimits} from '../core/types'

// Fitting a map of a sphere to a place (0.16.0, #96): the camera that shows a longitude-latitude rectangle as large as
// the viewport allows, as `fitPlaneCamera` does for a plane frame and `fitZoom` for the whole world.

const N = 16
/**
 * The camera at which the rectangle `bounds` ([west, south, east, north] in degrees; west greater than east for one
 * that crosses the antimeridian) fills the viewport as far as it can, `margin` CSS pixels clear of every edge, on the
 * projection `kind`. The rectangle is what the map draws of it: its edges and inside are sampled (17 × 17 points),
 * projected under the camera, and the camera is moved so that they lie evenly about the middle of the viewport (the
 * middle of the rectangle in degrees is not the middle of it on a Mercator map), then zoomed so that they fit. The
 * zoom is clamped to `limits` (default DEFAULT_ZOOM_LIMITS) and the camera normalized as `normalizeCamera` does; a
 * point (no width and height) gets the largest zoom. Latitudes beyond the map's own range (Mercator's ±85.05°) are
 * taken at its edge. The projection must be registered, as for `createProjection`.
 */
export function fitCamera(kind: ProjectionId, bounds: readonly [number, number, number, number], viewport: Viewport, margin = 0, limits: ZoomLimits = DEFAULT_ZOOM_LIMITS): Camera {
  const halfWidth = viewport.width / 2 - margin, halfHeight = viewport.height / 2 - margin
  if (!(halfWidth > 0 && halfHeight > 0)) throw RangeError('The margin leaves no room in the viewport')
  let [west, south, east, north] = bounds
  if (east < west) east += 360
  const [low, high] = kind === 'mercator' ? [-MERCATOR_LATITUDE_LIMIT, MERCATOR_LATITUDE_LIMIT] : projectionDefinition(kind)?.latitudeRange ?? [-90, 90]
  south = Math.max(low, south); north = Math.min(high, north)
  const points: [number, number][] = []
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) points.push([west + (east - west) * i / N, south + (north - south) * j / N])
  let camera = normalizeCamera({longitude: (west + east) / 2, latitude: (south + north) / 2, zoom: 0}, kind, {min: 0, max: 0})
  let reach = [0, 0]
  // Three moves bring the middle of what is drawn to the middle of the viewport, to well within a pixel at zoom 0.
  for (let round = 0; round < 4; round++) {
    const projection = createProjection(kind, camera, viewport), cx = viewport.width / 2, cy = viewport.height / 2
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const point of points) {
      const pixel = projection(point)
      if (!pixel || !Number.isFinite(pixel[0]) || !Number.isFinite(pixel[1])) continue
      if (pixel[0] < x0) x0 = pixel[0]
      if (pixel[0] > x1) x1 = pixel[0]
      if (pixel[1] < y0) y0 = pixel[1]
      if (pixel[1] > y1) y1 = pixel[1]
    }
    if (!(x0 <= x1)) break
    reach = [Math.max(cx - x0, x1 - cx), Math.max(cy - y0, y1 - cy)]
    const middle = projection.invert?.([(x0 + x1) / 2, (y0 + y1) / 2])
    if (round === 3 || !middle || !Number.isFinite(middle[0]) || !Number.isFinite(middle[1])) break
    const next = normalizeCamera({longitude: middle[0], latitude: middle[1], zoom: 0}, kind, {min: 0, max: 0})
    if (Math.abs(next.longitude - camera.longitude) < 1e-9 && Math.abs(next.latitude - camera.latitude) < 1e-9) break
    camera = next
  }
  // At zoom z every pixel's distance from the middle is 2^z times that at zoom 0.
  const fit = Math.min(halfWidth / reach[0], halfHeight / reach[1])
  return normalizeCamera({...camera, zoom: Number.isFinite(fit) && fit > 0 ? Math.log2(fit) : limits.max}, kind, limits)
}
