import {createProjection, normalizeCamera, panCamera, zoomCamera} from '../core/projection'
import type {Camera, Pixel, ProjectionId, Viewport} from '../core/types'
import {fitCamera} from './fit'
import type {CameraModel} from './planeCamera'

/**
 * The camera model of a map of a sphere under a registered projection (0.17.0, #107): the same interface as
 * `planeCameras(frame)` has for a plane frame, so one controller, one set of gestures and `mountMapView`
 * (`MapViewState.cameras`) drive either. Panning keeps the point under the pointer under it (`panCamera`), zooming
 * keeps the anchored point (`zoomCamera`), and `fit` is `fitCamera`. The longitude wraps.
 */
export function mapCameras(kind: ProjectionId): CameraModel {
  return {
    wraps: true,
    project: (camera, viewport) => createProjection(kind, camera, viewport),
    normalize: (camera, limits) => normalizeCamera(camera, kind, limits),
    pan: (camera, viewport, dx, dy, limits) => panCamera(camera, kind, viewport, dx, dy, limits),
    zoom: (camera, viewport, zoom, anchor, limits) => zoomCamera(camera, kind, viewport, zoom, anchor, limits),
    fit: (bounds, viewport, margin, limits) => fitCamera(kind, bounds, viewport, margin, limits),
  }
}

/**
 * 0.18.0: a camera model that turns the view by the camera's `bearing` (degrees clockwise from north of the direction
 * that points up; on a plane frame, from +y), over any model: `rotatingCameras(mapCameras(kind))` for a map of a
 * sphere, `rotatingCameras(planeCameras(frame))` for a plane frame, or one's own. The map is turned on the screen about
 * the middle of the view (d3's `angle`), after the model has made its projection, so its shape is the model's; a pan
 * and a zoom are the model's, with the pixels turned back. A camera without a bearing is the model's to the byte;
 * `normalize` keeps a bearing between −180 and 180; `fit` shows the rectangle north up (it returns no bearing).
 *
 * The view culling knows a turned map as any other it does not know by its formula (it compares the formula at ten
 * points, and a turned map does not pass): by what its clip rectangle shows. When the view is turned the clip rectangle
 * is the whole viewport (a model's tighter one, round the world of a projection, would be turned with the map).
 */
export function rotatingCameras(model: CameraModel): CameraModel {
  const RAD = Math.PI / 180
  const keep = (camera: Camera, bearing: number | undefined): Camera => bearing === undefined ? camera : {...camera, bearing: ((bearing % 360) + 540) % 360 - 180}
  // A pixel turned about the middle of the viewport by −bearing: where it lies on the model's unturned view.
  const back = (camera: Camera, viewport: Viewport, x: number, y: number, about: boolean): Pixel => {
    const b = (camera.bearing ?? 0) * RAD, c = Math.cos(b), s = Math.sin(b), cx = about ? viewport.width / 2 : 0, cy = about ? viewport.height / 2 : 0
    const dx = x - cx, dy = y - cy
    return [cx + dx * c - dy * s, cy + dx * s + dy * c]
  }
  const turned: CameraModel = {
    wraps: model.wraps,
    project(camera, viewport) {
      const projection = model.project(camera, viewport), bearing = camera.bearing
      if (!bearing) return projection
      const middle: Pixel = [viewport.width / 2, viewport.height / 2], at = projection.invert?.(middle)
      projection.angle(bearing).clipExtent([[0, 0], [viewport.width, viewport.height]])
      // d3 turns the map about the projection's centre; keep the point that was in the middle there.
      const now = at && projection(at)
      if (now && Number.isFinite(now[0]) && Number.isFinite(now[1])) {
        const [tx, ty] = projection.translate()
        projection.translate([tx + middle[0] - now[0], ty + middle[1] - now[1]])
      }
      return projection
    },
    normalize: (camera, limits) => keep(model.normalize(camera, limits), camera.bearing),
    pan(camera, viewport, dx, dy, limits) {
      const [x, y] = back(camera, viewport, dx, dy, false)
      return keep(model.pan(camera, viewport, x, y, limits), camera.bearing)
    },
    zoom: (camera, viewport, zoom, anchor, limits) => keep(model.zoom(camera, viewport, zoom, back(camera, viewport, anchor[0], anchor[1], true), limits), camera.bearing),
  }
  if (model.fit) turned.fit = model.fit
  const between = model.interpolate
  if (between) turned.interpolate = (from, to, t) => {
    const camera = between(from, to, t)
    if (from.bearing === undefined && to.bearing === undefined) return camera
    const b0 = from.bearing ?? 0
    return {...camera, bearing: b0 + ((((to.bearing ?? 0) - b0) % 360) + 540) % 360 * t - 180 * t}
  }
  return turned
}
