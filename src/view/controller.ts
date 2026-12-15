import type {Camera, Pixel, Viewport, ZoomLimits} from '../core/types'
import {shorterTurn} from '../core/angles'
import type {CameraModel} from './planeCamera'

// A camera controller (0.17.0, #107, with #85/#89/#96): the state of a map's camera and every way it moves — pan,
// zoom about a point, jump, animated transitions, fitting a rectangle and inertia after a drag — over any
// `CameraModel` (`mapCameras(kind)` for a map of a sphere, `planeCameras(frame)` for a plane frame, or a model of
// one's own). It knows nothing of the DOM or of drawing: gestures (`./gestures`) and keys call it, and whoever draws
// listens to `onChange`. Time comes from a `FrameScheduler` (requestAnimationFrame by default), so tests and Workers
// can drive it.

/** Why the camera changed. */
export type CameraChangeSource = 'api' | 'gesture' | 'animation' | 'inertia'

/** Frames and time: requestAnimationFrame and performance.now by default. */
export interface FrameScheduler {
  request(callback: (time: number) => void): number
  cancel(handle: number): void
  now(): number
}

export interface InertiaOptions {
  /** How fast a fling slows: its speed falls to 1/e in this many milliseconds. Default 325 (as iOS scroll views). */
  timeConstantMs?: number
  /** A fling slower than this (CSS pixels per millisecond) is not started, and one that slows below it stops. Default 0.05. */
  minSpeed?: number
  /** The fastest fling, in CSS pixels per millisecond. Default 4. */
  maxSpeed?: number
  /** The last this-many milliseconds of a drag give its speed. Default 100. */
  sampleMs?: number
  /** A drag that held still this long before it ended does not fling. Default 60. */
  stillMs?: number
  /**
   * 0.18.0: inertia of a zoom gesture (a pinch, `zoomGesture`): the zoom goes on at the speed of its last `sampleMs`
   * about the last anchor and slows as e^(−t/τ). False for none. Default `{}`.
   */
  zoom?: ZoomInertiaOptions | false
}
/** 0.18.0: how a flicked zoom (`InertiaOptions.zoom`) goes on. */
export interface ZoomInertiaOptions {
  /** Its speed falls to 1/e in this many milliseconds. Default 200 (a flicked pinch goes on by about a fifth of its speed in levels per second). */
  timeConstantMs?: number
  /** Slower than this (zoom levels per millisecond) it does not start, and it stops when it slows below. Default 0.001. */
  minSpeed?: number
  /** The fastest, in zoom levels per millisecond. Default 0.01. */
  maxSpeed?: number
}

export interface CameraTransition {
  /** Default 400; 0 moves at once. Under `prefers-reduced-motion: reduce` every transition is 0 (see `reducedMotion`). */
  durationMs?: number
  /** Maps 0…1 to 0…1. Default ease-in-out (cubic). */
  easing?(t: number): number
  /** Zoom levels to rise by in the middle of the move, for a long flight (a parabola: 0 at both ends). Default 0. */
  hop?: number
}

export interface CameraControllerOptions {
  model: CameraModel
  camera: Camera
  limits?: ZoomLimits
  /** The size of the view in CSS pixels, read when a move needs it. */
  viewport(): Viewport
  /** Every change of the camera, with its cause. The camera object is new for every change; do not mutate it. */
  onChange?(camera: Camera, source: CameraChangeSource): void
  /** The camera came to rest: a gesture ended without a fling, or a fling or transition finished. */
  onSettle?(camera: Camera): void
  /** A gesture or a motion began (true) or everything ended (false): draw cheaper frames meanwhile. */
  onActive?(active: boolean): void
  /** Inertia after a drag; false for none. */
  inertia?: InertiaOptions | false
  /**
   * 0.25.0 (lands-between): the CSS pixels of each side of the view that something covers (a card over the map on a
   * phone), read when a move needs them. `fit` fits the rectangle to the rest of the view, `centreOn` puts a point in
   * the middle of the rest, and a zoom without an anchor (keys, `zoomBy`, `animateZoom`) keeps the middle of the rest
   * in place. The camera is still the point in the middle of the whole view.
   */
  insets?(): ViewInsets
  /** True to skip transitions. Default: the `prefers-reduced-motion: reduce` media query, where there is one. */
  reducedMotion?(): boolean
  frames?: FrameScheduler
}

/** CSS pixels covered on each side of a view (`CameraControllerOptions.insets`). */
export interface ViewInsets {
  top?: number
  right?: number
  bottom?: number
  left?: number
}

export interface CameraController {
  readonly camera: Camera
  readonly model: CameraModel
  readonly limits: ZoomLimits | undefined
  /** A gesture is held, or a transition or fling is running. */
  readonly active: boolean
  /** Moves at once to a camera (normalized by the model). Stops any motion. */
  jumpTo(camera: Camera, source?: CameraChangeSource): void
  /** Drags the map by dx, dy CSS pixels. Stops any motion. */
  pan(dx: number, dy: number, source?: CameraChangeSource): void
  /** Zooms to a level, keeping the point under `anchor` (default: the middle of the view) in place. Stops any motion. */
  zoomTo(zoom: number, anchor?: Pixel, source?: CameraChangeSource): void
  zoomBy(delta: number, anchor?: Pixel, source?: CameraChangeSource): void
  /** An animated move to a camera. Resolves true when it arrives, false when something else moved the camera first. */
  animateTo(camera: Camera, transition?: CameraTransition): Promise<boolean>
  /** An animated zoom by `delta` that keeps the point under `anchor` exactly in place at every frame. */
  animateZoom(delta: number, anchor?: Pixel, transition?: CameraTransition): Promise<boolean>
  /**
   * Shows a rectangle (`CameraModel.fit`), animated when a transition is given. 0.19.0: under a model that turns
   * (`rotatingCameras`) the rectangle is fitted as it shows at `bearing` (default: the camera's), so a turned map keeps
   * its bearing and the rectangle fills the view; `bearing: 0` turns north up and fits.
   */
  fit(bounds: readonly [number, number, number, number], options?: CameraTransition & {margin?: number; bearing?: number}): Promise<boolean>
  /**
   * 0.25.0: puts a point ([longitude, latitude], or [x, y] of a plane frame) in the middle of the view, or of the part
   * the insets leave (`CameraControllerOptions.insets`), at `zoom` (default the camera's); animated when a transition
   * is given.
   */
  centreOn(point: readonly [number, number], options?: CameraTransition & {zoom?: number}): Promise<boolean>
  /** Starts a fling at a velocity in CSS pixels per millisecond. */
  fling(vx: number, vy: number): void
  /** Stops a transition or a fling where it is. */
  stop(): void
  /** A gesture holds the camera: motion stops and `active` is true until `endGesture`. Calls nest. */
  beginGesture(): void
  /** A drag step of a gesture at a time (ms, as the scheduler's `now`): pans and records the speed for a fling. */
  drag(dx: number, dy: number, time?: number): void
  /**
   * 0.18.0: a zoom step of a gesture (a pinch) at a time: zooms to `zoom` keeping `anchor` in place (as `zoomTo`)
   * and records the speed for a zoom fling (`InertiaOptions.zoom`).
   */
  zoomGesture(zoom: number, anchor: Pixel, time?: number): void
  /**
   * Ends a gesture; when it is the last and `fling` is true, a fling continues the drag's speed. 0.18.0: when
   * `zoomFling` (default `fling`) is true and the gesture zoomed fast enough at its end, the zoom goes on instead.
   */
  endGesture(fling?: boolean, time?: number, zoomFling?: boolean): void
  /** Another model (a projection switched) and, optionally, another camera and limits; stops any motion. */
  setModel(model: CameraModel, camera?: Camera, limits?: ZoomLimits): void
  setLimits(limits: ZoomLimits | undefined): void
  dispose(): void
}

const browserFrames: FrameScheduler = {
  request: callback => requestAnimationFrame(callback),
  cancel: handle => cancelAnimationFrame(handle),
  now: () => performance.now(),
}
const easeInOut = (t: number) => t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
const SAMPLES = 8

/** The shorter turn from one angle to another, in degrees (−180 to 180). */
const turnTo = shorterTurn
/**
 * Linear between two cameras, longitude the shorter way round when `wraps`, the zoom raised by `hop` in the middle.
 * 0.18.0: when either camera has a `bearing`, the bearing turns the shorter way round too.
 */
export function interpolateCamera(from: Camera, to: Camera, t: number, wraps = false, hop = 0): Camera {
  const turning = from.bearing !== undefined || to.bearing !== undefined, b0 = from.bearing ?? 0
  if (t === 1) return turning ? {longitude: to.longitude, latitude: to.latitude, zoom: to.zoom, bearing: to.bearing ?? 0} : {longitude: to.longitude, latitude: to.latitude, zoom: to.zoom}
  let dl = to.longitude - from.longitude
  if (wraps) dl = turnTo(0, dl)
  const camera: Camera = {longitude: from.longitude + dl * t, latitude: from.latitude + (to.latitude - from.latitude) * t, zoom: from.zoom + (to.zoom - from.zoom) * t + hop * 4 * t * (1 - t)}
  if (turning) camera.bearing = b0 + turnTo(b0, to.bearing ?? 0) * t
  return camera
}

export function createCameraController(options: CameraControllerOptions): CameraController {
  const frames = options.frames ?? browserFrames
  const inertia = options.inertia === false ? null : options.inertia ?? {}
  const tau = inertia?.timeConstantMs ?? 325, minSpeed = inertia?.minSpeed ?? 0.05, maxSpeed = inertia?.maxSpeed ?? 4
  const sampleMs = inertia?.sampleMs ?? 100, stillMs = inertia?.stillMs ?? 60
  const zoomInertia = inertia && inertia.zoom !== false ? inertia.zoom ?? {} : null
  const zoomTau = zoomInertia?.timeConstantMs ?? 200, minZoomSpeed = zoomInertia?.minSpeed ?? 0.001, maxZoomSpeed = zoomInertia?.maxSpeed ?? 0.01
  let model = options.model, limits = options.limits
  let camera = model.normalize(options.camera, limits)
  let handle = -1, disposed = false
  // 0: at rest, 1: a transition, 2: a fling, 3: a zoom fling.
  let motion = 0
  let begun = 0, duration = 0, easing = easeInOut
  let frameAt: ((t: number) => Camera) | null = null
  let done: ((arrived: boolean) => void) | null = null
  let vx = 0, vy = 0, vz = 0, last = 0
  let gestures = 0, wasActive = false
  // Drag samples: time, dx, dy in a ring; zoom samples: time, change of zoom, in another (0.18.0), with the last anchor.
  const samples = new Float64Array(SAMPLES * 3), zooms = new Float64Array(SAMPLES * 3)
  let head = 0, held = 0, zoomHead = 0, zoomHeld = 0
  const anchor: Pixel = [0, 0]
  // The speed of the last `sampleMs` of a ring: the steps after the oldest sample in that window, over the time since
  // it, in speed[0] and speed[1] (and NaN when there is none, or the gesture held still before `time`).
  const speed = new Float64Array(2)
  function speedOf(ring: Float64Array, at: number, count: number, time: number) {
    let sx = 0, sy = 0, n = 0, newest = -Infinity, oldest = Infinity
    for (; n < count; n++) {
      const i = ((at - 1 - n + SAMPLES) % SAMPLES) * 3, t = ring[i]
      if (time - t > sampleMs) break
      if (n === 0) newest = t
      oldest = t
    }
    for (let k = 0; k < n - 1; k++) {
      const i = ((at - 1 - k + SAMPLES) % SAMPLES) * 3
      sx += ring[i + 1]; sy += ring[i + 2]
    }
    const ok = n > 1 && newest > oldest && time - newest <= stillMs
    speed[0] = ok ? sx / (newest - oldest) : NaN; speed[1] = ok ? sy / (newest - oldest) : NaN
  }

  const reduced = options.reducedMotion ?? (() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  function activity() {
    const now = gestures > 0 || motion !== 0
    if (now !== wasActive) {wasActive = now; options.onActive?.(now)}
  }
  function set(next: Camera, source: CameraChangeSource) {
    camera = next
    options.onChange?.(camera, source)
  }
  function halt(arrived: boolean) {
    if (handle >= 0) frames.cancel(handle)
    handle = -1
    const was = motion
    motion = 0
    frameAt = null
    const resolve = done
    done = null
    resolve?.(arrived)
    return was
  }
  function stop() {
    if (halt(false)) {activity(); options.onSettle?.(camera)}
  }
  function tick(time: number) {
    handle = -1
    if (disposed) return
    if (motion === 1) {
      const t = duration > 0 ? Math.min(1, Math.max(0, (time - begun) / duration)) : 1
      set(model.normalize(frameAt!(easing(t)), limits), 'animation')
      if (t >= 1) {halt(true); activity(); options.onSettle?.(camera); return}
    } else if (motion === 2) {
      const dt = Math.min(64, Math.max(0, time - last)), decay = Math.exp(-dt / tau)
      last = time
      // The distance a speed that falls as e^(-t/τ) covers in dt.
      const k = tau * (1 - decay), before = camera
      const next = model.pan(camera, options.viewport(), vx * k, vy * k, limits)
      vx *= decay; vy *= decay
      set(next, 'inertia')
      const stuck = next.longitude === before.longitude && next.latitude === before.latitude
      if (stuck || Math.hypot(vx, vy) < minSpeed) {halt(true); activity(); options.onSettle?.(camera); return}
    } else if (motion === 3) {
      const dt = Math.min(64, Math.max(0, time - last)), decay = Math.exp(-dt / zoomTau), before = camera
      last = time
      const next = model.zoom(camera, options.viewport(), camera.zoom + vz * zoomTau * (1 - decay), anchor, limits)
      vz *= decay
      set(next, 'inertia')
      if (next.zoom === before.zoom || Math.abs(vz) < minZoomSpeed) {halt(true); activity(); options.onSettle?.(camera); return}
    } else return
    handle = frames.request(tick)
  }
  function start(kind: 1 | 2 | 3) {
    motion = kind
    activity()
    if (handle < 0) handle = frames.request(tick)
  }
  // The middle of the part of the view the insets leave.
  function middle(): Pixel {
    const v = options.viewport(), i = options.insets?.()
    if (!i) return [v.width / 2, v.height / 2]
    return [((i.left ?? 0) + v.width - (i.right ?? 0)) / 2, ((i.top ?? 0) + v.height - (i.bottom ?? 0)) / 2]
  }
  // A camera moved so that what it shows in the middle of the view shows in the middle of the part the insets leave.
  function inset(target: Camera): Camera {
    if (!options.insets) return target
    const v = options.viewport(), [x, y] = middle(), dx = x - v.width / 2, dy = y - v.height / 2
    return dx || dy ? model.pan(target, v, dx, dy, limits) : target
  }
  function transition(at: (t: number) => Camera, how: CameraTransition = {}): Promise<boolean> {
    halt(false)
    const ms = reduced() ? 0 : how.durationMs ?? 400
    if (!(ms > 0)) {
      set(model.normalize(at(1), limits), 'animation')
      activity(); options.onSettle?.(camera)
      return Promise.resolve(true)
    }
    frameAt = at; duration = ms; easing = how.easing ?? easeInOut; begun = frames.now()
    const promise = new Promise<boolean>(resolve => {done = resolve})
    start(1)
    return promise
  }

  const controller = {
    get camera() {return camera},
    get model() {return model},
    get limits() {return limits},
    get active() {return gestures > 0 || motion !== 0},
    jumpTo(next: Camera, source: CameraChangeSource = 'api') {
      stop()
      set(model.normalize(next, limits), source)
    },
    pan(dx: number, dy: number, source: CameraChangeSource = 'api') {
      stop()
      set(model.pan(camera, options.viewport(), dx, dy, limits), source)
    },
    zoomTo(zoom: number, anchor?: Pixel, source: CameraChangeSource = 'api') {
      stop()
      set(model.zoom(camera, options.viewport(), zoom, anchor ?? middle(), limits), source)
    },
    zoomBy(delta: number, anchor?: Pixel, source: CameraChangeSource = 'api') {
      controller.zoomTo(camera.zoom + delta, anchor, source)
    },
    animateTo(target: Camera, how?: CameraTransition): Promise<boolean> {
      const from = camera, to = model.normalize(target, limits), hop = how?.hop ?? 0
      const between = model.interpolate
      return transition(t => between ? between(from, to, t) : interpolateCamera(from, to, t, model.wraps === true, hop), how)
    },
    animateZoom(delta: number, anchor?: Pixel, how?: CameraTransition): Promise<boolean> {
      const from = camera, at = anchor ?? middle(), viewport = options.viewport()
      return transition(t => model.zoom(from, viewport, from.zoom + delta * t, at, limits), how)
    },
    fit(bounds: readonly [number, number, number, number], how: CameraTransition & {margin?: number; bearing?: number} = {}): Promise<boolean> {
      if (!model.fit) throw new TypeError('This camera model cannot fit a rectangle (CameraModel.fit)')
      const bearing = how.bearing ?? camera.bearing, whole = options.viewport(), i = options.insets?.()
      // With insets, the rectangle is fitted to the part of the view they leave, then moved to its middle.
      const viewport = i ? {width: Math.max(1, whole.width - (i.left ?? 0) - (i.right ?? 0)), height: Math.max(1, whole.height - (i.top ?? 0) - (i.bottom ?? 0))} : whole
      const fitted = bearing === undefined ? model.fit(bounds, viewport, how.margin ?? 0, limits) : model.fit(bounds, viewport, how.margin ?? 0, limits, bearing)
      const target = inset(fitted)
      if (how.durationMs === undefined) {controller.jumpTo(target); options.onSettle?.(camera); return Promise.resolve(true)}
      return controller.animateTo(target, how)
    },
    centreOn(point: readonly [number, number], how: CameraTransition & {zoom?: number} = {}): Promise<boolean> {
      const target = inset(model.normalize({...camera, longitude: point[0], latitude: point[1], zoom: how.zoom ?? camera.zoom}, limits))
      if (how.durationMs === undefined) {controller.jumpTo(target); options.onSettle?.(camera); return Promise.resolve(true)}
      return controller.animateTo(target, how)
    },
    fling(x: number, y: number) {
      halt(false)
      const speed = Math.hypot(x, y)
      if (!(speed >= minSpeed) || !inertia) {activity(); return}
      const scale = speed > maxSpeed ? maxSpeed / speed : 1
      vx = x * scale; vy = y * scale; last = frames.now()
      start(2)
    },
    stop,
    beginGesture() {
      halt(false)
      if (gestures++ === 0) held = zoomHeld = 0
      activity()
    },
    drag(dx: number, dy: number, time = frames.now()) {
      if (!dx && !dy) return
      const at = head * 3
      samples[at] = time; samples[at + 1] = dx; samples[at + 2] = dy
      head = (head + 1) % SAMPLES
      if (held < SAMPLES) held++
      set(model.pan(camera, options.viewport(), dx, dy, limits), 'gesture')
    },
    zoomGesture(zoom: number, at: Pixel, time = frames.now()) {
      const before = camera.zoom
      set(model.zoom(camera, options.viewport(), zoom, at, limits), 'gesture')
      const i = zoomHead * 3
      zooms[i] = time; zooms[i + 1] = camera.zoom - before; zooms[i + 2] = 0
      zoomHead = (zoomHead + 1) % SAMPLES
      if (zoomHeld < SAMPLES) zoomHeld++
      anchor[0] = at[0]; anchor[1] = at[1]
    },
    endGesture(fling = true, time = frames.now(), zoomFling = fling) {
      if (gestures === 0 || --gestures > 0) return
      if (zoomFling && zoomInertia && zoomHeld > 1) {
        speedOf(zooms, zoomHead, zoomHeld, time)
        const v = speed[0]
        if (Math.abs(v) >= minZoomSpeed) {
          halt(false)
          held = zoomHeld = 0
          vz = Math.max(-maxZoomSpeed, Math.min(maxZoomSpeed, v)); last = frames.now()
          start(3)
          return
        }
      }
      speedOf(samples, head, held, time)
      held = zoomHeld = 0
      if (fling && inertia && speed[0] === speed[0]) {
        controller.fling(speed[0], speed[1])
        if (motion !== 0) return
      }
      activity()
      options.onSettle?.(camera)
    },
    setModel(next: CameraModel, at?: Camera, nextLimits?: ZoomLimits) {
      halt(false)
      model = next
      if (nextLimits !== undefined) limits = nextLimits
      set(model.normalize(at ?? camera, limits), 'api')
      activity()
    },
    setLimits(next: ZoomLimits | undefined) {
      limits = next
      set(model.normalize(camera, limits), 'api')
    },
    dispose() {
      disposed = true
      halt(false)
    },
  }
  return controller
}
