import {AmbientLight, DirectionalLight, PerspectiveCamera, Scene, Vector3, WebGLRenderer} from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import type {QualityPreset} from '../src/core/quality'
import {
  bakeGasPlanet, createGasPlanet, createGasRenderer, gasPresets, parseGasSettings, serializeGasSettings,
} from '../src/procedural'
import type {GasParameters, GasPresetName, GasSettings} from '../src/procedural'

const preset = document.querySelector<HTMLSelectElement>('#preset')!
const quality = document.querySelector<HTMLSelectElement>('#quality')!
const seed = document.querySelector<HTMLInputElement>('#seed')!
const bands = document.querySelector<HTMLInputElement>('#bands')!
const storms = document.querySelector<HTMLInputElement>('#storms')!
const density = document.querySelector<HTMLInputElement>('#density')!
const rings = document.querySelector<HTMLInputElement>('#rings')!
const opacity = document.querySelector<HTMLInputElement>('#opacity')!
const animate = document.querySelector<HTMLInputElement>('#animate')!
const json = document.querySelector<HTMLTextAreaElement>('#settings')!
const status = document.querySelector<HTMLElement>('#status')!
const bakeButton = document.querySelector<HTMLButtonElement>('#bake')!
const canvas = document.querySelector<HTMLCanvasElement>('canvas')!
const viewport = canvas.parentElement!
document.querySelector('form')!.onsubmit = event => event.preventDefault()
const renderer = new WebGLRenderer({canvas, antialias: true, preserveDrawingBuffer: true})
renderer.setClearColor(0x080d19)
const scene = new Scene()
const camera = new PerspectiveCamera(40, 1, 0.01, 200)
camera.position.set(2.6, 1.7, 5.1)
const orbit = new OrbitControls(camera, canvas)
orbit.enablePan = false
orbit.minDistance = 2.5
orbit.maxDistance = 15
const sun = new DirectionalLight(0xfff4e2, 2.2)
sun.position.set(-3, 4, 5)
scene.add(new AmbientLight(0xffffff, 0.65), sun)
const gasRenderer = createGasRenderer(renderer)
const presetNames = ['Gas giant', 'Ringed', 'Ice giant', 'Toxic', 'Nebular']
gasPresets.forEach((value, index) => preset.add(new Option(presetNames[index], value)))

let settings: GasSettings = {preset: 'gasGiant'}
let live = createGasPlanet(settings)
let baked: Awaited<ReturnType<typeof bakeGasPlanet>> | undefined
let revision = 0

function setPresentation() {
  live.scale.setScalar(1 / live.surfaceRadius)
  live.lightSource = new Vector3(-3, 4, 5).normalize()
  scene.add(live)
  const params = live.params
  preset.value = settings.preset
  seed.value = String(params.seed)
  bands.value = String(params.gasBandCount)
  storms.checked = params.gasStormsEnabled
  density.value = String(params.gasStorms)
  rings.checked = params.gasRingsEnabled
  opacity.value = String(params.gasRingOpacity)
}

function replace(next: GasSettings) {
  const replacement = createGasPlanet(next, quality.value as QualityPreset)
  revision += 1
  live.removeFromParent()
  gasRenderer.release(live)
  live.dispose()
  baked?.removeFromParent()
  baked?.dispose()
  baked = undefined
  live = replacement
  settings = next
  setPresentation()
  status.textContent = 'Rendering live'
}

function change(params: GasParameters) {
  live.set(params)
  settings = {...settings, params: {...settings.params, ...params}}
  revision += 1
  baked?.removeFromParent()
  baked?.dispose()
  baked = undefined
  live.position.x = 0
  status.textContent = 'Rendering live'
}

function snapshot(): GasSettings {
  return {...settings, time: live.time}
}

setPresentation()
status.textContent = 'Rendering live'
preset.onchange = () => replace({preset: preset.value as GasPresetName})
quality.onchange = () => replace(snapshot())
seed.onchange = () => { if (seed.validity.valid) change({seed: seed.valueAsNumber}) }
bands.onchange = () => change({gasBandCount: bands.valueAsNumber})
storms.onchange = () => change({gasStormsEnabled: storms.checked})
density.onchange = () => change({gasStorms: density.valueAsNumber})
rings.onchange = () => change({gasRingsEnabled: rings.checked})
opacity.onchange = () => change({gasRingOpacity: opacity.valueAsNumber})

document.querySelector<HTMLButtonElement>('#save')!.onclick = () => {
  json.value = serializeGasSettings(snapshot())
  status.textContent = 'Settings saved to JSON'
}
document.querySelector<HTMLButtonElement>('#load')!.onclick = () => {
  try {
    replace(parseGasSettings(json.value))
    status.textContent = 'Settings loaded'
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : String(error)
  }
}

bakeButton.onclick = async () => {
  bakeButton.disabled = true
  const requestedRevision = revision
  const snapshotSettings = snapshot()
  const radius = live.surfaceRadius
  status.textContent = 'Baking snapshot'
  try {
    const result = await bakeGasPlanet(renderer, snapshotSettings, quality.value as QualityPreset)
    if (requestedRevision !== revision) {
      result.dispose()
      return
    }
    baked?.removeFromParent()
    baked?.dispose()
    baked = result
    baked.scale.setScalar(1 / radius)
    baked.position.x = 1.45
    live.position.x = -1.45
    scene.add(baked)
    status.textContent = 'Live on left · Static snapshot on right'
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : String(error)
  } finally {
    bakeButton.disabled = false
  }
}

let previous = performance.now()
renderer.setAnimationLoop(now => {
  const delta = Math.min(0.05, Math.max(0, (now - previous) / 1000))
  previous = now
  const width = viewport.clientWidth
  const height = viewport.clientHeight
  if (!width || !height) return
  if (canvas.width !== width || canvas.height !== height) {
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }
  if (animate.checked) live.time += delta
  orbit.update()
  renderer.render(scene, camera)
  gasRenderer.render(scene, camera)
  canvas.dataset.live = String(gasRenderer.info.planets)
})
window.addEventListener('pagehide', event => {
  if (event.persisted) return
  revision += 1
  renderer.setAnimationLoop(null)
  orbit.dispose()
  live.dispose()
  baked?.dispose()
  gasRenderer.dispose()
  renderer.dispose()
})
