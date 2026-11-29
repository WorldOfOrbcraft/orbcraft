import {test, expect} from '@playwright/test'
import {preview} from 'vite'
import {renderTerrain} from '../dist/terrain.js'
import {reconstructPlateDrift} from '../dist/simulation.js'

test('terrain paints valid nodes and leaves missing samples transparent', () => {
  const frame = {width: 1, height: 1, viewport: {width: 200, height: 100},
    camera: {longitude: 0, latitude: 0, zoom: 1}, projection: 'orthographic',
    planet: {radiusM: 4200000}, style: {seaLevelM: 0, exaggeration: 1, hillshade: true}}
  const grid = {width: 3, height: 3, bounds: [-180,-90,180,90], values: new Float32Array(9).fill(600), noData: -9999}
  expect([...renderTerrain(grid, frame)]).toEqual([129,151,100,255])
  grid.values[4] = grid.noData
  expect([...renderTerrain(grid, frame)]).toEqual([0,0,0,0])
})

test('rigid eastward drift inverse-samples the reference grid across the seam', () => {
  const grid = {width: 5, height: 3, bounds: [-180,-90,180,90], values: Float32Array.from([0,0,0,0,0, 1,2,3,4,1, 0,0,0,0,0])}
  const plate = {id: 'p', center: [0,0], pole: [0,90], degreesPerMyr: 90}
  const result = reconstructPlateDrift(grid, [], [plate], 1)
  expect([...result.terrain.values.slice(5,10)]).toEqual([4,1,2,3,4])
})

test('published simulation worker diffuses finite neighbors and preserves missing nodes', async ({page}) => {
  const server = await preview({configFile: false, build: {outDir: 'dist'}, preview: {host: '127.0.0.1', port: 0}})
  try {
    await page.goto(new URL('simulation.js', server.resolvedUrls.local[0]).href)
    const values = await page.evaluate(async () => {
      const {runSimulation} = await import('/simulation.js')
      const grid = {width: 2, height: 2, bounds: [-1,-1,1,1], values: Float32Array.of(8,0,0,-9999), noData: -9999}
      const result = await runSimulation({kind: 'diffusion', grid, iterations: 1, rate: .25})
      return [...result.values]
    })
    expect(values).toEqual([4,2,2,-9999])
  } finally {
    await server.close()
  }
})
