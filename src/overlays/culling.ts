import type {GeoProjection} from 'd3-geo'
import {sphereView, type SphereView} from './caps'
import {clipExtentOf} from './plane'
import type {ViewGeometryOptions} from './planeGeometry'

/**
 * How `viewGeometry` and `drawRegions` judge a view of a projection (`cullingState`):
 *
 * - `'frame'`: a map of a sphere whose formula is registered (`registerProjectionFrame`, or a definition that carries
 *   its frame), judged by its clip circle, what its clip rectangle shows and the formula;
 * - `'caps'`: a map of a sphere judged by its clip circle and by what its clip rectangle shows, carried back to the
 *   sphere, without a formula;
 * - `'plane'`: a projection without `rotate`, judged as a plane by its clip rectangle or by `view` (the projection has
 *   to map the box of each geometry like a plane, which is found out on the first geometry; one that does not leaves
 *   everything to d3);
 * - `'canvas'`: a map of a sphere that tells nothing by itself (no clip rectangle, no clip circle: Equal Earth or
 *   Mollweide drawn whole), judged by the canvas it is drawn on (`options.canvas`), as `drawRegions`,
 *   `warmRegionPaths({view})` and `createRegionPainter` judge it since 0.15.8 (#68). `viewGeometry` takes no canvas:
 *   for it such a map is `'off'`;
 * - `'off'`: nothing is left out, and d3 is given everything (`reason` says why).
 */
export type CullingMode = 'frame' | 'caps' | 'plane' | 'canvas' | 'off'
/**
 * Why a view is not culled (`CullingState.reason`):
 *
 * - `'own-stream'`: `projection.stream(sink)` gives a new stream each time for the same sink. d3 keeps the stream it made
 *   for a sink; a map that makes one of its own each time (d3-geo-projection's polyhedral, interrupted and Gilbert maps,
 *   Armadillo, Berghaus, Gingery, HEALPix) clips its own way. A host that wraps `projection.stream` without keeping one
 *   wrapped stream per sink looks the same (`docs/cull-dev-0156.md`);
 * - `'rotation'`: `rotate()` is not three finite angles;
 * - `'clip'`: `clipAngle()` is not 0 or an angle up to 180 (d3 reports NaN for clipping set with `preclip`);
 * - `'circle'`: the projection clips to another circle than `rotate()` and `clipAngle()` say, or draws a point elsewhere
 *   than it projects it (Hammer retroazimuthal, Gilbert turned, a wrapped stream that moves points);
 * - `'unjudged'`: no clip circle, and nothing can be told of the clip rectangle: there is none, or the map's formula is
 *   not registered and it draws with `precision(0)` or a coarse precision, or it does not carry its border back
 *   (`invert`); for a plane, neither a clip rectangle nor `view`;
 * - `'not-a-projection'`: not a function.
 */
export type CullingReason = 'own-stream' | 'rotation' | 'clip' | 'circle' | 'unjudged' | 'not-a-projection'
/** What `cullingState` reads besides the projection: `viewGeometry`'s options, and the canvas of a region draw. */
export interface CullingStateOptions extends ViewGeometryOptions {
  /**
   * The canvas a region draw is made on, as x0, y0, x1, y1 in the projection's output (for a canvas drawn on at its own
   * size, `[0, 0, width, height]`): a map of a sphere without a clip rectangle or a clipping of its own that tells
   * nothing by itself is then `'canvas'` when its view of that rectangle tells something, as `drawRegions` finds it.
   */
  canvas?: readonly [number, number, number, number]
}
export interface CullingState {
  mode: CullingMode
  /** Why nothing is left out, for `'off'`; null otherwise. */
  reason: CullingReason | null
}

/**
 * How a view of the projection, as it stands, is culled by `viewGeometry(projection, options)` and `drawRegions`: by a
 * registered formula, by caps, as a plane or not at all, and why not. It reads the projection as `viewGeometry` does and
 * keeps nothing; call it again when the projection has changed. Meant for development and tests: a page that culls
 * nothing draws the same, only slower, and says so nowhere else. (A build for development also warns once in the
 * console, `docs/cull-dev-0156.md`.) Without `options.canvas` it tells what `viewGeometry` does; with it, what a region
 * draw on that canvas does (`'canvas'`, docs/view-labels-0158.md).
 */
export function cullingState(projection: GeoProjection, options: CullingStateOptions = {}): CullingState {
  if (typeof projection !== 'function') return off('not-a-projection')
  if (typeof (projection as unknown as {rotate?: unknown}).rotate !== 'function') {
    const view = options.view
    return view && view[2] > view[0] && view[3] > view[1] || clipExtentOf(projection) ? {mode: 'plane', reason: null} : off('unjudged')
  }
  const view = sphereView(projection)
  if (view) return {mode: view.frame ? 'frame' : 'caps', reason: null}
  return options.canvas && canvasView(projection, options.canvas) ? {mode: 'canvas', reason: null} : off(offReason(projection))
}

/**
 * What can be seen of the sphere on a canvas, `rect` (x0, y0, x1, y1 in the projection's output),
 * under a projection of a sphere that has no clip rectangle of its own: the view `sphereView`
 * makes of the projection with `rect` for its clip rectangle, as d3 would clip to it (#68). Null
 * when the projection has a clip rectangle or a clipping of its own (`postclip`), when it cannot
 * be given one and have it taken back, or when nothing can be told of that view. The projection
 * is given the rectangle only while its view is made: then its own clipping is put back as it was.
 */
export function canvasView(projection: GeoProjection, rect: readonly number[]): SphereView | null {
  const settings = projection as unknown as {clipExtent?: (extent?: [[number, number], [number, number]] | null) => unknown; postclip?: (clip?: unknown) => unknown}
  if (typeof settings.clipExtent !== 'function' || typeof settings.postclip !== 'function' || settings.clipExtent() != null) return null
  if (!(rect[2] > rect[0] && rect[3] > rect[1] && rect[0] - rect[0] === 0 && rect[1] - rect[1] === 0 && rect[2] - rect[2] === 0 && rect[3] - rect[3] === 0)) return null
  const before = settings.postclip()
  // Without clipping, d3 hands a stream on as it is; a clipping of its own is not looked into.
  const probe = {}
  if (typeof before !== 'function' || (before as (stream: unknown) => unknown)(probe) !== probe) return null
  try {
    settings.clipExtent([[rect[0], rect[1]], [rect[2], rect[3]]])
    return sphereView(projection)
  } catch {
    return null
  } finally {
    settings.postclip(before)
  }
}

function off(reason: CullingReason): CullingState {
  return {mode: 'off', reason}
}

/** Why `sphereView` told nothing of a projection with `rotate`: the checks it makes, in its order. */
function offReason(projection: GeoProjection): CullingReason {
  const settings = projection as unknown as {rotate: () => number[]; clipAngle?: () => number | null}
  const none = () => {}, sink = {point: none, lineStart: none, lineEnd: none, polygonStart: none, polygonEnd: none, sphere: none}
  if (typeof projection.stream === 'function' && projection.stream(sink) !== projection.stream(sink)) return 'own-stream'
  const rotate = settings.rotate.call(projection)
  if (!rotate || !Number.isFinite(rotate[0]) || !Number.isFinite(rotate[1]) || !Number.isFinite(rotate[2] ?? 0)) return 'rotation'
  const angle = typeof settings.clipAngle === 'function' ? settings.clipAngle.call(projection) ?? 0 : NaN
  if (!(angle >= 0 && angle <= 180)) return 'clip'
  // With a circle, `sphereView` gives up only when the circle does not hold.
  return angle > 0 && angle < 180 ? 'circle' : 'unjudged'
}

const MESSAGES: Record<CullingReason, string> = {
  'own-stream': 'projection.stream(sink) gives a new stream for the same sink, which is how maps that clip their own way (polyhedral, interrupted, Gilbert) behave. If you wrap projection.stream (to count points, say), keep one wrapped stream per sink in a WeakMap and the view is culled again',
  rotation: 'rotate() is not three finite angles',
  clip: 'clipAngle() is not 0 or an angle up to 180: clipping set with preclip() is not read',
  circle: 'the projection clips to another circle than rotate() and clipAngle() say, or its stream draws a point elsewhere than projection(point) puts it',
  unjudged: 'it has no clip circle, and its clip rectangle cannot be judged: no clipExtent, or a map whose formula is not registered drawn with precision(0) or a coarse precision',
  'not-a-projection': 'it is not a function',
}
/** The reasons warned of so far (internal: tests clear it). */
export const culledWarnings = new Set<CullingReason>()

/**
 * Warns once per reason, in the console, that a view of a sphere is not culled. Called only behind a test of
 * `process.env.NODE_ENV` that a bundler folds away for production, so a production build carries none of this.
 */
export function warnUnculled(projection: GeoProjection): void {
  const reason = offReason(projection)
  if (culledWarnings.has(reason)) return
  culledWarnings.add(reason)
  console.warn(`orbcraft: view culling is off for this projection (${reason}): ${MESSAGES[reason]}. d3 is given every point; the picture is the same. cullingState(projection, {canvas}) tells the state; see docs/cull-dev-0156.md in the package. Shown once per reason, in development builds only.`)
}
