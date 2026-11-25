import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import * as THREE from 'three'
import type {PlanetCanvasProps} from '../react/PlanetCanvas'
import type {SurfaceLayer} from '../core/scene'
import {FrameBudget} from '../core/budget'
import {normalizeCamera} from '../core/projection'
import {applyCamera, PlanetObject, positionLonLat} from './PlanetObject'
import type {LonLat} from '../core/types'
import {resolveQuality} from '../core/quality'
export interface ThreeCanvasProps extends Omit<PlanetCanvasProps, 'projection'> {
  surfaceLayers?: readonly SurfaceLayer[]
  lod?: 'sphere' | 'quadtree'
  lighting?: boolean
  onSurfaceEdit?: (position: LonLat, phase: 'start' | 'move' | 'end') => void
}
export function ThreeCanvas(props: ThreeCanvasProps) {
  const antialias = resolveQuality(props.quality).antialias
  const host = useRef<HTMLDivElement>(null), latest = useRef(props), api = useRef<{update(): void} | null>(null)
  const [error, setError] = useState<string | null>(null)
  useLayoutEffect(() => {latest.current = props; api.current?.update()})
  useEffect(() => {
    const element = host.current!
    let renderer: THREE.WebGLRenderer
    try {renderer = new THREE.WebGLRenderer({antialias, alpha: true, powerPreference: 'high-performance'})}
    catch (error) {setError(String(error)); return}
    renderer.outputColorSpace = THREE.SRGBColorSpace; element.appendChild(renderer.domElement)
    const labels = document.createElement('canvas'); labels.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none'; element.appendChild(labels)
    const labelContext = labels.getContext('2d')!
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(36, 1, .001, 100), object = new PlanetObject(latest.current.planet)
    scene.add(object)
    let quality = resolveQuality(latest.current.quality), budget = new FrameBudget(Math.min(devicePixelRatio, quality.pixelRatio), Math.min(.75, devicePixelRatio, quality.pixelRatio))
    const raycaster = new THREE.Raycaster(), sphere = new THREE.Sphere(new THREE.Vector3(), 1)
    let frame: number | null = null, visible = true, disposed = false, count = 0, previousWidth = 0, previousHeight = 0, previousRatio = 0
    let lastCamera = '', lastCameraDrawEnd = -Infinity
    let settleTimer: ReturnType<typeof setTimeout> | undefined
    let terrain = latest.current.terrain, vectors = latest.current.layers, surface = latest.current.surfaceLayers, selection = latest.current.selection
    object.setTerrain(terrain); object.setVectors(vectors ?? [], selection); object.setSurfaceLayers(surface ?? [])
    function invalidate() {if (frame === null && !disposed) frame = requestAnimationFrame(draw)}
    function settle() {
      const reduced = budget.ratio !== budget.maximum
      budget.settle()
      lastCameraDrawEnd = -Infinity
      if (reduced) invalidate()
    }
    function draw() {
      frame = null; if (!visible || document.hidden) return
      const started = performance.now()
      const p = latest.current, width = Math.max(1, element.clientWidth), height = Math.max(1, element.clientHeight)
      const nextQuality = resolveQuality(p.quality)
      const maximumRatio = Math.min(devicePixelRatio, nextQuality.pixelRatio)
      if (maximumRatio !== budget.maximum || JSON.stringify(nextQuality) !== JSON.stringify(quality)) {
        quality = nextQuality
        budget = new FrameBudget(maximumRatio, Math.min(.75, maximumRatio))
        lastCameraDrawEnd = -Infinity
      }
      const cameraKey = JSON.stringify(p.camera)
      const cameraChanged = cameraKey !== lastCamera
      lastCamera = cameraKey
      const inCameraBurst = started - lastCameraDrawEnd <= 50
      if (cameraChanged && !inCameraBurst) {
        budget.settle()
      }
      if (width !== previousWidth || height !== previousHeight || previousRatio !== budget.ratio) {
        renderer.setPixelRatio(budget.ratio); renderer.setSize(width, height, false); renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%'
        labels.width = width; labels.height = height; previousWidth = width; previousHeight = height; previousRatio = budget.ratio
      }
      camera.aspect = width / height; camera.updateProjectionMatrix(); applyCamera(camera, p.camera)
      object.planet = p.planet
      object.setQuality(p.quality)
      if (terrain !== p.terrain) {terrain = p.terrain; object.setTerrain(terrain); p.onTerrainStatus?.('ready')}
      object.surface.material.uniforms.radiusM.value = p.planet.radiusM
      object.setStyle(p.terrainStyle?.seaLevelM ?? 0, p.terrainStyle?.exaggeration ?? 1, p.lighting ?? true)
      if (vectors !== p.layers) {vectors = p.layers; selection = p.selection; object.setVectors(vectors ?? [], selection)}
      else if (selection !== p.selection) {selection = p.selection; object.setSelection(selection ?? null)}
      if (surface !== p.surfaceLayers) {surface = p.surfaceLayers; object.setSurfaceLayers(surface ?? [])}
      object.setLod(p.lod ?? 'sphere'); object.updateLod(camera.position, height)
      renderer.render(scene, camera)
      labelContext.clearRect(0, 0, width, height); labelContext.font = '12px system-ui'; labelContext.fillStyle = '#fff2d5'
      const forward = camera.position.clone().normalize(), minDot = 1 / camera.position.length(), occupied = new Map<string, [number, number][]>(), projected = new THREE.Vector3()
      let labelCount = 0
      for (const label of object.labels) {
        if (labelCount >= quality.labelLimit) break
        if (label.position.dot(forward) / label.position.length() <= minDot) continue
        const position = projected.copy(label.position).project(camera), x = (position.x + 1) * width / 2, y = (1 - position.y) * height / 2
        if (x < 0 || x > width || y < 0 || y > height) continue
        const cx = Math.floor(x / 110), cy = Math.floor(y / 20); let collision = false
        for (let a = cx - 1; a <= cx + 1; a++) for (let b = cy - 1; b <= cy + 1; b++) if (occupied.get(`${a}:${b}`)?.some(([px, py]) => Math.abs(px - x) < 110 && Math.abs(py - y) < 20)) collision = true
        if (collision) continue
        const key = `${cx}:${cy}`, cell = occupied.get(key) ?? []; cell.push([x, y]); occupied.set(key, cell); labelCount++; labelContext.fillText(label.text, x + 7, y)
      }
      renderer.domElement.dataset.backend = 'three'; renderer.domElement.dataset.ready = 'true'; renderer.domElement.dataset.renderCount = String(++count)
      renderer.domElement.dataset.camera = cameraKey; renderer.domElement.dataset.drawCalls = String(renderer.info.render.calls)
      renderer.domElement.dataset.triangles = String(renderer.info.render.triangles); renderer.domElement.dataset.pixelRatio = String(budget.ratio)
      const finished = performance.now()
      renderer.domElement.dataset.cpuMs = String(finished - started); renderer.domElement.dataset.geometries = String(renderer.info.memory.geometries); renderer.domElement.dataset.textures = String(renderer.info.memory.textures)
      renderer.domElement.dataset.quality = p.quality?.preset ?? 'balanced'; renderer.domElement.dataset.labelCount = String(labelCount)
      if (quality.adaptiveResolution && cameraChanged) {
        // Only sample CPU work during a burst of camera updates. Idle time is
        // used to delimit the burst and never counts against the frame budget.
        if (inCameraBurst) budget.observe(finished - started)
        lastCameraDrawEnd = finished
        clearTimeout(settleTimer)
        settleTimer = setTimeout(settle, 180)
      }
    }
    function pick(event: {clientX: number; clientY: number}) {
      const rect = element.getBoundingClientRect()
      raycaster.setFromCamera(new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2), camera)
      const point = raycaster.ray.intersectSphere(sphere, new THREE.Vector3())
      return point ? {position: positionLonLat(point), distance: raycaster.ray.origin.distanceTo(point)} : null
    }
    const pointers = new Map<number, {x: number; y: number}>(); let travel = 0, pinched = false, lastEdit: LonLat | null = null
    function change(longitude: number, latitude: number, zoom: number) {const next = normalizeCamera({longitude, latitude, zoom}, 'orthographic', latest.current.zoomLimits); latest.current.onCameraChange(next)}
    const down = (event: PointerEvent) => {if (event.button) return; element.focus(); element.setPointerCapture(event.pointerId); if (!pointers.size) {travel = 0; pinched = false; lastEdit = null}; pointers.set(event.pointerId, {x: event.clientX, y: event.clientY}); pinched ||= pointers.size > 1; const hit = pick(event); if (hit && latest.current.onSurfaceEdit) {lastEdit = hit.position; latest.current.onSurfaceEdit(hit.position, 'start')}}
    const move = (event: PointerEvent) => {
      const previous = pointers.get(event.pointerId); if (!previous) return
      const hit = pick(event)
      if (latest.current.onSurfaceEdit) {if (hit && lastEdit) {lastEdit = hit.position; latest.current.onSurfaceEdit(hit.position, 'move')}; return}
      const p = latest.current, dx = event.clientX - previous.x, dy = event.clientY - previous.y; travel += Math.hypot(dx, dy)
      const pair = [...pointers.values()], before = pair.length === 2 ? Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y) : 0
      pointers.set(event.pointerId, {x: event.clientX, y: event.clientY})
      const afterPair = [...pointers.values()], after = afterPair.length === 2 ? Math.hypot(afterPair[0].x - afterPair[1].x, afterPair[0].y - afterPair[1].y) : 0
      change(p.camera.longitude - dx * .16 / 2 ** (p.camera.zoom - 1), p.camera.latitude + dy * .16 / 2 ** (p.camera.zoom - 1), p.camera.zoom + (before && after ? Math.log2(after / before) : 0))
    }
    const up = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId)) return
      const hit = pick(event), p = latest.current
      if (p.onSurfaceEdit) {if (lastEdit) p.onSurfaceEdit(lastEdit, 'end'); lastEdit = null; return}
      if (pointers.size || pinched || travel > 5 || event.type !== 'pointerup' || !hit) return
      const intersection = raycaster.intersectObject(object.vectors, true).find(item => item.distance <= hit.distance + .025)
      const picked = intersection ? intersection.instanceId === undefined ? intersection.object.userData : intersection.object.userData.instances[intersection.instanceId] : null
      p.onSelect?.(picked ? {...picked, position: hit.position} as Parameters<NonNullable<typeof p.onSelect>>[0] : null, hit.position)
    }
    const wheel = (event: WheelEvent) => {event.preventDefault(); const p = latest.current; change(p.camera.longitude, p.camera.latitude, p.camera.zoom - Math.max(-200, Math.min(200, event.deltaY)) / 450)}
    const key = (event: KeyboardEvent) => {const p = latest.current, c = p.camera; const values: Record<string, [number, number, number]> = {ArrowLeft: [-5, 0, 0], ArrowRight: [5, 0, 0], ArrowUp: [0, 5, 0], ArrowDown: [0, -5, 0], '+': [0, 0, .3], '=': [0, 0, .3], '-': [0, 0, -.3]}; if (event.key === 'Home') {change(0, 0, 1); event.preventDefault()} else if (values[event.key]) {const d = values[event.key]; change(c.longitude + d[0], c.latitude + d[1], c.zoom + d[2]); event.preventDefault()}}
    element.addEventListener('pointerdown', down); element.addEventListener('pointermove', move); element.addEventListener('pointerup', up); element.addEventListener('pointercancel', up); element.addEventListener('wheel', wheel, {passive: false}); element.addEventListener('keydown', key)
    const resize = new ResizeObserver(invalidate); resize.observe(element)
    const observer = new IntersectionObserver(([entry]) => {visible = entry.isIntersecting; if (visible) {settle(); invalidate()}}); observer.observe(element)
    const show = () => {if (!document.hidden) {settle(); invalidate()}}; document.addEventListener('visibilitychange', show)
    api.current = {update: invalidate}; latest.current.onTerrainStatus?.('ready'); invalidate()
    return () => {disposed = true; api.current = null; clearTimeout(settleTimer); if (frame !== null) cancelAnimationFrame(frame); resize.disconnect(); observer.disconnect(); document.removeEventListener('visibilitychange', show); element.removeEventListener('pointerdown', down); element.removeEventListener('pointermove', move); element.removeEventListener('pointerup', up); element.removeEventListener('pointercancel', up); element.removeEventListener('wheel', wheel); element.removeEventListener('keydown', key); object.dispose(); renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove(); labels.remove()}
  }, [antialias])
  return <div ref={host} role="region" tabIndex={0} aria-label={`${props.planet.name} · GPU globe; arrow keys pan, plus/minus zoom`} style={{position: 'relative', minHeight: 240, overflow: 'hidden', touchAction: 'none', ...props.style}} className={props.className}>{error ? <div role="alert">{error}</div> : null}</div>
}
