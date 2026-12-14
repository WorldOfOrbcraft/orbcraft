import {test, expect} from '@playwright/test'
import {createServer} from 'vite'

async function open(page: import('@playwright/test').Page, fixture: string) {
  const server = await createServer({configFile: false, publicDir: false,
    optimizeDeps: {noDiscovery: true, include: ['d3-geo']}, server: {host: '127.0.0.1', port: 0}})
  await server.listen()
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => message.type() === 'error' && errors.push(message.text()))
  const url = new URL(`/${fixture}`, server.resolvedUrls!.local[0]).href
  await page.route(url, route => route.fulfill({contentType: 'text/html', body:
    `<!doctype html><body style="margin:0"><script type="module" src="/tests/fixtures/${fixture}.ts"></script></body>`}))
  await page.goto(url)
  await expect(page.locator('body[data-ready]')).toHaveCount(1)
  return {server, errors}
}

const rounded = (views: Record<string, Record<string, number>>) => Object.fromEntries(Object.entries(views).map(([name, view]) => [name,
  Object.fromEntries(Object.entries(view).map(([key, value]) => [key, Number.isInteger(value) ? value : Math.round(value * 100) / 100]))]))

test('viewGeometry under views of a sphere: the same pixels from the positions the view needs', async ({page}) => {
  test.setTimeout(180000)
  const {server, errors} = await open(page, 'view-geometry')
  try {
    const out = await page.evaluate(() => window.viewGeometryFixture.sphere())
    console.log('viewGeometry, sphere:', JSON.stringify({total: out.total, views: rounded(out.views)}))
    expect(out.total).toBeGreaterThan(350000)
    // Nothing was changed in what was given.
    expect(out.again).toBe(out.total)
    for (const [name, view] of Object.entries(out.views)) {
      // The picture is the one d3 draws of everything, dashes and all.
      expect([name, view.different]).toEqual([name, 0])
      expect(view.ink).toBeGreaterThan(800)
      expect(view.given).toBeLessThanOrEqual(out.total)
    }
    const {views} = out
    // From close by, d3 is given a small part of the positions and takes a small part of the time.
    for (const name of ['map, close', 'map, closer', 'globe, close']) {
      expect(views[name].given).toBeLessThan(out.total / 60)
      expect(views[name].givenMs).toBeLessThan(views[name].wholeMs / 5)
    }
    // A map that shows most of the sphere gives its lines to d3 as they are and judges its polygons (docs/view-cost.md);
    // a whole globe has its far side.
    expect(views['map, far'].given).toBeLessThan(out.total)
    expect(views['map, far'].given).toBeGreaterThan(out.total * 0.95)
    expect(views['globe, whole'].given).toBeLessThan(out.total * 0.7)
    expect(views['globe, whole'].given).toBeGreaterThan(out.total * 0.4)
    // Without a clip rectangle the clip circle still tells what is hidden.
    expect(views['globe without a clip rectangle'].given).toBeLessThan(out.total * 0.7)
    // Where a corner of the canvas lies off the globe, no cap holds what the clip rectangle shows; the formula of the
    // globe's map still tells what lies beyond each side of it, besides the far side.
    expect(views['globe, its edge'].given).toBeLessThan(views['globe, whole'].given / 10)
    expect(views['globe, its edge'].givenMs).toBeLessThan(views['globe, its edge'].wholeMs / 5)
    // A circle that is not half the globe: what it cuts stays, what the rectangle does not show goes.
    expect(views.stereographic.given).toBeLessThan(out.total / 10)
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})

test('viewGeometry under a plane frame: whole lines by a clip rectangle or a view, parts of long lines when told', async ({page}) => {
  test.setTimeout(120000)
  const {server, errors} = await open(page, 'view-geometry')
  try {
    const out = await page.evaluate(() => window.viewGeometryFixture.plane())
    console.log('viewGeometry, plane:', JSON.stringify({total: out.total, views: rounded(out.views)}))
    expect(out.total).toBe(300 * 400 + 6000 * 2)
    const {views} = out
    for (const [name, view] of Object.entries(views)) {
      // Under a clip rectangle, and where whole lines go, the canvas is given what d3 gave it before or whole lines less.
      if (!name.endsWith('view and cut')) expect([name, view.different]).toEqual([name, 0])
      // Parts of a long line are another path to the canvas, which may smooth the edge of a stroke a little differently
      // for it: a few levels of 255 in a few pixels, in Chromium.
      expect([name, view.most <= 16]).toEqual([name, true])
      expect([name, view.different < view.ink / 20]).toEqual([name, true])
    }
    for (const place of ['near', 'corner']) {
      const clipped = views[`${place}, clip rectangle`], viewed = views[`${place}, view`], cut = views[`${place}, view and cut`], neither = views[`${place}, neither`]
      expect(clipped.ink).toBeGreaterThan(500)
      // The runs of a long line that the rectangle cuts away go with the lines it cuts away whole.
      expect(clipped.given).toBeLessThan(out.total / 20)
      expect(clipped.givenMs).toBeLessThan(clipped.wholeMs / 2)
      // A view leaves whole lines out, with room round it, and long lines whole.
      expect(viewed.given).toBeLessThan(out.total / 4)
      expect(viewed.given).toBeGreaterThan(clipped.given)
      // With leave to cut them, the long lines come in parts.
      expect(cut.given).toBeLessThan(viewed.given)
      expect(cut.given).toBeLessThan(out.total / 12)
      expect(cut.givenMs).toBeLessThan(cut.wholeMs / 2)
      expect(neither.given).toBe(out.total)
    }
    expect(views['all of it, clip rectangle'].given).toBe(out.total)
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})
