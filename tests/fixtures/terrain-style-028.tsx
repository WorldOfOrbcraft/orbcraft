import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {ThreeCanvas} from '../../src/three/ThreeCanvas'
import {shadeTerrainPoints, type TerrainStyle} from '../../src/terrain/render'
import type {Camera, ElevationGrid, Planet} from '../../src/core/types'

const planet: Planet = {id: 'style-028', name: 'Style test', radiusM: 6371000, coordinates: 'body-fixed-east-north-degrees'}
const width = 361, height = 181
const values = Float32Array.from({length: width * height}, (_, i) => -300 + 1800 * Math.sin((i % width - 180) * .2) + 900 * Math.sin((90 - Math.floor(i / width)) * .12))
const terrain: ElevationGrid = {width, height, bounds: [-180, -90, 180, 90], values, noData: -9999}
const hole = {...terrain, values: values.slice()}
for (let y = 89; y <= 91; y++) hole.values.fill(terrain.noData!, y * width + 179, y * width + 182)
const missingWest = {...terrain, values: values.slice()}
for (let y = 89; y <= 91; y++) missingWest.values[y * width + 179] = terrain.noData!

const camera = {longitude: 0, latitude: 0, zoom: 1}
const custom: TerrainStyle = {seaLevelM: 0, exaggeration: 125, hillshade: true,
  palette: [[-1000, [180, 135, 60]], [1000, [210, 185, 80]]], hillshadeStyle: {light: [.9, .65, 1], clamp: [.4, 1.4]}}
type Variant = {style?: TerrainStyle; camera?: Camera; grid: ElevationGrid | undefined}
const variants: Record<string, Variant> = {
  'defaults': {grid: terrain},
  'named palette': {grid: terrain, style: {...custom, palette: 'basalt', hillshade: false}},
  'land only': {grid: terrain, style: custom},
  'also underwater': {grid: terrain, style: {...custom, shadeSea: true}},
  'default light': {grid: terrain, style: {...custom, shadeSea: true, hillshadeStyle: undefined}},
  'east-west': {grid: terrain, style: {...custom, shadeSea: true, hillshadeStyle: {...custom.hillshadeStyle!, slope: 'east-west'}}},
  'east-west gap': {grid: missingWest, style: {...custom, shadeSea: true, hillshadeStyle: {...custom.hillshadeStyle!, slope: 'east-west', clamp: [.4, .8]}}},
  'one-sided gradient': {grid: missingWest, style: {...custom, shadeSea: true}},
  'hillshade off': {grid: terrain, style: {...custom, shadeSea: true, hillshade: false}},
  'land': {grid: terrain, style: custom, camera: {...camera, longitude: 10}},
  'raised sea level': {grid: terrain, style: {...custom, seaLevelM: 2000}, camera: {...camera, longitude: 10}},
  'missing sample': {grid: hole, style: {...custom, shadeSea: true}},
  'no grid': {grid: undefined, style: {...custom, shadeSea: true}},
}
const quality = {adaptiveResolution: false, pixelRatio: 1, antialias: false}
const mapSize = {width: 161, height: 241}
const root = document.getElementById('host')!
let cpu: number[] | undefined

function Fixture() {
  const [variant, select] = useState('defaults')
  const {grid, style, camera: view = camera} = variants[variant]
  cpu = grid && [...shadeTerrainPoints(grid, [view.longitude, view.latitude], {radiusM: planet.radiusM, hillshade: false, ...style})]
  return <>
    {Object.keys(variants).map(option => <button key={option} type="button" aria-pressed={variant === option} onClick={() => select(option)}>{option}</button>)}
    <ThreeCanvas planet={planet} camera={view} onCameraChange={() => {}} terrain={grid} terrainStyle={style} lighting={false} quality={quality} style={mapSize} />
  </>
}

const rgba = new Uint8Array(4)
new MutationObserver(records => {
  const target = records.find(entry => entry.attributeName === 'data-render-count')?.target
  if (!(target instanceof HTMLCanvasElement)) return
  // A mutation callback sees the WebGL buffer before the browser composites and discards it.
  const gl = target.getContext('webgl2')!
  gl.readPixels((target.width - 1) / 2, (target.height - 1) / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
  // Record the committed control together with this frame. Resize and visibility
  // observers can also draw while Playwright is moving the pointer to a button.
  const variant = root.querySelector('button[aria-pressed="true"]')?.textContent
  target.dataset.probe = JSON.stringify({variant, gpu: [...rgba], cpu: cpu ?? null})
}).observe(root, {subtree: true, attributes: true, attributeFilter: ['data-render-count']})
createRoot(root).render(<Fixture />)
