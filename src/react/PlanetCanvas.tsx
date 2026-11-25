import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import {createProjection, invertPoint, normalizeCamera, panCamera, zoomCamera} from '../core/projection'
import {DEFAULT_ZOOM_LIMITS, type Camera, type LonLat, type MapSelection, type Planet, type ProjectionId, type VectorLayer, type ZoomLimits} from '../core/types'
import {DEFAULT_CANVAS_STYLE, drawVectors, pickVector, type CanvasStyle, type VectorHit} from '../render/vectors'
import {TerrainEngine} from '../render/terrainEngine'
import type {ElevationGrid} from '../terrain/grid'
import {DEFAULT_TERRAIN_STYLE, renderTerrain, type TerrainStyle} from '../terrain/render'
import type {SurfaceLayer} from '../core/scene'
import {paintSurfaceLayers} from '../terrain/surface'
import {resolveQuality, type QualityOptions} from '../core/quality'

const EMPTY_LAYERS: readonly VectorLayer[] = []
export interface PlanetCanvasProps {
  planet: Planet
  camera: Camera
  projection: ProjectionId
  onCameraChange: (camera: Camera) => void
  layers?: readonly VectorLayer[]
  terrain?: ElevationGrid
  terrainStyle?: TerrainStyle
  canvasStyle?: CanvasStyle
  zoomLimits?: ZoomLimits
  selection?: MapSelection | null
  onSelect?: (selection: MapSelection | null, position: LonLat) => void
  onTerrainStatus?: (status: 'loading' | 'ready' | 'error', message?: string) => void
  className?: string
  style?: React.CSSProperties
  surfaceLayers?: readonly SurfaceLayer[]
  onSurfaceEdit?: (position: LonLat, phase: 'start' | 'move' | 'end') => void
  quality?: QualityOptions
}
/** Controlled camera, internal animation-frame coalescing, no application state. */
export function PlanetCanvas({layers = EMPTY_LAYERS, terrainStyle = DEFAULT_TERRAIN_STYLE, canvasStyle = DEFAULT_CANVAS_STYLE, zoomLimits = DEFAULT_ZOOM_LIMITS, selection = null, ...props}: PlanetCanvasProps) {
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), terrainCanvas = useRef<HTMLCanvasElement>(null)
  const current = {layers, terrainStyle, canvasStyle, zoomLimits, selection, ...props}
  const latest = useRef(current)
  const [viewport, setViewport] = useState({width: 1, height: 1})
  const [interacting, setInteracting] = useState(false)
  const [terrainError, setTerrainError] = useState<string | null>(null)
  const camera = useRef(props.camera), hits = useRef<VectorHit[]>([])
  const frame = useRef<number | null>(null), sequence = useRef(0)
  const terrainEngine = useRef<TerrainEngine | null>(null)
  const hasSurface = !!props.terrain || !!props.surfaceLayers?.length
  useLayoutEffect(() => {latest.current = current})
  useLayoutEffect(() => {camera.current = normalizeCamera(props.camera, props.projection, zoomLimits)}, [props.camera, props.projection, zoomLimits])
  useLayoutEffect(() => {
    const element = host.current!
    const observer = new ResizeObserver(([entry]) => setViewport({width: Math.max(1, entry.contentRect.width), height: Math.max(1, entry.contentRect.height)}))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const grid = props.terrain
    setTerrainError(null)
    const target = terrainCanvas.current!
    target.getContext('2d')!.clearRect(0, 0, target.width, target.height)
    if (!hasSurface) {terrainEngine.current?.dispose(); terrainEngine.current = null; return}
    latest.current.onTerrainStatus?.('loading')
    if (terrainEngine.current) {terrainEngine.current.setGrid(grid); return}
    const engine = new TerrainEngine(grid, result => {
      const output = terrainCanvas.current!
      output.width = result.width; output.height = result.height
      output.getContext('2d')!.putImageData(new ImageData(result.rgba as Uint8ClampedArray<ArrayBuffer>, result.width, result.height), 0, 0)
      output.dataset.frame = String(result.id)
      latest.current.onTerrainStatus?.('ready')
    }, message => {setTerrainError(message); latest.current.onTerrainStatus?.('error', message)})
    terrainEngine.current = engine
  }, [props.terrain, hasSurface])
  useEffect(() => terrainEngine.current?.setLayers(props.surfaceLayers), [hasSurface, props.surfaceLayers])
  useEffect(() => () => {terrainEngine.current?.dispose(); terrainEngine.current = null}, [])
  useEffect(() => {
    const context = canvas.current!.getContext('2d')!
    const projection = createProjection(props.projection, camera.current, viewport)
    const started = performance.now(), quality = resolveQuality(props.quality), ratio = Math.min(window.devicePixelRatio, quality.pixelRatio)
    hits.current = drawVectors(context, projection, viewport, ratio, layers, hasSurface ? {...canvasStyle, ocean: 'transparent'} : canvasStyle, interacting ? Math.ceil(camera.current.zoom) : null, selection, quality.labelLimit)
    canvas.current!.dataset.camera = JSON.stringify(camera.current)
    canvas.current!.dataset.projection = props.projection
    canvas.current!.dataset.renderCount = String(Number(canvas.current!.dataset.renderCount ?? 0) + 1)
    canvas.current!.dataset.quality = props.quality?.preset ?? 'balanced'
    let refineTimer: ReturnType<typeof setTimeout> | undefined
    if (hasSurface) {
      const scale = Math.min(ratio, (interacting ? quality.interactivePixels : quality.refinePixels) / Math.max(viewport.width, viewport.height))
      const width = Math.max(1, Math.round(viewport.width * scale)), height = Math.max(1, Math.round(viewport.height * scale))
      const request = {id: ++sequence.current, camera: camera.current, projection: props.projection, viewport, width, height, planet: props.planet, style: terrainStyle}
      // A freshly projected preview keeps terrain aligned during worker latency.
      const previewScale = Math.min(1, quality.previewPixels / Math.max(viewport.width, viewport.height))
      const previewWidth = Math.max(1, Math.round(viewport.width * previewScale)), previewHeight = Math.max(1, Math.round(viewport.height * previewScale))
      const preview = {...request, width: previewWidth, height: previewHeight}
      const base = props.terrain ? renderTerrain(props.terrain, preview) : new Uint8ClampedArray(previewWidth * previewHeight * 4)
      const rgba = props.surfaceLayers?.length ? paintSurfaceLayers(base, props.surfaceLayers, preview) : base
      const output = terrainCanvas.current!
      output.width = previewWidth; output.height = previewHeight
      output.getContext('2d')!.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, previewWidth, previewHeight), 0, 0)
      terrainEngine.current!.cancelPending()
      if (interacting || !quality.refineDelayMs) terrainEngine.current!.request(request)
      else refineTimer = setTimeout(() => terrainEngine.current!.request(request), quality.refineDelayMs)
    }
    canvas.current!.dataset.cpuMs = String(performance.now() - started)
    return () => clearTimeout(refineTimer)
  }, [props.camera, props.projection, props.terrain, props.planet, props.surfaceLayers, props.quality, layers, canvasStyle, terrainStyle, selection, viewport, interacting, hasSurface])
  useEffect(() => {
    const element = host.current!
    const pointers = new Map<number, {x: number; y: number}>()
    let travelled = 0, pinched = false, lastEdit: LonLat | null = null, wheelTimer: ReturnType<typeof setTimeout> | null = null
    const size = () => ({width: element.clientWidth, height: element.clientHeight})
    const point = (event: {clientX: number; clientY: number}): [number, number] => {const rect = element.getBoundingClientRect(); return [event.clientX - rect.left, event.clientY - rect.top]}
    const publish = () => {
      if (frame.current !== null) return
      frame.current = requestAnimationFrame(() => {frame.current = null; latest.current.onCameraChange(camera.current)})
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
            const hit = pickVector(canvas.current!.getContext('2d')!, hits.current, pixel)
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
      if (frame.current !== null) {cancelAnimationFrame(frame.current); frame.current = null}
    }
  }, [])
  return <div ref={host} className={props.className} role="region" aria-roledescription="interactive planetary map" aria-label={`${props.planet.name} · arrow keys pan, plus/minus zoom, Home resets`} tabIndex={0}
    style={{position: 'relative', overflow: 'hidden', touchAction: 'none', minHeight: 240, ...props.style}}>
    <canvas ref={terrainCanvas} aria-hidden="true" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}} />
    <canvas ref={canvas} aria-hidden="true" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}} />
    {terrainError ? <div role="alert" style={{position: 'absolute', bottom: 12, left: 12, color: '#ffe0a0'}}>Terrain: {terrainError}</div> : null}
  </div>
}
