import type {GeoProjection, GeoStream} from 'd3-geo'
import {RAD} from '../core/angles'
import {DEFAULT_ZOOM_LIMITS, type Camera, type Viewport} from '../core/types'
import {createPlaneProjection, normalizePlaneCamera, planePixelsPerUnit, type CameraModel, type PlaneCameraFrame, type PlaneProjectionOptions} from './planeCamera'

// Oblique and isometric views of a plane frame (0.25.0, docs/view-0250.md; lands-between): the flat sheet seen from
// above at a slant, as a parallel (axonometric) projection, turned and foreshortened. It is the minimal honest form:
// the sheet stays flat (no relief, no perspective), and lengths on screen depend on direction, so a scale bar of
// `planeScaleBar` holds only when looking straight down.

/** How a plane frame is shown: turned, then seen at a slant. */
export interface PlanePresentation {
  /** Degrees the sheet is turned clockwise on the screen (0: the frame's +y points up). Default 0. */
  azimuth?: number
  /**
   * Degrees the line of sight rises above the sheet: 90 (default) looks straight down; less shortens the up-down
   * direction of the screen by sin(elevation).
   */
  elevation?: number
}
/**
 * Named presentations: the plan (straight down), an oblique view at 45°, the isometric view (turned 45°, seen at
 * atan(1/√2) ≈ 35.26°, so both axes of the frame show at 30° to the horizontal and alike foreshortened) and the 2:1
 * dimetric view of pixel art (turned 45°, seen at 30°).
 */
export const planePresentations = {
  plan: {azimuth: 0, elevation: 90},
  oblique: {azimuth: 0, elevation: 45},
  isometric: {azimuth: 45, elevation: 35.264389682754654},
  dimetric: {azimuth: 45, elevation: 30},
} as const satisfies Record<string, PlanePresentation>

/** The linear map of a presentation on frame units (y north), and its inverse: [a, b, c, d] for x' = a x + b y, y' = c x + d y. */
function presentationMatrix(presentation: PlanePresentation) {
  const turn = (presentation.azimuth ?? 0) * RAD, f = Math.sin(Math.max(1e-3, Math.min(90, presentation.elevation ?? 90)) * RAD)
  const cos = Math.cos(turn), sin = Math.sin(turn)
  // Turned clockwise on the screen (y up), then the up-down direction shortened by f.
  const a = cos, b = sin, c = -sin * f, d = cos * f, det = a * d - b * c
  return {forward: [a, b, c, d], inverse: [d / det, -b / det, -c / det, a / det]}
}

/**
 * The projection of a presented plane frame under a camera: as `createPlaneProjection`, with the sheet turned and
 * foreshortened about the camera's point, which stays in the middle of the viewport. The plane painters (`drawRegions`,
 * `createRegionPainter`, `featurePaths`, picking) read it as the affine map it is; `{type: 'Sphere'}` is the frame's
 * extent, presented.
 */
export function createPresentedPlaneProjection(frame: PlaneCameraFrame, presentation: PlanePresentation, camera: Camera, viewport: Viewport, options: PlaneProjectionOptions = {}): GeoProjection {
  const base = createPlaneProjection(frame, camera, viewport, options), {forward: [a, b, c, d], inverse: [ia, ib, ic, id]} = presentationMatrix(presentation)
  const cx = camera.longitude, cy = camera.latitude
  const toBase = (x: number, y: number): [number, number] => {const dx = x - cx, dy = y - cy; return [cx + a * dx + b * dy, cy + c * dx + d * dy]}
  const fromBase = (x: number, y: number): [number, number] => {const dx = x - cx, dy = y - cy; return [cx + ia * dx + ib * dy, cy + ic * dx + id * dy]}
  const projection = ((point: [number, number]) => base(toBase(point[0], point[1]))) as unknown as GeoProjection
  projection.invert = (pixel: [number, number]) => {const q = base.invert!(pixel); return q && fromBase(q[0], q[1])}
  const corners = (): [number, number][] => {
    const [w, s, e, n] = frame.extent
    if ([w, s, e, n].every(Number.isFinite)) return [[w, s], [e, s], [e, n], [w, n]]
    // A plane without bounds: a pixel beyond the clip rectangle, taken back to the frame.
    const [[x0, y0], [x1, y1]] = base.clipExtent()!
    return ([[x0 - 1, y1 + 1], [x1 + 1, y1 + 1], [x1 + 1, y0 - 1], [x0 - 1, y0 - 1]] as [number, number][]).map(pixel => projection.invert!(pixel)!)
  }
  projection.stream = (sink: GeoStream) => {
    const inner = base.stream(sink)
    const made: GeoStream = {
      point(x: number, y: number) {const q = toBase(x, y); inner.point(q[0], q[1])},
      lineStart: () => inner.lineStart(), lineEnd: () => inner.lineEnd(),
      polygonStart: () => inner.polygonStart(), polygonEnd: () => inner.polygonEnd(),
      sphere() {
        inner.polygonStart(); inner.lineStart()
        for (const [x, y] of corners()) made.point(x, y)
        inner.lineEnd(); inner.polygonEnd()
      },
    }
    return made
  }
  // What the painters and the culling read of a plane projection: its clip rectangle and clipping, scale and translate.
  for (const key of ['clipExtent', 'postclip', 'scale', 'translate'] as const) {
    const method = (base as unknown as Record<string, (...args: unknown[]) => unknown>)[key]
    ;(projection as unknown as Record<string, unknown>)[key] = (...args: unknown[]) => {const out = method.apply(base, args); return out === base ? projection : out}
  }
  return projection
}

/**
 * The camera model of a plane frame shown at a slant (`PlanePresentation`, or one of `planePresentations`): the
 * camera's point and zoom are those of `planeCameras(frame)` (the point in the middle, 256 · 2^zoom pixels to the
 * frame's width before foreshortening); a drag moves the sheet under the pointer and a zoom keeps the point under the
 * anchor, both exact; `fit` shows a rectangle of the frame as it is presented. With `{elevation: 90, azimuth: 0}`
 * every projection maps as `planeCameras(frame)`'s.
 */
export function presentedPlaneCameras(frame: PlaneCameraFrame, presentation: PlanePresentation, options?: PlaneProjectionOptions): CameraModel {
  const {forward: [a, b, c, d], inverse: [ia, ib, ic, id]} = presentationMatrix(presentation)
  const back = (x: number, y: number): [number, number] => [ia * x + ib * y, ic * x + id * y]
  return {
    project: (camera, viewport) => createPresentedPlaneProjection(frame, presentation, camera, viewport, options),
    normalize: (camera, limits) => normalizePlaneCamera(camera, frame, limits),
    pan(camera, viewport, dx, dy, limits) {
      const k = planePixelsPerUnit(frame, camera.zoom), [x, y] = back(-dx / k, dy / k)
      return normalizePlaneCamera({...camera, longitude: camera.longitude + x, latitude: camera.latitude + y}, frame, limits)
    },
    zoom(camera, viewport, zoom, anchor, limits = DEFAULT_ZOOM_LIMITS) {
      const k = planePixelsPerUnit(frame, camera.zoom), z = Math.max(limits.min, Math.min(limits.max, zoom)), k1 = planePixelsPerUnit(frame, z)
      const ox = anchor[0] - viewport.width / 2, oy = -(anchor[1] - viewport.height / 2)
      // The point under the anchor, then the middle that keeps it there at the new zoom.
      const [px, py] = back(ox / k, oy / k), [qx, qy] = back(ox / k1, oy / k1)
      return normalizePlaneCamera({longitude: camera.longitude + px - qx, latitude: camera.latitude + py - qy, zoom: z}, frame, limits)
    },
    fit(bounds, viewport, margin = 0, limits = DEFAULT_ZOOM_LIMITS) {
      const [w, s, e, n] = bounds, mx = (w + e) / 2, my = (s + n) / 2
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (const [x, y] of [[w, s], [e, s], [e, n], [w, n]]) {
        const u = a * (x - mx) + b * (y - my), v = c * (x - mx) + d * (y - my)
        x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v)
      }
      const room = [viewport.width - 2 * margin, viewport.height - 2 * margin]
      if (!(room[0] > 0 && room[1] > 0)) throw new RangeError('The margin leaves no room in the viewport')
      const fit = Math.min(room[0] / (x1 - x0), room[1] / (y1 - y0))
      const zoom = Number.isFinite(fit) ? Math.log2(fit / planePixelsPerUnit(frame, 0)) : limits.max
      const [ox, oy] = back((x0 + x1) / 2, (y0 + y1) / 2)
      return normalizePlaneCamera({longitude: mx + ox, latitude: my + oy, zoom}, frame, limits)
    },
  }
}
