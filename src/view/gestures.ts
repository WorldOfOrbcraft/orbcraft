import {DEG, shorterTurn, wrapLongitude} from '../core/angles'
import {DEFAULT_ZOOM_LIMITS, type Camera, type Pixel, type ZoomLimits} from '../core/types'
import type {CameraController, CameraTransition} from './controller'

// Gestures (0.17.0, #107): DOM events turned into calls on a `CameraController`, apart from any drawing. A gesture is a
// plain object of event handlers; `attachGestures` keeps the pointers that are down and hands every event to each
// gesture in order. The built-in ones (drag, pinch, wheel, keys, double tap, pick and hover) are separate functions, so
// a page takes the ones it wants and adds its own (a rotate, a lasso, a long press) without a change to the library.

/** What every gesture is given with an event. */
export interface GestureContext {
  readonly controller: CameraController
  /** The element the events are listened on: any `Element` since 0.26.0 (an `<svg>` too). */
  readonly input: Element
  /** Pointers that are down, by id, at their latest position in CSS pixels of the host. Positions are updated in place. */
  readonly pointers: ReadonlyMap<number, Pixel>
  /** Pixels travelled by the pointers since the first went down, and whether two were ever down together. */
  readonly travel: number
  readonly pinched: boolean
  /** The move of the pointer of the current `move` event, in CSS pixels (0, 0 for others). */
  readonly dx: number
  readonly dy: number
  /** An event's position in CSS pixels of the host. */
  local(event: {clientX: number; clientY: number}): Pixel
  /** Holds the camera as a gesture (wheel, keys) until `release` and the delay after it; calls do not nest. */
  hold(releaseAfterMs: number): void
}

/** One gesture: the events it handles. A handler that returns true stops the gestures after it from seeing the event. */
export interface Gesture {
  down?(event: PointerEvent, context: GestureContext): boolean | void
  /** A pointer moved: one that is down (`context.pointers` has it), or one that hovers. */
  move?(event: PointerEvent, context: GestureContext): boolean | void
  /** A pointer went up or was cancelled; it has been removed from `context.pointers`. */
  up?(event: PointerEvent, context: GestureContext): boolean | void
  wheel?(event: WheelEvent, context: GestureContext): boolean | void
  /** A key; return true when it was handled (the default action is then prevented). */
  key?(event: KeyboardEvent, context: GestureContext): boolean | void
  leave?(event: PointerEvent, context: GestureContext): boolean | void
  dispose?(): void
}

export interface AttachGesturesOptions {
  /** The element whose box the pixels are measured from. Default: the input. */
  host?: Element
  /** Called with the time of every input event (performance.now()), for measuring input-to-frame latency. */
  onInput?(time: number): void
  /**
   * 0.25.0: CSS pixels one pointer travels before the input captures it (`setPointerCapture`), so that a press that
   * stays a click reaches the element under it (a hit area inside an SVG input) and a drag still follows the pointer
   * off the input once it has begun. A second pointer down captures every pointer at once (a pinch). Default 5, the
   * travel below which `tapPick` and `doubleTapZoom` take a tap; 0 captures at the press, as before 0.25.0.
   */
  captureAfter?: number
}

/**
 * Listens on `element` and runs the gestures (default `defaultGestures()`). 0.26.0: any `Element`, an `<svg>` too (it
 * is captured, focused and measured as an HTML element is; `captureAfter` leaves a click on its children alone). Returns a function that removes every
 * listener, releases captured pointers and disposes the gestures. Set `touch-action: none` on the input (CSS) so that
 * touch drags and pinches reach it rather than scrolling the page.
 */
export function attachGestures(element: Element, controller: CameraController, gestures: readonly Gesture[] = defaultGestures(), options: AttachGesturesOptions = {}): () => void {
  // Typed as an HTMLElement for the event maps of `addEventListener`; an SVGElement has every call made on it here.
  const input = element as HTMLElement
  const host = options.host ?? input, captureAfter = options.captureAfter ?? 5
  const pointers = new Map<number, Pixel>()
  // Where each pointer went down, until the input captures it.
  const pressed = new Map<number, Pixel>()
  const capture = () => {
    for (const id of pressed.keys()) input.setPointerCapture?.(id)
    pressed.clear()
  }
  const events = new AbortController(), signal = events.signal
  let timer: ReturnType<typeof setTimeout> | undefined, holding = false
  // 0.23.0: the host's box is read once when a gesture begins and kept while pointers are down (a scroll or a resize
  // reads it again), so that a drag does not force a layout at every move after the page changed the DOM. Hovers and
  // the wheel read it fresh.
  let rect: DOMRect | null = null
  const box = () => rect ?? host.getBoundingClientRect()
  const context = {
    controller, input, pointers, travel: 0, pinched: false, dx: 0, dy: 0,
    local(event: {clientX: number; clientY: number}): Pixel {
      const r = box()
      return [event.clientX - r.left, event.clientY - r.top]
    },
    hold(releaseAfterMs: number) {
      clearTimeout(timer)
      if (!holding) {holding = true; controller.beginGesture()}
      timer = setTimeout(() => {holding = false; controller.endGesture(false)}, releaseAfterMs)
    },
  }
  const run = <E extends Event>(name: 'down' | 'move' | 'up' | 'wheel' | 'leave', event: E) => {
    for (const gesture of gestures) if ((gesture[name] as ((e: E, c: GestureContext) => boolean | void) | undefined)?.(event, context) === true) return
  }
  function down(event: PointerEvent) {
    if (event.button !== 0 || (!event.isPrimary && event.pointerType !== 'touch')) return
    options.onInput?.(performance.now())
    if (!pointers.size) {context.travel = 0; context.pinched = false; rect = null; controller.beginGesture()}
    const r = rect ??= host.getBoundingClientRect()
    pointers.set(event.pointerId, [event.clientX - r.left, event.clientY - r.top])
    if (pointers.size > 1) context.pinched = true
    // `focus` is of HTMLElement and SVGElement (0.26.0), not of every Element (a MathML element has none).
    ;(input as Partial<HTMLElement>).focus?.({preventScroll: true})
    pressed.set(event.pointerId, [event.clientX, event.clientY])
    if (!(captureAfter > 0) || pointers.size > 1) capture()
    run('down', event)
  }
  function move(event: PointerEvent) {
    const point = pointers.get(event.pointerId)
    if (point) {
      options.onInput?.(performance.now())
      const r = box(), x = event.clientX - r.left, y = event.clientY - r.top
      context.dx = x - point[0]; context.dy = y - point[1]
      point[0] = x; point[1] = y
      context.travel += Math.hypot(context.dx, context.dy)
      const from = pressed.get(event.pointerId)
      if (from && Math.hypot(event.clientX - from[0], event.clientY - from[1]) >= captureAfter) capture()
    } else {context.dx = 0; context.dy = 0}
    run('move', event)
  }
  function up(event: PointerEvent) {
    if (!pointers.delete(event.pointerId)) return
    pressed.delete(event.pointerId)
    // The gestures read the last pointer up with the box of its gesture; then it is let go.
    try {run('up', event)} finally {if (!pointers.size) rect = null}
    // A pinch's pan does not fling (its fingers leave one at a time), but its zoom may (0.18.0).
    if (!pointers.size) controller.endGesture(!context.pinched && event.type === 'pointerup', event.timeStamp > 0 && Math.abs(event.timeStamp - performance.now()) < 1000 ? event.timeStamp : undefined, event.type === 'pointerup')
  }
  function wheel(event: WheelEvent) {
    options.onInput?.(performance.now())
    run('wheel', event)
  }
  function key(event: KeyboardEvent) {
    options.onInput?.(performance.now())
    for (const gesture of gestures) if (gesture.key?.(event, context) === true) {event.preventDefault(); return}
  }
  input.addEventListener('pointerdown', down, {signal})
  input.addEventListener('pointermove', move, {signal})
  input.addEventListener('pointerleave', event => run('leave', event), {signal})
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) input.addEventListener(name, up, {signal})
  input.addEventListener('wheel', wheel, {passive: false, signal})
  input.addEventListener('keydown', key, {signal})
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const reread = () => {if (rect) rect = host.getBoundingClientRect()}
    window.addEventListener('scroll', reread, {capture: true, passive: true, signal})
    window.addEventListener('resize', reread, {passive: true, signal})
  }
  return () => {
    events.abort()
    for (const id of pointers.keys()) if (input.hasPointerCapture?.(id)) input.releasePointerCapture(id)
    if (pointers.size) controller.endGesture(false)
    pointers.clear(); pressed.clear()
    clearTimeout(timer)
    if (holding) {holding = false; controller.endGesture(false)}
    for (const gesture of gestures) gesture.dispose?.()
  }
}

/** Drags pan the map with one pointer; the controller flings on release (its `inertia`). */
export function dragPan(): Gesture {
  return {
    move(event, context) {
      if (context.pointers.size === 1 && context.pointers.has(event.pointerId) && (context.dx || context.dy)) context.controller.drag(context.dx, context.dy, event.timeStamp || undefined)
    },
  }
}

/** Two pointers zoom about their middle and pan as it moves. 0.18.0: the zoom goes on when flicked (`InertiaOptions.zoom`). */
export function pinchZoom(): Gesture {
  let distance = 0, cx = 0, cy = 0
  const measure = (pointers: ReadonlyMap<number, Pixel>) => {
    const it = pointers.values(), a = it.next().value!, b = it.next().value!
    distance = Math.hypot(a[0] - b[0], a[1] - b[1]); cx = (a[0] + b[0]) / 2; cy = (a[1] + b[1]) / 2
  }
  return {
    down(_, context) {if (context.pointers.size === 2) measure(context.pointers)},
    up(_, context) {if (context.pointers.size === 2) measure(context.pointers)},
    move(event, context) {
      if (context.pointers.size !== 2 || !context.pointers.has(event.pointerId)) return
      const before = distance, bx = cx, by = cy
      measure(context.pointers)
      const controller = context.controller
      if (before > 0 && distance > 0) controller.zoomGesture(controller.camera.zoom + Math.log2(distance / before), [bx, by], event.timeStamp || undefined)
      controller.drag(cx - bx, cy - by, event.timeStamp || undefined)
    },
  }
}

export interface WheelZoomOptions {
  /** Zoom levels per wheel pixel. Default 1/450. */
  sensitivity?: number
  /**
   * 0.25.0 (paradox): zoom levels per notch of a mouse wheel, for a page that had a fixed step per notch, a notch
   * taken as 100 CSS pixels of `deltaY` (Chromium's and Safari's step; Firefox's three lines are 48): the same as
   * `sensitivity: step / 100`. `sensitivity` wins when both are given.
   */
  step?: number
  /** For a trackpad pinch (a wheel event with ctrlKey). Default: `sensitivity`. */
  pinchSensitivity?: number
  /** The largest wheel step taken, in pixels. Default 200. */
  maxDelta?: number
  /** The camera settles this long after the last wheel event. Default 120. */
  settleMs?: number
  /**
   * 0.19.0: a mouse wheel's steps glide rather than jump: every step adds to a target zoom, and the camera eases to it
   * about the pointer (an animated zoom, decelerating; the point under the pointer stays exactly in place). Steps that
   * come while it moves add to where it is going. True for a glide of 220 ms; `{durationMs}` for another. Off by
   * default (each step zooms at once, as before). Under reduced motion it zooms at once. A trackpad's wheel events,
   * which come with their own inertia, are many small steps and glide the same.
   */
  inertia?: boolean | {durationMs?: number}
}
const easeOut = (t: number) => 1 - (1 - t) ** 3
/** The wheel (and a trackpad pinch) zooms about the pointer. */
export function wheelZoom(options: WheelZoomOptions = {}): Gesture {
  const glide = options.inertia ? (options.inertia === true ? 220 : options.inertia.durationMs ?? 220) : 0
  // The zoom a glide is going to, and the number of the glide (a glide that ends or is stopped clears `target` only
  // when it is still the latest).
  let target = NaN, glides = 0
  return {
    wheel(event, context) {
      event.preventDefault()
      const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? context.input.getBoundingClientRect().height : 1
      const limit = options.maxDelta ?? 200
      const sensitivity = (event.ctrlKey ? options.pinchSensitivity : undefined) ?? options.sensitivity ?? (options.step !== undefined ? options.step / 100 : 1 / 450)
      const delta = -Math.max(-limit, Math.min(limit, event.deltaY * units)) * sensitivity, controller = context.controller
      if (!glide) {
        context.hold(options.settleMs ?? 120)
        controller.zoomBy(delta, context.local(event), 'gesture')
        return
      }
      const limits = controller.limits ?? DEFAULT_ZOOM_LIMITS, from = target === target ? target : controller.camera.zoom
      target = Math.max(limits.min, Math.min(limits.max, from + delta))
      const glideNumber = ++glides
      void controller.animateZoom(target - controller.camera.zoom, context.local(event), {durationMs: glide, easing: easeOut}).then(() => {
        if (glideNumber === glides) target = NaN
      })
    },
  }
}

export interface KeyboardOptions {
  /** Pixels an arrow key pans. Default 40. */
  panStep?: number
  /** Zoom levels + and − change. Default 0.3. */
  zoomStep?: number
  /** The camera Home goes to; without it Home does nothing. */
  home?(): Camera
  /**
   * How Home and the zoom keys move. Default: at once (durationMs 0). 0.23.0: a move at once is held as the arrow keys'
   * are (`settleMs`), so keys pressed one after another settle once, as `mountMapView` always did; an animated one
   * settles when it arrives.
   */
  transition?: CameraTransition
  /** The camera settles this long after the last key. Default 120. 0.23.0: 0 settles at once (no timer). */
  settleMs?: number
}
/** Arrow keys pan, + and − zoom about the middle, Home goes home. The options are read at every key. */
export function keyboardNav(options: KeyboardOptions = {}): Gesture {
  return {
    key(event, context) {
      const controller = context.controller, settle = options.settleMs ?? 120
      // A move at once, held as a gesture until `settle` after the last key (or settled now when it is 0).
      const held = (move: () => void) => {
        if (settle > 0) {context.hold(settle); move()}
        else {controller.beginGesture(); move(); controller.endGesture(false)}
        return true
      }
      switch (event.key) {
        case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown': {
          const step = options.panStep ?? 40, k = event.key
          return held(() => controller.pan(k === 'ArrowLeft' ? step : k === 'ArrowRight' ? -step : 0, k === 'ArrowUp' ? step : k === 'ArrowDown' ? -step : 0, 'gesture'))
        }
        case '+': case '=': case '-': {
          const how = options.transition ?? {durationMs: 0}, zoom = (event.key === '-' ? -1 : 1) * (options.zoomStep ?? 0.3)
          if ((how.durationMs ?? 400) > 0) {void controller.animateZoom(zoom, undefined, how); return true}
          return held(() => controller.zoomBy(zoom, undefined, 'gesture'))
        }
        case 'Home': {
          if (!options.home) return
          const how = options.transition ?? {durationMs: 0}, home = options.home()
          if ((how.durationMs ?? 400) > 0) {void controller.animateTo(home, how); return true}
          return held(() => controller.jumpTo(home, 'gesture'))
        }
      }
    },
  }
}

export interface DoubleTapOptions {
  /** Zoom levels a double tap adds (with Shift, takes away). Default 1. */
  step?: number
  /** Most milliseconds between the taps. Default 300. */
  withinMs?: number
  /** Most CSS pixels between the taps, and travelled during each. Default 20 and 5. */
  distance?: number
  travel?: number
  transition?: CameraTransition
}
/** A double tap or double click zooms in about it (Shift: out), animated. */
export function doubleTapZoom(options: DoubleTapOptions = {}): Gesture {
  let at = -Infinity, x = 0, y = 0
  return {
    up(event, context) {
      if (event.type !== 'pointerup' || context.pinched || context.travel >= (options.travel ?? 5) || context.pointers.size) return
      const [px, py] = context.local(event), time = event.timeStamp
      if (time - at <= (options.withinMs ?? 300) && Math.hypot(px - x, py - y) <= (options.distance ?? 20)) {
        at = -Infinity
        void context.controller.animateZoom((event.shiftKey ? -1 : 1) * (options.step ?? 1), [px, py], options.transition ?? {durationMs: 250})
        return true
      }
      at = time; x = px; y = py
    },
  }
}

export interface PickGestureOptions {
  /** A tap or click: the pointer went down and up without travelling `travelLimit` pixels, and with one pointer only. */
  onPick?(pixel: Pixel, event: PointerEvent): void
  /** The pointer hovers (no button down) at a pixel, or left the input (null). */
  onHover?(pixel: Pixel | null, event: PointerEvent): void
  /** Default 5 CSS pixels. */
  travelLimit?: number
}
const TAP_PICK = /* @__PURE__ */ Symbol.for('orbcraft.tapPick')
/** 0.19.0: whether a gesture was made by `tapPick` (`mountCameraView` warns in development when one is listed and `onPick` is given too). */
export function isTapPick(gesture: Gesture): boolean {
  return (gesture as {[TAP_PICK]?: true})[TAP_PICK] === true
}
/** Taps and hovers, for picking (`./overlays/pick`). After `doubleTapZoom`, the second tap of a double tap zooms and is not picked (the first is). */
export function tapPick(options: PickGestureOptions): Gesture {
  const gesture: Gesture & {[TAP_PICK]: true} = {
    [TAP_PICK]: true,
    move(event, context) {if (!context.pointers.size && options.onHover) options.onHover(context.local(event), event)},
    leave(event) {options.onHover?.(null, event)},
    up(event, context) {
      if (context.pointers.size || context.pinched || event.type !== 'pointerup' || context.travel >= (options.travelLimit ?? 5)) return
      options.onPick?.(context.local(event), event)
    },
  }
  return gesture
}

/**
 * Drag, pinch, wheel and keys. 0.23.0: `mountMapView` and React's `PlanetCanvas` are built on these (the one implementation
 * of map gestures). Add `doubleTapZoom()` and `tapPick()` as wanted.
 */
export function defaultGestures(options: {wheel?: WheelZoomOptions; keys?: KeyboardOptions} = {}): Gesture[] {
  return [dragPan(), pinchZoom(), wheelZoom(options.wheel), keyboardNav(options.keys)]
}

export interface RotateGestureOptions {
  /** Degrees two pointers must turn before the map turns with them, so that a pinch does not turn it. Default 8. */
  threshold?: number
  /**
   * The key held while one pointer drags to turn the map about the middle of the view; null for none. Default
   * 'altKey'. (Put the gesture before `dragPan` so that such a drag does not also pan.)
   */
  dragModifier?: 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey' | null
  /** Degrees Shift + ← / → turn the map; Shift + ↑ turns north up. 0 for no keys. Default 15. */
  keyStep?: number
  /** How the keys turn it. Default: at once. */
  transition?: CameraTransition
}
/**
 * 0.18.0: turning the map (`Camera.bearing`, under a camera model that turns: `rotatingCameras`). Two pointers that
 * twist turn it about their middle; a drag with `dragModifier` turns it about the middle of the view; Shift + ← / →
 * turn it by `keyStep` and Shift + ↑ turns north up. Put it before `dragPan` and `keyboardNav` in the list
 * (`[rotateGesture(), ...defaultGestures()]`): it takes the events it uses, and the others then do not see them.
 */
export function rotateGesture(options: RotateGestureOptions = {}): Gesture {
  const threshold = options.threshold ?? 8, modifier = options.dragModifier === undefined ? 'altKey' : options.dragModifier
  let angle = NaN, twisted = 0, turning = false
  const twistOf = (pointers: ReadonlyMap<number, Pixel>) => {
    const it = pointers.values(), a = it.next().value!, b = it.next().value!
    return Math.atan2(b[1] - a[1], b[0] - a[0]) * DEG
  }
  // Turns the map clockwise on the screen by `delta` degrees about the pixel `about` (y down: clockwise is positive).
  const turn = (context: GestureContext, delta: number, about: Pixel) => {
    const controller = context.controller, camera = controller.camera, viewport = context.input.getBoundingClientRect()
    const cx = viewport.width / 2, cy = viewport.height / 2, r = delta / DEG, c = Math.cos(r), s = Math.sin(r)
    controller.jumpTo({...camera, bearing: (camera.bearing ?? 0) - delta}, 'gesture')
    // Turning about the middle took the point at `about` round it; pan it back.
    const x = about[0] - cx, y = about[1] - cy
    controller.pan(about[0] - (cx + x * c - y * s), about[1] - (cy + x * s + y * c), 'gesture')
  }
  return {
    down(event, context) {
      if (context.pointers.size === 2) {angle = twistOf(context.pointers); twisted = 0}
      turning = context.pointers.size === 1 && !!modifier && event[modifier]
      return turning
    },
    up(_, context) {
      turning = false
      angle = context.pointers.size === 2 ? twistOf(context.pointers) : NaN
    },
    move(event, context) {
      const pointers = context.pointers
      if (turning && pointers.size === 1 && pointers.has(event.pointerId)) {
        const box = context.input.getBoundingClientRect(), [x, y] = pointers.get(event.pointerId)!, cx = box.width / 2, cy = box.height / 2
        const delta = (Math.atan2(y - cy, x - cx) - Math.atan2(y - context.dy - cy, x - context.dx - cx)) * DEG
        turn(context, wrapLongitude(delta), [cx, cy])
        return true
      }
      if (pointers.size !== 2 || !pointers.has(event.pointerId) || angle !== angle) return
      const now = twistOf(pointers), delta = shorterTurn(angle, now)
      angle = now
      twisted += delta
      if (Math.abs(twisted) < threshold) return
      const it = pointers.values(), a = it.next().value!, b = it.next().value!
      // Past the threshold the map takes up the whole twist at once, then follows it.
      turn(context, Math.abs(twisted - delta) < threshold ? twisted : delta, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])
    },
    key(event, context) {
      const step = options.keyStep ?? 15
      if (!step || !event.shiftKey) return
      const controller = context.controller, camera = controller.camera, how = options.transition ?? {durationMs: 0}
      const bearing = event.key === 'ArrowLeft' ? (camera.bearing ?? 0) - step : event.key === 'ArrowRight' ? (camera.bearing ?? 0) + step : event.key === 'ArrowUp' ? 0 : NaN
      if (bearing !== bearing) return
      void controller.animateTo({...camera, bearing}, how)
      return true
    },
  }
}

export interface ElementZoomOptions {
  /** The zoom now (read at every step); the page owns it. */
  zoom(): number
  /** Zoom to `zoom` keeping the point under `anchor` (CSS pixels of the element's box) in place: the page's camera does it. */
  onZoom(zoom: number, anchor: Pixel): void
  /** The middle of two fingers moved (a pinch pans as it zooms), or a gesture of the list panned; CSS pixels. */
  onPan?(dx: number, dy: number): void
  /** A gesture began changing the zoom (true), or everything ended (false): draw cheaper frames meanwhile, settle after. */
  onActive?(active: boolean): void
  /** Clamp the zoom; default none (the page clamps in `onZoom`). */
  limits?: ZoomLimits
  /** The wheel's options (`wheelZoom`); false for no wheel. */
  wheel?: WheelZoomOptions | false
  /** Only wheel events this accepts zoom (and have their default prevented): `event.ctrlKey || focused`, say. */
  wheelWhen?(event: WheelEvent): boolean
  /** Two-finger pinch; default true. */
  pinch?: boolean
  /**
   * 0.26.0 (azeroth): one pointer pans: every drag step goes to `onPan` (`dragPan()`, the same gesture as a map's, listed
   * after `gestures` so that a gesture of the page that takes a drag (an editor's) keeps it by returning true).
   * Default false. `attachPanZoomGestures` sets it.
   */
  pan?: boolean
  /** More gestures after the wheel and the pinch (`keyboardNav()`, `doubleTapZoom()`): they drive the same callbacks. */
  gestures?: readonly Gesture[]
  /** True to skip animated zooms (a wheel with `inertia`, a double tap). Default: `prefers-reduced-motion: reduce`. */
  reducedMotion?(): boolean
  /** The element whose box the pixels are measured from; default the element. */
  host?: Element
  onInput?(time: number): void
  /** As `AttachGesturesOptions.captureAfter` (0.25.0): a click on a child of the element reaches it. Default 5. */
  captureAfter?: number
}

/**
 * 0.24.0: a `CameraController` for a page that keeps its own camera (azeroth's map): the zoom is read from `zoom()` and
 * every change goes to `onZoom` / `onPan`, so the gestures of this module (`wheelZoom`, `pinchZoom`, `keyboardNav`,
 * `doubleTapZoom`) drive it unchanged. It has no projection: `fit` and `setModel` throw, `model` throws when read,
 * `fling` does nothing (no inertia); `jumpTo` and `animateTo` take only the camera's zoom.
 */
export function elementZoomController(element: Element, options: ElementZoomOptions): CameraController {
  let limits = options.limits, depth = 0, reported = false, animation = 0, handle: number | undefined
  const reduced = options.reducedMotion ?? (() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  const middle = (): Pixel => {const r = element.getBoundingClientRect(); return [r.width / 2, r.height / 2]}
  const clamp = (zoom: number) => limits ? Math.max(limits.min, Math.min(limits.max, zoom)) : zoom
  const touch = () => {if (!reported) {reported = true; options.onActive?.(true)}}
  const settle = () => {if (!depth && handle === undefined && reported) {reported = false; options.onActive?.(false)}}
  const zoomTo = (zoom: number, anchor?: Pixel) => {touch(); options.onZoom(clamp(zoom), anchor ?? middle()); settle()}
  const stop = () => {
    animation++
    if (handle !== undefined) {cancelAnimationFrame(handle); handle = undefined}
  }
  const animateZoom = (delta: number, anchor?: Pixel, transition: CameraTransition = {}): Promise<boolean> => {
    stop()
    const from = options.zoom(), to = clamp(from + delta), at = anchor ?? middle(), ms = transition.durationMs ?? 400
    if (reduced() || ms <= 0 || typeof requestAnimationFrame !== 'function') {zoomTo(to, at); return Promise.resolve(true)}
    const number = ++animation, ease = transition.easing ?? easeOut, start = performance.now()
    touch()
    return new Promise(done => {
      const step = (now: number) => {
        if (number !== animation) {done(false); return}
        const t = Math.min(1, (now - start) / ms)
        options.onZoom(from + (to - from) * ease(t), at)
        if (t < 1) {handle = requestAnimationFrame(step); return}
        handle = undefined
        settle()
        done(true)
      }
      handle = requestAnimationFrame(step)
    })
  }
  const unsupported = (name: string) => () => {throw new TypeError(`elementZoomController: ${name} needs a camera model (use createCameraController)`)}
  return {
    get camera(): Camera {return {longitude: 0, latitude: 0, zoom: options.zoom()}},
    get model(): never {return unsupported('model')()},
    get limits() {return limits ?? {min: -Infinity, max: Infinity}},
    get active() {return depth > 0 || handle !== undefined},
    jumpTo(camera) {stop(); zoomTo(camera.zoom)},
    pan(dx, dy) {stop(); touch(); options.onPan?.(dx, dy); settle()},
    zoomTo(zoom, anchor) {stop(); zoomTo(zoom, anchor)},
    zoomBy(delta, anchor) {stop(); zoomTo(options.zoom() + delta, anchor)},
    animateTo: (camera, transition) => animateZoom(camera.zoom - options.zoom(), undefined, transition),
    animateZoom,
    fit: unsupported('fit'),
    centreOn: unsupported('centreOn'),
    fling() {},
    stop() {stop(); settle()},
    beginGesture() {if (!depth++) stop()},
    drag(dx, dy) {touch(); options.onPan?.(dx, dy)},
    zoomGesture(zoom, anchor) {touch(); options.onZoom(clamp(zoom), anchor)},
    endGesture() {if (depth > 0 && !--depth) settle()},
    setModel: unsupported('setModel'),
    setLimits(next) {limits = next},
    dispose() {stop(); depth = 0; settle()},
  }
}

/**
 * 0.24.0: wheel and pinch zoom on any element, for a page whose camera is its own and not `mountMapView` /
 * `PlanetCanvas` (azeroth's map): the same `wheelZoom` and `pinchZoom` as every map, through `elementZoomController`.
 * Returns a function that removes the listeners. Set `touch-action: none` on the element for the pinch.
 *
 * ```ts
 * const detach = attachZoomGestures(frame, {zoom: () => camera.zoom, onZoom: (zoom, anchor) => setCamera(zoomCamera(camera, zoom, anchor)),
 *   wheelWhen: event => event.ctrlKey || document.activeElement === frame, onActive: active => setZooming(active)})
 * ```
 */
export function attachZoomGestures(element: Element, options: ElementZoomOptions): () => void {
  const controller = elementZoomController(options.host ?? element, options)
  const list: Gesture[] = []
  if (options.pinch !== false) list.push(pinchZoom())
  if (options.wheel !== false) {
    const wheel = wheelZoom(options.wheel || {}), when = options.wheelWhen
    list.push(when ? {wheel: (event, context) => when(event) ? wheel.wheel!(event, context) : undefined} : wheel)
  }
  list.push(...options.gestures ?? [])
  if (options.pan) list.push(dragPan())
  const detach = attachGestures(element, controller, list, {host: options.host, onInput: options.onInput, captureAfter: options.captureAfter})
  return () => {detach(); controller.dispose()}
}

/**
 * 0.26.0 (azeroth's `editorGesture`): one pointer pans, two zoom and pan about their middle, the wheel zooms: the
 * element-level gestures of a page that keeps its own camera, in the one implementation of `attachZoomGestures`
 * (`pan: true`): `onPan(dx, dy)` gets the drag steps in CSS pixels, `onZoom` the zoom and its anchor. Gestures of the
 * page (`gestures`) are asked before the pan, so one that takes a drag (an editor's brush) keeps it.
 *
 * ```ts
 * attachPanZoomGestures(svg, {zoom: () => view.zoom, onZoom: (zoom, anchor) => setView(zoomAbout(view, zoom, anchor)),
 *   onPan: (dx, dy) => setView(panBy(view, dx, dy)), gestures: [editorGesture]})
 * ```
 */
export function attachPanZoomGestures(element: Element, options: ElementZoomOptions & {onPan(dx: number, dy: number): void}): () => void {
  return attachZoomGestures(element, {...options, pan: options.pan ?? true})
}
