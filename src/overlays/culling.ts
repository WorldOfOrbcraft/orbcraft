import type {GeoProjection} from 'd3-geo'
import {sphereView} from './caps'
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
 * - `'off'`: nothing is left out, and d3 is given everything (`reason` says why).
 */
export type CullingMode = 'frame' | 'caps' | 'plane' | 'off'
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
 * console, `docs/cull-dev-0156.md`.)
 */
export function cullingState(projection: GeoProjection, options: ViewGeometryOptions = {}): CullingState {
  if (typeof projection !== 'function') return off('not-a-projection')
  if (typeof (projection as unknown as {rotate?: unknown}).rotate !== 'function') {
    const view = options.view
    return view && view[2] > view[0] && view[3] > view[1] || clipExtentOf(projection) ? {mode: 'plane', reason: null} : off('unjudged')
  }
  const view = sphereView(projection)
  return view ? {mode: view.frame ? 'frame' : 'caps', reason: null} : off(offReason(projection))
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
  console.warn(`orbcraft: view culling is off for this projection (${reason}): ${MESSAGES[reason]}. d3 is given every point; the picture is the same. cullingState(projection) tells the state; see docs/cull-dev-0156.md in the package. Shown once per reason, in development builds only.`)
}
