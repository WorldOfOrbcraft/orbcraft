import type {GeoProjection} from 'd3-geo'
import type {Camera, ProjectionId, Viewport} from './types'

// 0.30: which projection objects are still exactly `createProjection(kind, camera, viewport)`. The raster scan's
// row-wise inverse (terrain/projectedRows) repeats d3's arithmetic from the camera's own degrees, which the
// projection's getters cannot give back to the bit (`rotate()` returns radians × 180/π). 0.31: createProjection records
// every projection it makes here (0.30: only mapCameras did), so that a painter that receives only the projection
// (ochre's `renderElevationPalette` with its own cache and no camera, PlanetCanvas, agent/map) finds the camera again.
// Every setting a getter shows that the inverse or the clip depends on is kept and compared when asked, so a projection
// changed afterwards (a widened clip, a bearing, a new rotation, its own clip or stream) is not found and keeps the
// general path. 0.31: the precision is not compared. It sets how finely d3 resamples lines and rings, which a raster's
// inverse never meets: `projection.invert` does not read it, and a lone point passes the resampling stage as projected
// either way (d3's `resample` and `resampleNone` both project a point outside a line and pass it on). Evo sets
// `.precision(0.7)` on its view and so lost the row-wise inverse in 0.30.

interface Entry {
  kind: ProjectionId
  camera: Camera
  width: number
  height: number
  state: unknown[]
}
const views = /* @__PURE__ */ new WeakMap<GeoProjection, Entry>()

/** Every setting the raster inverse or the clip depends on, as a getter shows it, in a fixed order (functions by
 * identity). Not the precision. */
function settings(projection: GeoProjection): unknown[] {
  const [tx, ty] = projection.translate(), [l, p, g] = projection.rotate(), [cx, cy] = projection.center()
  const extent = projection.clipExtent()
  return [projection.scale(), tx, ty, l, p, g, cx, cy, projection.angle(), projection.reflectX(), projection.reflectY(),
    projection.clipAngle(), extent?.[0][0], extent?.[0][1], extent?.[1][0], extent?.[1][1],
    projection.preclip(), projection.postclip(), projection.invert, projection.stream]
}

/** Record that `projection` was just made by `createProjection(kind, camera, viewport)` and has not been changed.
 * A projection object without d3's getters (a composite of several) is not recorded. */
export function markBuiltInView(projection: GeoProjection, kind: ProjectionId, camera: Camera, viewport: Viewport): GeoProjection {
  let state: unknown[]
  try { state = settings(projection) } catch { return projection }
  views.set(projection, {kind, camera: {longitude: camera.longitude, latitude: camera.latitude, zoom: camera.zoom}, width: viewport.width, height: viewport.height, state})
  return projection
}

/** The camera `projection` was made with by `createProjection(kind, camera, viewport)`, if it was recorded with
 * `markBuiltInView` for this kind and viewport and no setting but the precision has changed since; otherwise
 * undefined. */
export function builtInViewCamera(projection: GeoProjection, kind: ProjectionId, viewport: Viewport): Camera | undefined {
  const entry = views.get(projection)
  if (!entry || entry.kind !== kind || entry.width !== viewport.width || entry.height !== viewport.height) return undefined
  const now = settings(projection)
  for (let i = 0; i < now.length; i++) if (!Object.is(now[i], entry.state[i])) return undefined
  return entry.camera
}
