import {test, expect} from '@playwright/test'
import {createServer} from 'vite'

test('content components: axis zoom reveals finer bands, ledger ranks within one scope, dispersals paint', async ({page}) => {
  const server = await createServer({configFile: false, publicDir: false,
    optimizeDeps: {noDiscovery: true, include: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client', 'd3-geo']},
    server: {host: '127.0.0.1', port: 0}})
  try {
    await server.listen()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const url = new URL('/content-board', server.resolvedUrls.local[0]).href
    await page.route(url, route => route.fulfill({contentType: 'text/html', body:
      '<!doctype html><div id="host"></div><script type="module" src="/tests/fixtures/content-board.tsx"></script>'}))
    page.on('console', m => m.type() === 'error' && errors.push(m.text()))
    await page.goto(url)
    const axis = page.getByRole('slider')
    await expect(axis).toBeVisible()
    await expect(page.locator('[data-rank="age"]')).toHaveCount(0)

    // Wheel-zoom around the K–Pg boundary until stage bands appear.
    const box = await axis.boundingBox()
    const kpgX = box.x + (538.8 - 66) / 538.8 * 600
    for (let i = 0; i < 12 && !(await page.locator('[data-rank="age"]').count()); i++) {
      await page.mouse.move(kpgX, box.y + 5)
      await page.mouse.wheel(0, -600)
    }
    await expect(page.locator('[data-rank="age"]')).toHaveCount(1)
    const state = await page.evaluate(() => window.axisState)
    expect(state.window.older - state.window.younger).toBeLessThan(100e6)
    expect(state.window.older).toBeGreaterThan(66e6)
    expect(state.window.younger).toBeLessThan(66e6)

    // A click without dragging moves the cursor.
    const before = (await page.evaluate(() => window.axisState)).cursor
    await page.mouse.click(box.x + 300, box.y + 5)
    expect((await page.evaluate(() => window.axisState)).cursor).not.toBe(before)

    // Severity ranks the two comparable events; the third has no comparable measure.
    const cards = page.locator('.oc-ledger-card')
    await expect(cards).toHaveCount(3)
    await expect(cards.nth(0)).toContainText('End-Permian')
    await expect(cards.nth(0)).toContainText('#1')
    await expect(cards.nth(1)).toContainText('#2')
    await expect(cards.nth(2)).not.toContainText('#')
    await page.getByRole('button', {name: 'Age'}).click()
    await expect(cards.nth(0)).toContainText('End-Ordovician')
    await page.getByRole('button', {name: 'Table'}).click()
    await page.getByRole('cell', {name: 'K–Pg'}).click()
    expect((await page.evaluate(() => window.axisState)).selected).toBe('kpg')

    await expect(page.locator('.oc-evidence a')).toHaveAttribute('href', 'https://doi.org/10.1/x')
    await expect(page.locator('.oc-evidence [data-missing]')).toHaveText('missing')
    await expect(page.locator('.oc-dispersal-legend li')).toHaveCount(4)
    expect(Number(await page.locator('canvas').first().getAttribute('data-painted'))).toBeGreaterThan(200)
    const regions = page.locator('canvas[data-picked]')
    const rbox = await regions.boundingBox()
    await page.mouse.click(rbox.x + 150, rbox.y + 50)
    await expect(regions).toHaveAttribute('data-picked', 'east')
    await page.mouse.click(rbox.x + 40, rbox.y + 50)
    await expect(regions).toHaveAttribute('data-picked', 'west')
    await expect(page.locator('.oc-datings dt')).toHaveText('c. 10,000 BDP')
    await expect(page.locator('.oc-datings [data-calendar=k]')).toContainText('c. -8,000 KC')
    await expect(page.locator('.oc-datings dd').last()).toContainText('7,000 BDP')
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})
