import {test, expect} from '@playwright/test'
import {preview} from 'vite'

test('drag updates the controlled camera, drawing and geographic pick', async ({page}) => {
  const server = await preview({configFile: false, build: {outDir: 'demo-dist'}, preview: {host: '127.0.0.1', port: 0}})
  try {
    await page.goto(server.resolvedUrls.local[0])
    const canvas = page.locator('canvas[data-camera]')
    const readout = page.getByTestId('camera-readout')
    await expect(readout).toContainText('0.00° N / 0.00° E')
    const bounds = await canvas.boundingBox()
    const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 60, y, {steps: 6})
    await page.mouse.up()
    await expect(readout).not.toContainText('0.00° N / 0.00° E')
    const camera = JSON.parse(await canvas.getAttribute('data-camera'))
    expect(Math.abs(camera.longitude)).toBeGreaterThan(1)
    await expect(readout).toContainText(camera.longitude.toFixed(2) + '° E')
    await page.mouse.click(x, y)
    const distanceKm = 4200 * Math.abs(camera.longitude) * Math.PI / 180
    const output = page.locator('footer output')
    await expect(output).toContainText(' km')
    const text = await output.innerText()
    // Pointer coordinates are rounded to device pixels.
    expect(Math.abs(Number(text.match(/([\d.]+) km/)[1]) - distanceKm)).toBeLessThan(12)
  } finally {
    await server.close()
  }
})
