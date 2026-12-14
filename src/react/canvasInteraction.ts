import {createProjection, invertPoint} from '../core/projection'
import {resolveQuality} from '../core/quality'
import type {Camera, LonLat, Pixel, Viewport} from '../core/types'
import type {VectorHit} from '../render/vectors'
import {createCameraController, type CameraController} from '../view/controller'
import {attachGestures, defaultGestures, tapPick, type Gesture} from '../view/gestures'
import {stateCameras} from '../view/index'
import type {PlanetCanvasProps} from './PlanetCanvas'

type InteractionProps = Pick<PlanetCanvasProps,
  'projection' | 'zoomLimits' | 'quality' | 'onCameraChange' | 'onSurfaceEdit' | 'onSelect' | 'gestures' | 'inertia'>

const HOME: Camera = {longitude: 0, latitude: 0, zoom: 1}

/**
 * PlanetCanvas's input (0.23.0, docs/interact-0230.md): a camera controller over the latest props' projection and zoom
 * limits and the gestures of `./view/gestures` (by default `defaultGestures()`: drag, pinch, wheel, keys; or the
 * `gestures` prop), between a surface-edit gesture (while `onSurfaceEdit` is set, a pointer edits rather than pans) and
 * a tap that selects. The camera is reported to `onCameraChange` once a frame; `camera.current` follows every change.
 */
export function bindCanvasInteraction(
  element: HTMLElement,
  latest: {current: InteractionProps},
  camera: {current: Camera},
  setInteracting: (active: boolean) => void,
  pick: (pixel: Pixel) => VectorHit | null,
  viewport?: {current: Viewport},
): {controller: CameraController; dispose(): void} {
  let frame: number | null = null, lastEdit: LonLat | null = null, editing = false, held = false, shown = false
  // 0.23.0: the size PlanetCanvas measured (its ResizeObserver) and draws with, rather than a layout read per move.
  const size = viewport ? () => viewport.current : () => ({width: element.clientWidth, height: element.clientHeight})
  const publish = () => {
    if (frame !== null) return
    frame = requestAnimationFrame(() => {frame = null; latest.current.onCameraChange(camera.current)})
  }
  const controller = createCameraController({
    model: stateCameras(() => latest.current),
    camera: camera.current,
    inertia: latest.current.inertia ?? false,
    reducedMotion: () => true,
    viewport: size,
    onChange(next, source) {
      camera.current = next
      if (source === 'api') return
      // 0.23.0: interacting begins with the first move, so a tap (a select) draws no cheaper frame and no extra terrain.
      if (held && !shown) {shown = true; setInteracting(true)}
      publish()
    },
    onActive(active) {
      held = active
      if (!active && shown) {shown = false; setInteracting(false)}
    },
    onSettle() {if (!editing) publish()},
  })
  const positionAt = (pixel: Pixel) => {const p = latest.current; return invertPoint(createProjection(p.projection, camera.current, size()), p.projection, pixel)}
  const surfaceEdit: Gesture = {
    down(event, context) {
      const edit = latest.current.onSurfaceEdit
      if (!edit) {editing = false; return}
      editing = true
      // An edit draws as a gesture does, as before 0.23.0 (the page changes its surface layers at every move).
      if (!shown) {shown = true; setInteracting(true)}
      const position = positionAt(context.local(event))
      lastEdit = position
      if (position) edit(position, 'start')
      return true
    },
    move(event, context) {
      const edit = latest.current.onSurfaceEdit
      if (!edit || !editing || !context.pointers.has(event.pointerId)) return
      const position = positionAt(context.local(event))
      if (position && lastEdit) {lastEdit = position; edit(position, 'move')}
      return true
    },
    up(_, context) {
      if (!editing) return
      if (lastEdit) latest.current.onSurfaceEdit?.(lastEdit, 'end')
      lastEdit = null
      if (!context.pointers.size) editing = false
      return true
    },
  }
  const select = tapPick({onPick(pixel) {
    const position = positionAt(pixel)
    if (!position) return
    const hit = pick(pixel)
    latest.current.onSelect?.(hit ? {layerId: hit.layerId, featureId: hit.feature.id, position} : null, position)
  }})
  const gestures = latest.current.gestures ?? defaultGestures({
    wheel: {get settleMs() {return resolveQuality(latest.current.quality).refineDelayMs}},
    keys: {home: () => HOME},
  })
  const detach = attachGestures(element, controller, [surfaceEdit, ...gestures, select])
  return {controller, dispose() {
    detach()
    controller.dispose()
    if (frame !== null) {cancelAnimationFrame(frame); frame = null}
  }}
}
