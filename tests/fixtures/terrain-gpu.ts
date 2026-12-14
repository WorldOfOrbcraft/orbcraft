import './terrain-gpu-types'
// Page for tests/browser/terrain-gpu.spec.ts.
import * as THREE from 'three'
import {createSurfaceMaterial} from '../../src/three/material'
import {shadeTerrainPoints} from '../../src/terrain/render'
const radiusM = 6371008.8, size = 65
const width = 361, height = 181, values = new Float32Array(width * height)
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) values[y * width + x] = 3200 * Math.sin(x * .05) * Math.cos(y * .07) + 400 * Math.sin(x * .011 + y * .013) + 1200
const grid = {width, height, values, bounds: [-180, -90, 180, 90] as [number, number, number, number]}
const renderer = new THREE.WebGLRenderer({preserveDrawingBuffer: true})
renderer.setSize(size, size, false)
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(10, 1, .1, 10)
camera.position.set(0, 0, 3); camera.lookAt(0, 0, 0)
const surface = createSurfaceMaterial()
surface.setTerrain(grid, radiusM)
surface.material.uniforms.lighting.value = 0
const exaggeration = 60
surface.material.uniforms.exaggeration.value = exaggeration
const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 256, 128), surface.material)
scene.add(mesh)
const gl = renderer.getContext() as WebGL2RenderingContext, pixel = new Uint8Array(4)
window.terrainGpu = (cases: {lon: number; lat: number; hillshade: boolean; palette: string}[]) => cases.map(({lon, lat, hillshade, palette}) => {
  surface.setTerrainStyle({palette, hillshade})
  mesh.rotation.set(lat * Math.PI / 180, -lon * Math.PI / 180, 0)
  renderer.render(scene, camera)
  gl.readPixels((size - 1) / 2, (size - 1) / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
  return {gpu: [...pixel], cpu: [...shadeTerrainPoints(grid, [lon, lat], {radiusM, palette, hillshade, exaggeration})]}
})
document.getElementById('host')!.textContent = 'ready'

