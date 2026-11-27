import * as THREE from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {createStellarisWorld, stellarisClasses, stellarisDisplayName, stellarisLocales, type StellarisClassId, type StellarisLocale} from '../src/worlds'
import {createStellarisGeometry, createStellarObject, PlanetObject} from '../src/three'
import {createGasPlanet, createGasRenderer, type GasPlanet} from '../src/procedural'
import {resolveQuality, type QualityPreset} from '../src/core/quality'

const canvas = document.querySelector('canvas')!
const select = document.querySelector<HTMLSelectElement>('#body')!
const quality = document.querySelector<HTMLSelectElement>('#quality')!
const localeSelect = document.createElement('select')
const localeLabel = document.createElement('label')
localeLabel.append('天体名称语言 ', localeSelect)
select.closest('label')!.before(localeLabel)
for (const [locale, label] of Object.entries(stellarisLocales)) localeSelect.add(new Option(label, locale))
const requestedLocale = new URLSearchParams(location.search).get('lang')
if (requestedLocale && Object.hasOwn(stellarisLocales, requestedLocale)) localeSelect.value = requestedLocale
for (const entry of stellarisClasses) select.add(new Option(entry.id, entry.id))
function updateNames() {
  for (const option of select.options) {
    option.text = stellarisDisplayName(option.value as StellarisClassId, localeSelect.value as StellarisLocale)
  }
}
updateNames()
localeSelect.onchange = updateNames
const renderer = new THREE.WebGLRenderer({canvas, antialias: true})
renderer.setClearColor(0x0b1420)
const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(38, 1, .01, 100)
const controls = new OrbitControls(camera, canvas)
const sun = new THREE.DirectionalLight(0xfff4e2, 2)
sun.position.set(2, 3, 4)
scene.add(sun, new THREE.HemisphereLight(0xddebff, 0x4a4654, 1.5))
const gasPass = createGasRenderer(renderer)
let gas: GasPlanet | undefined
let release: () => void = () => {}
let frame = 0
function draw() {
  frame = 0
  renderer.render(scene, camera)
  if (gas) gasPass.render([gas], camera, {delta: 0})
  canvas.dataset.rendered = select.value
}
function invalidate() {if (!frame) frame = requestAnimationFrame(draw)}
function resize() {
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
  camera.aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight)
  camera.updateProjectionMatrix()
  invalidate()
}
function change() {
  release()
  const preset = quality.value as QualityPreset
  const world = createStellarisWorld(select.value as StellarisClassId, {locale: localeSelect.value as StellarisLocale})
  renderer.setPixelRatio(Math.min(devicePixelRatio, resolveQuality({preset}).pixelRatio))
  if (world.kind === 'terrain') {
    const body = new PlanetObject(world.project.planet)
    body.setQuality({preset})
    body.setTerrain(world.project.terrain)
    body.setSurfaceLayers(world.surfaceLayers)
    scene.add(body)
    release = () => {body.removeFromParent(); body.dispose()}
  } else if (world.kind === 'gas') {
    const planet = createGasPlanet(world.settings, preset)
    scene.add(planet)
    gas = planet
    release = () => {gasPass.release(planet); planet.removeFromParent(); planet.dispose(); gas = undefined}
  } else if (world.kind === 'stellar') {
    const model = createStellarObject(world.stellar, world.seed, {preset})
    const bounds = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere())
    model.scale.setScalar(1 / bounds.radius)
    scene.add(model)
    release = () => model.dispose()
  } else {
    const recipe = world.geometry
    // On the overview, widen thin ring sections so they span several screen pixels.
    const preview = recipe.shape === 'ring-segment' ? {...recipe, radialWidthM: Math.max(recipe.radialWidthM, recipe.innerRadiusM * THREE.MathUtils.degToRad(recipe.arcDegrees) * .035)} : recipe
    const model = createStellarisGeometry(preview, world.seed, {preset})
    const sphere = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere())
    model.scale.setScalar(1 / sphere.radius)
    model.position.copy(sphere.center).multiplyScalar(-1 / sphere.radius)
    scene.add(model)
    release = () => model.dispose()
  }
  camera.position.set(1.25, 1.4, 3.2)
  controls.target.set(0, 0, 0)
  controls.update()
  resize()
}
controls.addEventListener('change', invalidate)
const observer = new ResizeObserver(resize)
observer.observe(canvas)
select.onchange = quality.onchange = change
change()
window.addEventListener('pagehide', () => {
  observer.disconnect()
  cancelAnimationFrame(frame)
  release()
  gasPass.dispose()
  controls.dispose()
  renderer.dispose()
})
