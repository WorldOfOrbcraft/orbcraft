import {test, expect} from '@playwright/test'
import {createServer, preview} from 'vite'

test('changing only vector selection leaves the terrain preview and worker idle', async ({page}) => {
  const server = await createServer({configFile: false, publicDir: false,
    optimizeDeps: {noDiscovery: true, include: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client', 'd3-geo']},
    server: {host: '127.0.0.1', port: 0}})
  try {
    await server.listen()
    await page.addInitScript(() => {
      window.terrainWork = {renders: 0, paints: 0}
      const post = Worker.prototype.postMessage, put = CanvasRenderingContext2D.prototype.putImageData
      Worker.prototype.postMessage = function (message, ...rest) {
        if (message.type === 'render') window.terrainWork.renders++
        return Reflect.apply(post, this, [message, ...rest])
      }
      CanvasRenderingContext2D.prototype.putImageData = function (...args: [ImageData, number, number, ...number[]]) {
        window.terrainWork.paints++
        return Reflect.apply(put, this, args)
      }
    })
    const url = new URL('/canvas-selection', server.resolvedUrls!.local[0]).href
    await page.route(url, route => route.fulfill({contentType: 'text/html', body:
      '<!doctype html><div id="host"></div><script type="module" src="/tests/fixtures/canvas-selection.tsx"></script>'}))
    await page.goto(url)
    await expect(page.locator('canvas[data-frame]')).toBeVisible()
    const vector = page.locator('canvas[data-render-count]')
    const before = await vector.getAttribute('data-render-count')
    const terrain = await page.evaluate(() => window.terrainWork)
    await page.getByRole('button').click()
    await expect(vector).not.toHaveAttribute('data-render-count', before!)
    expect(await page.evaluate(() => window.terrainWork)).toEqual(terrain)
  } finally {await server.close()}
})

test('drag updates the controlled camera, drawing and geographic pick', async ({page}) => {
  const server = await preview({configFile: false, build: {outDir: 'demo-dist'}, preview: {host: '127.0.0.1', port: 0}})
  try {
    await page.goto(server.resolvedUrls!.local[0])
    const canvas = page.locator('canvas[data-camera]')
    const readout = page.getByTestId('camera-readout')
    await expect(readout).toContainText('0.00° N / 0.00° E')
    const bounds = await canvas.boundingBox()
    const x = bounds!.x + bounds!.width / 2, y = bounds!.y + bounds!.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 60, y, {steps: 6})
    await page.mouse.up()
    await expect(readout).not.toContainText('0.00° N / 0.00° E')
    const camera = JSON.parse((await canvas.getAttribute('data-camera'))!)
    expect(Math.abs(camera.longitude)).toBeGreaterThan(1)
    await expect(readout).toContainText(camera.longitude.toFixed(2) + '° E')
    await page.mouse.click(x, y)
    const distanceKm = 4200 * Math.abs(camera.longitude) * Math.PI / 180
    const output = page.locator('footer output')
    await expect(output).toContainText(' km')
    const text = await output.innerText()
    // Pointer coordinates are rounded to device pixels.
    expect(Math.abs(Number(text.match(/([\d.]+) km/)![1]) - distanceKm)).toBeLessThan(12)
  } finally {
    await server.close()
  }
})
