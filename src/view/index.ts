import {geoPath, type GeoPath, type GeoProjection} from 'd3-geo'
import type {Camera, Pixel, ProjectionId, ZoomLimits} from '../core/types'
import {resizeViewportCanvas, type ViewportFrame} from './viewport'
import type {CameraModel} from './planeCamera'
import {mountCameraView} from './interact'
import {mapCameras} from './mapCameras'
import {dragPan, keyboardNav, pinchZoom, tapPick, wheelZoom, type Gesture} from './gestures'

export * from './viewport'
export * from '../overlays/layout'
export * from './planeCamera'
export {presentedPlaneCameras, createPresentedPlaneProjection, planePresentations, type PlanePresentation} from './planePresentation'
export {fitCamera} from './fit'
export {viewExtent, inViewExtent, longitudeInExtent, type ViewExtent, type ViewExtentOptions, type ViewExtentProjection} from './extent'
export {createDrawMarker, afterFirstPaint, runAfterFirstPaint, type AfterPaintOptions} from '../render/afterPaint'
export interface MapViewState {
  camera: Camera
  projection: ProjectionId
  zoomLimits?: ZoomLimits
  precision?: number
  pixelRatio?: number
  homeCamera?: Camera
  refineDelayMs?: number
  zoomStep?: number
  wheelSensitivity?: number
  pinchWheelSensitivity?: number
  wheelMaxDelta?: number
  pickTravelLimit?: number
  keyboardRefineDelayMs?: number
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
  input?: HTMLElement
  gestures?: boolean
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
 * The camera model `mountMapView` drives (0.23.0): `state.cameras`, else `mapCameras(state.projection)`, with
 * `state.zoomLimits`, all read from `getState()` at every call, so a page may switch projection, limits or model
 * between events as it always could. (The limits a controller passes are not used: the state's are.)
 */
export function stateCameras(getState: () => Pick<MapViewState, 'projection' | 'zoomLimits' | 'cameras'>): CameraModel {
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
    project: (camera, viewport) => current().project(camera, viewport),
    normalize: camera => current().normalize(camera, limits),
    pan: (camera, viewport, dx, dy) => current().pan(camera, viewport, dx, dy, limits),
    zoom: (camera, viewport, zoom, anchor) => current().zoom(camera, viewport, zoom, anchor, limits),
  }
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
  let changed = false, inputTime: number | undefined
  function publish() {
    if (!changed) return
    changed = false
    options.onCameraChange?.(view.controller.camera, inputTime)
  }
  const gestures: Gesture[] = options.gestures === false ? [] : [
    dragPan(),
    pinchZoom(),
    wheelZoom({
      get sensitivity() {return state().wheelSensitivity},
      get pinchSensitivity() {return state().pinchWheelSensitivity},
      get maxDelta() {return state().wheelMaxDelta},
      get settleMs() {return state().refineDelayMs},
    }),
    keyboardNav({
      get zoomStep() {return state().zoomStep},
      home: () => state().homeCamera ?? {longitude: 0, latitude: 0, zoom: 1},
      get settleMs() {const s = state(); return s.keyboardRefineDelayMs ?? s.refineDelayMs ?? 120},
    }),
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
    inertia: false,
    reducedMotion: () => true,
    pixelRatio: () => state().pixelRatio ?? window.devicePixelRatio,
    get precision() {return state().precision},
    onInputTime(time) {inputTime = time},
    onCameraChange(_, source) {if (source !== 'api') changed = true},
    onInteractionChange(active) {
      if (!active) publish()
      options.onInteractionChange?.(active)
    },
    onCameraCommit(camera) {
      publish()
      options.onCameraCommit?.(camera)
    },
    render(frame) {
      publish()
      options.render({viewport: frame.viewport, pixelRatio: frame.pixelRatio, camera: frame.camera, projection: frame.projection, interacting: frame.interacting})
    },
  })
  return {...view, setCamera(next: Camera) {view.controller.jumpTo(next, 'api')}}
}
