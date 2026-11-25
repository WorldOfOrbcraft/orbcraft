import {expect, test} from '@playwright/test'
import type {ImageryLayer} from '../../src/core/scene'
import type {TerrainMessage} from '../../src/render/terrainEngine'
import type {TerrainFrame} from '../../src/terrain/render'

test('bounded imagery composites real worker and WebGL pixels and reuses the uploaded grid', async ({page}) => {
  await page.route('**/imagery-probe', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><title>Imagery probe</title>'}))
  await page.goto('/imagery-probe')
  const pixels = await page.evaluate(async () => {
    const load = <T>(path: string): Promise<T> => import(path)
    const {defineImageryGrid} = await load<typeof import('../../src/core/scene')>('/src/core/scene.ts')
    const {TerrainEngine} = await load<typeof import('../../src/render/terrainEngine')>('/src/render/terrainEngine.ts')
    const {createSurfaceMaterial} = await load<typeof import('../../src/three/material')>('/src/three/material.ts')
    const THREE = await load<typeof import('three')>('/tests/browser-three.ts')
    const layer: ImageryLayer = {id: 'image', kind: 'imagery', opacity: 1, grid: defineImageryGrid({
      width: 2, height: 2, bounds: [160, -20, 200, 20],
      rgba: Uint8ClampedArray.of(255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255, 0),
    })}
    const frame: TerrainFrame = {
      id: 0, planet: {id: 'image-test', name: 'Image test', radiusM: 10_000, coordinates: 'body-fixed-east-north-degrees'},
      projection: 'orthographic', camera: {longitude: 0, latitude: 0, zoom: 1}, viewport: {width: 65, height: 65},
      width: 65, height: 65, style: {seaLevelM: 0, exaggeration: 1, hillshade: false},
    }
    const messages: (string | number)[] = []
    const postMessage = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (message: TerrainMessage, ...args: unknown[]) {
      if (message.type === 'layers' && message.layers[0].kind === 'imagery') {
        const {grid} = message.layers[0]
        messages.push(typeof grid === 'number' ? grid : 'grid')
      }
      Reflect.apply(postMessage, this, [message, ...args])
    }
    let finish: (rgba: Uint8ClampedArray) => void
    let fail: (error: Error) => void
    const engine = new TerrainEngine(undefined, result => finish(result.rgba), error => fail(new Error(error)))
    const software = async (longitude: number, latitude: number) => {
      const request = {...frame, id: ++frame.id, camera: {longitude, latitude, zoom: 1}}
      const rgba = await new Promise<Uint8ClampedArray>((resolve, reject) => {finish = resolve; fail = reject; engine.request(request)})
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 65
      const context = canvas.getContext('2d')!
      context.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, 65, 65), 0, 0)
      return Array.from(context.getImageData(32, 32, 1, 1).data)
    }
    engine.setLayers([layer])
    const cpu = [await software(170, 10), await software(-170, 10), await software(170, -10), await software(0, 10)]
    engine.setLayers([{...layer, opacity: .5}])
    const cpuHalf = await software(170, 10)
    engine.dispose()
    Worker.prototype.postMessage = postMessage

    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl2', {preserveDrawingBuffer: true})!
    const renderer = new THREE.WebGLRenderer({canvas, context: gl})
    renderer.setSize(65, 65)
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(45, 1, .1, 10)
    const surface = createSurfaceMaterial()
    surface.material.uniforms.lighting.value = 0
    const geometry = new THREE.SphereGeometry(1, 64, 32)
    scene.add(new THREE.Mesh(geometry, surface.material))
    const hardware = (longitude: number, latitude: number) => {
      const lon = longitude * Math.PI / 180, lat = latitude * Math.PI / 180
      camera.position.set(3 * Math.cos(lat) * Math.sin(lon), 3 * Math.sin(lat), 3 * Math.cos(lat) * Math.cos(lon))
      camera.lookAt(0, 0, 0)
      renderer.render(scene, camera)
      const pixel = new Uint8Array(4)
      gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      return Array.from(pixel)
    }
    const base = hardware(0, 10)
    surface.setLayers([layer])
    const gpu = [hardware(170, 10), hardware(-170, 10), hardware(170, -10), hardware(0, 10)]
    const texture = surface.material.uniforms.overlay0.value
    surface.setLayers([{...layer, opacity: .5}])
    const gpuHalf = hardware(170, 10)
    const reused = texture === surface.material.uniforms.overlay0.value
    const error = gl.getError()
    geometry.dispose()
    surface.dispose()
    renderer.dispose()
    return {cpu, cpuHalf, gpu, base, gpuHalf, reused, messages, error}
  })
  expect(pixels.cpu).toEqual([[191, 64, 0, 191], [191, 64, 0, 64], [64, 191, 0, 191], [0, 0, 0, 0]])
  expect(pixels.cpuHalf[3]).toBe(96)
  expect(pixels.gpu[3]).toEqual(pixels.base)
  expect(pixels.gpu[0][0]).toBeGreaterThan(pixels.gpu[1][0])
  expect(pixels.gpu[0][0]).toBeGreaterThan(150)
  expect(pixels.gpu[0][2]).toBeLessThan(pixels.base[2])
  expect(pixels.gpu[2][1]).toBeGreaterThan(pixels.gpu[0][1])
  expect(pixels.gpuHalf[0]).toBeLessThan(pixels.gpu[0][0])
  expect(pixels.gpuHalf[0]).toBeGreaterThan(pixels.base[0])
  expect(pixels).toMatchObject({reused: true, messages: ['grid', 0], error: 0})
})
