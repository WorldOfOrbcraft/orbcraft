import {test, expect} from '@playwright/test'
import {REACT_MAP_DEPS, openFixture} from './server'

// 0.19.0 lib-interact (docs/interact-0190.md): the React binding of mountCameraView (#127) renders once per frame
// with frameState, not at all with frameState: false; follows a new model; picks with onPick and a list of gestures
// (#117); domPicker answers as the browser's hit test, and shapePicker (no canvas, no DOM) answers the same (#126).
// Uses dist (bun run build:lib).
async function open(page: import('@playwright/test').Page, search = '') {
  const server = await openFixture(page, {script: '/tests/fixtures/camera-view.tsx', path: '/camera-view', search: search, bodyStyle: 'margin:0', deps: REACT_MAP_DEPS}), errors = server.errors
  await page.waitForFunction(() => window.stats?.frames.a > 0 && window.stats.frames.b > 0 && window.stats.frames.c > 0)
  return {server, errors}
}
const stats = (page: import('@playwright/test').Page) => page.evaluate(() => JSON.parse(JSON.stringify(window.stats)))
async function drag(page: import('@playwright/test').Page, selector: string, steps = 40) {
  const box = await page.locator(selector).boundingBox()
  await page.mouse.move(box!.x + 100, box!.y + 150)
  await page.mouse.down()
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(box!.x + 100 + i * 4, box!.y + 150 + i)
    await page.evaluate(() => new Promise(requestAnimationFrame))
  }
  await page.mouse.up()
  // Let a fling end.
  await page.waitForTimeout(1200)
}

test('renders per frame: CameraView, useCameraView without frame state, and the hand-written binding', async ({page}) => {
  const {server, errors} = await open(page)
  try {
    const counts: Record<string, {renders: number; frames: number}> = {}
    for (const id of ['a', 'b', 'c']) {
      const before = await stats(page)
      await drag(page, '#' + id)
      const after = await stats(page)
      counts[id] = {renders: after.renders[id] - before.renders[id], frames: after.frames[id] - before.frames[id]}
      if (id === 'a') counts.page = {renders: after.renders.page - before.renders.page, frames: 0}
    }
    console.log('renders and frames during a 40-step drag and its fling:', JSON.stringify(counts))
    for (const id of ['a', 'b', 'c']) expect(counts[id].frames).toBeGreaterThan(30)
    // One render per frame drawn (React may fold two frames into one render, never more renders than frames + 1).
    expect(counts.a.renders).toBeLessThanOrEqual(counts.a.frames + 1)
    expect(counts.a.renders).toBeGreaterThan(counts.a.frames * 0.8)
    // frameState: false: the component does not render as the camera moves.
    expect(counts.b.renders).toBe(0)
    // The hand-written binding renders as CameraView does.
    expect(counts.c.renders).toBeLessThanOrEqual(counts.c.frames + 1)
    // The page around CameraView holds no frame state: it did not render for the frames.
    expect(counts.page.renders).toBe(0)
    expect(errors).toEqual([])
  } finally {await server.close()}
})

test('a tap picks through domPicker (onPick with a list of gestures); a new model is followed; shapePicker answers as the browser', async ({page}) => {
  const {server, errors} = await open(page, '?strict')
  try {
    const box = await page.locator('#a').boundingBox()
    await page.mouse.click(box!.x + 200, box!.y + 150)
    await expect(page.locator('#selected')).not.toHaveText('')
    const picked = await page.locator('#selected').textContent()
    // The cell under the middle of a globe at 10°E 20°N.
    expect(picked).toBe('0_0')
    expect((await stats(page)).picks.length).toBe(1)
    await expect(page.locator('#a path[fill="#c33"]')).toHaveCount(1)

    // The browser's hit test and shapePicker of the same cells under the same projection.
    const agreement = await page.evaluate(() => {
      const svg = document.querySelector('#a svg'), box = svg!.getBoundingClientRect()
      const projection = window.lastA.projection
      const picker = window.shapePicker(window.cells, projection, {geometry: cell => cell.geometry})
      // The drawn edges (closed rings), and the outline of the globe.
      const edges = [...window.cells, {geometry: {type: 'Sphere' as const}}].map(cell => ({lines: window.screenShape(projection, cell.geometry).rings.map(ring => Float64Array.from([...ring, ring[0], ring[1]]))}))
      let same = 0, differ = 0, offEdge = 0
      for (let x = 2; x < 400; x += 7) for (let y = 2; y < 300; y += 7) {
        const top = document.elementFromPoint(box.left + x, box.top + y)
        const browser = top?.getAttribute('data-id') ?? null
        const shape = picker([x, y], 0)?.item.id ?? null
        if (browser === shape) same++
        else {differ++; if (!window.pickLine(edges, [x, y], 1.5)) offEdge++}
      }
      return {same, differ, offEdge}
    })
    console.log('shapePicker against the browser hit test, 57 × 43 pixels:', JSON.stringify(agreement))
    // They differ only on the drawn edges (a 1 px stroke over the boundary, which the browser's hit test counts as the
    // path on top): none farther than 1.5 px from one.
    expect(agreement.offEdge).toBe(0)
    expect(agreement.differ / (agreement.same + agreement.differ)).toBeLessThan(0.03)

    const models = (await stats(page)).models, frames = (await stats(page)).frames.a
    const camera = await page.evaluate(() => window.lastA.camera)
    await page.click('#switch')
    await page.waitForFunction(([m, f]) => window.stats.models > m && window.stats.frames.a > f, [models, frames])
    expect(await page.evaluate(() => window.viewA.controller.model.kind)).toBe('equirectangular')
    // setModel keeps the camera (normalized by the new model).
    const now = await page.evaluate(() => window.lastA.camera)
    expect(Math.abs(now.longitude - camera.longitude)).toBeLessThan(1e-9)
    expect(now.zoom).toBe(camera.zoom)
    const before = await stats(page)
    await page.waitForTimeout(300)
    const after = await stats(page)
    // No loop of renders after the switch: the camera view is at rest.
    expect(after.renders.a - before.renders.a).toBeLessThanOrEqual(1)
    expect(errors).toEqual([])
  } finally {await server.close()}
})

test('a controlled camera (0.25.0): late echoes move nothing, a new value moves the view, a new model and camera switch together', async ({page}) => {
  await page.setViewportSize({width: 1280, height: 900})
  const {server, errors} = await open(page)
  try {
    await page.waitForFunction(() => !!window.viewD)
    const start = await page.evaluate(() => window.viewD.controller.camera)
    // A drag whose cameras come back to the page 30 ms late, and so to the view while it is still moving.
    await drag(page, '#d')
    await page.waitForTimeout(200)
    const after = await page.evaluate(() => ({view: window.viewD.controller.camera, state: window.stateD.camera}))
    expect(Math.abs(after.view.longitude - start.longitude)).toBeGreaterThan(5)
    // The page's state caught up with the view; the view did not go back to any camera it had passed.
    expect(after.state).toEqual(after.view)
    await page.click('#goto')
    await page.waitForFunction(() => window.viewD.controller.camera.longitude === 100)
    expect(await page.evaluate(() => window.viewD.controller.camera)).toEqual({longitude: 100, latitude: -20, zoom: 2})
    await page.click('#switch-d')
    await page.waitForFunction(() => window.viewD.controller.model.kind === 'equirectangular')
    expect(await page.evaluate(() => window.viewD.controller.camera)).toEqual({longitude: -50, latitude: 5, zoom: 1.5})
    expect(errors).toEqual([])
  } finally {await server.close()}
})
