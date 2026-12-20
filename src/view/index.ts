import {geoPath, type GeoPath, type GeoProjection} from 'd3-geo'
import type {Camera, Pixel, ProjectionId, ZoomLimits} from '../core/types'
import {resizeViewportCanvas, type ViewportFrame} from './viewport'
import type {CameraModel} from './planeCamera'
import {mountCameraView, type CameraViewOptions} from './interact'
import {stateCameras} from './mapCameras'
import {tapPick, type Gesture} from './gestures'
import {stateGestures, type StateGestureState} from './stateGestures'

export * from './viewport'
export * from '../overlays/layout'
export * from './planeCamera'
export {presentedPlaneCameras, createPresentedPlaneProjection, planePresentations, type PlanePresentation} from './planePresentation'
export {fitCamera} from './fit'
export {stateCameras} from './mapCameras'
export {stateGestures, type StateGestureState} from './stateGestures'
export {formatCamera, parseCamera, cameraFromQuery, withCameraQuery, createCameraUrl, mapCameraFromQuery, withMapCameraQuery, createMapCameraUrl, type CameraQueryOptions, type CameraUrlOptions, type CameraUrl, type MapCameraUrlOptions, type MapCameraLink, type MapCameraUrl} from './cameraQuery'
export {zoomLevels, type ZoomLevels, type ZoomLevelsOptions, type LevelTracker, type LevelHoldOptions} from './zoomLevels'
export {viewExtent, inViewExtent, longitudeInExtent, type ViewExtent, type ViewExtentOptions, type ViewExtentProjection} from './extent'
export {createDrawMarker, afterFirstPaint, runAfterFirstPaint, preloadKernels, type AfterPaintOptions, type KernelPreloader, type PreloadKernelsOptions} from '../render/afterPaint'
export interface MapViewState extends StateGestureState {
  camera: Camera
  projection: ProjectionId
  zoomLimits?: ZoomLimits
  precision?: number
  pixelRatio?: number
  pickTravelLimit?: number
  /**
   * How the camera moves, when not as on a map of a sphere under `projection` (which is then not read): `planeCameras`
   * of a plane frame (0.16.0, #85/#89). The frame's projection is made by it, and dragging and zooming are exact.
   */
  cameras?: CameraModel
}
export interface MapViewFrame extends ViewportFrame {
  camera: Camera
  projection: GeoProjection
  interacting: boolean
}
export interface MapViewOptions {
  getState(): MapViewState
  render(frame: MapViewFrame): void
  input?: Element
  /**
   * False for no gestures. 0.26.0 (evo-neon): a list of gestures of the page (`doubleTapZoom()`, `rotateGesture()`),
   * asked before the built-in ones (drag, pinch, wheel, keys, pick), so that one that returns true takes the event.
   */
  gestures?: boolean | readonly Gesture[]
  /** 0.26.0: inertia after a drag (`createCameraController`); default false, as before. */
  inertia?: CameraViewOptions['inertia']
  /** 0.26.0: true skips transitions (`fit`, `centreOn`). Default `() => true`, as before. */
  reducedMotion?: CameraViewOptions['reducedMotion']
  /** 0.26.0: as `CameraViewOptions.insets` and `captureAfter`. */
  insets?: CameraViewOptions['insets']
  captureAfter?: number
  /** 0.26.0: the camera in the URL, written when it settles (`createCameraUrl`). */
  url?: CameraViewOptions['url']
  onCameraChange?(camera: Camera, inputTime?: number): void
  onCameraCommit?(camera: Camera): void
  onInteractionChange?(active: boolean): void
  onPick?(pixel: Pixel, event: PointerEvent): void
  onHover?(pixel: Pixel | null, event: PointerEvent): void
}
/**
 * d3's path generator, whose `digits` also takes null: d3-geo 3.1 then writes SVG path text at full precision, though
 * its types take a number only. The getter is typed as d3's (a number); after `digits(null)` it returns null.
 */
export interface MapPath extends GeoPath {
  digits(): number
  digits(digits: number | null): this
}
export function mapPath(frame: Pick<MapViewFrame, 'projection'>, context?: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D): MapPath {
  return geoPath(frame.projection, context)
}
export function prepareMapCanvas(canvas: HTMLCanvasElement, frame: ViewportFrame) {
  resizeViewportCanvas(canvas, frame)
  const context = canvas.getContext('2d')!
  context.setTransform(canvas.width/frame.viewport.width, 0, 0, canvas.height/frame.viewport.height, 0, 0)
  context.clearRect(0, 0, frame.viewport.width, frame.viewport.height)
  return context
}

/**
 * A map on a host: a viewport, the camera of `getState()` and gestures (drag, pinch, wheel, keys, tap and hover).
 * 0.23.0 (docs/interact-0230.md): a thin wrapper of `mountCameraView` of `./view/interact` over `stateCameras` and the
 * gestures of `./view/gestures` (`dragPan`, `pinchZoom`, `wheelZoom`, `keyboardNav`, `tapPick`), with their options
 * read from the state at every event; no inertia, as before. `onCameraChange` is called at most once a frame (before
 * the frame is drawn, and before `onCameraCommit`) and not for `setCamera`. Returns the viewport's functions,
 * `setCamera`, the camera `controller` (0.23.0) and `dispose`.
 */
export function mountMapView(host: HTMLElement, options: MapViewOptions) {
  const state = options.getState
  const gestures: Gesture[] = options.gestures === false ? [] : [
    ...typeof options.gestures === 'object' ? options.gestures : [],
    ...stateGestures(state),
    tapPick({
      get travelLimit() {return state().pickTravelLimit},
      onPick: (pixel, event) => options.onPick?.(pixel, event),
      onHover: (pixel, event) => options.onHover?.(pixel, event),
    }),
  ]
  const view = mountCameraView(host, {
    model: stateCameras(state),
    camera: state().camera,
    input: options.input,
    gestures,
    inertia: options.inertia ?? false,
    reducedMotion: options.reducedMotion ?? (() => true),
    insets: options.insets,
    captureAfter: options.captureAfter,
    url: options.url,
    pixelRatio: () => state().pixelRatio ?? window.devicePixelRatio,
    get precision() {return state().precision},
    onCameraFrame: (camera, inputTime) => options.onCameraChange?.(camera, inputTime),
    onInteractionChange: options.onInteractionChange,
    onCameraCommit: options.onCameraCommit,
    render(frame) {
      options.render({viewport: frame.viewport, pixelRatio: frame.pixelRatio, camera: frame.camera, projection: frame.projection, interacting: frame.interacting})
    },
  })
  return view
}
