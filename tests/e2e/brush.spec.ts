import {expect, test} from '@playwright/test'
import type {TerrainMessage} from '../../src/render/terrainEngine'
import type {Planet} from '../../src/core/types'

test('large seam-crossing brush sends worker samples and uploads RG32F subimages', async ({page}) => {
  await page.route('**/brush-probe', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><title>Brush probe</title>'}))
  await page.goto('/brush-probe')
  const result = await page.evaluate(async () => {
    const load = <T>(path: string): Promise<T> => import(path)
    const {paintTerrain} = await load<typeof import('../../src/editor/brush')>('/src/editor/brush.ts')
    const {TerrainEngine} = await load<typeof import('../../src/render/terrainEngine')>('/src/render/terrainEngine.ts')
    const {renderTerrain} = await load<typeof import('../../src/terrain/render')>('/src/terrain/render.ts')
    const {createSurfaceMaterial} = await load<typeof import('../../src/three/material')>('/src/three/material.ts')
    const THREE = await load<typeof import('three')>('/tests/browser-three.ts')
    const planet: Planet = {id: 'brush-test', name: 'Brush test', radiusM: 6371000, coordinates: 'body-fixed-east-north-degrees'}
    const base: import('../../src/terrain/grid').ElevationGrid = {width: 1025, height: 513, bounds: [-180, -90, 180, 90], values: new Float32Array(1025 * 513).fill(-100)}
    const brush = {mode: 'raise' as const, radiusM: 500000, strengthM: 5000}
    const edited = paintTerrain(base, planet, [179, 0], brush)
    const editedAgain = paintTerrain(edited, planet, [-179, 2], brush)
    const replacement = {...editedAgain, dirtyRegion: editedAgain.dirtyRegion, values: new Float32Array(base.values.length).fill(1200)}

    const messages: {kind: string; bytes: number}[] = []
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (message: TerrainMessage, ...args: unknown[]) {
      if (message.type === 'patch') messages.push({kind: 'patch', bytes: message.values.byteLength})
      if (message.type === 'grid') messages.push({kind: 'grid', bytes: message.grid.values.byteLength})
      Reflect.apply(post, this, [message, ...args])
    }
    let finish: (rgba: Uint8ClampedArray) => void
    let fail: (error: Error) => void
    const engine = new TerrainEngine(base, frame => finish(frame.rgba), error => fail(new Error(error)))
    const frame = {id: 0, camera: {longitude: 179, latitude: 0, zoom: 8}, projection: 'equirectangular' as const, viewport: {width: 48, height: 32}, width: 48, height: 32, planet, style: {seaLevelM: 0, exaggeration: 1, hillshade: true}}
    const workerMatches = async (grid: typeof base) => {
      engine.setGrid(grid)
      frame.id++
      const actual = await new Promise<Uint8ClampedArray>((resolve, reject) => {finish = resolve; fail = reject; engine.request(frame)})
      return renderTerrain(grid, frame).every((value, i) => value === actual[i])
    }
    const match = [await workerMatches(edited), await workerMatches(editedAgain), await workerMatches(replacement), await workerMatches(edited)]
    engine.dispose()
    Worker.prototype.postMessage = post

    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl2', {preserveDrawingBuffer: true})!
    const uploads: {x: number; y: number; width: number; height: number}[] = []
    const upload = gl.texSubImage2D
    gl.texSubImage2D = function (...args: unknown[]) {
      if (args[6] === gl.RG && args[7] === gl.FLOAT) {
        const [, , x, y, width, height] = args as number[]
        uploads.push({x, y, width, height})
      }
      Reflect.apply(upload, this, args)
    }
    const renderer = new THREE.WebGLRenderer({canvas, context: gl})
    renderer.setSize(128, 128)
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 10)
    camera.position.set(0, 0, -3)
    camera.lookAt(0, 0, 0)
    const scene = new THREE.Scene()
    const surface = createSurfaceMaterial()
    const geometry = new THREE.SphereGeometry(1, 48, 24)
    scene.add(new THREE.Mesh(geometry, surface.material))
    const snapshot = () => {renderer.render(scene, camera); return canvas.toDataURL()}
    surface.setTerrain(base, planet.radiusM)
    const initial = snapshot()
    uploads.length = 0
    surface.setTerrain(edited, planet.radiusM)
    surface.setTerrain(editedAgain, planet.radiusM)
    const patched = snapshot()
    const partial = uploads.splice(0)
    surface.setTerrain({...editedAgain}, planet.radiusM)
    const full = snapshot()
    const fullUploads = uploads.splice(0)
    surface.setTerrain(replacement, planet.radiusM)
    const replaced = snapshot()
    const error = gl.getError()
    surface.dispose()
    geometry.dispose()
    renderer.dispose()
    return {match, messages, partial, fullUploads, changed: initial !== patched, same: full === patched, replacementChanged: replaced !== patched, error}
  })
  expect(result.match).toEqual([true, true, true, true])
  expect(result.messages.map(message => message.kind)).toEqual(['grid', 'patch', 'patch', 'grid', 'grid'])
  expect(result.messages[1].bytes + result.messages[2].bytes).toBeLessThan(result.messages[0].bytes / 100)
  expect(result.partial.some(({x}) => x === 0)).toBe(true)
  expect(result.partial.some(({x, width}) => x + width === 1025)).toBe(true)
  expect(result.partial.length).toBeLessThan(16)
  expect(result.partial.reduce((area, {width, height}) => area + width * height, 0)).toBeLessThan(1025 * 513 / 100)
  expect(result.fullUploads).toEqual([{x: 0, y: 0, width: 1025, height: 513}])
  expect(result).toMatchObject({changed: true, same: true, replacementChanged: true, error: 0})
  await test.info().attach('brush-transfer-metrics', {
    body: JSON.stringify({
      workerFullBytes: result.messages[0].bytes,
      workerPatchBytes: result.messages.slice(1, 3).map(message => message.bytes),
      gpuFullTexels: 1025 * 513,
      gpuPatchTexels: result.partial.reduce((area, {width, height}) => area + width * height, 0),
      gpuPatchCalls: result.partial.length,
    }),
    contentType: 'application/json',
  })
})
