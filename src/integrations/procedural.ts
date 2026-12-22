import type {Camera, Planet} from '../core/types'
import type {ExternalBackend} from './backend'
import {resolveQuality, type QualityOptions} from '../core/quality'
/** Procedural surfaces are kept separate from observed elevation grids. */
export async function mountProcedural(container: HTMLElement, _planet: Planet, view: Camera, seed = 42, quality?: QualityOptions): Promise<ExternalBackend> {
  const [P, THREE, {applyCamera}] = await Promise.all([import('procedural-planets'), import('three'), import('../three/PlanetObject')])
  // Interactive default: expensive volumetric weather is an explicit quality choice.
  const body = new P.Planet({preset: 'terran', radius: 1, seed, cloudsEnabled: false, octaves: 4})
  // Planet narrows listener types to lightning. Check its actual Three.js base before allocating a renderer.
  const object: unknown = body
  if (!(object instanceof THREE.Object3D)) throw new TypeError('Planet must share the host Three.js instance')
  const q = resolveQuality(quality), renderer = new THREE.WebGLRenderer({antialias: q.antialias}), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(36, 1, .001, 100)
  container.appendChild(renderer.domElement)
  const pipeline = new P.PlanetRenderer(renderer, {impostors: false, autoUpdate: false})
  scene.add(object); applyCamera(camera, view)
  let alive = true, frame = 0
  renderer.setPixelRatio(Math.min(devicePixelRatio, q.pixelRatio))
  const resize = () => {renderer.setSize(container.clientWidth, container.clientHeight, false); camera.aspect = container.clientWidth / container.clientHeight; camera.updateProjectionMatrix(); invalidate()}
  function invalidate() {if (!frame && alive) frame = requestAnimationFrame(draw)}
  const observer = new ResizeObserver(resize); observer.observe(container); resize()
  function draw() {frame = 0; if (!alive || document.hidden) return; renderer.render(scene, camera); pipeline.render(scene, camera, {delta: 0}); renderer.domElement.dataset.ready = String(pipeline.pending === 0); if (pipeline.pending) invalidate()}
  await pipeline.prepare(body, camera)
  invalidate()
  const show = () => {if (!document.hidden) invalidate()}; document.addEventListener('visibilitychange', show)
  return {setCamera(next) {applyCamera(camera, next); invalidate()}, setVectors(layers) {if (layers.some(layer => layer.visible && layer.features.length)) throw Error('Add data vectors to the host Three scene, not the procedural surface')}, dispose() {alive = false; cancelAnimationFrame(frame); observer.disconnect(); document.removeEventListener('visibilitychange', show); pipeline.dispose(); body.dispose(); renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove()}}
}
