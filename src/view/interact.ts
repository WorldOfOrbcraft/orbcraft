import type {GeoProjection} from 'd3-geo'
import type {Camera, Pixel, ZoomLimits} from '../core/types'
import {createCameraController, type CameraController, type CameraControllerOptions} from './controller'
import {attachGestures, defaultGestures, tapPick, type Gesture} from './gestures'
import type {CameraModel} from './planeCamera'
import {mountViewport, type ViewportFrame} from './viewport'

// `./view/interact` (0.17.0, #107 with #85/#89/#96): one camera controller and pluggable gestures for maps of a sphere
// and plane frames, and `mountCameraView`, which puts them together with a viewport. `mountMapView` of `./view` stays
// as it was (its bytes too); this entry is for pages that want inertia, animated moves, fitting, their own gestures
// or one control for both kinds of map.

export * from './controller'
export * from './gestures'
export {mapCameras, rotatingCameras} from './mapCameras'
export {planeCameras, type CameraModel, type PlaneCameraFrame} from './planeCamera'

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
  /** The element that takes the events. Default: the host. */
  input?: HTMLElement
  /** Default `defaultGestures()`, with `tapPick` when `onPick` or `onHover` is given; [] for none. */
  gestures?: readonly Gesture[]
  inertia?: CameraControllerOptions['inertia']
  reducedMotion?: CameraControllerOptions['reducedMotion']
  frames?: CameraControllerOptions['frames']
  pixelRatio?(): number
  /** d3's precision for the projections made, when set. */
  precision?: number
  onCameraChange?: CameraControllerOptions['onChange']
  /** The camera came to rest (`CameraControllerOptions.onSettle`): load data, write the URL. */
  onCameraCommit?(camera: Camera): void
  onInteractionChange?(active: boolean): void
  onPick?(pixel: Pixel, event: PointerEvent): void
  onHover?(pixel: Pixel | null, event: PointerEvent): void
}

/**
 * A viewport, a camera controller and gestures on a host: each change of the camera asks for one frame (several
 * changes before it come to one), and `render` draws it with the projection of the model. Returns the viewport's
 * functions, the controller, and `dispose`.
 */
export function mountCameraView(host: HTMLElement, options: CameraViewOptions) {
  let interacting = false, inputTime: number | undefined
  const view = mountViewport(host, {
    pixelRatio: () => options.pixelRatio?.() ?? window.devicePixelRatio,
    render(frame) {
      const camera = controller.camera, projection = controller.model.project(camera, frame.viewport)
      if (options.precision !== undefined) projection.precision(options.precision)
      options.render({viewport: frame.viewport, pixelRatio: frame.pixelRatio, camera, projection, interacting, inputTime})
      inputTime = undefined
    },
  })
  const controller: CameraController = createCameraController({
    model: options.model, camera: options.camera, limits: options.limits, inertia: options.inertia,
    reducedMotion: options.reducedMotion, frames: options.frames,
    viewport: () => view.frame().viewport,
    onChange(camera, source) {options.onCameraChange?.(camera, source); view.invalidate()},
    onSettle: camera => options.onCameraCommit?.(camera),
    onActive(active) {interacting = active; options.onInteractionChange?.(active); view.invalidate()},
  })
  const gestures = options.gestures ?? (options.onPick || options.onHover ? [...defaultGestures(), tapPick({onPick: options.onPick, onHover: options.onHover})] : defaultGestures())
  const detach = gestures.length ? attachGestures(options.input ?? host, controller, gestures, {host, onInput: time => {inputTime = time}}) : () => {}
  return {...view, controller, dispose() {
    detach()
    controller.dispose()
    view.dispose()
  }}
}
