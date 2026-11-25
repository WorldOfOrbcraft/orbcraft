import {expect, test} from '@playwright/test'

test('thematic layers pick the same regions and lines on Canvas and Three', async ({page}) => {
  await page.goto('/thematic.html')
  for (const backend of ['canvas', 'three']) {
    await page.getByLabel('渲染后端').selectOption(backend)
    await expect(page.getByRole('region').locator('canvas').first()).toBeVisible()
    for (const [layer, label] of [['index', '中部盆地 · 64'], ['routes', '赤道航线'], ['wind', '风场轨迹 · 0°']]) {
      await page.getByLabel('专题图层').selectOption(layer)
      const box = (await page.getByRole('region').boundingBox())!
      await expect(async () => {
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
        await expect(page.getByRole('status')).toHaveText(label, {timeout: 250})
      }).toPass({timeout: 5000})
    }
  }
})
