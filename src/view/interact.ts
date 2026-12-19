import type {GeoProjection} from 'd3-geo'
import type {Camera, Pixel, ZoomLimits} from '../core/types'
import {createCameraController, type CameraController, type CameraControllerOptions} from './controller'
import type {CameraUrl} from './cameraQuery'
import {attachGestures, defaultGestures, isTapPick, tapPick, type Gesture, type PickGestureOptions} from './gestures'
import {nodeEnvWritten} from '../overlays/nodeEnv'
import type {CameraModel} from './planeCamera'
import {setPrecision} from '../core/precision'
import {mountViewport, type ViewportFrame} from './viewport'

// `./view/interact` (0.17.0, #107 with #85/#89/#96): one camera controller and pluggable gestures for maps of a sphere
// and plane frames, and `mountCameraView`, which puts them together with a viewport. 0.23.0: `mountMapView` of `./view`
// is a thin wrapper of `mountCameraView` (one implementation of map gestures; docs/interact-0230.md).

export * from './controller'
export * from './gestures'
export * from './cameraQuery'
export {stateGestures, type StateGestureState} from './stateGestures'
export {zoomLevels, type ZoomLevels, type ZoomLevelsOptions, type LevelTracker, type LevelHoldOptions} from './zoomLevels'
export {mapCameras, rotatingCameras, stateCameras, type MapCameraOptions} from './mapCameras'
export {planeCameras, type CameraModel, type PlaneCameraFrame, type PlaneProjectionOptions} from './planeCamera'
export {projectionCameras, polarCameras, polarProjection, type ProjectionCamerasOptions, type ProjectionCameraModel, type PolarCamerasOptions} from './projectionCameras'
export {presentedPlaneCameras, createPresentedPlaneProjection, planePresentations, type PlanePresentation} from './planePresentation'

export interface CameraViewFrame extends ViewportFrame {
  camera: Camera
  projection: GeoProjection
  /** A gesture is held or the camera is moving: a frame may be drawn cheaper. */
  interacting: boolean
  /** performance.now() of the input event that led to this frame, if one did (for measuring latency). */
  inputTime?: number
}

export interface CameraViewOptions {
  model: CameraModel
  camera: Camera
  limits?: ZoomLimits
  render(frame: CameraViewFrame): void
  /** The element that takes the events. Default: the host. 0.26.0: an `<svg>` too. */
  input?: Element
  /**
   * Default `defaultGestures()`; [] for none. 0.19.0 (#117): when `onPick` or `onHover` is given, a `tapPick` for them
   * is added after these gestures, whether the list is given or not (it used to be added to the default list only, so
   * a page that listed its gestures and passed `onPick` got no picking). A page that puts its own `tapPick` in the list
   * passes neither `onPick` nor `onHover` (in development a warning says so when both are there).
   */
  gestures?: readonly Gesture[]
  /** 0.26.0: the camera the Home key goes to, read at each press (the default gestures' `keyboardNav({home})`); not read when `gestures` is given. */
  home?(): Camera
  /** 0.19.0: options of the `tapPick` added for `onPick` / `onHover` (its travel limit; 0.26.0: read at each tap, so a getter follows a state). */
  pick?: Omit<PickGestureOptions, 'onPick' | 'onHover'>
  inertia?: CameraControllerOptions['inertia']
  reducedMotion?: CameraControllerOptions['reducedMotion']
  frames?: CameraControllerOptions['frames']
  /** 0.25.0: what covers the sides of the view (`CameraControllerOptions.insets`), read when a move needs it. */
  insets?: CameraControllerOptions['insets']
  /** 0.25.0: CSS pixels a pointer travels before the input captures it (`AttachGesturesOptions.captureAfter`). Default 5. */
  captureAfter?: number
  pixelRatio?(): number
  /** d3's precision for the projections made, when set. */
  precision?: number
  onCameraChange?: CameraControllerOptions['onChange']
  /**
   * 0.26.0 (arda, evo-neon: what `mountMapView`'s `onCameraChange` was): the camera and the time of the input that moved it
   * (`performance.now()`), at most once a frame, before that frame is drawn (and before `onCameraCommit` when a gesture
   * ends), for a move that is not the page's own (`setCamera` and `jumpTo(camera, 'api')` do not call it).
   */
  onCameraFrame?(camera: Camera, inputTime?: number): void
  /**
   * 0.26.0: the camera in the page's URL (`createCameraUrl`): written when the camera comes to rest (`onCameraCommit`), and
   * what waits is written when the view is disposed. Read the first camera from it: `url.read() ?? home`.
   */
  url?: Pick<CameraUrl, 'write' | 'flush'>
  /** The camera came to rest (`CameraControllerOptions.onSettle`): load data, write the URL. */
  onCameraCommit?(camera: Camera): void
  onInteractionChange?(active: boolean): void
  onPick?(pixel: Pixel, event: PointerEvent): void
  onHover?(pixel: Pixel | null, event: PointerEvent): void
  /** 0.23.0: the time (performance.now()) of every input event the gestures take, as it comes. */
  onInputTime?(time: number): void
}

/**
 * A viewport, a camera controller and gestures on a host: each change of the camera asks for one frame (several
 * changes before it come to one), and `render` draws it with the projection of the model. Returns the viewport's
 * functions, the controller, and `dispose`.
 */
export function mountCameraView(host: HTMLElement, options: CameraViewOptions) {
  let interacting = false, inputTime: number | undefined, moved = false
  // The moves that are not the page's own, told once before the frame they lead to (and before a commit).
  const publish = () => {
    if (!moved) return
    moved = false
    options.onCameraFrame?.(controller.camera, inputTime)
  }
  const view = mountViewport(host, {
    pixelRatio: () => options.pixelRatio?.() ?? window.devicePixelRatio,
    render(frame) {
      const camera = controller.camera, projection = controller.model.project(camera, frame.viewport)
      if (options.precision !== undefined) setPrecision(projection, options.precision)
      publish()
      options.render({viewport: frame.viewport, pixelRatio: frame.pixelRatio, camera, projection, interacting, inputTime})
      inputTime = undefined
    },
  })
  const controller: CameraController = createCameraController({
    model: options.model, camera: options.camera, limits: options.limits, inertia: options.inertia,
    reducedMotion: options.reducedMotion, frames: options.frames, insets: options.insets,
    viewport: () => view.frame().viewport,
    onChange(camera, source) {if (source !== 'api') moved = true; options.onCameraChange?.(camera, source); view.invalidate()},
    onSettle(camera) {publish(); options.url?.write(camera); options.onCameraCommit?.(camera)},
    onActive(active) {interacting = active; if (!active) publish(); options.onInteractionChange?.(active); view.invalidate()},
  })
  const gestures = cameraViewGestures(options)
  const detach = gestures.length ? attachGestures(options.input ?? host, controller, gestures, {host, captureAfter: options.captureAfter, onInput: time => {inputTime = time; options.onInputTime?.(time)}}) : () => {}
  return {...view, controller,
    /** 0.26.0: moves to a camera at once as the page's own move (source 'api': `onCameraFrame` is not called). */
    setCamera(camera: Camera) {controller.jumpTo(camera, 'api')},
    dispose() {
      detach()
      controller.dispose()
      options.url?.flush()
      view.dispose()
    }}
}

/**
 * The gestures `mountCameraView` attaches (0.19.0, #117): `options.gestures` (default `defaultGestures()`), then a
 * `tapPick` for `onPick` / `onHover` when either is given. Merged rather than warned about: a page that passes
 * `onPick` asks for picking, and a warning in development only would leave production silently without it.
 */
export function cameraViewGestures(options: Pick<CameraViewOptions, 'gestures' | 'onPick' | 'onHover' | 'pick' | 'home'>): readonly Gesture[] {
  const listed = options.gestures ?? defaultGestures(options.home ? {keys: {home: options.home}} : {})
  if (!options.onPick && !options.onHover) return listed
  if (options.gestures && (typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production' && options.gestures.some(isTapPick))
    console.warn('mountCameraView: gestures has a tapPick and onPick/onHover are given too; both will answer a tap. Pass the callbacks to one of them.')
  // The travel limit is read at each tap, so a page may change `pick.travelLimit` (a getter, `mountMapView`'s state) between events.
  return [...listed, tapPick({get travelLimit() {return options.pick?.travelLimit}, onPick: options.onPick, onHover: options.onHover})]
}
