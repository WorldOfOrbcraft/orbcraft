import {test, expect} from '@playwright/test'
import {openFixture} from './server'

// 0.26.0 lib-view (docs/view-0260.md): in Chromium, an <svg> as the input of the element gestures: a click on a shape
// inside it still arrives, a drag pans (one pointer) and the wheel zooms, and the camera of a view comes to the URL
// and a link's camera is read from it. Uses dist (bun run build:lib).
const open = (page: import('@playwright/test').Page, search = '') => openFixture(page, {script: '/tests/fixtures/svg-gestures.ts', search, body: '', bodyStyle: 'margin:0'})

test('an SVG input: a click on its shape arrives, a drag pans, the wheel zooms about the pointer', async ({page}) => {
  const served = await open(page)
  try {
    await page.mouse.click(200, 150)
    expect(await page.evaluate(() => window.svgGestures.log.clicks)).toBe(1)
    expect(await page.evaluate(() => window.svgGestures.log.pans)).toEqual([])
    await page.mouse.move(150, 150)
    await page.mouse.down()
    await page.mouse.move(210, 160, {steps: 6})
    await page.mouse.up()
    const pans = await page.evaluate(() => window.svgGestures.log.pans)
    expect(pans.length).toBeGreaterThan(0)
    expect(pans.reduce((sum, [dx]) => sum + dx, 0)).toBeGreaterThan(50)
    // The drag was not a click on the shape.
    expect(await page.evaluate(() => window.svgGestures.log.clicks)).toBe(1)
    const before = await page.evaluate(() => window.svgGestures.zoom())
    await page.mouse.move(200, 150)
    await page.mouse.wheel(0, -200)
    await page.waitForTimeout(200)
    expect(await page.evaluate(() => window.svgGestures.zoom())).toBeGreaterThan(before)
    expect(served.errors).toEqual([])
  } finally {await served.close()}
})

test('the camera comes to the URL when the view rests, and is the first camera of a link', async ({page}) => {
  const served = await open(page, '?smap=mollweide')
  try {
    expect(await page.evaluate(() => window.svgGestures.first)).toEqual({longitude: 10, latitude: 5, zoom: 1})
    await page.mouse.move(100, 400)
    await page.mouse.down()
    await page.mouse.move(180, 420, {steps: 8})
    await page.mouse.up()
    await expect.poll(() => page.evaluate(() => new URLSearchParams(location.search).get('view'))).not.toBeNull()
    const search = await page.evaluate(() => location.search)
    expect(new URLSearchParams(search).get('smap')).toBe('mollweide')
    const camera = await page.evaluate(() => window.svgGestures.view.controller.camera)
    const [longitude, latitude, zoom] = new URLSearchParams(search).get('view')!.split(',').map(Number)
    expect(Math.abs(longitude - camera.longitude)).toBeLessThan(0.006)
    expect(Math.abs(latitude - camera.latitude)).toBeLessThan(0.006)
    expect(zoom).toBeCloseTo(1, 2)
    expect(longitude).toBeLessThan(10)
    expect(served.errors).toEqual([])
  } finally {await served.close()}
})

test('a link\'s ?view= is the first camera; one that is not valid is left out', async ({page}) => {
  const served = await open(page, '?view=-30.5,12.25,3')
  try {
    expect(await page.evaluate(() => window.svgGestures.first)).toEqual({longitude: -30.5, latitude: 12.25, zoom: 3})
    expect(await page.evaluate(() => window.svgGestures.view.controller.camera.zoom)).toBe(3)
  } finally {await served.close()}
  const bad = await open(page, '?view=-30.5,12.25,30')
  try {
    expect(await page.evaluate(() => window.svgGestures.first)).toEqual({longitude: 10, latitude: 5, zoom: 1})
  } finally {await bad.close()}
})
