import {testContext} from './canvas-fixture'
import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {geoOrthographic} from 'd3-geo'
import {createProjection, normalizeCamera, panCamera, zoomCamera} from '../../src/index.ts'
import {
  attachGestures, createCameraController, defaultGestures, doubleTapZoom, dragPan, interpolateCamera, keyboardNav, mapCameras, pinchZoom,
  planeCameras, tapPick, wheelZoom,
} from '../../src/view/interact.ts'
import {createPlaneProjection, fitCamera, fitPlaneCamera, invertPlanePoint} from '../../src/view/index.ts'
import {hitPath, linePicker, pathPicker, pickFirst, pickLine, pickNearest, pickPoint, pointPicker, regionPicker, screenLines} from '../../src/overlays/pick.ts'
import {borderClasses, borderKinds, createRegionPainter, planeFrameProjection} from '../../src/overlays/index.ts'

// 0.17.0 lib-interact (docs/interact-0170.md): one camera controller and pluggable gestures for maps of a sphere and
// plane frames (#107 with #85/#89/#96), one hit test for points, lines and areas (#108, #112), and borders styled by
// the kinds of the regions they part (#109).

const viewport = {width: 800, height: 600}
const sheet = {extent: [0, 0, 1000, 500] as [number, number, number, number]}
const near = (a: number, b: number, eps = 1e-9) => expect(Math.abs(a - b)).toBeLessThan(eps)

/** Frames driven by hand: `run(ms)` advances time and runs the frame asked for, as requestAnimationFrame would. */
function manualFrames() {
  let time = 0, queue: { id: number; callback: FrameRequestCallback; }[] = [], handles = 0
  return {
    now: () => time,
    request(callback: FrameRequestCallback) {queue.push({id: ++handles, callback}); return handles},
    cancel(id: number) {queue = queue.filter(entry => entry.id !== id)},
    run(ms = 16) {
      time += ms
      const due = queue; queue = []
      for (const {callback} of due) callback(time)
      return due.length
    },
    get pending() {return queue.length},
    set time(value: number) {time = value},
  }
}
function controllerOn(model: import('../../src/view/planeCamera').CameraModel, camera: { longitude: number; latitude: number; zoom: number; }, extra = {}) {
  const frames = manualFrames(), changes: ((import('../../src/core/types').Camera | import('../../src/view/controller').CameraChangeSource)[])[] = [], settled: import('../../src/core/types').Camera[] = [], active: boolean[] = []
  const controller = createCameraController({
    model, camera, viewport: () => viewport, frames, reducedMotion: () => false,
    onChange: (c, source) => changes.push([c, source]), onSettle: (c: import("../../src/core/types").Camera) => settled.push(c), onActive: a => active.push(a), ...extra,
  })
  return {controller, frames, changes, settled, active}
}

describe('camera models', () => {
  test('mapCameras is the sphere functions of core and fitCamera; planeCameras fits as fitPlaneCamera', () => {
    const model = mapCameras('orthographic'), camera = {longitude: 10, latitude: 20, zoom: 2}
    expect(model.wraps).toBe(true)
    expect(model.pan(camera, viewport, 30, -12)).toEqual(panCamera(camera, 'orthographic', viewport, 30, -12))
    expect(model.zoom(camera, viewport, 3, [100, 200])).toEqual(zoomCamera(camera, 'orthographic', viewport, 3, [100, 200]))
    expect(model.normalize({longitude: 190, latitude: 95, zoom: 30})).toEqual(normalizeCamera({longitude: 190, latitude: 95, zoom: 30}, 'orthographic'))
    expect(model.fit!([-10, 30, 20, 50], viewport, 10)).toEqual(fitCamera('orthographic', [-10, 30, 20, 50], viewport, 10))
    expect(model.project(camera, viewport)([10, 20])).toEqual(createProjection('orthographic', camera, viewport)([10, 20]))
    expect(planeCameras(sheet).fit!([100, 100, 300, 200], viewport, 20)).toEqual(fitPlaneCamera(sheet, [100, 100, 300, 200], viewport, 20))
  })
  test('interpolateCamera goes the shorter way round when the longitude wraps, and hops', () => {
    const a = {longitude: 170, latitude: 0, zoom: 4}, b = {longitude: -170, latitude: 10, zoom: 4}
    expect(interpolateCamera(a, b, 0.5, true)).toEqual({longitude: 180, latitude: 5, zoom: 4})
    expect(interpolateCamera(a, b, 0.5, false).longitude).toBe(0)
    expect(interpolateCamera(a, b, 0.5, true, 2).zoom).toBe(6)
    expect(interpolateCamera(a, b, 1, true, 2)).toEqual(b)
  })
})

describe('camera controller', () => {
  test('pan and zoom are the model\'s, with their source', () => {
    const {controller, changes} = controllerOn(planeCameras(sheet), {longitude: 500, latitude: 250, zoom: 1})
    controller.pan(30, -20)
    const p = createPlaneProjection(sheet, controller.camera, viewport), q = createPlaneProjection(sheet, {longitude: 500, latitude: 250, zoom: 1}, viewport)
    near(p([520, 260])![0] - q([520, 260])![0], 30); near(p([520, 260])![1] - q([520, 260])![1], -20)
    const anchor: [number,number] = [123, 456], point = invertPlanePoint(sheet, controller.camera, viewport, anchor as [number, number])
    controller.zoomBy(1.5, anchor)
    const at = createPlaneProjection(sheet, controller.camera, viewport)(point)
    near(at![0], anchor[0], 1e-6); near(at![1], anchor[1], 1e-6)
    expect(changes.map(([, source]) => source)).toEqual(['api', 'api'])
  })

  test('animateTo eases to the target over the frames and resolves true; another move cancels it with false', async () => {
    const {controller, frames, changes, settled, active} = controllerOn(planeCameras(sheet), {longitude: 100, latitude: 100, zoom: 1})
    const arrived = controller.animateTo({longitude: 300, latitude: 200, zoom: 3}, {durationMs: 160})
    expect(controller.active).toBe(true)
    for (let i = 0; i < 5; i++) frames.run(16)
    const middle = controller.camera
    expect(middle.longitude).toBeGreaterThan(100); expect(middle.longitude).toBeLessThan(300)
    while (frames.pending) frames.run(16)
    expect(await arrived).toBe(true)
    expect(controller.camera).toEqual({longitude: 300, latitude: 200, zoom: 3})
    expect(changes.every(([, source]) => source === 'animation')).toBe(true)
    expect(settled.length).toBe(1)
    expect(active).toEqual([true, false])
    const cut = controller.animateTo({longitude: 0, latitude: 0, zoom: 0}, {durationMs: 400})
    frames.run(16)
    controller.pan(5, 0)
    expect(await cut).toBe(false)
    expect(frames.pending).toBe(0)
  })

  test('animateZoom keeps the anchored point in place at every frame', () => {
    const {controller, frames} = controllerOn(planeCameras(sheet), {longitude: 500, latitude: 250, zoom: 1})
    const anchor: [number,number] = [200, 150], point = invertPlanePoint(sheet, controller.camera, viewport, anchor as [number, number])
    controller.animateZoom(2, anchor, {durationMs: 100})
    while (frames.pending) {
      frames.run(16)
      const at = createPlaneProjection(sheet, controller.camera, viewport)(point)
      near(at![0], anchor[0], 1e-6); near(at![1], anchor[1], 1e-6)
    }
    near(controller.camera.zoom, 3)
  })

  test('reduced motion moves at once; fit without a duration jumps, with one animates', async () => {
    const {controller, frames} = controllerOn(planeCameras(sheet), {longitude: 100, latitude: 100, zoom: 1}, {reducedMotion: () => true})
    expect(await controller.animateTo({longitude: 400, latitude: 300, zoom: 2})).toBe(true)
    expect(controller.camera).toEqual({longitude: 400, latitude: 300, zoom: 2})
    expect(frames.pending).toBe(0)
    const sphere = controllerOn(mapCameras('mercator'), {longitude: 0, latitude: 0, zoom: 1})
    await sphere.controller.fit([-72, 41, -69, 45], {margin: 20})
    expect(sphere.controller.camera).toEqual(fitCamera('mercator', [-72, 41, -69, 45], viewport, 20))
    const later = sphere.controller.fit([0, 0, 10, 10], {durationMs: 100})
    while (sphere.frames.pending) sphere.frames.run(16)
    expect(await later).toBe(true)
    expect(sphere.controller.camera).toEqual(fitCamera('mercator', [0, 0, 10, 10], viewport, 0))
  })

  test('a sphere transition takes the shorter way across the antimeridian', () => {
    const {controller, frames} = controllerOn(mapCameras('equirectangular'), {longitude: 170, latitude: 0, zoom: 2})
    controller.animateTo({longitude: -170, latitude: 0, zoom: 2}, {durationMs: 100})
    const seen = []
    while (frames.pending) {frames.run(16); seen.push(controller.camera.longitude)}
    expect(seen.every(l => l >= 170 || l <= -170)).toBe(true)
    near(controller.camera.longitude, -170, 1e-9)
  })

  test('a drag flings on with its speed and slows to rest; a still or pinched end does not', () => {
    const {controller, frames, changes, settled} = controllerOn(planeCameras(sheet), {longitude: 500, latitude: 250, zoom: 2})
    controller.beginGesture()
    for (let i = 1; i <= 6; i++) controller.drag(-10, 0, 16 * i)
    const dragged = controller.camera.longitude
    frames.time = 96
    controller.endGesture(true, 96)
    expect(controller.active).toBe(true)
    let steps = 0
    while (frames.pending && steps < 1000) {frames.run(16); steps++}
    // 10 px per 16 ms with τ = 325 ms coasts 0.625 · 325 ≈ 203 px, less the tail below the least speed.
    const k = 256 * 4 / 1000, coasted = (controller.camera.longitude - dragged) * k
    expect(coasted).toBeGreaterThan(150); expect(coasted).toBeLessThan(204)
    expect(changes.filter(([, s]) => s === 'inertia').length).toBe(steps)
    expect(settled.length).toBe(1)
    // Held still for 100 ms before the end: no fling.
    controller.beginGesture()
    for (let i = 1; i <= 6; i++) controller.drag(-10, 0, 1000 + 16 * i)
    controller.endGesture(true, 1196)
    expect(frames.pending).toBe(0)
    controller.beginGesture()
    for (let i = 1; i <= 6; i++) controller.drag(-10, 0, 2000 + 16 * i)
    controller.endGesture(false, 2096)
    expect(frames.pending).toBe(0)
    expect(settled.length).toBe(3)
  })

  test('a fling stops at the edge of a plane extent; inertia false never flings', () => {
    const {controller, frames} = controllerOn(planeCameras(sheet), {longitude: 990, latitude: 250, zoom: 2})
    controller.fling(-4, 0)
    let steps = 0
    while (frames.pending && steps < 1000) {frames.run(16); steps++}
    expect(controller.camera.longitude).toBe(1000)
    expect(steps).toBeLessThan(5)
    const none = controllerOn(planeCameras(sheet), {longitude: 500, latitude: 250, zoom: 2}, {inertia: false})
    none.controller.fling(3, 0)
    expect(none.frames.pending).toBe(0)
  })

  test('setModel switches the projection, keeping the camera normalized for it', () => {
    const {controller} = controllerOn(mapCameras('orthographic'), {longitude: 10, latitude: 80, zoom: 2})
    controller.setModel(mapCameras('mercator'))
    expect(controller.camera).toEqual(normalizeCamera({longitude: 10, latitude: 80, zoom: 2}, 'mercator'))
  })
})

// A stand-in for an element and pointer events (bun has no DOM).
class Input extends EventTarget {
  captured: Set<number>
  clientHeight: number
  constructor() {super(); this.clientHeight = 600; this.captured = new Set()}
  getBoundingClientRect() {return {left: 10, top: 20, width: 800, height: 600}}
  focus() {}
  setPointerCapture(id: number) {this.captured.add(id)}
  hasPointerCapture(id: number) {return this.captured.has(id)}
  releasePointerCapture(id: number) {this.captured.delete(id)}
}
function fire(target: Input, type: string, fields: object) {
  const event = new Event(type, {cancelable: true})
  for (const [key, value] of Object.entries({button: 0, isPrimary: true, pointerType: 'mouse', pointerId: 1, ...fields})) Object.defineProperty(event, key, {value})
  target.dispatchEvent(event)
  return event
}
const at = (x: number, y: number) => ({clientX: x + 10, clientY: y + 20})

describe('gestures', () => {
  test('a drag pans the camera by the pointer\'s pixels, exactly, and ends in a fling or at rest', () => {
    const input = new Input() as Input & HTMLElement
    const {controller, frames} = controllerOn(planeCameras(sheet), {longitude: 500, latitude: 250, zoom: 1}, {inertia: false})
    const detach = attachGestures(input, controller, [dragPan(), pinchZoom()])
    const start = controller.camera, point = invertPlanePoint(sheet, start, viewport, [300, 300])
    fire(input, 'pointerdown', at(300, 300))
    expect(controller.active).toBe(true)
    fire(input, 'pointermove', at(340, 280))
    fire(input, 'pointermove', at(360, 250))
    const now = createPlaneProjection(sheet, controller.camera, viewport)(point)
    near(now![0], 360, 1e-6); near(now![1], 250, 1e-6)
    fire(input, 'pointerup', at(360, 250))
    expect(controller.active).toBe(false)
    expect(frames.pending).toBe(0)
    detach()
  })

  test('two pointers zoom about their middle; a pinch does not pick or fling', () => {
    const input = new Input() as Input & HTMLElement, picks: import('../../src/core/types').Pixel[] = []
    const {controller} = controllerOn(planeCameras(sheet), {longitude: 500, latitude: 250, zoom: 1})
    attachGestures(input, controller, [dragPan(), pinchZoom(), tapPick({onPick: p => picks.push(p)})])
    const point = invertPlanePoint(sheet, controller.camera, viewport, [400, 300])
    fire(input, 'pointerdown', {...at(300, 300), pointerType: 'touch', pointerId: 1})
    fire(input, 'pointerdown', {...at(500, 300), pointerType: 'touch', pointerId: 2, isPrimary: false})
    fire(input, 'pointermove', {...at(200, 300), pointerType: 'touch', pointerId: 1})
    // The pointers moved apart from 200 to 300 px about the same middle: half a zoom level more... log2(1.5).
    near(controller.camera.zoom, 1 + Math.log2(1.5), 1e-9)
    const now = createPlaneProjection(sheet, controller.camera, viewport)(point)
    // The middle moved by (-50, 0) as well: the point under it went with it.
    near(now![0], 350, 1e-6); near(now![1], 300, 1e-6)
    fire(input, 'pointerup', {...at(200, 300), pointerType: 'touch', pointerId: 1})
    fire(input, 'pointerup', {...at(500, 300), pointerType: 'touch', pointerId: 2})
    expect(picks).toEqual([])
    expect(controller.active).toBe(false)
  })

  test('the wheel zooms about the pointer and settles after a pause; keys pan and zoom', async () => {
    const input = new Input() as Input & HTMLElement, settled: import("../../src/core/types").Camera[] = []
    const {controller} = controllerOn(planeCameras(sheet), {longitude: 500, latitude: 250, zoom: 1}, {onSettle: (c: import("../../src/core/types").Camera) => settled.push(c)})
    attachGestures(input, controller, [wheelZoom({settleMs: 20}), keyboardNav({home: () => ({longitude: 1, latitude: 2, zoom: 3})})])
    const point = invertPlanePoint(sheet, controller.camera, viewport, [100, 50])
    const wheel = fire(input, 'wheel', {...at(100, 50), deltaY: -90, deltaMode: 0, ctrlKey: false})
    expect(wheel.defaultPrevented).toBe(true)
    near(controller.camera.zoom, 1 + 90 / 450)
    const now = createPlaneProjection(sheet, controller.camera, viewport)(point)
    near(now![0], 100, 1e-6); near(now![1], 50, 1e-6)
    expect(controller.active).toBe(true)
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(controller.active).toBe(false)
    expect(settled.length).toBe(1)
    const before = controller.camera
    const key = fire(input, 'keydown', {key: 'ArrowLeft'})
    expect(key.defaultPrevented).toBe(true)
    near(controller.camera.longitude, before.longitude - 40 / (256 * 2 ** before.zoom / 1000), 1e-9)
    fire(input, 'keydown', {key: 'Home'})
    expect(controller.camera).toEqual({longitude: 1, latitude: 2, zoom: 3})
    expect(fire(input, 'keydown', {key: 'x'}).defaultPrevented).toBe(false)
  })

  test('a tap picks, a drag does not; hover reports pixels and leaving; a double tap zooms in', () => {
    const input = new Input() as Input & HTMLElement, picks: import('../../src/core/types').Pixel[] = [], hovers: (import('../../src/core/types').Pixel | null)[] = []
    const {controller, frames} = controllerOn(planeCameras(sheet), {longitude: 500, latitude: 250, zoom: 1})
    attachGestures(input, controller, [...defaultGestures(), doubleTapZoom({transition: {durationMs: 0}}), tapPick({onPick: p => picks.push(p), onHover: p => hovers.push(p)})])
    fire(input, 'pointermove', at(5, 6))
    fire(input, 'pointerleave', at(5, 6))
    expect(hovers).toEqual([[5, 6], null])
    fire(input, 'pointerdown', {...at(50, 60), timeStamp: 1000})
    fire(input, 'pointerup', {...at(51, 60), timeStamp: 1050})
    expect(picks).toEqual([[51, 60]])
    fire(input, 'pointerdown', {...at(50, 60), timeStamp: 3000})
    fire(input, 'pointermove', {...at(80, 60), timeStamp: 3016})
    fire(input, 'pointerup', {...at(80, 60), timeStamp: 3032})
    expect(picks.length).toBe(1)
    while (frames.pending) frames.run(16)
    const zoom = controller.camera.zoom
    fire(input, 'pointerdown', {...at(200, 200), timeStamp: 5000})
    fire(input, 'pointerup', {...at(200, 200), timeStamp: 5050})
    fire(input, 'pointerdown', {...at(202, 201), timeStamp: 5200})
    fire(input, 'pointerup', {...at(202, 201), timeStamp: 5250})
    near(controller.camera.zoom, zoom + 1)
    // The second tap zoomed and was not picked (doubleTapZoom stops the gestures after it); the first was.
    expect(picks.length).toBe(2)
  })

  test('a gesture of one\'s own: returning true stops the rest; detaching removes every listener', () => {
    const input = new Input() as Input & HTMLElement, seen: (string | [string, number])[] = []
    const {controller} = controllerOn(planeCameras(sheet), {longitude: 500, latitude: 250, zoom: 1})
    const rotate: import('../../src/view/gestures').Gesture = {down: (event, context) => {seen.push(['down', context.pointers.size]); return event.shiftKey}, dispose: () => seen.push('disposed')}
    const detach = attachGestures(input, controller, [rotate, {down: () => {seen.push('after')}}])
    fire(input, 'pointerdown', {...at(1, 1), shiftKey: true})
    fire(input, 'pointerup', at(1, 1))
    fire(input, 'pointerdown', {...at(1, 1), shiftKey: false})
    fire(input, 'pointerup', at(1, 1))
    detach()
    fire(input, 'pointerdown', at(1, 1))
    expect(seen).toEqual([['down', 1], ['down', 1], 'after', 'disposed'])
  })
})

describe('picking', () => {
  test('pickPoint: the nearest disc within the tolerance, the later of two as near', () => {
    const points = [{id: 'a', x: 10, y: 10, radius: 4}, {id: 'b', x: 30, y: 10}, {id: 'c', x: 30, y: 10}]
    expect(pickPoint(points, [16, 10])).toEqual({item: points[0], kind: 'point', distance: 2})
    expect(pickPoint(points, [30, 13])!.item.id).toBe('c')
    expect(pickPoint(points, [60, 60])).toBe(null)
    expect(pickPoint(points, [21, 10], 2)).toBe(null)
  })
  test('pickLine: exact distance to segments, the width counts, the nearest line wins', () => {
    const lines = [
      {id: 'road', lines: [Float64Array.of(0, 0, 100, 0, 100, 100)], width: 4},
      {id: 'river', lines: [[0, 20, 100, 20]]},
    ]
    expect(pickLine(lines, [50, 5])).toEqual({item: lines[0], kind: 'line', distance: 3})
    expect(pickLine(lines, [50, 15])!.item.id).toBe('river')
    near(pickLine(lines, [104, 50])!.distance, 2)
    expect(pickLine(lines, [50, 50])).toBe(null)
    expect(pickLine(lines, [50, 9], 2)).toBe(null)
  })
  test('screenLines: what d3 draws, cut at the antimeridian and at the horizon of a globe', () => {
    const across = {type: 'LineString' as const, coordinates: [[170, 0], [-170, 0]]}
    const flat = createProjection('equirectangular', {longitude: 0, latitude: 0, zoom: 0}, {width: 256, height: 128})
    expect(screenLines(flat, across).length).toBe(2)
    const globe = geoOrthographic().rotate([0, 0]).scale(100).translate([100, 100])
    const round = screenLines(globe, {type: 'LineString', coordinates: Array.from({length: 37}, (_, i) => [i * 10 - 180, 0])})
    for (const run of round) for (let k = 0; k < run.length; k += 2) expect(Math.hypot(run[k] - 100, run[k + 1] - 100)).toBeLessThan(100 + 1e-6)
    expect(screenLines(globe, {type: 'Point', coordinates: [0, 0]})).toEqual([])
    // A line on the far side of the globe gives nothing to pick.
    expect(pickLine([{lines: screenLines(globe, {type: 'LineString', coordinates: [[170, 0], [175, 0]]})}], [100, 100], 50)).toBe(null)
  })
  test('pickFirst asks in order of priority, pickNearest takes the closest; region pickers need no canvas', () => {
    const points = pointPicker([{id: 'place', x: 50, y: 4}]), lines = linePicker([{id: 'road', lines: [[0, 0, 100, 0]]}])
    expect(pickFirst([points, lines], [50, 1])!.item.id).toBe('place')
    expect(pickNearest([points, lines], [50, 1])!.item.id).toBe('road')
    expect(pickFirst([points, lines], [50, 50])).toBe(null)
    const square = (id: string, x: number, y: number) => ({id, name: {en: id}, geometry: {type: 'Polygon' as const, coordinates: [[[x, y], [x + 10, y], [x + 10, y + 10], [x, y + 10], [x, y]]]}})
    const painter = createRegionPainter({id: 'test', title: {en: 'test'}, claims: [], regions: [square('a', 0, 0), square('b', 10, 0)]})
    const projection = planeFrameProjection({extent: [0, 0, 20, 10] as [number, number, number, number]}, [200, 100], 0)
    expect(pickFirst([points, regionPicker(painter, projection)], [150, 50])!.item.id).toBe('b')
    expect(pickFirst([points, regionPicker(painter, projection)], [150, 50])!.kind).toBe('area')
  })
  test('hitPath (and the Worker of ./raster): CSS pixels, the transform reset, lines within the tolerance of their stroke', () => {
    const log: (string | (string | number)[])[] = []
    const ctx = {
      lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
      save: () => log.push('save'), restore: () => log.push('restore'), resetTransform: () => log.push('reset'),
      isPointInPath: (path: {area: boolean}, x: number, y: number, rule: string) => path.area && rule === 'evenodd' && x >= 0 && x <= 10 && y >= 0 && y <= 10,
      isPointInStroke(path: {area: boolean}, x: number, y: number) {log.push(['stroke', this.lineWidth]); return !path.area && Math.abs(y - 50) <= this.lineWidth / 2},
    }
    const paths = [{path: {area: true} as Path2D & {area: boolean}}, {path: {area: false} as Path2D & {area: boolean}, line: true, width: 2}]
    expect(hitPath(ctx as typeof ctx & CanvasRenderingContext2D, paths, 5, 5, 3)).toBe(0)
    expect(log.slice(0, 2)).toEqual(['save', 'reset'])
    expect(log).toContainEqual(['stroke', 8])
    expect(hitPath(ctx as typeof ctx & CanvasRenderingContext2D, paths, 5, 54, 3)).toBe(1)
    expect(hitPath(ctx as typeof ctx & CanvasRenderingContext2D, paths, 5, 54.5, 3)).toBe(-1)
    expect(log.at(-1)).toBe('restore')
    expect(pathPicker(ctx as typeof ctx & CanvasRenderingContext2D, paths)([5, 52], 3)).toEqual({item: paths[1], kind: 'line', distance: 0})
  })
})

/** A Path2D that keeps its calls, and a context that logs its strokes with their pen. */
class Recorded {
  calls: (string | number)[]
  constructor() {this.calls = []}
  moveTo(x: number, y: number) {this.calls.push('M', x, y)}
  lineTo(x: number, y: number) {this.calls.push('L', x, y)}
  closePath() {this.calls.push('Z')}
  arc() {} rect() {} addPath(p: Recorded) {this.calls.push(...p.calls)}
}
let saved: typeof Path2D
beforeAll(() => {saved = globalThis.Path2D; Object.assign(globalThis, {Path2D: Recorded})})
afterAll(() => {globalThis.Path2D = saved})
const strokesOf = (painter: import('../../src/overlays/regions').RegionPainter, projection: import('d3-geo').GeoProjection, style: Parameters<import('../../src/overlays/regions').RegionPainter['draw']>[2]) => {
  const strokes: ({ style: string; width: number; calls: (string | number)[]; })[] = [], ctx = new Proxy({canvas: {width: 400, height: 400}, getTransform: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}),
    strokeStyle: '', lineWidth: 1,
    stroke(path: Recorded) {strokes.push({style: this.strokeStyle, width: this.lineWidth, calls: path.calls})}},
  {get: (t, key) => key in t ? Reflect.get(t, key) : () => {}, set: (t, key, value) => Reflect.set(t, key, value)})
  painter.draw(testContext(ctx), projection, {fill: () => null, ...style})
  return strokes
}

describe('borders by class (#109)', () => {
  const square = (id: string, kind: string | undefined, x: number, y: number) => ({id, kind, name: {en: id}, geometry: {type: 'Polygon' as const, coordinates: [[[x, y], [x + 10, y], [x + 10, y + 10], [x, y + 10], [x, y]]]}})
  const layer = {id: 'test', title: {en: 'test'}, claims: [], regions: [square('A', 'land', 0, 0), square('B', 'water', 10, 0), square('C', 'water', 10, 10), square('D', undefined, 0, 10)]}

  test('borderKinds names a border by the kinds of its sides', () => {
    expect(borderKinds(square('sea', 'water', 0, 0), square('land', 'land', 0, 0))).toBe('land|water')
    expect(borderKinds(square('sea', 'water', 0, 0), square('sea', 'water', 0, 0))).toBe('water|water')
    expect(borderKinds(square('a', undefined, 0, 0), null)).toBe('land|')
  })

  test('on a plane: the sea-to-sea border alone takes its own pen; together the classes stroke every border once', () => {
    const painter = createRegionPainter(layer)
    const projection = planeFrameProjection({extent: [0, 0, 20, 20] as [number, number, number, number]}, [400, 400], 0)
    const plain = strokesOf(painter, projection, {stroke: 'black'})
    const classed = strokesOf(painter, projection, {stroke: 'black', borderClasses: borderClasses(borderKinds, {'water|water': {stroke: 'blue', strokeWidth: 0.3}, 'land|': null})})
    const blue = classed.filter(s => s.style === 'blue')
    expect(blue.length).toBe(1)
    const segments = (calls: (string | number)[]) => {
      const out = []
      for (let k = 0; k < calls.length; k += 3) if (calls[k] === 'L') out.push([calls[k - 2], calls[k - 1], calls[k + 1], calls[k + 2]].join(','))
      return out
    }
    // The border between B and C: y = 10 from x = 10 to 20, in frame units under the transform.
    expect(segments(blue[0].calls).map(s => s.split(',').map(Number)).every(([, y0, , y1]) => y0 === 10 && y1 === 10)).toBe(true)
    // Every border is drawn once in all; the outer land edges ('land|', D has no kind) are left out.
    const count = (list: ReturnType<typeof strokesOf>) => list.reduce((n: number, s) => n + s.calls.filter(c => c === 'L').length, 0)
    expect(count(classed)).toBeLessThan(count(plain))
    expect(classed.filter(s => s.style === 'black').length).toBeGreaterThan(0)
    // Its pen: 0.3 CSS pixels, drawn through the plane's transform (20 pixels a unit).
    near(blue[0].width, 0.3 / 20, 1e-12)
    // Without a style for 'land|', every border is there again, the outer land edges black.
    const all = strokesOf(painter, projection, {stroke: 'black', borderClasses: borderClasses(borderKinds, {'water|water': {stroke: 'blue'}})})
    expect(count(all)).toBe(count(plain))
    // The same classes again: kept per layer and depth, not worked out anew.
    let calls = 0
    const counting = borderClasses((a, b) => {calls++; return borderKinds(a, b)})
    strokesOf(painter, projection, {borderClasses: counting})
    const first = calls
    expect(first).toBeGreaterThan(0)
    strokesOf(painter, projection, {borderClasses: counting})
    expect(calls).toBe(first)
  })

  test('on a globe the classes are drawn as projected borders too', () => {
    const painter = createRegionPainter(layer)
    const projection = geoOrthographic().rotate([-10, -10]).scale(150).translate([200, 200])
    const classed = strokesOf(painter, projection, {stroke: 'black', borderClasses: borderClasses(borderKinds, {'water|water': {stroke: 'blue'}})})
    expect(classed.some(s => s.style === 'blue' && s.calls.length)).toBe(true)
    expect(classed.some(s => s.style === 'black' && s.calls.length)).toBe(true)
    const plain = strokesOf(painter, projection, {stroke: 'black'})
    expect(plain.every(s => s.style === 'black')).toBe(true)
  })
})
