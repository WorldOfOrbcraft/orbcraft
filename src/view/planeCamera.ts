import {geoIdentity, type GeoProjection} from 'd3-geo'
import {DEFAULT_ZOOM_LIMITS, type Camera, type Pixel, type Viewport, type ZoomLimits} from '../core/types'

// The camera of a plane frame (0.16.0, #85/#89/#96): a flat map, a galaxy, a city plan, drawn with the same camera,
// views and overlays as a map of a sphere. The camera's `longitude` and `latitude` are the frame's x (east) and y
// (north) of the point in the middle of the viewport, in the frame's own units; at zoom z the frame is
// 256 · 2^z pixels wide, as a map of the world is at zoom z under `createProjection` (`unitWidth` sets another width).
// Panning, zooming and fitting are exact: the plane maps x and y linearly, so no inverse is iterated.

/** A plane frame as the camera needs it: `WorldFrame.extent` ([west, south, east, north] in frame units). */
export interface PlaneCameraFrame {
  /**
   * [west, south, east, north] in frame units. 0.25.0: a plane without bounds (a sky, a galaxy drawn by scale) is
   * `[-Infinity, -Infinity, Infinity, Infinity]` with a `unitWidth` (`UNBOUNDED_PLANE`): the camera's point is never
   * clamped, and `{type: 'Sphere'}` is the clip rectangle. Any side may be infinite.
   */
  extent: readonly [number, number, number, number]
  /**
   * Frame units that are 256 pixels wide at zoom 0. Default: the width of the extent. (`unitWidth: 256` makes zoom z
   * 2^z pixels per unit.)
   */
  unitWidth?: number
}
/** 0.25.0: the extent of a plane without bounds; give the frame a `unitWidth` (`{extent: UNBOUNDED_PLANE, unitWidth: 256}`: zoom z is 2^z pixels a unit). */
export const UNBOUNDED_PLANE: readonly [number, number, number, number] = [-Infinity, -Infinity, Infinity, Infinity]
/** 0.25.0: how a plane camera's projection clips. */
export interface PlaneProjectionOptions {
  /**
   * CSS pixels the clip rectangle reaches beyond the viewport on every side (default 0): a region filled and stroked
   * with a pen wider than this is not outlined along the edge of the canvas, where the clip cuts it (traveller).
   */
  clipMargin?: number
  /**
   * 0.35.0: d3's precision in pixels. A map of a sphere (`mapCameras`) and a page's own projection (`projectionCameras`)
   * resample lines and rings to it; a plane frame draws no curve, so nothing is resampled and this is accepted so that
   * one options object serves any camera model, and ignored. See `MapCameraOptions` for the per-projection form.
   */
  precision?: number
}

/** Pixels per frame unit at a zoom. */
export function planePixelsPerUnit(frame: PlaneCameraFrame, zoom: number): number {
  const width = frame.unitWidth ?? frame.extent[2] - frame.extent[0]
  if (!(width > 0 && width < Infinity)) throw new RangeError('A plane frame needs an extent of some width (or unitWidth)')
  return 256 * 2 ** zoom / width
}
/** The camera within the limits: zoom clamped, the point in the middle kept on the frame's extent. */
export function normalizePlaneCamera(camera: Camera, frame: PlaneCameraFrame, limits: ZoomLimits = DEFAULT_ZOOM_LIMITS): Camera {
  const [w, s, e, n] = frame.extent
  return {longitude: Math.max(w, Math.min(e, camera.longitude)), latitude: Math.max(s, Math.min(n, camera.latitude)), zoom: Math.max(limits.min, Math.min(limits.max, camera.zoom))}
}
/**
 * A d3 projection of the frame under the camera: x east, y north, the camera's point in the middle of the viewport,
 * clipped to the viewport. As `planeFrameProjection`, `{type: 'Sphere'}` is the frame's extent, and `drawRegions`,
 * `drawPlaneRegions`, `featurePaths` and the culling of plane frames take it as a plane. Not normalized: pass a
 * camera of `normalizePlaneCamera` (the camera functions here return one).
 */
export function createPlaneProjection(frame: PlaneCameraFrame, camera: Camera, viewport: Viewport, options: PlaneProjectionOptions = {}): GeoProjection {
  const k = planePixelsPerUnit(frame, camera.zoom), m = options.clipMargin ?? 0
  const projection = geoIdentity().reflectY(true).scale(k)
    .translate([viewport.width / 2 - k * camera.longitude, viewport.height / 2 + k * camera.latitude])
    .clipExtent([[-m, -m], [viewport.width + m, viewport.height + m]]) as unknown as GeoProjection
  // An infinite side of the extent: the Sphere reaches a pixel beyond the clip rectangle there.
  const [w0, s0, e0, n0] = frame.extent, rx = (viewport.width / 2 + m + 1) / k, ry = (viewport.height / 2 + m + 1) / k
  const w = Math.max(w0, camera.longitude - rx), s = Math.max(s0, camera.latitude - ry), e = Math.min(e0, camera.longitude + rx), n = Math.min(n0, camera.latitude + ry)
  // As planeFrameProjection: the stream draws the Sphere as the extent.
  const stream = projection.stream
  projection.stream = sink => {
    const made = stream.call(projection, sink)
    made.sphere = () => {
      made.polygonStart(); made.lineStart()
      made.point(w, s); made.point(e, s); made.point(e, n); made.point(w, n)
      made.lineEnd(); made.polygonEnd()
    }
    return made
  }
  return projection
}
/** The frame point under a pixel ([x, y] in frame units; it may lie off the extent). */
export function invertPlanePoint(frame: PlaneCameraFrame, camera: Camera, viewport: Viewport, pixel: Pixel): [number, number] {
  const k = planePixelsPerUnit(frame, camera.zoom)
  return [camera.longitude + (pixel[0] - viewport.width / 2) / k, camera.latitude - (pixel[1] - viewport.height / 2) / k]
}
/** The camera after the map was dragged by dx, dy pixels (as `panCamera`). */
export function panPlaneCamera(camera: Camera, frame: PlaneCameraFrame, viewport: Viewport, dx: number, dy: number, limits: ZoomLimits = DEFAULT_ZOOM_LIMITS): Camera {
  const k = planePixelsPerUnit(frame, camera.zoom)
  return normalizePlaneCamera({...camera, longitude: camera.longitude - dx / k, latitude: camera.latitude + dy / k}, frame, limits)
}
/** The camera at another zoom that keeps the frame point under `anchor` where it is (as `zoomCamera`). */
export function zoomPlaneCamera(camera: Camera, frame: PlaneCameraFrame, viewport: Viewport, zoom: number, anchor: Pixel, limits: ZoomLimits = DEFAULT_ZOOM_LIMITS): Camera {
  const [x, y] = invertPlanePoint(frame, camera, viewport, anchor)
  const z = Math.max(limits.min, Math.min(limits.max, zoom)), k = planePixelsPerUnit(frame, z)
  return normalizePlaneCamera({longitude: x - (anchor[0] - viewport.width / 2) / k, latitude: y + (anchor[1] - viewport.height / 2) / k, zoom: z}, frame, limits)
}
/**
 * The camera that shows the rectangle `bounds` ([west, south, east, north] in frame units) as large as the viewport
 * allows, `margin` pixels clear of every edge, centred (as `fitCamera` for a map of a sphere). A rectangle without
 * width and height (a point) gets the largest zoom of `limits`. The zoom is clamped to `limits` (default
 * DEFAULT_ZOOM_LIMITS) and the centre kept on the extent.
 */
export function fitPlaneCamera(frame: PlaneCameraFrame, bounds: readonly [number, number, number, number], viewport: Viewport, margin = 0, limits: ZoomLimits = DEFAULT_ZOOM_LIMITS): Camera {
  const [w, s, e, n] = bounds, room = [viewport.width - 2 * margin, viewport.height - 2 * margin]
  if (!(room[0] > 0 && room[1] > 0)) throw new RangeError('The margin leaves no room in the viewport')
  const fit = Math.min(room[0] / Math.abs(e - w), room[1] / Math.abs(n - s))
  const zoom = Number.isFinite(fit) ? Math.log2(fit / planePixelsPerUnit(frame, 0)) : limits.max
  return normalizePlaneCamera({longitude: (w + e) / 2, latitude: (s + n) / 2, zoom}, frame, limits)
}
/** The zoom at which the frame's whole extent fits the viewport, `margin` pixels clear of every edge (as `fitZoom`); not clamped. */
export function fitPlaneZoom(frame: PlaneCameraFrame, viewport: Viewport, margin = 0): number {
  const [w, s, e, n] = frame.extent, room = [viewport.width - 2 * margin, viewport.height - 2 * margin]
  if (!(room[0] > 0 && room[1] > 0)) throw new RangeError('The margin leaves no room in the viewport')
  return Math.log2(Math.min(room[0] / (e - w), room[1] / (n - s)) / planePixelsPerUnit(frame, 0))
}

/** How a camera moves on a map: what `mountMapView` takes as `MapViewState.cameras` to move over a plane frame. */
export interface CameraModel {
  project(camera: Camera, viewport: Viewport): GeoProjection
  normalize(camera: Camera, limits?: ZoomLimits): Camera
  pan(camera: Camera, viewport: Viewport, dx: number, dy: number, limits?: ZoomLimits): Camera
  zoom(camera: Camera, viewport: Viewport, zoom: number, anchor: Pixel, limits?: ZoomLimits): Camera
  /**
   * The camera that shows a rectangle ([west, south, east, north]: degrees on a map of a sphere, frame units on a
   * plane) `margin` pixels clear of the edges (0.17.0): `fitCamera` / `fitPlaneCamera`. Optional for models of one's own.
   * 0.19.0: `bearing` is the bearing the view will have; a model that turns (`rotatingCameras`) fits the rectangle as
   * it is turned on the screen and returns that bearing, others leave it unread.
   */
  fit?(bounds: readonly [number, number, number, number], viewport: Viewport, margin?: number, limits?: ZoomLimits, bearing?: number): Camera
  /**
   * The camera a transition shows at `t` (0…1, already eased) between two cameras (0.17.0). Optional: without it a
   * controller interpolates linearly, longitude by the shorter way round when `wraps` is true.
   */
  interpolate?(from: Camera, to: Camera, t: number): Camera
  /** True when the longitude wraps at ±180° (a map of a sphere); false or absent on a plane. */
  wraps?: boolean
}
/** The camera model of a plane frame, for `mountMapView` (`MapViewState.cameras`). 0.25.0: `options.clipMargin`. */
export function planeCameras(frame: PlaneCameraFrame, options?: PlaneProjectionOptions): CameraModel {
  return {
    project: (camera, viewport) => createPlaneProjection(frame, camera, viewport, options),
    normalize: (camera, limits) => normalizePlaneCamera(camera, frame, limits),
    pan: (camera, viewport, dx, dy, limits) => panPlaneCamera(camera, frame, viewport, dx, dy, limits),
    zoom: (camera, viewport, zoom, anchor, limits) => zoomPlaneCamera(camera, frame, viewport, zoom, anchor, limits),
    fit: (bounds, viewport, margin, limits) => fitPlaneCamera(frame, bounds, viewport, margin, limits),
  }
}

/** A scale bar of a plane frame: a round length and its length on screen. */
export interface PlaneScaleBar {
  /** The round length (1, 2 or 5 times a power of ten) in `unit`. */
  length: number
  /** 'metre' when the length is in metres (`metresPerUnit` given), else 'frame' (the frame's own units). */
  unit: 'metre' | 'frame'
  /** Its length in pixels. */
  pixels: number
  /** Frame units per pixel. */
  unitsPerPixel: number
  /** Metres per pixel, when `metresPerUnit` is given; else null. */
  metresPerPixel: number | null
}
/**
 * A scale bar for a plane frame at a zoom: the same everywhere on the map, for a plane frame maps lengths alike in
 * every place and direction. With `metresPerUnit` (the ground length of one frame unit, as the frame's `unit` says)
 * the length is a round number of metres; without it, a round number of frame units (light years, leagues, the
 * sheet's own units: the frame's `unit` names them). The bar is the longest round length no longer than `maxPixels`
 * (default 120), as `scaleBar` of `/guides` does for a map of a sphere.
 */
export function planeScaleBar(frame: PlaneCameraFrame, zoom: number, options: {metresPerUnit?: number; maxPixels?: number} = {}): PlaneScaleBar {
  const per = options.metresPerUnit
  if (per !== undefined && !(per > 0)) throw new RangeError('metresPerUnit must be a positive number')
  const unitsPerPixel = 1 / planePixelsPerUnit(frame, zoom), step = per ? unitsPerPixel * per : unitsPerPixel
  const most = (options.maxPixels ?? 120) * step, power = 10 ** Math.floor(Math.log10(most))
  const length = [5, 2, 1].map(m => m * power).find(m => m <= most) ?? power
  return {length, unit: per ? 'metre' : 'frame', pixels: length / step, unitsPerPixel, metresPerPixel: per ? step : null}
}
