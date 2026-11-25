import {expect, test} from '@playwright/test'
test('drag renders before release, all projections work, keyboard and terrain remain live', async ({page}) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/')
  const map = page.getByRole('region'), vector = map.locator('canvas').nth(1), raster = map.locator('canvas').nth(0)
  await expect(raster).toHaveAttribute('data-frame', /\d+/)
  const initial = await vector.getAttribute('data-camera')
  const box = (await map.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 20, {steps: 8})
  await expect(vector).not.toHaveAttribute('data-camera', initial!)
  await page.mouse.up()
  for (const projection of ['equal-earth', 'mercator', 'orthographic', 'equirectangular', 'natural-earth']) {
    await page.getByLabel('投影', {exact: true}).selectOption(projection)
    await expect(vector).toHaveAttribute('data-projection', projection)
    const before = await vector.getAttribute('data-camera')
    await map.focus(); await page.keyboard.press('ArrowRight')
    await expect(vector).not.toHaveAttribute('data-camera', before!)
  }
  await page.getByRole('checkbox', {name: '高程地形'}).uncheck()
  await expect(page.getByText('矢量视图', {exact: false})).toBeVisible()
  await page.getByRole('checkbox', {name: '高程地形'}).check()
  await expect(raster).toHaveAttribute('data-frame', /\d+/)
  expect(errors).toEqual([])
})
test('wheel zoom, surface picking, water level and mobile resizing', async ({page}) => {
  await page.goto('/')
  const map = page.getByRole('region'), vector = map.locator('canvas').nth(1)
  await expect(vector).toHaveAttribute('data-projection', 'orthographic')
  await map.hover()
  const initial = await vector.getAttribute('data-camera')
  await page.mouse.wheel(0, -100)
  await expect(vector).not.toHaveAttribute('data-camera', initial!)
  await map.click({position: {x: 400, y: 300}})
  await expect(page.locator('output')).toContainText('km')
  await page.getByLabel('水位', {exact: true}).fill('1000')
  await expect(page.getByText('水位 / 1000 m')).toBeVisible()
  await page.setViewportSize({width: 390, height: 844})
  await expect(map).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
test('built library consumer loads its emitted terrain worker', async ({page}) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/tests/consumer/index.html')
  const map = page.getByRole('region'), raster = map.locator('canvas').nth(0)
  await expect(raster).toHaveAttribute('data-frame', /\d+/)
  expect(errors).toEqual([])
})
test('a native two-finger gesture zooms and does not select a feature', async ({page}) => {
  await page.goto('/')
  const map = page.getByRole('region'), vector = map.locator('canvas').nth(1)
  await expect(vector).toHaveAttribute('data-projection', 'orthographic')
  const box = (await map.boundingBox())!, x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2)
  const cdp = await page.context().newCDPSession(page)
  const zoomBefore = JSON.parse((await vector.getAttribute('data-camera'))!).zoom
  await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: x - 30, y, id: 1}, {x: x + 30, y, id: 2}]})
  for (let distance = 40; distance <= 80; distance += 10) {
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: x - distance, y, id: 1}, {x: x + distance, y, id: 2}]})
  }
  await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []})
  await expect.poll(async () => JSON.parse((await vector.getAttribute('data-camera'))!).zoom).toBeGreaterThan(zoomBefore + .5)
  await expect(page.locator('output')).toContainText('点选地图')
  await cdp.detach()
})
