// Group 8/9/25 contract for the GLSL backend: the Three surface material colours and shades terrain
// like the Canvas kernel (src/terrain/palette.ts, hillshade.ts). Each case turns the globe so that a
// target point faces the camera and reads the centre pixel, with global lighting off.
import {test, expect} from '@playwright/test'
import {createServer} from 'vite'

import '../fixtures/terrain-gpu-types'

test('GLSL terrain palette and hillshade match the CPU contract', async ({page}) => {
  test.setTimeout(120000)
  const server = await createServer({configFile: false, publicDir: false, optimizeDeps: {noDiscovery: true, include: []}, server: {host: '127.0.0.1', port: 0}})
  try {
    await server.listen()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => message.type() === 'error' && errors.push(message.text()))
    const url = new URL('/terrain-gpu', server.resolvedUrls!.local[0]).href
    await page.route(url, route => route.fulfill({contentType: 'text/html', body: `<!doctype html><div id="host"></div><script type="module" src="/tests/fixtures/terrain-gpu.ts"></script>`}))
    await page.goto(url)
    await expect(page.locator('#host')).toHaveText('ready', {timeout: 60000})
    const cases: {lon: number; lat: number; hillshade: boolean; palette: string}[] = []
    for (const palette of ['relief', 'basalt']) for (const hillshade of [false, true])
      for (const [lon, lat] of [[0, 0], [37.3, 21.7], [-121.6, -33.2], [151.1, 48.4], [-12.5, 61.5]]) cases.push({lon, lat, hillshade, palette})
    const results = await page.evaluate(c => window.terrainGpu(c), cases)
    let worstFlat = 0, worstShaded = 0
    results.forEach(({gpu, cpu}, i) => {
      const d = Math.max(...[0, 1, 2].map(c => Math.abs(gpu[c] - cpu[c])))
      if (cases[i].hillshade) worstShaded = Math.max(worstShaded, d)
      else worstFlat = Math.max(worstFlat, d)
    })
    console.log('GLSL vs CPU terrain, worst channel difference:', JSON.stringify({worstFlat, worstShaded}))
    // Hillshade must actually change colours, or the shaded comparison proves nothing.
    expect(results.filter((r, i) => cases[i].hillshade && r.cpu.join() !== results[i - 5].cpu.join()).length).toBeGreaterThanOrEqual(6)
    // float32 sampling and texture filtering on the GPU; the palette itself is exact.
    expect(worstFlat).toBeLessThanOrEqual(2)
    expect(worstShaded).toBeLessThanOrEqual(2)
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})
