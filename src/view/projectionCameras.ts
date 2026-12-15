import type {GeoProjection} from 'd3-geo'
import {wrapLongitude} from '../core/angles'
import {visiblePointProjector} from '../core/projection'
import {DEFAULT_ZOOM_LIMITS, type Camera, type Pixel, type Viewport, type ZoomLimits} from '../core/types'
import {fitTurned} from './mapCameras'
import type {CameraModel} from './planeCamera'

// A camera model over a projection the page makes and fits itself (0.25.0, docs/view-0250.md; solar): a polar view
// that is a stereographic map turned to a pole and clipped to a hemisphere, or any map `fitExtent`ed to its box. The
// page keeps its framing (zoom 0 is what it makes), and the controller, the gestures and `mountCameraView` drive it as
// they drive `mapCameras` and `planeCameras`.

export interface ProjectionCamerasOptions {
  /**
   * How a drag moves the map. `rotate`: the camera is the point the sphere is turned to (d3's `rotate`, the third angle
   * kept as the page set it), which lies where the page's projection puts its centre; a drag turns the sphere under the
   * pointer. `translate`: the camera is the point in the middle of the viewport; a drag slides the map, its turn kept.
   * Default: `rotate` when the projection the page makes has a clip angle (a view of a hemisphere), else `translate`.
   */
  pan?: 'rotate' | 'translate'
  /** The camera's latitudes. Default [-90, 90]. */
  latitudeRange?: readonly [number, number]
}

/** A camera model over a page's own projection: a `CameraModel`, and the camera of the page's own framing. */
export interface ProjectionCameraModel extends CameraModel {
  /** The camera that shows what `make` makes as it is: the page's framing, at zoom 0. */
  fitted(viewport: Viewport): Camera
}

/** What a page's projection is before the camera moves it, kept for the last viewport. */
interface Base {key: string; scale: number; rotate: number[]; middle: [number, number] | null; rotates: boolean}

/**
 * The camera model of a projection made by the page: `make(viewport)` returns a d3 projection framed as the page wants
 * it at zoom 0 (turned, scaled, translated, clipped: `fitExtent` to a box, `clipAngle(90)`), and is called for every
 * frame and move, so it should be cheap (a page that fits to a box can measure once per viewport itself). The
 * camera's zoom scales the map about the middle of the viewport (`translate` keeps the camera's point there) or
 * about the projection's centre (`rotate`), by 2^zoom; pan and zoom keep the point under the pointer in place; `fit`
 * shows a longitude-latitude rectangle as `controller.fit` does on other maps. The projection's clip rectangle stays
 * the page's. Wrap it in `rotatingCameras` to turn the view.
 */
export function projectionCameras(make: (viewport: Viewport) => GeoProjection, options: ProjectionCamerasOptions = {}): ProjectionCameraModel {
  const [south, north] = options.latitudeRange ?? [-90, 90]
  let base: Base | null = null
  const baseOf = (viewport: Viewport): Base => {
    const key = viewport.width + 'x' + viewport.height
    if (base?.key === key) return base
    const projection = make(viewport), rotates = options.pan ? options.pan === 'rotate' : (projection.clipAngle?.() ?? 0) > 0
    const middle = rotates ? null : projection.invert?.([viewport.width / 2, viewport.height / 2]) ?? null
    return base = {key, scale: projection.scale(), rotate: projection.rotate(), rotates, middle: middle && Number.isFinite(middle[0]) && Number.isFinite(middle[1]) ? middle : [0, 0]}
  }
  const normalize = (camera: Camera, limits: ZoomLimits = DEFAULT_ZOOM_LIMITS): Camera => ({
    longitude: wrapLongitude(camera.longitude), latitude: Math.max(south, Math.min(north, camera.latitude)), zoom: Math.max(limits.min, Math.min(limits.max, camera.zoom)),
    ...camera.bearing === undefined ? {} : {bearing: camera.bearing},
  })
  const project = (camera: Camera, viewport: Viewport): GeoProjection => {
    const b = baseOf(viewport), projection = make(viewport)
    projection.scale(b.scale * 2 ** camera.zoom)
    if (b.rotates) projection.rotate([-camera.longitude, -camera.latitude, b.rotate[2] ?? 0])
    else {
      const at = projection([camera.longitude, camera.latitude]), [tx, ty] = projection.translate()
      if (at && Number.isFinite(at[0]) && Number.isFinite(at[1])) projection.translate([tx + viewport.width / 2 - at[0], ty + viewport.height / 2 - at[1]])
    }
    return projection
  }
  // The point under a pixel, when the map shows one there (within a tenth of a pixel of where it goes back).
  const under = (projection: GeoProjection, pixel: Pixel): [number, number] | null => {
    const point = projection.invert?.(pixel)
    if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null
    const shown = visiblePointProjector(projection)(point)
    return shown && Math.hypot(shown[0] - pixel[0], shown[1] - pixel[1]) <= 0.1 ? point : null
  }
  const pan = (camera: Camera, viewport: Viewport, dx: number, dy: number, limits?: ZoomLimits): Camera => {
    const b = baseOf(viewport)
    let next = camera
    // A turn of the sphere is taken in steps of a few pixels (as panCamera); a slide is exact at once.
    const steps = b.rotates ? Math.max(1, Math.ceil(Math.hypot(dx, dy) / 24)) : 1
    for (let i = 0; i < steps; i++) {
      const projection = project(next, viewport), [cx, cy] = b.rotates ? projection.translate() : [viewport.width / 2, viewport.height / 2]
      const point = b.rotates ? projection.invert?.([cx - dx / steps, cy - dy / steps]) : under(projection, [cx - dx / steps, cy - dy / steps])
      if (point && Number.isFinite(point[0]) && Number.isFinite(point[1])) next = normalize({...next, longitude: point[0], latitude: point[1]}, limits)
    }
    return next
  }
  const model: ProjectionCameraModel = {
    get wraps() {return base?.rotates ?? options.pan === 'rotate'},
    project, normalize, pan,
    zoom(camera, viewport, zoom, anchor, limits) {
      const point = under(project(camera, viewport), anchor)
      let next = normalize({...camera, zoom}, limits)
      if (!point) return next
      for (let i = 0; i < 10; i++) {
        const pixel = project(next, viewport)(point)
        if (!pixel) break
        const dx = anchor[0] - pixel[0], dy = anchor[1] - pixel[1]
        if (Math.hypot(dx, dy) < .05) break
        next = pan(next, viewport, dx, dy, limits)
      }
      return next
    },
    fit(bounds, viewport, margin = 0, limits) {
      const [w, s, e0, n] = bounds, e = e0 < w ? e0 + 360 : e0
      return fitTurned(model, normalize({longitude: (w + e) / 2, latitude: (s + n) / 2, zoom: 0}, limits), bounds, viewport, margin, limits, 0)
    },
    fitted(viewport) {
      const b = baseOf(viewport)
      return b.rotates ? normalize({longitude: -b.rotate[0], latitude: -b.rotate[1], zoom: 0}) : normalize({longitude: b.middle![0], latitude: b.middle![1], zoom: 0})
    },
  }
  return model
}
