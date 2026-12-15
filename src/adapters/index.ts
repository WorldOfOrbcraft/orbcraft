import type {Camera} from '../core/types'
/**
 * Both existing applications store camera.center as latitude, longitude. 0.27.0 (homo, evo-neon): `bearing`, the turn of
 * a map in degrees clockwise from north (absent or 0: north up), is carried both ways.
 */
export interface LegacyMapView {center: [latitude: number, longitude: number]; zoom: number; bearing?: number}
/** What `toLegacyView` can be asked for. */
export interface LegacyViewOptions {
  /**
   * True to name `bearing` in the view even when the map is north up (as `undefined`), so that a view merged into a
   * store's state (`{...state, ...toLegacyView(camera, {clearBearing: true})}`) clears an old turn. Default false: a view
   * with no turn has no `bearing` key.
   */
  clearBearing?: boolean
}
export function fromLegacyView(view: LegacyMapView): Camera {
  const camera: Camera = {longitude: view.center[1], latitude: view.center[0], zoom: view.zoom}
  if (view.bearing) camera.bearing = view.bearing
  return camera
}
export function toLegacyView(camera: Camera, options: LegacyViewOptions = {}): LegacyMapView {
  const view: LegacyMapView = {center: [camera.latitude, camera.longitude], zoom: camera.zoom}
  if (camera.bearing) view.bearing = camera.bearing
  else if (options.clearBearing) view.bearing = undefined
  return view
}
/**
 * A legacy view moved by a function of cameras (`normalizeCamera`, `panCamera`, `zoomCamera`, ...), most of which return a
 * camera with no `bearing`: the view's turn is kept unless the function gives one.
 */
export function updateLegacyView(view: LegacyMapView, update: (camera: Camera) => Camera, options?: LegacyViewOptions): LegacyMapView {
  const camera = update(fromLegacyView(view))
  return toLegacyView(camera.bearing === undefined && view.bearing ? {...camera, bearing: view.bearing} : camera, options)
}
export * from './thematic'
