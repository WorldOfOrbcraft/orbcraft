import * as THREE from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {createStellarisWorld, stellarisClasses, stellarisDisplayName, stellarisLocales, type StellarisClassId, type StellarisLocale} from './stellaris-worlds'
import {createStellarisGeometry, createStellarObject, PlanetObject} from '../src/three'
import {createGasPlanet, createGasRenderer, type GasPlanet} from '../src/procedural'
import {resolveQuality, type QualityPreset} from '../src/core/quality'

const canvas = document.querySelector('canvas')!
const select = document.querySelector<HTMLSelectElement>('#body')!
const quality = document.querySelector<HTMLSelectElement>('#quality')!
const packInput = document.querySelector<HTMLInputElement>('#surface-pack')!
const variant = document.querySelector<HTMLSelectElement>('#surface-variant')!
const choice = document.querySelector<HTMLElement>('#surface-choice')!
const status = document.querySelector<HTMLOutputElement>('#surface-status')!
let localPack: {version: string; classes: Record<string, string[]>; textures: Record<string, string>} | undefined
let importRevision = 0
let resourcePack: Awaited<ReturnType<typeof import('./stellaris-pack').loadStellarisPack>> | undefined
const builtInIds = new Set<string>(stellarisClasses.map(entry => entry.id))
function updateVariants() {
  variant.replaceChildren(new Option('Orbcraft 示意', ''))
  const paths = localPack?.classes[select.value] ?? []
  for (const path of paths) variant.add(new Option(path.split('/').pop(), path))
  choice.hidden = !paths.length
  variant.value = paths[0] ?? ''
  if (!builtInIds.has(select.value)) variant.options[0].disabled = true
}
packInput.onchange = async () => {
  const revision = ++importRevision
  const file = packInput.files?.[0]
  if (!file) return
  try {
    const data = JSON.parse(await file.text())
    if (revision !== importRevision) return
    if (data.format !== 'orbcraft-stellaris-surfaces-v1' || typeof data.version !== 'string' ||
        !data.classes || !data.textures || !Object.keys(data.classes).length || !Object.entries(data.classes).every(([id, paths]) =>
          /^pc_\w+$/.test(id) && Array.isArray(paths) && paths.length && paths.every(path =>
            typeof path === 'string' && typeof data.textures[path] === 'string' && /^UklGR/.test(data.textures[path])))) {
      throw Error('请选择采集器生成的 surfaces.json')
    }
    localPack = data
    for (const option of [...select.options]) if (!builtInIds.has(option.value)) option.remove()
    for (const id of Object.keys(data.classes)) if (!builtInIds.has(id)) select.add(new Option(id,id))
    if (!data.classes[select.value]) select.value = data.classes.pc_gaia ? 'pc_gaia' : Object.keys(data.classes)[0]
    updateVariants()
    status.value = data.version
    change()
  } catch (error) {
    if (revision === importRevision) status.value = String(error)
  }
}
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
    const name = stellarisDisplayName(option.value as StellarisClassId, localeSelect.value as StellarisLocale)
    option.text = name===option.value ? resourcePack?.entries.get(option.value)?.name ?? name : name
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
  renderer.setPixelRatio(Math.min(devicePixelRatio, resolveQuality({preset}).pixelRatio))
  if (localPack && variant.value) {
    let active = true
    const map = new THREE.TextureLoader().load('data:image/webp;base64,' + localPack.textures[variant.value],
      () => { if (active) invalidate() }, undefined, () => { if (active) status.value = '表面纹理解码失败' })
    map.colorSpace = THREE.SRGBColorSpace
    const segments = resolveQuality({preset}).sphereSegments
    const body = new THREE.Mesh(new THREE.SphereGeometry(1, segments, Math.ceil(segments / 2)),
      new THREE.MeshStandardMaterial({map, roughness: 1}))
    scene.add(body)
    release = () => { active = false; body.removeFromParent(); body.geometry.dispose(); body.material.dispose(); map.dispose() }
  } else {
    showRecipe(preset)
  }
  camera.position.set(1.25, 1.4, 3.2)
  controls.target.set(0, 0, 0)
  controls.update()
  resize()
}
function showRecipe(preset: QualityPreset) {
  const world = resourcePack ? resourcePack.read(select.value) :
    createStellarisWorld(select.value as StellarisClassId, {locale: localeSelect.value as StellarisLocale})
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
}
controls.addEventListener('change', invalidate)
const observer = new ResizeObserver(resize)
observer.observe(canvas)
select.onchange = () => {updateVariants(); change()}
variant.onchange = quality.onchange = change
if (new URLSearchParams(location.search).has('library')) {
  for (const input of [quality,packInput,localeSelect]) input.closest('label')!.hidden=true
  controls.target.set(0,0,0)
  import('./stellaris-library').then(({openLibrary})=>openLibrary(scene,invalidate,()=>{
    camera.position.set(1.25,1.4,3.2)
    controls.target.set(0,0,0)
    controls.update()
    resize()
  })).catch(error=>{status.value=String(error)})
} else if (new URLSearchParams(location.search).get('pack')==='stellaris') {
  packInput.closest('label')!.hidden=true
  select.disabled=quality.disabled=true
  import('./stellaris-pack').then(async ({loadStellarisPack})=>{
    resourcePack=await loadStellarisPack()
    select.replaceChildren(...Array.from(resourcePack.entries.values(),e=>new Option(e.name,e.id)))
    updateNames()
    const requested=new URLSearchParams(location.search).get('body') ?? 'pc_gaia'
    select.value=resourcePack.entries.has(requested) ? requested : 'pc_gaia'
    select.disabled=quality.disabled=false
    status.value=resourcePack.entries.size+' 类 · Orbcraft 原创示意'
    change()
  }).catch(error=>{status.value=String(error)})
} else change()
window.addEventListener('pagehide', () => {
  observer.disconnect()
  cancelAnimationFrame(frame)
  release()
  gasPass.dispose()
  controls.dispose()
  renderer.dispose()
})
