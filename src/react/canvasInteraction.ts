import {createProjection, invertPoint, normalizeCamera, panCamera, zoomCamera} from '../core/projection'
import {resolveQuality} from '../core/quality'
import type {Camera, LonLat, Pixel} from '../core/types'
import type {VectorHit} from '../render/vectors'
import type {PlanetCanvasProps} from './PlanetCanvas'

type InteractionProps = Pick<PlanetCanvasProps,
  'projection' | 'zoomLimits' | 'quality' | 'onCameraChange' | 'onSurfaceEdit' | 'onSelect'>

export function bindCanvasInteraction(
  element: HTMLElement,
  latest: {current: InteractionProps},
  camera: {current: Camera},
  setInteracting: (active: boolean) => void,
  pick: (pixel: Pixel) => VectorHit | null,
) {
  let frame: number | null = null
  const pointers = new Map<number, {x: number; y: number}>()
  let travelled = 0, pinched = false, lastEdit: LonLat | null = null, wheelTimer: ReturnType<typeof setTimeout> | null = null
  const size = () => ({width: element.clientWidth, height: element.clientHeight})
  const point = (event: {clientX: number; clientY: number}): [number, number] => {const rect = element.getBoundingClientRect(); return [event.clientX - rect.left, event.clientY - rect.top]}
  const publish = () => {
    if (frame !== null) return
    frame = requestAnimationFrame(() => {frame = null; latest.current.onCameraChange(camera.current)})
  }
  const pan = (dx: number, dy: number) => {const p = latest.current; camera.current = panCamera(camera.current, p.projection, size(), dx, dy, p.zoomLimits); publish()}
  const zoom = (delta: number, anchor: [number, number]) => {const p = latest.current; camera.current = zoomCamera(camera.current, p.projection, size(), camera.current.zoom + delta, anchor, p.zoomLimits); publish()}
  const pair = () => {const [a, b] = [...pointers.values()]; return {distance: Math.hypot(b.x - a.x, b.y - a.y), center: [(a.x + b.x) / 2, (a.y + b.y) / 2] as [number, number]}}
  const edit = (event: PointerEvent, phase: 'start' | 'move' | 'end') => {const p = latest.current, position = invertPoint(createProjection(p.projection, camera.current, size()), p.projection, point(event)); if (phase === 'end') {if (lastEdit) p.onSurfaceEdit?.(lastEdit, phase); lastEdit = null} else if (position && (phase === 'start' || lastEdit)) {lastEdit = position; p.onSurfaceEdit?.(position, phase)}}
  const down = (event: PointerEvent) => {
    if (event.button !== 0) return
    element.focus(); element.setPointerCapture(event.pointerId)
    if (!pointers.size) {travelled = 0; pinched = false; lastEdit = null}
    pointers.set(event.pointerId, {x: event.clientX, y: event.clientY})
    if (pointers.size > 1) pinched = true
    setInteracting(true)
    if (latest.current.onSurfaceEdit) edit(event, 'start')
  }
  const move = (event: PointerEvent) => {
    const previous = pointers.get(event.pointerId)
    if (!previous) return
    if (latest.current.onSurfaceEdit) {edit(event, 'move'); return}
    const before = pointers.size === 2 ? pair() : null
    pointers.set(event.pointerId, {x: event.clientX, y: event.clientY})
    travelled += Math.hypot(event.clientX - previous.x, event.clientY - previous.y)
    if (before) {
      const after = pair(), rect = element.getBoundingClientRect()
      if (before.distance > 0 && after.distance > 0) zoom(Math.log2(after.distance / before.distance), [before.center[0] - rect.left, before.center[1] - rect.top])
      pan(after.center[0] - before.center[0], after.center[1] - before.center[1])
    } else if (pointers.size === 1) pan(event.clientX - previous.x, event.clientY - previous.y)
  }
  const up = (event: PointerEvent) => {
    if (!pointers.has(event.pointerId)) return
    pointers.delete(event.pointerId)
    if (latest.current.onSurfaceEdit) {edit(event, 'end'); setInteracting(false); return}
    if (!pointers.size) {
      setInteracting(false); publish()
      if (!pinched && travelled < 5 && event.type === 'pointerup') {
        const p = latest.current, pixel = point(event), position = invertPoint(createProjection(p.projection, camera.current, size()), p.projection, pixel)
        if (position) {
          const hit = pick(pixel)
          p.onSelect?.(hit ? {layerId: hit.layerId, featureId: hit.feature.id, position} : null, position)
        }
      }
    }
  }
  const wheel = (event: WheelEvent) => {
    event.preventDefault(); setInteracting(true)
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1)
    zoom(-Math.max(-200, Math.min(200, delta)) / 450, point(event))
    if (wheelTimer) clearTimeout(wheelTimer)
    wheelTimer = setTimeout(() => setInteracting(false), resolveQuality(latest.current.quality).refineDelayMs)
  }
  const key = (event: KeyboardEvent) => {
    const center: [number, number] = [element.clientWidth / 2, element.clientHeight / 2]
    switch (event.key) {
      case 'ArrowLeft': pan(40, 0); break
      case 'ArrowRight': pan(-40, 0); break
      case 'ArrowUp': pan(0, 40); break
      case 'ArrowDown': pan(0, -40); break
      case '+': case '=': zoom(.3, center); break
      case '-': zoom(-.3, center); break
      case 'Home': camera.current = normalizeCamera({longitude: 0, latitude: 0, zoom: 1}, latest.current.projection, latest.current.zoomLimits); publish(); break
      default: return
    }
    event.preventDefault()
  }
  element.addEventListener('pointerdown', down); element.addEventListener('pointermove', move)
  element.addEventListener('pointerup', up); element.addEventListener('pointercancel', up); element.addEventListener('lostpointercapture', up)
  element.addEventListener('wheel', wheel, {passive: false}); element.addEventListener('keydown', key)
  return () => {
    element.removeEventListener('pointerdown', down); element.removeEventListener('pointermove', move)
    element.removeEventListener('pointerup', up); element.removeEventListener('pointercancel', up); element.removeEventListener('lostpointercapture', up)
    element.removeEventListener('wheel', wheel); element.removeEventListener('keydown', key)
    if (wheelTimer) clearTimeout(wheelTimer)
    if (frame !== null) {cancelAnimationFrame(frame); frame = null}
  }
}
