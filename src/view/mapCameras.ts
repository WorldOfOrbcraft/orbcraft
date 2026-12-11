import {createProjection, normalizeCamera, panCamera, zoomCamera} from '../core/projection'
import type {ProjectionId} from '../core/types'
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
