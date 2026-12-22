import * as THREE from 'three'
import type {Camera, VectorLayer} from '../core/types'
import {resolveQuality, type QualityOptions} from '../core/quality'
import {applyCamera, PlanetObject} from '../three/PlanetObject'
import type {ExternalBackend} from './backend'

/** A unit-radius display globe; coordinates are east-positive degrees. */
export function createOrbcraftGlobe(quality?: QualityOptions): PlanetObject {
  const globe = new PlanetObject({id: 'globe', name: 'Globe', radiusM: 1, coordinates: 'body-fixed-east-north-degrees'})
  globe.setQuality(quality)
  globe.setStyle(0, 0, false)
  return globe
}

/** Match the adapter's fallback colour without changing the caller's data. */
export function setOrbcraftGlobeVectors(globe: PlanetObject, layers: readonly VectorLayer[]): void {
  globe.setVectors(layers.map(layer => ({...layer, features: layer.features.map(feature => ({
    ...feature, fill: feature.fill ?? feature.stroke ?? '#ffdba0',
  }))})))
}

export function mountOrbcraftGlobe(container: HTMLElement, view: Camera, quality?: QualityOptions): ExternalBackend {
  const q = resolveQuality(quality), globe = createOrbcraftGlobe(quality)
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(36, 1, .001, 100)
  const renderer = new THREE.WebGLRenderer({antialias: q.antialias})
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, q.pixelRatio))
  scene.add(globe); container.appendChild(renderer.domElement)
  let frame = 0, alive = true
  const invalidate = () => {if (!frame && alive) frame = requestAnimationFrame(draw)}
  const setCamera = (next: Camera) => {if (!alive) return; applyCamera(camera, next); invalidate()}
  const resize = () => {
    if (!alive) return
    const width = container.clientWidth, height = container.clientHeight
    renderer.setSize(width, height, false)
    if (width > 0 && height > 0) {camera.aspect = width / height; camera.updateProjectionMatrix()}
    invalidate()
  }
  function draw() {frame = 0; if (alive && !document.hidden) renderer.render(scene, camera)}
  const show = () => {if (!document.hidden) invalidate()}
  const observer = new ResizeObserver(resize); observer.observe(container)
  document.addEventListener('visibilitychange', show)
  setCamera(view); resize()
  return {
    setCamera,
    setVectors(layers) {if (alive) {setOrbcraftGlobeVectors(globe, layers); invalidate()}},
    dispose() {
      if (!alive) return
      alive = false; cancelAnimationFrame(frame); observer.disconnect(); document.removeEventListener('visibilitychange', show)
      scene.remove(globe); globe.dispose(); renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove()
    },
  }
}
