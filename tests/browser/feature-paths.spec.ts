import {test, expect} from '@playwright/test'
import {createServer} from 'vite'

async function open(page: import('@playwright/test').Page) {
  const server = await createServer({configFile: false, publicDir: false,
    optimizeDeps: {noDiscovery: true, include: ['d3-geo']}, server: {host: '127.0.0.1', port: 0}})
  await server.listen()
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => message.type() === 'error' && errors.push(message.text()))
  const url = new URL('/feature-paths', server.resolvedUrls!.local[0]).href
  await page.route(url, route => route.fulfill({contentType: 'text/html', body:
    '<!doctype html><body><script type="module" src="/tests/fixtures/feature-paths.ts"></script></body>'}))
  await page.goto(url)
  await expect(page.locator('body[data-ready]')).toHaveCount(1)
  return {server, errors}
}

test('featurePaths: filling and stroking the kept Path2D draws the pixels of drawing through d3, for every geometry type, projection and transform', async ({page}) => {
  test.setTimeout(120000)
  const {server, errors} = await open(page)
  try {
    const rows = await page.evaluate(() => window.featurePathsFixture.pixels())
    const differing = rows.filter(row => row.differ)
    console.log('feature paths:', rows.length, 'drawings,', rows.filter(row => row.inked).length, 'with ink,', differing.length, 'differing')
    // 5 projections × 2 transforms × 10 objects × (fill, stroke, both at two point radii).
    expect(rows.length).toBe(400)
    expect(differing).toEqual([])
    // Most drawings leave ink: the comparison is not of empty canvases.
    expect(rows.filter(row => row.inked > 50).length).toBeGreaterThan(330)
    expect(errors).toEqual([])
  } finally {await server.close()}
})

test('featurePaths and warmFeaturePaths: paths kept per object and projection, warming in slices, stopped by a change or an abort', async ({page}) => {
  const {server, errors} = await open(page)
  try {
    const out = await page.evaluate(() => window.featurePathsFixture.caching())
    expect(out).toEqual({ready: true, keptAfterWarm: true, newAfterTurn: true, newRadius: true, interrupted: false, aborted: 'stop', empty: true})
    expect(errors).toEqual([])
  } finally {await server.close()}
})

test('createViewRaster().prepare paints the bitmap draw would paint, without a canvas, and draw then shows it unchanged', async ({page}) => {
  const {server, errors} = await open(page)
  try {
    const out = await page.evaluate(() => window.featurePathsFixture.prepare())
    for (const name of ['pixel ratio 2', 'turned and moved']) {
      expect(out[name]).toEqual({prepared: 'painted', preparedAgain: 'reused', paintsBefore: 1, drawn: 'reused', paintsAfter: 3, otherKey: 'painted', otherSize: 'painted', differ: 0, inked: (out[name] as {inked: number}).inked})
      expect((out[name] as {inked: number}).inked).toBeGreaterThan(10000)
    }
    expect(out.identity).toBe('reused')
    expect(errors).toEqual([])
  } finally {await server.close()}
})
