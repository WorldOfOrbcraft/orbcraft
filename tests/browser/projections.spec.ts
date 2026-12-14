import {test, expect} from '@playwright/test'
import {preview} from 'vite'
import {coreProjectionIds, extendedProjectionIds} from '../../src/core/projectionIds.ts'

test('the demo lists every projection of the catalogue and switches to each without an error', async ({page}) => {
  test.setTimeout(180_000)
  const server = await preview({configFile: false, build: {outDir: 'demo-dist'}, preview: {host: '127.0.0.1', port: 0}})
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {if (message.type() === 'error') errors.push(message.text())})
  try {
    await page.goto(server.resolvedUrls!.local[0])
    const select = page.getByLabel('投影')
    const ids = await select.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value))
    expect(ids).toEqual([...coreProjectionIds, ...extendedProjectionIds])
    const canvas = page.locator('canvas[data-camera]')
    for (const id of ids) {
      await select.selectOption(id)
      await expect(select).toHaveValue(id)
      await expect(canvas).toBeVisible()
      // A drag pans through invertPoint, which throws for a projection the page did not register.
      const bounds = await canvas.boundingBox()
      if (!bounds) throw Error(`No canvas bounds for ${id}`)
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
      await page.mouse.down()
      await page.mouse.move(bounds.x + bounds.width / 2 + 20, bounds.y + bounds.height / 2 + 10, {steps: 2})
      await page.mouse.up()
      // The terrain worker draws it too: it loads the catalogue itself (it has its own registry).
      await expect(page.getByText('地形 ready')).toBeVisible({timeout: 20_000})
      expect(errors, id).toEqual([])
    }
    await page.waitForTimeout(500)
    expect(errors).toEqual([])
  } finally {await server.close()}
})
