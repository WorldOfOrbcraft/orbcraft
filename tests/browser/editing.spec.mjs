import {test, expect} from '@playwright/test'
import {createServer} from 'vite'

/** The editing demo, served from source, driven with real mouse events. */
async function open(page) {
  const server = await createServer({configFile: false, publicDir: false,
    optimizeDeps: {noDiscovery: true, include: ['d3-geo']}, server: {host: '127.0.0.1', port: 0}})
  await server.listen()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => message.type() === 'error' && errors.push(message.text()))
  const url = new URL('/editing-test', server.resolvedUrls.local[0]).href
  await page.route(url, route => route.fulfill({contentType: 'text/html', body:
    '<!doctype html><body><script type="module" src="/demo/editing.ts"></script></body>'}))
  await page.goto(url)
  await expect(page.locator('body[data-ready]')).toHaveCount(1)
  return {server, errors}
}

const near = (a, b, tolerance) => Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance

for (const kind of ['mercator', 'orthographic']) test(`draw, drag and undo on ${kind}`, async ({page}) => {
  const {server, errors} = await open(page)
  try {
    await page.evaluate(kind => {
      window.editingDemo.setProjection(kind)
      // Snap to vertices and edges only: the graticule would pull the clicks of this test onto it.
      window.editingDemo.editor.setOptions({snap: {tolerancePx: 10}})
    }, kind)
    const [left, top] = await page.evaluate(() => window.editingDemo.canvasBox())
    const at = async p => {const [x, y] = await page.evaluate(p => window.editingDemo.pixel(p), p); return [left + Math.round(x), top + Math.round(y)]}
    const click = async p => {const [x, y] = await at(p); await page.mouse.click(x, y)}

    const line = [[-50, 20], [-30, 35], [-12, 22]], polygon = [[5, -30], [5, -5], [35, -5], [35, -30]]
    await page.click('[data-action=tool-line]')
    for (const p of line) await click(p)
    await page.click('[data-action=finish]')
    await page.click('[data-action=tool-polygon]')
    for (const p of polygon) await click(p)
    await click(polygon[0]) // closes the ring
    await page.click('[data-action=tool-select]')

    let features = await page.evaluate(() => window.editingDemo.features())
    expect(features.map(f => f.geometry.type)).toEqual(['LineString', 'Polygon'])
    // A click lands within half a pixel of the position: well under a degree at these scales.
    const drawnLine = features[0].geometry.coordinates
    expect(drawnLine).toHaveLength(3)
    drawnLine.forEach((p, i) => expect([i, near(p, line[i], 0.5)]).toEqual([i, true]))
    const ring = features[1].geometry.coordinates[0]
    expect(ring).toHaveLength(5)
    expect(ring[0]).toEqual(ring[4])
    for (const p of polygon) expect(ring.some(q => near(q, p, 0.5))).toBe(true)

    // Drag the middle vertex of the line.
    const target = [-28, 45]
    const [fx, fy] = await at(drawnLine[1]), [tx, ty] = await at(target)
    await page.mouse.move(fx, fy); await page.mouse.down()
    await page.mouse.move((fx + tx) / 2, (fy + ty) / 2, {steps: 4}); await page.mouse.move(tx, ty, {steps: 4})
    await page.mouse.up()
    features = await page.evaluate(() => window.editingDemo.features())
    expect(near(features[0].geometry.coordinates[1], target, 0.5)).toBe(true)
    expect(features[0].geometry.coordinates[0]).toEqual(drawnLine[0])
    expect(features[0].geometry.coordinates[2]).toEqual(drawnLine[2])

    // One undo takes back the whole drag, exactly.
    await page.click('[data-action=undo]')
    features = await page.evaluate(() => window.editingDemo.features())
    expect(features[0].geometry.coordinates).toEqual(drawnLine)
    await page.click('[data-action=redo]')
    features = await page.evaluate(() => window.editingDemo.features())
    expect(near(features[0].geometry.coordinates[1], target, 0.5)).toBe(true)
    // Undo past the drawing.
    for (let i = 0; i < 3; i++) await page.click('[data-action=undo]')
    expect(await page.evaluate(() => window.editingDemo.features())).toEqual([])
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})

test('the far side of a globe cannot be selected', async ({page}) => {
  const {server, errors} = await open(page)
  try {
    await page.evaluate(() => {
      const demo = window.editingDemo
      demo.setProjection('orthographic')
      demo.editor.execute({type: 'add-feature', feature: {id: 'far', geometry: {type: 'Point', coordinates: [170, 0]}}})
    })
    const [left, top] = await page.evaluate(() => window.editingDemo.canvasBox())
    // d3 puts the far point, unclipped, where the near side shows (10, 0).
    const [x, y] = await page.evaluate(() => window.editingDemo.pixel([170, 0]))
    await page.mouse.click(left + x, top + y)
    expect(await page.evaluate(() => window.editingDemo.editor.state.selection)).toBeNull()
    await page.evaluate(() => window.editingDemo.setProjection('mercator'))
    const [mx, my] = await page.evaluate(() => window.editingDemo.pixel([170, 0]))
    await page.mouse.click(left + mx, top + my)
    expect(await page.evaluate(() => window.editingDemo.editor.state.selection)).toEqual({featureId: 'far', vertex: {part: 0, ring: 0, index: 0}})
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})
