import {test, expect} from '@playwright/test'
import {preview} from 'vite'

test('published simulation worker diffuses finite neighbors and preserves missing nodes', async ({page}) => {
  const server = await preview({configFile: false, build: {outDir: 'dist'}, preview: {host: '127.0.0.1', port: 0}})
  try {
    await page.goto(new URL('simulation.js', server.resolvedUrls!.local[0]).href)
    const values = await page.evaluate(async () => {
      const {runSimulation} = await import('/simulation.js')
      const grid: import('../../src/core/types').ElevationGrid = {width: 2, height: 2, bounds: [-1,-1,1,1], values: Float32Array.of(8,0,0,-9999), noData: -9999}
      const result = await runSimulation({kind: 'diffusion', grid, iterations: 1, rate: .25})
      return [...result.values]
    })
    expect(values).toEqual([4,2,2,-9999])
  } finally {
    await server.close()
  }
})

test('published simulation worker runs illustrative drainage and climate jobs', async ({page}) => {
  const server = await preview({configFile: false, build: {outDir: 'dist'}, preview: {host: '127.0.0.1', port: 0}})
  try {
    await page.goto(new URL('simulation.js', server.resolvedUrls!.local[0]).href)
    const summary = await page.evaluate(async () => {
      const {runSimulation, analyzeDrainage, illustrativeClimate} = await import('/simulation.js')
      const width = 73, height = 37, values = new Float32Array(width * height)
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const lon = -180 + 5 * x, lat = 90 - 5 * y
        values[y * width + x] = Math.abs(lat) > 60 ? -1000 : 2000 * Math.cos(lat * Math.PI / 120) + 300 * Math.sin(lon * Math.PI / 45)
      }
      const grid: import('../../src/core/types').ElevationGrid = {width, height, bounds: [-180, -90, 180, 90], values}
      const options = {radiusM: 3.4e6, minRiverAreaM2: 1e11}
      const orbit = {solarConstantWm2: 600, obliquityDeg: 25, eccentricity: .09, perihelionLongitudeDeg: 250}
      const drainage = await runSimulation({kind: 'drainage', grid, options})
      const climate = await runSimulation({kind: 'climate', grid, options: {radiusM: 3.4e6, orbit}})
      const local = analyzeDrainage(grid, options), localClimate = illustrativeClimate(grid, {radiusM: 3.4e6, orbit})
      return {
        sameReceivers: drainage.receiver.every((r, i) => r === local.receiver[i]),
        sameRivers: JSON.stringify(drainage.rivers) === JSON.stringify(local.rivers),
        rivers: drainage.rivers.length,
        sameClimate: climate.temperatureC.every((t, i) => t === localClimate.temperatureC[i]) && climate.precipitationMm.every((p, i) => p === localClimate.precipitationMm[i]),
        illustrative: drainage.illustrative && climate.illustrative,
        unchanged: values[0] === -1000,
      }
    })
    expect(summary).toEqual({sameReceivers: true, sameRivers: true, rivers: summary.rivers, sameClimate: true, illustrative: true, unchanged: true})
    expect(summary.rivers).toBeGreaterThan(0)
  } finally {
    await server.close()
  }
})
