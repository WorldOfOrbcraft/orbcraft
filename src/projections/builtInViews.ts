import type {GeoProjection} from 'd3-geo'
import type {Camera, ProjectionId, Viewport} from '../core/types'

// 0.30: which projection objects are still exactly `createProjection(kind, camera, viewport)`. The raster scan's
// row-wise inverse (terrain/projectedRows) repeats d3's arithmetic from the camera's own degrees, which the
// projection's getters cannot give back to the bit (`rotate()` returns radians × 180/π). A view that hands a page its
// projection (mapCameras) records the camera here; a painter that receives only the projection (ochre's
// `renderElevationPalette` with its own cache and no camera) finds it again. Every setting a getter shows is kept and
// compared when asked, so a projection changed afterwards (a widened clip, a bearing, a new rotation, its own clip or
// stream) is not found and keeps the general path.

interface Entry {
  kind: ProjectionId
  camera: Camera
  width: number
  height: number
  state: unknown[]
}
const views = new WeakMap<GeoProjection, Entry>()

/** Everything a getter shows, in a fixed order (functions by identity). */
function settings(projection: GeoProjection): unknown[] {
  const [tx, ty] = projection.translate(), [l, p, g] = projection.rotate(), [cx, cy] = projection.center()
  const extent = projection.clipExtent()
  return [projection.scale(), tx, ty, l, p, g, cx, cy, projection.angle(), projection.reflectX(), projection.reflectY(),
    projection.precision(), projection.clipAngle(), extent?.[0][0], extent?.[0][1], extent?.[1][0], extent?.[1][1],
    projection.preclip(), projection.postclip(), projection.invert, projection.stream]
}

/** Record that `projection` was just made by `createProjection(kind, camera, viewport)` and has not been changed. */
export function markBuiltInView(projection: GeoProjection, kind: ProjectionId, camera: Camera, viewport: Viewport): GeoProjection {
  views.set(projection, {kind, camera: {longitude: camera.longitude, latitude: camera.latitude, zoom: camera.zoom}, width: viewport.width, height: viewport.height, state: settings(projection)})
  return projection
}

/** The camera `projection` was made with by `createProjection(kind, camera, viewport)`, if it was recorded with
 * `markBuiltInView` for this kind and viewport and no setting has changed since; otherwise undefined. */
export function builtInViewCamera(projection: GeoProjection, kind: ProjectionId, viewport: Viewport): Camera | undefined {
  const entry = views.get(projection)
  if (!entry || entry.kind !== kind || entry.width !== viewport.width || entry.height !== viewport.height) return undefined
  const now = settings(projection)
  for (let i = 0; i < now.length; i++) if (!Object.is(now[i], entry.state[i])) return undefined
  return entry.camera
}
