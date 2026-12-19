import {bindCanvasInteraction} from './canvasInteraction'
import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import {createProjection, normalizeCamera} from '../core/projection'
import {DEFAULT_ZOOM_LIMITS, type Camera, type LonLat, type MapSelection, type Planet, type ProjectionId, type VectorLayer, type ZoomLimits} from '../core/types'
import {DEFAULT_CANVAS_STYLE, drawVectors, pickVector, type CanvasStyle, type DrawVectorsOptions, type VectorHit} from '../render/vectors'
import {useTerrainEngine} from './useTerrainEngine'
import type {ElevationGrid} from '../core/elevationGrid'
import {DEFAULT_TERRAIN_STYLE, renderTerrain, type TerrainStyle} from '../terrain/render'
import type {SurfaceLayer} from '../core/scene'
import {resolveQuality, type QualityOptions} from '../core/quality'
import type {Gesture} from '../view/gestures'
import type {CameraController, InertiaOptions} from '../view/controller'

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
  /** Pass viewGeometry from ./overlays to cull off-screen linework before projecting and picking. */
  vectorView?: DrawVectorsOptions['view']
  zoomLimits?: ZoomLimits
  selection?: MapSelection | null
  onSelect?: (selection: MapSelection | null, position: LonLat) => void
  onTerrainStatus?: (status: 'loading' | 'ready' | 'error', message?: string) => void
  className?: string
  style?: React.CSSProperties
  surfaceLayers?: readonly SurfaceLayer[]
  onSurfaceEdit?: (position: LonLat, phase: 'start' | 'move' | 'end') => void
  quality?: QualityOptions
  /**
   * 0.23.0: the map's gestures (`./view/interact`: `dragPan`, `pinchZoom`, `wheelZoom`, `keyboardNav`, `rotateGesture`,
   * `doubleTapZoom` or one's own). Default `defaultGestures()` with the wheel settling after `quality.refineDelayMs`.
   * Surface editing (`onSurfaceEdit`) comes before them and selecting (`onSelect`) after. A new list re-binds the input.
   */
  gestures?: readonly Gesture[]
  /** 0.23.0: a fling after a drag (`InertiaOptions`). Default false (none), as before. A new value re-binds the input. */
  inertia?: InertiaOptions | false
}
/** Controlled camera, internal animation-frame coalescing, no application state. */
export function PlanetCanvas({layers = EMPTY_LAYERS, terrainStyle = DEFAULT_TERRAIN_STYLE, canvasStyle = DEFAULT_CANVAS_STYLE, zoomLimits = DEFAULT_ZOOM_LIMITS, selection = null, ...props}: PlanetCanvasProps) {
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), terrainCanvas = useRef<HTMLCanvasElement>(null)
  const current = {layers, terrainStyle, canvasStyle, zoomLimits, selection, ...props}
  const latest = useRef(current)
  const [viewport, setViewport] = useState({width: 1, height: 1}), measured = useRef(viewport)
  measured.current = viewport
  const [interacting, setInteracting] = useState(false)
  const camera = useRef(props.camera), hits = useRef<VectorHit[]>([]), controller = useRef<CameraController | null>(null)
  const framing = useRef<{projection?: ProjectionId; zoomLimits?: ZoomLimits}>({})
  const sequence = useRef(0)
  useLayoutEffect(() => {latest.current = current})
  useLayoutEffect(() => {
    // The camera the page passes back is the one the controller reported: under the same projection and limits, leave
    // the controller as it is (a fling goes on).
    const frame = framing.current
    if (props.camera === camera.current && frame.projection === props.projection && frame.zoomLimits === zoomLimits) return
    framing.current = {projection: props.projection, zoomLimits}
    camera.current = normalizeCamera(props.camera, props.projection, zoomLimits)
    controller.current?.jumpTo(camera.current, 'api')
  }, [props.camera, props.projection, zoomLimits])
  useLayoutEffect(() => {
    const element = host.current!
    const observer = new ResizeObserver(([entry]) => setViewport({width: Math.max(1, entry.contentRect.width), height: Math.max(1, entry.contentRect.height)}))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const {engine: terrainEngine, error: terrainError, hasSurface} = useTerrainEngine(terrainCanvas, latest, props)
  useEffect(() => {
    const context = canvas.current!.getContext('2d')!
    const projection = createProjection(props.projection, camera.current, viewport)
    const started = performance.now(), quality = resolveQuality(props.quality), ratio = Math.min(window.devicePixelRatio, quality.pixelRatio)
    hits.current = drawVectors(context, projection, viewport, ratio, layers, hasSurface ? {...canvasStyle, ocean: 'transparent'} : canvasStyle, interacting ? Math.ceil(camera.current.zoom) : null, selection, quality.labelLimit, {view: props.vectorView})
    canvas.current!.dataset.camera = JSON.stringify(camera.current)
    canvas.current!.dataset.projection = props.projection
    canvas.current!.dataset.renderCount = String(Number(canvas.current!.dataset.renderCount ?? 0) + 1)
    canvas.current!.dataset.quality = props.quality?.preset ?? 'balanced'
    canvas.current!.dataset.cpuMs = String(performance.now() - started)
  }, [props.camera, props.projection, props.quality, props.vectorView, layers, canvasStyle, selection, viewport, interacting, hasSurface, zoomLimits])
  useEffect(() => {
    const quality = resolveQuality(props.quality), ratio = Math.min(window.devicePixelRatio, quality.pixelRatio)
    let refineTimer: ReturnType<typeof setTimeout> | undefined
    if (hasSurface) {
      const scale = Math.min(ratio, (interacting ? quality.interactivePixels : quality.refinePixels) / Math.max(viewport.width, viewport.height))
      const width = Math.max(1, Math.round(viewport.width * scale)), height = Math.max(1, Math.round(viewport.height * scale))
      const request = {id: ++sequence.current, camera: camera.current, projection: props.projection, viewport, width, height, planet: props.planet, style: terrainStyle}
      // A freshly projected preview keeps terrain aligned during worker latency.
      const previewScale = Math.min(1, quality.previewPixels / Math.max(viewport.width, viewport.height))
      const previewWidth = Math.max(1, Math.round(viewport.width * previewScale)), previewHeight = Math.max(1, Math.round(viewport.height * previewScale))
      const preview = {...request, width: previewWidth, height: previewHeight}
      const rgba = renderTerrain(props.terrain, preview, props.surfaceLayers, undefined, true)
      const output = terrainCanvas.current!
      output.width = previewWidth; output.height = previewHeight
      output.getContext('2d')!.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, previewWidth, previewHeight), 0, 0)
      terrainEngine.current!.cancelPending()
      if (interacting || !quality.refineDelayMs) terrainEngine.current!.request(request)
      else refineTimer = setTimeout(() => terrainEngine.current!.request(request), quality.refineDelayMs)
    }
    return () => clearTimeout(refineTimer)
  }, [props.camera, props.projection, props.terrain, props.planet, props.surfaceLayers, props.quality, terrainStyle, viewport, interacting, hasSurface, zoomLimits])
  useEffect(() => {
    const bound = bindCanvasInteraction(host.current!, latest, camera, setInteracting,
      pixel => pickVector(canvas.current!.getContext('2d')!, hits.current, pixel), measured)
    controller.current = bound.controller
    return () => {controller.current = null; bound.dispose()}
  }, [props.gestures, props.inertia])
  return <div ref={host} className={props.className} role="region" aria-roledescription="interactive planetary map" aria-label={`${props.planet.name} · arrow keys pan, plus/minus zoom, Home resets`} tabIndex={0}
    style={{position: 'relative', overflow: 'hidden', touchAction: 'none', minHeight: 240, ...props.style}}>
    <canvas ref={terrainCanvas} aria-hidden="true" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}} />
    <canvas ref={canvas} aria-hidden="true" style={{position: 'absolute', inset: 0, width: '100%', height: '100%'}} />
    {terrainError ? <div role="alert" style={{position: 'absolute', bottom: 12, left: 12, color: '#ffe0a0'}}>Terrain: {terrainError}</div> : null}
  </div>
}
