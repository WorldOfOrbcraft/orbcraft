import {expect, test} from 'bun:test'
import {interactionStepKinds, interactionStepName, runInteractionStep, type InteractionPage, type InteractionTouchPoint} from '../../src/perf/steps.ts'
import {attachGestures, createCameraController, keyboardNav, planeCameras} from '../../src/view/interact.ts'

// 0.23.0 lib-interact (docs/interact-0230.md): touch steps of ./perf/steps, and keys that settle once.
const box = {x: 0, y: 0, width: 400, height: 300}
function touchPage() {
  const log: [string, InteractionTouchPoint[]][] = []
  const unexpected = () => {throw new Error('not a touch step')}
  const page = {
    mouse: {move: unexpected, down: unexpected, up: unexpected, click: unexpected, wheel: unexpected},
    keyboard: {press: unexpected}, locator: unexpected, evaluate: unexpected, waitForTimeout: unexpected,
    touch: {dispatch: async (type: string, points: readonly InteractionTouchPoint[]) => void log.push([type, points.map(p => ({...p}))])},
  } as unknown as InteractionPage
  return {page, log}
}

test('touch steps drive fingers through the page\'s touch driver', async () => {
  expect(interactionStepKinds()).toEqual(expect.arrayContaining(['touch-tap', 'touch-drag', 'touch-pinch']))
  const {page, log} = touchPage()
  await runInteractionStep(page, {kind: 'touch-tap', at: [0.25, 0.5]}, {box})
  expect(log).toEqual([['touchStart', [{x: 100, y: 150, id: 1}]], ['touchEnd', []]])

  log.length = 0
  await runInteractionStep(page, {kind: 'touch-drag', by: {dx: 40, dy: -20}, moves: 4}, {box})
  expect(log.map(([type]) => type)).toEqual(['touchStart', 'touchMove', 'touchMove', 'touchMove', 'touchMove', 'touchEnd'])
  expect(log[4][1]).toEqual([{x: 240, y: 130, id: 1}])

  log.length = 0
  await runInteractionStep(page, {kind: 'touch-pinch', scale: 2, distance: 100, turn: 90, moves: 2}, {box})
  // One finger, then two; at the end 200 pixels apart, turned a quarter about the middle.
  expect(log[0][1]).toHaveLength(1)
  expect(log[1][1]).toHaveLength(2)
  const [a, b] = log[3][1]
  expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(200, 9)
  expect((a.x + b.x) / 2).toBeCloseTo(200, 9); expect((a.y + b.y) / 2).toBeCloseTo(150, 9)
  expect(Math.abs(b.x - a.x)).toBeLessThan(1e-9)
  expect(log.at(-1)).toEqual(['touchEnd', []])
  await expect(runInteractionStep(page, {kind: 'touch-pinch', scale: 0}, {box})).rejects.toThrow(/scale must be above 0/)

  expect(interactionStepName({kind: 'touch-pinch', scale: 1.5, turn: 30})).toBe('touch-pinch ×1.5 30°')
  expect(interactionStepName({kind: 'touch-drag', by: {dx: 1, dy: 2}})).toBe('touch-drag 1,2')
  // Without a driver and without a Chromium page, a touch step says so rather than doing nothing.
  const bare = {...page, touch: undefined} as InteractionPage
  await expect(runInteractionStep(bare, {kind: 'touch-tap'}, {box})).rejects.toThrow(/`touch` driver or a Chromium page/)
})

class Input extends EventTarget {
  clientWidth = 800; clientHeight = 600
  getBoundingClientRect() {return {left: 0, top: 0, width: 800, height: 600} as DOMRect}
  focus() {}
}
test('keyboardNav: instant zoom keys and Home are held as the arrows are and settle once; settleMs 0 settles at once', async () => {
  const sheet = {extent: [0, 0, 1000, 500] as [number, number, number, number]}, settled: unknown[] = [], active: boolean[] = []
  const controller = createCameraController({model: planeCameras(sheet), camera: {longitude: 500, latitude: 250, zoom: 1}, viewport: () => ({width: 800, height: 600}),
    reducedMotion: () => false, onSettle: camera => settled.push(camera), onActive: on => active.push(on)})
  const input = new Input() as unknown as HTMLElement
  const detach = attachGestures(input, controller, [keyboardNav({settleMs: 20, home: () => ({longitude: 1, latitude: 2, zoom: 3})})])
  // Bun has no KeyboardEvent: an Event with the key.
  const key = (name: string) => {const event = Object.assign(new Event('keydown', {cancelable: true}), {key: name, shiftKey: false}); input.dispatchEvent(event); return event.defaultPrevented}
  expect(key('+')).toBe(true)
  expect(controller.camera.zoom).toBeCloseTo(1.3, 12)
  key('+'); key('-'); key('ArrowLeft')
  expect(settled).toHaveLength(0)
  await new Promise(resolve => setTimeout(resolve, 60))
  expect(settled).toHaveLength(1)
  expect(active).toEqual([true, false])
  key('Home')
  expect(controller.camera).toEqual({longitude: 1, latitude: 2, zoom: 3})
  detach()

  const now = attachGestures(input, controller, [keyboardNav({settleMs: 0})])
  settled.length = 0
  key('ArrowUp')
  expect(settled).toHaveLength(1)
  now()
})
