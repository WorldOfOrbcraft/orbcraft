import {test, expect, type Page} from '@playwright/test'
import {runInteractionStep, type InteractionPage} from '../../src/perf/steps'
import {openFixture} from './server'

// 0.23.0 lib-interact (docs/interact-0230.md, audit group 22): what mountMapView does with pointers, the wheel and
// keys, pinned before it became a thin wrapper of mountCameraView and held after: the camera each input gives (against
// panCamera / zoomCamera), when the camera is reported (once a frame) and committed, picking and hovering, the state
// read at every event, `gestures: false`, dispose, and touch (drag, tap, pinch) through ./perf/steps' touch steps.
// Uses dist (bun run build:lib).
const open = (page: Page, search = '') => openFixture(page, {script: '/tests/fixtures/map-view.ts', search, body: '', bodyStyle: 'margin:0'})
const near = (a: number, b: number, tolerance = 1e-9) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tolerance)
const box = {x: 0, y: 0, width: 400, height: 300}

test('pointers: a drag pans as panCamera, commits once, does not pick; a click picks; hovering and leaving', async ({page}) => {
  const served = await open(page)
  try {
    await page.evaluate(() => window.mapView.frame())
    await page.evaluate(() => window.mapView.reset())
    await page.mouse.move(100, 100)
    await page.mouse.down()
    await page.mouse.move(160, 100, {steps: 6})
    await page.mouse.up()
    await page.evaluate(() => window.mapView.frame())
    const dragged = await page.evaluate(() => {
      const {log, expectPan} = window.mapView
      return {log, expected: expectPan({longitude: 10, latitude: 5, zoom: 1}, 10, 0, 6)}
    })
    expect(dragged.log.interactions).toEqual([true, false])
    expect(dragged.log.picks).toEqual([])
    expect(dragged.log.commits).toHaveLength(1)
    near(dragged.log.commits[0].longitude, dragged.expected.longitude, 1e-6)
    near(dragged.log.commits[0].latitude, dragged.expected.latitude, 1e-6)
    expect(dragged.log.changes.length).toBeGreaterThan(0)
    expect(dragged.log.changes.every(change => change.inputTime)).toBe(true)
    // The last change reported is the camera committed.
    expect(dragged.log.changes.at(-1)!.camera).toEqual(dragged.log.commits[0])

    await page.evaluate(() => window.mapView.reset())
    await page.mouse.click(200, 150)
    const clicked = await page.evaluate(() => window.mapView.log)
    expect(clicked.picks).toEqual([[200, 150]])
    expect(clicked.commits).toHaveLength(1)
    expect(clicked.interactions).toEqual([true, false])

    await page.evaluate(() => window.mapView.reset())
    await page.mouse.move(210, 160)
    await page.mouse.move(500, 400)
    const hovered = await page.evaluate(() => window.mapView.log.hovers)
    expect(hovered[0]).toEqual([210, 160])
    expect(hovered.at(-1)).toBe(null)
    expect(served.errors).toEqual([])
  } finally {await served.close()}
})

test('the wheel zooms about the pointer as zoomCamera, clamps its step, reports once a frame and commits after refineDelayMs', async ({page}) => {
  const served = await open(page)
  try {
    await page.evaluate(() => window.mapView.frame())
    const result = await page.evaluate(async () => {
      const {log, view, state, expectZoom, reset, frame} = window.mapView
      const host = document.querySelector('div')!
      const wheel = (init: WheelEventInit) => {
        const event = new WheelEvent('wheel', {clientX: 200, clientY: 150, cancelable: true, ...init})
        host.dispatchEvent(event)
        return event.defaultPrevented
      }
      const out: Record<string, unknown> = {}
      reset()
      const at = window.mapView.camera()
      out.prevented = wheel({deltaY: 100})
      out.one = {camera: window.mapView.camera(), expected: expectZoom(at, -100 / 450, [200, 150])}
      await frame()
      out.one = {camera: window.mapView.camera(), expected: (out.one as {expected: unknown}).expected}
      out.activeAfterWheel = [...log.interactions]
      out.commitsBeforeDelay = log.commits.length
      await new Promise(resolve => setTimeout(resolve, 120))
      out.commitsAfterDelay = log.commits.length
      out.interactions = [...log.interactions]

      // Three wheel events before a frame: one report.
      reset()
      wheel({deltaY: 10}); wheel({deltaY: 10}); wheel({deltaY: 10})
      await frame()
      out.reports = log.changes.length
      await new Promise(resolve => setTimeout(resolve, 120))

      // A big step is clamped to 200 pixels; ctrl (a trackpad pinch) takes pinchWheelSensitivity; lines are 16 pixels.
      let from = window.mapView.camera()
      wheel({deltaY: 1000}); await frame()
      out.clamped = {camera: window.mapView.camera(), expected: expectZoom(from, -200 / 450, [200, 150])}
      state.pinchWheelSensitivity = 1 / 100
      from = window.mapView.camera()
      wheel({deltaY: -20, ctrlKey: true}); await frame()
      out.pinch = {camera: window.mapView.camera(), expected: expectZoom(from, 20 / 100, [200, 150])}
      from = window.mapView.camera()
      wheel({deltaY: -3, deltaMode: 1}); await frame()
      out.lines = {camera: window.mapView.camera(), expected: expectZoom(from, 48 / 450, [200, 150])}

      // The state is read at every event: other limits, another projection.
      state.zoomLimits = {min: 0, max: 1.5}
      for (let i = 0; i < 10; i++) wheel({deltaY: -2000})
      await frame()
      out.limited = window.mapView.camera().zoom
      const scale = log.frames.at(-1)!.projection
      state.projection = 'mercator'
      view.invalidate(); await frame()
      out.projectionChanged = log.frames.at(-1)!.projection !== scale
      from = window.mapView.camera()
      wheel({deltaY: 90}); await frame()
      out.mercator = {camera: window.mapView.camera(), expected: expectZoom(from, -90 / 450, [200, 150])}
      return out
    })
    type Pair = {camera: {longitude: number; latitude: number; zoom: number}; expected: {longitude: number; latitude: number; zoom: number}}
    const same = (pair: unknown) => {
      const {camera, expected} = pair as Pair
      near(camera.longitude, expected.longitude); near(camera.latitude, expected.latitude); near(camera.zoom, expected.zoom)
    }
    expect(result.prevented).toBe(true)
    same(result.one)
    expect(result.activeAfterWheel).toEqual([true])
    expect(result.commitsBeforeDelay).toBe(0)
    expect(result.commitsAfterDelay).toBe(1)
    expect(result.interactions).toEqual([true, false])
    expect(result.reports).toBe(1)
    same(result.clamped); same(result.pinch); same(result.lines); same(result.mercator)
    expect(result.limited).toBe(1.5)
    expect(result.projectionChanged).toBe(true)
    expect(served.errors).toEqual([])
  } finally {await served.close()}
})

test('keys pan 40 pixels, zoom by zoomStep about the middle, go home; keyboardRefineDelayMs 0 commits at once; setCamera reports nothing', async ({page}) => {
  const served = await open(page)
  try {
    await page.evaluate(() => window.mapView.frame())
    const result = await page.evaluate(async () => {
      const {log, view, state, expectPan, expectZoom, reset, frame} = window.mapView
      const host = document.querySelector('div')!
      const key = (key: string) => {
        const event = new KeyboardEvent('keydown', {key, cancelable: true})
        host.dispatchEvent(event)
        return event.defaultPrevented
      }
      const out: Record<string, unknown> = {}
      reset()
      let from = window.mapView.camera()
      out.left = key('ArrowLeft'); await frame()
      out.pan = {camera: window.mapView.camera(), expected: expectPan(from, 40, 0)}
      from = window.mapView.camera()
      key('ArrowDown'); await frame()
      out.down = {camera: window.mapView.camera(), expected: expectPan(from, 0, -40)}
      from = window.mapView.camera()
      key('+'); await frame()
      out.plus = {camera: window.mapView.camera(), expected: expectZoom(from, 0.3, [200, 150])}
      state.zoomStep = 0.5
      from = window.mapView.camera()
      key('-'); await frame()
      out.minus = {camera: window.mapView.camera(), expected: expectZoom(from, -0.5, [200, 150])}
      out.other = key('a')
      await new Promise(resolve => setTimeout(resolve, 120))
      out.commits = log.commits.length
      key('Home'); await frame()
      out.home = window.mapView.camera()
      await new Promise(resolve => setTimeout(resolve, 120))
      out.homeReported = log.changes.at(-1)!.camera

      state.keyboardRefineDelayMs = 0
      reset()
      key('ArrowUp')
      out.syncCommits = log.commits.length
      out.syncInteractions = [...log.interactions]

      reset()
      view.setCamera({longitude: 50, latitude: -10, zoom: 3})
      await frame()
      out.setCamera = {changes: log.changes.length, commits: log.commits.length, drawn: window.mapView.camera()}
      return out
    })
    type Pair = {camera: {longitude: number; latitude: number; zoom: number}; expected: {longitude: number; latitude: number; zoom: number}}
    const same = (pair: unknown) => {
      const {camera, expected} = pair as Pair
      near(camera.longitude, expected.longitude); near(camera.latitude, expected.latitude); near(camera.zoom, expected.zoom)
    }
    expect(result.left).toBe(true)
    same(result.pan); same(result.down); same(result.plus); same(result.minus)
    expect(result.other).toBe(false)
    // Each key held the camera until its delay; the four keys within it settled once at the end or each time.
    expect(result.commits).toBeGreaterThanOrEqual(1)
    expect(result.home).toEqual({longitude: -30, latitude: 20, zoom: 2})
    expect(result.homeReported).toEqual({longitude: -30, latitude: 20, zoom: 2})
    expect(result.syncCommits).toBe(1)
    expect(result.syncInteractions).toEqual([true, false])
    expect(result.setCamera).toEqual({changes: 0, commits: 0, drawn: {longitude: 50, latitude: -10, zoom: 3}})
    expect(served.errors).toEqual([])
  } finally {await served.close()}
})

test('gestures: false listens to nothing; dispose removes the listeners', async ({page}) => {
  const served = await open(page, '?gestures=0')
  try {
    await page.evaluate(() => window.mapView.frame())
    const off = await page.evaluate(async () => {
      const host = document.querySelector('div')!, event = new WheelEvent('wheel', {deltaY: 100, clientX: 10, clientY: 10, cancelable: true})
      host.dispatchEvent(event)
      host.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowLeft', cancelable: true}))
      await window.mapView.frame()
      return {prevented: event.defaultPrevented, changes: window.mapView.log.changes.length, camera: window.mapView.camera()}
    })
    expect(off).toEqual({prevented: false, changes: 0, camera: {longitude: 10, latitude: 5, zoom: 1}})
  } finally {await served.close()}
  const again = await open(page)
  try {
    await page.evaluate(() => window.mapView.frame())
    const disposed = await page.evaluate(async () => {
      window.mapView.view.dispose()
      const host = document.querySelector('div')!, event = new WheelEvent('wheel', {deltaY: 100, clientX: 10, clientY: 10, cancelable: true})
      host.dispatchEvent(event)
      await new Promise(resolve => setTimeout(resolve, 100))
      return {prevented: event.defaultPrevented, changes: window.mapView.log.changes.length, commits: window.mapView.log.commits.length}
    })
    expect(disposed).toEqual({prevented: false, changes: 0, commits: 0})
  } finally {await again.close()}
})

test('touch through ./perf/steps: a finger drags and taps; two fingers pinch about their middle', async ({page}) => {
  const served = await open(page)
  try {
    const driven = page as unknown as InteractionPage
    await page.evaluate(() => window.mapView.frame())
    await page.evaluate(() => window.mapView.reset())
    await runInteractionStep(driven, {kind: 'touch-drag', from: [0.25, 0.5], by: {dx: 60, dy: 0}, moves: 6}, {box})
    await page.evaluate(() => window.mapView.frame())
    const dragged = await page.evaluate(() => ({log: window.mapView.log, expected: window.mapView.expectPan({longitude: 10, latitude: 5, zoom: 1}, 10, 0, 6)}))
    expect(dragged.log.picks).toEqual([])
    expect(dragged.log.commits).toHaveLength(1)
    near(dragged.log.commits[0].longitude, dragged.expected.longitude, 1e-6)

    await page.evaluate(() => window.mapView.reset())
    await runInteractionStep(driven, {kind: 'touch-tap', at: [0.5, 0.5]}, {box})
    await page.evaluate(() => window.mapView.frame())
    expect(await page.evaluate(() => window.mapView.log.picks)).toEqual([[200, 150]])

    await page.evaluate(() => window.mapView.reset())
    const before = await page.evaluate(() => window.mapView.camera())
    await runInteractionStep(driven, {kind: 'touch-pinch', at: [0.5, 0.5], scale: 2, distance: 80, moves: 8}, {box})
    await page.evaluate(() => window.mapView.frame())
    const pinched = await page.evaluate(() => ({log: window.mapView.log, camera: window.mapView.camera()}))
    // Two fingers 80 → 160 pixels apart: one zoom level, about their middle (the middle of the map), and no pick.
    near(pinched.camera.zoom - before.zoom, 1, 1e-6)
    near(pinched.camera.longitude, before.longitude, 0.05)
    near(pinched.camera.latitude, before.latitude, 0.05)
    expect(pinched.log.picks).toEqual([])
    expect(pinched.log.commits).toHaveLength(1)
    expect(pinched.log.interactions).toEqual([true, false])
    expect(served.errors).toEqual([])
  } finally {await served.close()}
})
