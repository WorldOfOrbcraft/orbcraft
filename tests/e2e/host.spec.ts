import {expect, test} from '@playwright/test'
test('one host renderer composes planets, atmosphere and streamed 3D Tiles', async ({page}) => {
  const errors: string[] = [], loaded: string[] = []
  page.on('pageerror', error => errors.push(error.message)); page.on('console', message => {if (message.type() === 'error') errors.push(message.text())})
  page.on('response', response => {if (response.ok()) loaded.push(response.url())})
  await page.goto('/host.html')
  const canvas = page.locator('canvas'); await expect(canvas).toHaveAttribute('data-ready', 'true')
  await expect.poll(() => loaded.some(url => url.endsWith('/triangle.gltf'))).toBe(true)
  await expect.poll(async () => Number(await canvas.getAttribute('data-draw-calls'))).toBeGreaterThanOrEqual(7)
  expect(await canvas.count()).toBe(1); expect(errors).toEqual([])
})
