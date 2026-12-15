import * as THREE from 'three'
import {PlanetObject, createAtmosphere} from '../src/three'
import {mountModules} from '../src'
import {tiles3DModule} from '../src/integrations/tiles'
import {worldPacks} from '../src/worlds'
const host = document.getElementById('host')!, renderer = new THREE.WebGLRenderer({antialias: true}), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(38, 1, .01, 100)
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5)); host.appendChild(renderer.domElement); camera.position.set(0, 1, 7); camera.lookAt(0, 0, 0)
const bodies = worldPacks.slice(0, 2).map((pack, i) => {const project = pack.create(), body = new PlanetObject(project.planet); body.setTerrain(project.terrain); body.setVectors(project.layers); body.position.x = i ? 1.4 : -1.4; const air = createAtmosphere(i ? '#f5b77a' : '#70b9ef'); body.add(air); scene.add(body); return body})
const tileRoot = new THREE.Group(); tileRoot.position.set(0, 1.35, 0); scene.add(tileRoot)
const beforeRender = new Set<() => void>(); let frame = 0, disposed = false
function invalidate() {if (!frame && !disposed) frame = requestAnimationFrame(draw)}
function draw() {frame = 0; if (document.hidden) return; for (const update of beforeRender) update(); renderer.render(scene, camera); renderer.domElement.dataset.drawCalls = String(renderer.info.render.calls); renderer.domElement.dataset.ready = 'true'}
const disposeModules = mountModules({scene: tileRoot, camera, renderer, beforeRender, invalidate}, [tiles3DModule('/fixtures/tileset.json')])
const resize = new ResizeObserver(() => {renderer.setSize(host.clientWidth, host.clientHeight, false); camera.aspect = host.clientWidth / host.clientHeight; camera.updateProjectionMatrix(); invalidate()}); resize.observe(host)
const show = () => {if (!document.hidden) invalidate()}; document.addEventListener('visibilitychange', show)
host.onpointermove = event => {if (event.buttons) {for (const body of bodies) body.rotation.y += event.movementX * .008; invalidate()}}
window.addEventListener('pagehide', () => {disposed = true; cancelAnimationFrame(frame); disposeModules(); resize.disconnect(); document.removeEventListener('visibilitychange', show); for (const body of bodies) {const air = body.getObjectByName('visual-atmosphere') as THREE.Mesh; air.geometry.dispose(); (air.material as THREE.Material).dispose(); body.dispose()}; renderer.dispose(); renderer.forceContextLoss()})
invalidate()
