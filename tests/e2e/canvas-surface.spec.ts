import {expect, test} from '@playwright/test'
import type {SurfaceLayer} from '../../src/core/scene'
import type {TerrainFrame} from '../../src/terrain/render'
import type {TerrainMessage, TerrainResult} from '../../src/render/terrainEngine'
import type {ElevationGrid} from '../../src/terrain/grid'

test('Canvas worker caches surface layers across camera moves and drops superseded frames', async ({page}) => {
  await page.route('**/canvas-surface-probe', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><title>Canvas surface probe</title>'}))
  await page.goto('/canvas-surface-probe')
  const result = await page.evaluate(async () => {
    const load = <T>(path: string): Promise<T> => import(path)
    const {TerrainEngine} = await load<typeof import('../../src/render/terrainEngine')>('/src/render/terrainEngine.ts')
    const {renderTerrain} = await load<typeof import('../../src/terrain/render')>('/src/terrain/render.ts')
    const {paintSurfaceLayers} = await load<typeof import('../../src/terrain/surface')>('/src/terrain/surface.ts')
    const grid: ElevationGrid = {width: 129, height: 65, bounds: [-180, -90, 180, 90], values: new Float32Array(129 * 65)}
    const red: SurfaceLayer = {id: 'surface', kind: 'classes', grid, colors: {0: '#ff0000'}, opacity: 1}
    const green: SurfaceLayer = {...red, colors: {0: '#00ff00'}}
    const frame: TerrainFrame = {id: 1, projection: 'equirectangular', camera: {longitude: 0, latitude: 0, zoom: 3}, viewport: {width: 48, height: 32}, width: 48, height: 32,
      planet: {id: 'worker', name: 'Canvas worker test', radiusM: 6371000, coordinates: 'body-fixed-east-north-degrees'}, style: {seaLevelM: 0, exaggeration: 1, hillshade: true}}
    const messageTypes: string[] = []
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (message: TerrainMessage, ...args: unknown[]) {
      messageTypes.push(message.type)
      Reflect.apply(post, this, [message, ...args])
    }
    let finish: (result: TerrainResult) => void
    let fail: (error: Error) => void
    const seen: number[] = []
    const engine = new TerrainEngine(grid, result => {seen.push(result.id); finish(result)}, error => fail(new Error(error)))
    const request = async (frame: TerrainFrame, layers: readonly SurfaceLayer[]) => {
      const result = await new Promise<TerrainResult>((resolve, reject) => {finish = resolve; fail = reject; engine.request(frame)})
      const terrain = renderTerrain(grid, frame)
      const expected = layers.length ? paintSurfaceLayers(terrain, layers, frame) : terrain
      return expected.every((value, index) => value === result.rgba[index])
    }
    engine.setLayers([red])
    engine.request(frame)
    engine.setLayers([green])
    const afterChange = await request({...frame, id: 2}, [green])
    engine.setLayers([green])
    const afterCamera = await request({...frame, id: 3, camera: {...frame.camera, longitude: 43}}, [green])
    engine.setLayers(undefined)
    const afterRemoval = await request({...frame, id: 4}, [])
    engine.dispose()
    Worker.prototype.postMessage = post
    return {afterChange, afterCamera, afterRemoval, seen, messageTypes}
  })
  expect(result).toEqual({afterChange: true, afterCamera: true, afterRemoval: true, seen: [2, 3, 4],
    messageTypes: ['grid', 'layers', 'render', 'layers', 'render', 'render', 'layers', 'render']})
})
