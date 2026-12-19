import type {GeoProjection} from 'd3-geo'
import {createProjection, normalizeCamera, panCamera, zoomCamera} from '../core/projection'
import type {Camera, Pixel, ProjectionId, Viewport, ZoomLimits} from '../core/types'
import {fitCamera} from './fit'
import type {CameraModel, PlaneProjectionOptions} from './planeCamera'
import {checkPrecision} from '../core/precision'
import {RAD, shorterTurn, wrapLongitude} from '../core/angles'

/** A projection's clip rectangle widened by `margin` pixels on every side (0.25.0, `clipMargin`). */
function widenClip(projection: GeoProjection, margin: number): GeoProjection {
  const box = projection.clipExtent()
  if (box) projection.clipExtent([[box[0][0] - margin, box[0][1] - margin], [box[1][0] + margin, box[1][1] + margin]])
  return projection
}

/** 0.35.0: how a map of a sphere's camera model makes its projections: the clip margin of a plane frame's, and d3's precision. */
export interface MapCameraOptions extends Omit<PlaneProjectionOptions, 'precision'> {
  /**
   * d3's precision in pixels (how finely lines and rings are resampled; `createProjection` makes 0.5), set on every
   * projection the model makes, also on those of `rotatingCameras(mapCameras(kind, {precision}))` and of the view
   * `mountCameraView` draws. A number, or a function of the projection's id for an options object shared by several
   * maps (homo: 0.3 for the orthographic map, whose clip circle shows the facets, 0.7 for the others). Absent, or a
   * function that gives undefined: the projection keeps the precision `createProjection` gave it. 0 stops the resampling.
   * It is not part of what makes a projection a built-in view (`builtInViewCamera`), so a raster painter given the
   * projection still takes the row-wise inverse.
   */
  precision?: number | ((kind: ProjectionId) => number | undefined)
}

/**
 * The camera model of a map of a sphere under a registered projection (0.17.0, #107): the same interface as
 * `planeCameras(frame)` has for a plane frame, so one controller, one set of gestures and `mountMapView`
 * (`MapViewState.cameras`) drive either. Panning keeps the point under the pointer under it (`panCamera`), zooming
 * keeps the anchored point (`zoomCamera`), and `fit` is `fitCamera`. The longitude wraps. 0.25.0: `options.clipMargin`
 * widens the clip rectangle by that many pixels on every side, as for `planeCameras`. 0.35.0: `options.precision` sets
 * d3's precision of the projections (homo, evo-neon and solar-clean each wrapped `project` to do it).
 */
export function mapCameras(kind: ProjectionId, options: MapCameraOptions = {}): CameraModel {
  const m = options.clipMargin ?? 0
  const precision = typeof options.precision === 'function' ? options.precision(kind) : options.precision
  if (precision !== undefined) checkPrecision(precision)
  // An unwidened projection is recorded as built in by createProjection itself (0.31; 0.30 recorded it here), so that
  // a raster painter given only the projection takes the row-wise inverse; a widened clip makes it unknown again. The
  // precision is not compared by builtInViewCamera, so setting it keeps the record.
  const make = m ? (camera: Camera, viewport: Viewport) => widenClip(createProjection(kind, camera, viewport), m) : (camera: Camera, viewport: Viewport) => createProjection(kind, camera, viewport)
  return {
    wraps: true,
    project: precision === undefined ? make : (camera, viewport) => make(camera, viewport).precision(precision),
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
 * `normalize` keeps a bearing between −180 and 180. `fit` shows the rectangle north up when no bearing is asked for
 * (it then returns no bearing); 0.19.0: with a bearing (`controller.fit` passes the camera's) it fits the rectangle
 * as it shows turned, and returns the bearing.
 *
 * The view culling knows a turned map as any other it does not know by its formula (it compares the formula at ten
 * points, and a turned map does not pass): by what its clip rectangle shows. When the view is turned the clip rectangle
 * is the whole viewport (a model's tighter one, round the world of a projection, would be turned with the map).
 */
export function rotatingCameras(model: CameraModel): CameraModel {
  const keep = (camera: Camera, bearing: number | undefined): Camera => bearing === undefined ? camera : {...camera, bearing: wrapLongitude(bearing)}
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
  const fit = model.fit
  if (fit) turned.fit = (bounds, viewport, margin = 0, limits, bearing) => {
    const plain = fit(bounds, viewport, margin, limits)
    // North up (or no bearing asked for): the model's fit, as before 0.19.0.
    if (!bearing) return bearing === undefined ? plain : {...plain, bearing: 0}
    return keep(fitTurned(model, plain, bounds, viewport, margin, limits, bearing * RAD), bearing)
  }
  const between = model.interpolate
  if (between) turned.interpolate = (from, to, t) => {
    const camera = between(from, to, t)
    if (from.bearing === undefined && to.bearing === undefined) return camera
    const b0 = from.bearing ?? 0
    return {...camera, bearing: b0 + shorterTurn(b0, to.bearing ?? 0) * t}
  }
  return turned
}

/**
 * The camera that shows `bounds` turned by `angle` (radians, the bearing) as large as it fits: the rectangle's edges
 * are put on screen by the model north up (sampled, so a map of a sphere gives the curved outline its projection
 * draws), turned about the middle of the view as the turned map shows them, and the camera is moved to the middle of
 * their box and zoomed by how much that box fits (a zoom of one level doubles every length on screen, on a plane and
 * on any map of `createProjection`). Exact on a plane in one pass; on a map of a sphere the move changes the outline's
 * shape a little, so a second pass measures again (the outline is then within a fraction of a pixel of the margin).
 */
/** @internal The fit of a model that turns (`rotatingCameras`), and of `projectionCameras` (angle 0). */
export function fitTurned(model: CameraModel, plain: Camera, bounds: readonly [number, number, number, number], viewport: Viewport, margin: number, limits: ZoomLimits | undefined, angle: number): Camera {
  const [w, s, e0, n] = bounds, e = model.wraps && e0 < w ? e0 + 360 : e0
  const cx = viewport.width / 2, cy = viewport.height / 2, c = Math.cos(angle), sn = Math.sin(angle)
  const STEPS = 16
  let camera = plain
  for (let pass = 0; pass < (model.wraps ? 2 : 1); pass++) {
    const projection = model.project(camera, viewport)
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let i = 0; i < 4 * STEPS; i++) {
      const side = i / STEPS | 0, t = (i % STEPS) / STEPS
      const lon = side === 0 ? w + (e - w) * t : side === 1 ? e : side === 2 ? e - (e - w) * t : w
      const lat = side === 0 ? s : side === 1 ? s + (n - s) * t : side === 2 ? n : n - (n - s) * t
      const p = projection([lon, lat])
      if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue
      // Where the turned map shows it (the inverse of rotatingCameras' turning back).
      const dx = p[0] - cx, dy = p[1] - cy, x = cx + dx * c + dy * sn, y = cy - dx * sn + dy * c
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
    if (!(x1 >= x0 && y1 >= y0)) return camera
    // The middle of the turned box, on the unturned view: pan it to the middle.
    const mx = (x0 + x1) / 2 - cx, my = (y0 + y1) / 2 - cy
    camera = model.pan(camera, viewport, -(mx * c - my * sn), -(mx * sn + my * c), limits)
    const width = x1 - x0, height = y1 - y0
    const scale = Math.min(width > 0 ? (viewport.width - 2 * margin) / width : Infinity, height > 0 ? (viewport.height - 2 * margin) / height : Infinity)
    if (Number.isFinite(scale) && scale > 0) camera = model.zoom(camera, viewport, camera.zoom + Math.log2(scale), [cx, cy], limits)
  }
  return camera
}

/**
 * The camera model `mountMapView` drives (0.23.0): `state.cameras`, else `mapCameras(state.projection)`, with
 * `state.zoomLimits`, all read from the state at every call, so a page may switch projection, limits or model between
 * events as it always could. (The limits a controller passes are not used: the state's are.) 0.26.0: moved here (a
 * page's `mountCameraView` takes it as its `model`, arda), and `fit` and `interpolate` are the current model's.
 */
export function stateCameras(getState: () => {projection: ProjectionId; zoomLimits?: ZoomLimits; cameras?: CameraModel}): CameraModel {
  let kind: ProjectionId | undefined, sphere: CameraModel | undefined, limits: ZoomLimits | undefined
  // Reads the state once per call: the model it names, and its limits (left in `limits`).
  const current = (): CameraModel => {
    const state = getState()
    limits = state.zoomLimits
    if (state.cameras) return state.cameras
    if (state.projection !== kind || !sphere) {kind = state.projection; sphere = mapCameras(kind)}
    return sphere
  }
  return {
    get wraps() {return current().wraps},
    get fit(): CameraModel['fit'] {
      const model = current()
      return model.fit && ((bounds, viewport, margin, _, bearing) => model.fit!(bounds, viewport, margin, limits, bearing))
    },
    get interpolate() {return current().interpolate},
    project: (camera, viewport) => current().project(camera, viewport),
    normalize: camera => current().normalize(camera, limits),
    pan: (camera, viewport, dx, dy) => current().pan(camera, viewport, dx, dy, limits),
    zoom: (camera, viewport, zoom, anchor) => current().zoom(camera, viewport, zoom, anchor, limits),
  }
}
