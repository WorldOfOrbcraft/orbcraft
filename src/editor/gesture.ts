// The editor as a gesture of `./view/interact` (0.18.0): one more object in the list `attachGestures` or
// `mountCameraView` takes, so the camera's drag, pinch and wheel and the editor share one set of listeners. A press
// the editor takes (a vertex or feature grabbed, a vertex added) is not passed on, so the map does not pan under it;
// any other press is a pan, and under `addOn: 'click'` a press that did not move is a click that adds.
import type {Pixel, Viewport} from '../core/types'
import type {Gesture, GestureContext} from '../view/gestures'
import type {Camera} from '../core/types'
import type {VectorEditor, PointerDownAction} from './controller'
import type {EditorProjection} from './interact'

export interface EditorGestureOptions {
  /**
   * The projection (on a plane, the PlaneView) the input shows now. Default: the controller's camera model made for the
   * camera and the size of the input (`mapCameras`, `planeCameras`, `rotatingCameras`: a map of a sphere or a plane),
   * made again only when the camera or the size changes.
   */
  projection?(context: GestureContext): EditorProjection
  /** What a press must do for the editor to keep it from the gestures after this one. Default: drags, and adding or finishing. */
  claims?: readonly PointerDownAction[]
  /** Escape, Enter, Delete and Backspace, Ctrl/⌘ + Z, Ctrl/⌘ + Shift + Z and Ctrl + Y. Default true. */
  keys?: boolean
  /** Most milliseconds and CSS pixels between two clicks that finish a line or polygon. Default 300 and 6. */
  doubleClickMs?: number
  doubleClickPx?: number
}
const CLAIMS: readonly PointerDownAction[] = ['drag-vertex', 'insert-vertex', 'drag-feature', 'add', 'finish']

/** The editor as a gesture: put it before `dragPan` (`[editorGesture(editor), ...defaultGestures()]`). */
export function editorGesture(editor: VectorEditor, options: EditorGestureOptions = {}): Gesture {
  const claims = options.claims ?? CLAIMS, within = options.doubleClickMs ?? 300, near = options.doubleClickPx ?? 6
  let owner = -1, pending = -1, lastUp = -Infinity, lastX = 0, lastY = 0
  let camera: Camera | null = null, width = 0, height = 0, made: EditorProjection | null = null
  const projectionOf = (context: GestureContext): EditorProjection => {
    if (options.projection) return options.projection(context)
    const controller = context.controller, input = context.input, w = input.clientWidth, h = input.clientHeight
    if (!made || controller.camera !== camera || w !== width || h !== height) {
      const viewport: Viewport = {width: w, height: h}
      camera = controller.camera; width = w; height = h
      made = controller.model.project(camera, viewport)
    }
    return made
  }
  return {
    down(event, context) {
      if (context.pointers.size > 1) {
        // A second finger: a pinch, not an edit.
        if (owner >= 0 || pending >= 0) editor.pointerCancel()
        owner = pending = -1
        return
      }
      const result = editor.pointerDown(context.local(event), projectionOf(context))
      if (result.action === 'pending') pending = event.pointerId
      if (!claims.includes(result.action)) return
      owner = event.pointerId
      return true
    },
    move(event, context) {
      const pixel: Pixel = context.local(event)
      if (owner === event.pointerId) {editor.pointerMove(pixel, projectionOf(context)); return true}
      // A pending click learns that it moved (and became the host's pan); a hover shows the snap.
      if (pending === event.pointerId || !context.pointers.size) editor.pointerMove(pixel, projectionOf(context))
    },
    up(event, context) {
      const pixel = context.local(event), mine = owner === event.pointerId, waiting = pending === event.pointerId
      if (!mine && !waiting) return
      owner = pending = -1
      if (event.type !== 'pointerup') {editor.pointerCancel(); return true}
      const projection = projectionOf(context), before = editor.state
      editor.pointerUp(pixel, projection)
      const tool = editor.state.tool
      if (tool !== 'select' && tool !== 'point') {
        // A second click where the first was finishes a line or polygon (and a tool's own drawing).
        if (event.timeStamp - lastUp <= within && Math.hypot(pixel[0] - lastX, pixel[1] - lastY) <= near) {editor.finishDraft(projection); lastUp = -Infinity}
        else {lastUp = event.timeStamp; lastX = pixel[0]; lastY = pixel[1]}
      }
      return mine || editor.state !== before
    },
    leave() {if (owner < 0) editor.pointerLeave()},
    key(event, context) {
      if (options.keys === false) return
      const mod = event.ctrlKey || event.metaKey, key = event.key
      if (key === 'Escape') {editor.pointerCancel(); editor.cancelDraft(); owner = pending = -1; return true}
      if (key === 'Enter') return editor.finishDraft(projectionOf(context))
      if (key === 'Delete' || key === 'Backspace') return editor.deleteSelection()
      if (mod && (key === 'z' || key === 'Z')) {if (event.shiftKey) editor.redo(); else editor.undo(); return true}
      if (mod && (key === 'y' || key === 'Y')) {editor.redo(); return true}
    },
    dispose() {if (owner >= 0 || pending >= 0) editor.pointerCancel(); owner = pending = -1},
  }
}
