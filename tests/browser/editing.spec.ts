import {test, expect} from '@playwright/test'
import {createServer} from 'vite'

/** The editing demo, served from source, driven with real mouse events. */
async function open(page: import('@playwright/test').Page, search = '') {
  const server = await createServer({configFile: false, publicDir: false,
    optimizeDeps: {noDiscovery: true, include: ['d3-geo']}, server: {host: '127.0.0.1', port: 0}})
  await server.listen()
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => message.type() === 'error' && errors.push(message.text()))
  const url = new URL('/editing-test' + search, server.resolvedUrls!.local[0]).href
  await page.route(url, route => route.fulfill({contentType: 'text/html', body:
    '<!doctype html><body><script type="module" src="/demo/editing.ts"></script></body>'}))
  await page.goto(url)
  await expect(page.locator('body[data-ready]')).toHaveCount(1)
  return {server, errors}
}

const near = (a: number[], b: number[], tolerance: number) => Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance

for (const kind of ['mercator', 'orthographic'] as const) test(`draw, drag and undo on ${kind}`, async ({page}) => {
  const {server, errors} = await open(page)
  try {
    await page.evaluate(kind => {
      window.editingDemo.setProjection(kind)
      // Snap to vertices and edges only: the graticule would pull the clicks of this test onto it.
      window.editingDemo.editor.setOptions({snap: {tolerancePx: 10}})
    }, kind)
    const [left, top] = await page.evaluate(() => window.editingDemo.canvasBox())
    const at = async (p: number[]) => {const [x, y] = (await page.evaluate(p => window.editingDemo.pixel(p as [number, number]), p))!; return [left + Math.round(x), top + Math.round(y)]}
    const click = async (p: number[]) => {const [x, y] = await at(p); await page.mouse.click(x, y)}

    const line = [[-50, 20], [-30, 35], [-12, 22]], polygon = [[5, -30], [5, -5], [35, -5], [35, -30]]
    await page.click('[data-action=tool-line]')
    for (const p of line) await click(p)
    await page.click('[data-action=finish]')
    await page.click('[data-action=tool-polygon]')
    for (const p of polygon) await click(p)
    await click(polygon[0]) // closes the ring
    await page.click('[data-action=tool-select]')

    let features = await page.evaluate(() => window.editingDemo.features())
    expect(features.map((f: GeoJSON.Feature) => f.geometry.type)).toEqual(['LineString', 'Polygon'])
    // A click lands within half a pixel of the position: well under a degree at these scales.
    const drawnLine = features[0].geometry.coordinates
    expect(drawnLine).toHaveLength(3)
    drawnLine.forEach((p: number[], i: number) => expect([i, near(p, line[i], 0.5)]).toEqual([i, true]))
    const ring = features[1].geometry.coordinates[0]
    expect(ring).toHaveLength(5)
    expect(ring[0]).toEqual(ring[4])
    for (const p of polygon) expect(ring.some((q: number[]) => near(q, p, 0.5))).toBe(true)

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
    const [x, y] = (await page.evaluate(() => window.editingDemo.pixel([170, 0])))!
    await page.mouse.click(left + x, top + y)
    expect(await page.evaluate(() => window.editingDemo.editor.state.selection)).toBeNull()
    await page.evaluate(() => window.editingDemo.setProjection('mercator'))
    const [mx, my] = (await page.evaluate(() => window.editingDemo.pixel([170, 0])))!
    await page.mouse.click(left + mx, top + my)
    expect(await page.evaluate(() => window.editingDemo.editor.state.selection)).toEqual({featureId: 'far', vertex: {part: 0, ring: 0, index: 0}})
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})

test('on a plane: straight edges in plan units, a feature dragged by translation, undo exact', async ({page}) => {
  const {server, errors} = await open(page, '?surface=plane')
  try {
    expect(await page.evaluate(() => window.editingDemo.surface)).toBe('plane')
    await page.evaluate(() => window.editingDemo.editor.setOptions({snap: {tolerancePx: 10, graticuleDeg: 250}}))
    const [left, top] = await page.evaluate(() => window.editingDemo.canvasBox())
    const at = async (p: number[]) => {const [x, y] = (await page.evaluate(p => window.editingDemo.pixel(p as [number, number]), p))!; return [left + x, top + y]}
    const click = async (p: number[]) => {const [x, y] = await at(p); await page.mouse.click(x, y)}
    // Plan units far outside any range of degrees; the grid of 250 units catches each click exactly.
    const ring = [[1000, 1000], [1000, 2000], [2500, 2000], [2500, 1000]]
    await page.click('[data-action=tool-polygon]')
    for (const p of ring) await click(p)
    await click(ring[0])
    await page.click('[data-action=tool-line]')
    for (const p of [[3000, 500], [4000, 2500]]) await click(p)
    await page.click('[data-action=finish]')
    let features = await page.evaluate(() => window.editingDemo.features())
    expect(features.map((f: GeoJSON.Feature) => f.geometry.type)).toEqual(['Polygon', 'LineString'])
    // The clicks are the vertices: nothing added along a straight edge, and the outer ring clockwise with y up.
    expect(features[0].geometry.coordinates[0]).toEqual([[1000, 1000], [1000, 2000], [2500, 2000], [2500, 1000], [1000, 1000]])
    expect(features[1].geometry.coordinates).toEqual([[3000, 500], [4000, 2500]])
    // A point of the line's middle snaps onto the straight segment, as d3 draws it with geoIdentity.
    await page.click('[data-action=tool-point]')
    await page.evaluate(() => window.editingDemo.editor.setOptions({snap: {tolerancePx: 10}}))
    const [mx, my] = await at([3500, 1500])
    await page.mouse.click(mx + 3, my + 2)
    features = await page.evaluate(() => window.editingDemo.features())
    const snapped = features[2].geometry.coordinates
    // On the segment from (3000, 500) to (4000, 2500): y − 500 = 2 (x − 3000).
    expect(Math.abs(snapped[1] - 500 - 2 * (snapped[0] - 3000))).toBeLessThan(1e-6)
    // Drag the polygon by its inside: every vertex moves by the same amount, in plan units.
    await page.click('[data-action=tool-select]')
    const [fx, fy] = await at([1750, 1500]), [tx, ty] = await at([2250, 1000])
    await page.mouse.move(fx, fy); await page.mouse.down()
    await page.mouse.move(tx, ty, {steps: 6}); await page.mouse.up()
    features = await page.evaluate(() => window.editingDemo.features())
    const moved = features[0].geometry.coordinates[0]
    const [dx, dy] = [moved[0][0] - 1000, moved[0][1] - 1000]
    expect(Math.abs(dx - 500)).toBeLessThan(5.01); expect(Math.abs(dy + 500)).toBeLessThan(5.01)
    expect(moved.map(([x, y]: [number, number]) => [x - dx, y - dy]).flat().map((v: number) => Math.round(v * 1e6) / 1e6)).toEqual([[1000, 1000], [1000, 2000], [2500, 2000], [2500, 1000], [1000, 1000]].flat())
    await page.click('[data-action=undo]')
    expect((await page.evaluate(() => window.editingDemo.features()))[0].geometry.coordinates[0]).toEqual([[1000, 1000], [1000, 2000], [2500, 2000], [2500, 1000], [1000, 1000]])
    expect(await page.evaluate(() => window.editingDemo.editor.issues())).toEqual([])
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})

for (const surface of ['sphere', 'plane']) test(`addOn click on the ${surface}: a click adds a vertex, a drag pans and adds none, the hover is told`, async ({page}) => {
  const {server, errors} = await open(page, `?addOn=click&surface=${surface}`)
  try {
    // No grid to snap to: the vertices lie where the clicks are.
    await page.evaluate(() => window.editingDemo.editor.setOptions({snap: {tolerancePx: 10}}))
    const [left, top] = await page.evaluate(() => window.editingDemo.canvasBox())
    await page.click('[data-action=tool-line]')
    const view = () => page.evaluate(() => JSON.stringify(window.editingDemo.view()))
    const draft = () => page.evaluate(() => window.editingDemo.editor.state.draft.length)
    const before = await view(), hovers = await page.evaluate(() => window.editingDemo.hoverChanges())
    // A drag across the map: the page pans, the editor adds nothing.
    await page.mouse.move(left + 300, top + 300); await page.mouse.down()
    await page.mouse.move(left + 380, top + 260, {steps: 8}); await page.mouse.up()
    expect(await draft()).toBe(0)
    expect(await view()).not.toBe(before)
    // The pointer moved over the map: the hover changed and was told.
    expect(await page.evaluate(() => window.editingDemo.hoverChanges())).toBeGreaterThan(hovers)
    // Clicks, one with a jitter of 2 px between down and up, add vertices where they are let go.
    for (const [x, y, jitter] of [[200, 200, 0], [320, 240, 2], [450, 210, 0]]) {
      await page.mouse.move(left + x, top + y); await page.mouse.down()
      if (jitter) await page.mouse.move(left + x + jitter, top + y)
      await page.mouse.up()
    }
    expect(await draft()).toBe(3)
    const expected = await page.evaluate(() => window.editingDemo.editor.state.draft.map(p => window.editingDemo.pixel(p)))
    expected.forEach((p, i) => expect(near(p!, [[200, 200], [322, 240], [450, 210]][i], .5)).toBe(true))
    await page.click('[data-action=finish]')
    const features = await page.evaluate(() => window.editingDemo.features())
    expect(features.map((f: GeoJSON.Feature) => f.geometry.type)).toEqual(['LineString'])
    expect(errors).toEqual([])
  } finally {
    await server.close()
  }
})
