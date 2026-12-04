import {test, expect} from '@playwright/test'
import {preview} from 'vite'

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
