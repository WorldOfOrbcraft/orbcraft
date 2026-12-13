import {geoPath, type GeoPath, type GeoProjection} from 'd3-geo'
import {createProjection, normalizeCamera, panCamera, zoomCamera} from '../core/projection'
import type {Camera, Pixel, ProjectionId, ZoomLimits} from '../core/types'
import {mountViewport, resizeViewportCanvas, type ViewportFrame} from './viewport'
import type {CameraModel} from './planeCamera'

export * from './viewport'
export * from '../overlays/layout'
export * from './planeCamera'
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

export function mountMapView(host: HTMLElement, options: MapViewOptions) {
  const input = options.input ?? host
  let camera = options.getState().camera
  let interacting = false
  let changed = false
  let inputTime: number | undefined
  let travel = 0
  let pinched = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const pointers = new Map<number, Pixel>()
  const events = new AbortController()
  const signal = events.signal
  function publish() {
    if (!changed) return
    changed = false
    options.onCameraChange?.(camera,inputTime)
  }
  const view = mountViewport(host, {
    pixelRatio: () => options.getState().pixelRatio ?? window.devicePixelRatio,
    render(frame) {
      publish()
      const state = options.getState()
      const projection = state.cameras ? state.cameras.project(camera, frame.viewport) : createProjection(state.projection, camera, frame.viewport)
      if (state.precision !== undefined) projection.precision(state.precision)
      options.render({...frame, camera, projection, interacting})
    },
  })
  function setCamera(next: Camera) {
    const state = options.getState()
    camera = state.cameras ? state.cameras.normalize(next, state.zoomLimits) : normalizeCamera(next, state.projection, state.zoomLimits)
    view.invalidate()
  }
  function begin() {
    clearTimeout(timer)
    if (interacting) return
    interacting = true
    options.onInteractionChange?.(true)
    view.invalidate()
  }
  function settle() {
    if (pointers.size) return
    publish()
    interacting = false
    options.onInteractionChange?.(false)
    options.onCameraCommit?.(camera)
    view.invalidate()
  }
  function pan(dx: number, dy: number) {
    const state = options.getState()
    camera = state.cameras ? state.cameras.pan(camera, view.frame().viewport, dx, dy, state.zoomLimits) : panCamera(camera, state.projection, view.frame().viewport, dx, dy, state.zoomLimits)
    changed = true
    view.invalidate()
  }
  function zoom(delta: number, anchor: Pixel) {
    const state = options.getState()
    camera = state.cameras ? state.cameras.zoom(camera, view.frame().viewport, camera.zoom + delta, anchor, state.zoomLimits) : zoomCamera(camera, state.projection, view.frame().viewport, camera.zoom + delta, anchor, state.zoomLimits)
    changed = true
    view.invalidate()
  }
  function local(event: MouseEvent): Pixel {
    const rect = host.getBoundingClientRect()
    return [event.clientX - rect.left, event.clientY - rect.top]
  }
  function pair() {
    const [a, b] = pointers.values()
    return {distance: Math.hypot(a[0]-b[0], a[1]-b[1]), center: [(a[0]+b[0])/2, (a[1]+b[1])/2] as Pixel}
  }
  function down(event: PointerEvent) {
    if (event.button !== 0 || (!event.isPrimary && event.pointerType !== 'touch')) return
    if (!pointers.size) {travel = 0; pinched = false}
    pointers.set(event.pointerId, local(event))
    if (pointers.size > 1) pinched = true
    input.focus({preventScroll: true})
    input.setPointerCapture(event.pointerId)
    begin()
  }
  function move(event: PointerEvent) {
    const point = local(event)
    const previous = pointers.get(event.pointerId)
    if (!previous) {options.onHover?.(point, event); return}
    inputTime = performance.now()
    const before = pointers.size === 2 ? pair() : null
    pointers.set(event.pointerId, point)
    const dx = point[0] - previous[0], dy = point[1] - previous[1]
    travel += Math.hypot(dx, dy)
    if (before) {
      const after = pair()
      if (before.distance && after.distance) zoom(Math.log2(after.distance / before.distance), before.center)
      pan(after.center[0] - before.center[0], after.center[1] - before.center[1])
    } else if (pointers.size === 1 && (dx || dy)) pan(dx, dy)
  }
  function up(event: PointerEvent) {
    if (!pointers.delete(event.pointerId) || pointers.size) return
    if (!pinched && travel < (options.getState().pickTravelLimit ?? 5) && event.type === 'pointerup') options.onPick?.(local(event), event)
    settle()
  }
  function wheel(event: WheelEvent) {
    inputTime = performance.now()
    event.preventDefault()
    begin()
    const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? host.clientHeight : 1
    const state = options.getState(), limit = state.wheelMaxDelta ?? 200
    const sensitivity = (event.ctrlKey ? state.pinchWheelSensitivity : undefined) ?? state.wheelSensitivity ?? 1/450
    zoom(-Math.max(-limit, Math.min(limit, event.deltaY * units)) * sensitivity, local(event))
    timer = setTimeout(settle, options.getState().refineDelayMs ?? 120)
  }
  function key(event: KeyboardEvent) {
    inputTime = performance.now()
    const center: Pixel = [host.clientWidth / 2, host.clientHeight / 2]
    switch (event.key) {
      case 'ArrowLeft': pan(40, 0); break
      case 'ArrowRight': pan(-40, 0); break
      case 'ArrowUp': pan(0, 40); break
      case 'ArrowDown': pan(0, -40); break
      case '+': case '=': zoom(options.getState().zoomStep ?? .3, center); break
      case '-': zoom(-(options.getState().zoomStep ?? .3), center); break
      case 'Home': setCamera(options.getState().homeCamera ?? {longitude: 0, latitude: 0, zoom: 1}); changed = true; break
      default: return
    }
    event.preventDefault()
    begin()
    const state = options.getState(), delay = state.keyboardRefineDelayMs ?? state.refineDelayMs ?? 120
    if (delay === 0) settle()
    else timer = setTimeout(settle, delay)
  }
  if (options.gestures !== false) {
    input.addEventListener('pointerdown', down, {signal})
    input.addEventListener('pointermove', move, {signal})
    input.addEventListener('pointerleave', e => options.onHover?.(null, e), {signal})
    for (const name of ['pointerup','pointercancel','lostpointercapture'] as const) input.addEventListener(name, up, {signal})
    input.addEventListener('wheel', wheel, {passive: false, signal})
    input.addEventListener('keydown', key, {signal})
  }
  return {...view, setCamera, dispose() {
    events.abort()
    for (const id of pointers.keys()) if (input.hasPointerCapture(id)) input.releasePointerCapture(id)
    pointers.clear()
    clearTimeout(timer)
    view.dispose()
  }}
}
