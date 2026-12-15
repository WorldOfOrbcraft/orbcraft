import type {Camera} from '../core/types'
import {dragPan, keyboardNav, pinchZoom, wheelZoom, type Gesture} from './gestures'

// The map's gestures with their options read from a state at every event (0.23.0, `mountMapView`): moved here in 0.26.0
// so that a page that mounts `mountCameraView` itself (arda, evo) takes the very same list instead of writing one.

/** What the gestures of `stateGestures` read from the state, each at the event that needs it. */
export interface StateGestureState {
  /** The camera Home goes to; default 0°, 0°, zoom 1. */
  homeCamera?: Camera
  /** Milliseconds after the last wheel event, and after the last key, that the camera settles. Defaults 120 (keys: `refineDelayMs`, then 120). */
  refineDelayMs?: number
  keyboardRefineDelayMs?: number
  /** Zoom levels + and − change. */
  zoomStep?: number
  /** `wheelZoom`'s sensitivity, the trackpad pinch's sensitivity and its largest step. */
  wheelSensitivity?: number
  pinchWheelSensitivity?: number
  wheelMaxDelta?: number
}

/**
 * Drag, pinch, wheel and keys (Home included) whose options come from `getState()` when an event needs them, so that a
 * page changes them between events. What `mountMapView` attaches, without its `tapPick`:
 *
 * ```ts
 * // from mountMapView({getState, onCameraChange, ...}) to mountCameraView (docs/view-0260.md)
 * mountCameraView(host, {model: stateCameras(getState), camera: getState().camera, gestures: stateGestures(getState),
 *   pick: {get travelLimit() {return getState().pickTravelLimit}}, onPick, onHover, onCameraFrame: onCameraChange, ...})
 * ```
 */
export function stateGestures(getState: () => StateGestureState): Gesture[] {
  const state = getState
  return [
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
  ]
}
