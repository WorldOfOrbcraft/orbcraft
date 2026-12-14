import {afterAll, beforeAll, describe, expect, spyOn, test} from 'bun:test'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {geoContains, geoEquirectangular, geoOrthographic} from 'd3-geo'
import {
  attachGestures, cameraViewGestures, createCameraController, defaultGestures, doubleTapZoom, isTapPick, mapCameras, mountCameraView, planeCameras,
  rotatingCameras, tapPick, wheelZoom,
} from '../../src/view/interact.ts'
import {createPlaneProjection, invertPlanePoint} from '../../src/view/index.ts'
import {
  areaPicker, domPicker, insideRings, linePicker, pickLine, mapPicker, pickAll, pickArea, pickFirst, pickNearest, pointPicker, screenLines, screenShape, shapePicker,
} from '../../src/overlays/pick.ts'

// 0.19.0 lib-interact (docs/interact-0190.md): onPick with a list of gestures (#117), mixed pickers (#114), picking
// without a canvas (#126), wheel glide and fitting a turned map.

const root = fileURLToPath(new URL('../../', import.meta.url))
const viewport = {width: 800, height: 600}
const sheet = {extent: [0, 0, 1000, 500] as [number, number, number, number]}
const near = (a: number | undefined, b: number, eps = 1e-9) => expect(Math.abs(a! - b)).toBeLessThan(eps)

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
  }
}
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

describe('#117: mountCameraView picks with a list of gestures', () => {
  // mountViewport needs a window, a ResizeObserver and frames: stand-ins (bun has no DOM).
  const saved: Record<string, unknown> = {}
  beforeAll(() => {
    for (const key of ['window', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame']) saved[key] = globalThis[key as keyof typeof globalThis]
    Object.assign(globalThis, {window: {devicePixelRatio: 1, matchMedia: () => ({addEventListener() {}, removeEventListener() {}})}})
    globalThis.ResizeObserver = class {observe() {} unobserve() {} disconnect() {}}
    globalThis.requestAnimationFrame = () => 1
    globalThis.cancelAnimationFrame = () => {}
  })
  afterAll(() => {for (const [key, value] of Object.entries(saved)) Reflect.set(globalThis, key, value)})

  test('onPick is answered whether gestures are listed or not; a list without onPick is kept as it is', () => {
    for (const gestures of [undefined, [...defaultGestures(), doubleTapZoom()], []]) {
      const host = new Input() as Input & HTMLElement, picks: import('../../src/core/types').Pixel[] = []
      const view = mountCameraView(host, {model: planeCameras(sheet), camera: {longitude: 500, latitude: 250, zoom: 1}, render() {}, gestures, onPick: p => picks.push(p), reducedMotion: () => true})
      fire(host, 'pointerdown', at(120, 80))
      fire(host, 'pointerup', at(121, 80))
      expect(picks).toEqual([[121, 80]])
      view.dispose()
    }
    const listed = [...defaultGestures()]
    expect(cameraViewGestures({gestures: listed})).toBe(listed)
    expect(cameraViewGestures({}).length).toBe(4)
    const merged = cameraViewGestures({gestures: listed, onHover() {}})
    expect(merged.length).toBe(5)
    expect(isTapPick(merged[4])).toBe(true)
    expect(listed.some(isTapPick)).toBe(false)
  })
  test('onHover is answered too, and pick.travelLimit is the added tapPick\'s', () => {
    const host = new Input() as Input & HTMLElement, hovers: (import('../../src/core/types').Pixel | null)[] = [], picks: import('../../src/core/types').Pixel[] = []
    const view = mountCameraView(host, {model: planeCameras(sheet), camera: {longitude: 500, latitude: 250, zoom: 1}, render() {}, gestures: [], onHover: p => hovers.push(p), onPick: p => picks.push(p), pick: {travelLimit: 50}})
    fire(host, 'pointermove', at(5, 6))
    fire(host, 'pointerleave', at(5, 6))
    expect(hovers).toEqual([[5, 6], null])
    // gestures: [] has no drag, so travel is counted but the camera stays; 30 px is under the limit of 50.
    fire(host, 'pointerdown', at(100, 100))
    fire(host, 'pointermove', at(130, 100))
    fire(host, 'pointerup', at(130, 100))
    expect(picks).toEqual([[130, 100]])
    view.dispose()
  })
  test('a listed tapPick with onPick as well warns in development, and both answer', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const picks: string[] = []
      const gestures = cameraViewGestures({gestures: [...defaultGestures(), tapPick({onPick: () => picks.push('listed')})], onPick: () => picks.push('option')})
      expect(warn).toHaveBeenCalledTimes(1)
      const input = new Input() as Input & HTMLElement, controller = createCameraController({model: planeCameras(sheet), camera: {longitude: 500, latitude: 250, zoom: 1}, viewport: () => viewport, frames: manualFrames()})
      const detach = attachGestures(input, controller, gestures)
      fire(input, 'pointerdown', at(1, 1)); fire(input, 'pointerup', at(1, 1))
      expect(picks).toEqual(['listed', 'option'])
      detach()
    } finally {warn.mockRestore()}
  })
})

describe('#114: mixed pickers', () => {
  const places = [{x: 100, y: 100, radius: 3, name: 'a'}, {x: 300, y: 100, name: 'b'}]
  const roads = [{lines: [Float64Array.of(0, 200, 400, 200)], width: 4, road: 'r'}]
  test('pickFirst, pickNearest and pickAll mix pickers; mapPicker maps and turns down', () => {
    const pickers: import('../../src/overlays/pick').Picker<{name?: string; road?: string}>[] = [pointPicker(places), linePicker(roads)]
    expect(pickFirst(pickers, [100, 104])?.item.name).toBe('a')
    expect(pickFirst(pickers, [100, 199])?.item.road).toBe('r')
    expect(pickNearest(pickers, [300, 150], 60)?.item.road).toBe('r')
    const all = pickAll(pickers, [300, 150], 60)
    expect(all.map(hit => hit.item.name ?? hit.item.road)).toEqual(['r', 'b'])
    expect(all.map(hit => hit.distance)).toEqual([48, 50])
    expect(pickAll(pickers, [700, 500])).toEqual([])
    const ids = [mapPicker(pointPicker(places), (place, hit) => place.name === 'a' ? null : {id: place.name, kind: hit.kind}), mapPicker(linePicker(roads), road => ({id: road.road, kind: 'line'}))]
    // 'a' is turned down, so the road (farther) answers.
    expect(pickFirst(ids, [100, 104], 200)).toEqual({item: {id: 'r', kind: 'line'}, kind: 'line', distance: 94})
    expect(pickFirst(ids, [300, 101])).toEqual({item: {id: 'b', kind: 'point'}, kind: 'point', distance: 1})
  })
  test('the types: tsc compiles tests/types/pick-mixed.ts (union items, explicit item type, mapPicker)', () => {
    const tsc = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '--ignoreConfig', '--noEmit', '--strict', '--skipLibCheck', '--target', 'ES2022', '--module', 'ESNext',
      '--moduleResolution', 'Bundler', '--types', 'node', '--lib', 'ES2022,DOM', 'tests/types/pick-mixed.ts'], {cwd: root, encoding: 'utf8'})
    expect(tsc.stdout + tsc.stderr).toBe('')
    expect(tsc.status).toBe(0)
  }, 60000)
})

describe('#126: picking without a canvas', () => {
  // A grid of 10° cells (all the world) and one cell across the antimeridian.
  const cells: { id: string; geometry: { type: "Polygon"; coordinates: number[][][]; }; }[] = []
  for (let lon = -180; lon < 180; lon += 30) for (let lat = -80; lat < 80; lat += 20)
    cells.push({id: `${lon},${lat}`, geometry: {type: 'Polygon', coordinates: [[[lon, lat], [lon, lat + 20], [lon + 30, lat + 20], [lon + 30, lat], [lon, lat]]]}})
  const holed = {id: 'holed', geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [0, 40], [40, 40], [40, 0], [0, 0]], [[10, 10], [30, 10], [30, 30], [10, 30], [10, 10]]]}}
  const across = {id: 'across', geometry: {type: 'Polygon' as const, coordinates: [[[170, -10], [170, 10], [-170, 10], [-170, -10], [170, -10]]]}}
  const pixels: number[][] = []
  for (let x = 3; x < 800; x += 37) for (let y = 5; y < 600; y += 29) pixels.push([x, y])

  for (const [name, projection] of [
    ['orthographic', geoOrthographic().rotate([-20, -30]).scale(280).translate([400, 300]).clipAngle(90)],
    ['equirectangular', geoEquirectangular().scale(127).translate([400, 300])],
  ] as const) {
    test(`${name}: an area is found where the sphere says the pixel's point lies (geoContains of the inverse)`, () => {
      const areas = cells.map(cell => ({...screenShape(projection, cell.geometry), cell}))
      // The rings as closed lines.
      const edges = areas.map(area => ({lines: area.rings.map(ring => Float64Array.from([...ring, ring[0], ring[1]]))}))
      let compared = 0
      for (const pixel of pixels) {
        const point = projection.invert!(pixel as [number, number])
        const back = point && projection(point)
        // Off the map (outside the globe's disc): nothing is found.
        const onMap = back && Math.hypot(back[0] - pixel[0], back[1] - pixel[1]) < 1e-6 && (name !== 'orthographic' || Math.hypot(pixel[0] - 400, pixel[1] - 300) < 280)
        const hit = pickArea(areas, pixel as [number, number])
        if (!onMap) {expect(hit).toBeNull(); continue}
        // Not within a pixel of a drawn edge, where d3's resampling (0.5 px) decides by a fraction of a pixel.
        if (pickLine(edges, pixel as [number, number], 1)) continue
        const truth = cells.find(cell => geoContains(cell.geometry, point))
        expect(hit?.item.cell.id).toBe(truth?.id)
        compared++
      }
      expect(compared).toBeGreaterThan(150)
    })
  }
  test('holes by even-odd, an area across the antimeridian on both sides, the far side of a globe not at all', () => {
    const flat = geoEquirectangular().scale(127).translate([400, 300])
    const shapes = [holed, across].map(item => ({...screenShape(flat, item.geometry), id: item.id}))
    const pick = (lon: number) => pickArea(shapes, flat([lon, 0.5 + (lon === 20 ? 19 : 0)])!)?.item.id
    expect(pick(5)).toBe('holed')
    expect(pickArea(shapes, flat([20, 20])!)).toBeNull()
    expect(pickArea(shapes, flat([175, 0])!)?.item.id).toBe('across')
    expect(pickArea(shapes, flat([-175, 0])!)?.item.id).toBe('across')
    expect(screenShape(flat, across.geometry).rings.length).toBe(2)
    const globe = geoOrthographic().rotate([0, 0]).scale(280).translate([400, 300]).clipAngle(90)
    // `across` lies on the far side of a globe turned to 0°: nothing on screen.
    expect(screenShape(globe, across.geometry).rings.length).toBe(0)
    expect(pickArea([{...screenShape(globe, across.geometry)}], [400, 300])).toBeNull()
    expect(insideRings([Float64Array.of(0, 0, 10, 0, 10, 10, 0, 10)], 5, 5)).toBe(true)
    expect(insideRings([Float64Array.of(0, 0, 10, 0, 10, 10, 0, 10), Float64Array.of(2, 2, 8, 2, 8, 8, 2, 8)], 5, 5)).toBe(false)
  })
  test('screenShape gives the lines of screenLines and the points shown', () => {
    const flat = geoEquirectangular().scale(127).translate([400, 300])
    const line = {type: 'LineString' as const, coordinates: [[160, 0], [-160, 10]]}
    expect(screenShape(flat, line).lines).toEqual(screenLines(flat, line))
    expect(Array.from(screenShape(flat, {type: 'MultiPoint', coordinates: [[0, 0], [90, 0]]}).points)).toEqual([...flat([0, 0])!, ...flat([90, 0])!])
    const globe = geoOrthographic().scale(280).translate([400, 300]).clipAngle(90)
    expect(screenShape(globe, {type: 'Point', coordinates: [180, 0]}).points.length).toBe(0)
  })
  test('shapePicker: points, then lines, then the topmost area, from geometries, no canvas', () => {
    const flat = geoEquirectangular().scale(127).translate([400, 300])
    const items = [
      {id: 'land', geometry: holed.geometry},
      {id: 'river', geometry: {type: 'LineString' as const, coordinates: [[0, 5], [40, 5]]}},
      {id: 'town', geometry: {type: 'Point' as const, coordinates: [20, 5]}},
      {id: 'lake', geometry: {type: 'Polygon' as const, coordinates: [[[2, 35], [2, 38], [8, 38], [8, 35], [2, 35]]]}},
      {id: 'none', geometry: null},
    ]
    const picker = shapePicker(items, flat, {geometry: item => item.geometry, radius: 4, width: item => item.id === 'river' ? 3 : 0})
    expect(picker(flat([20, 5])!, 6)).toEqual({item: items[2], kind: 'point', distance: 0})
    const onRiver = flat([30, 5])
    expect(picker([onRiver![0], onRiver![1] + 4], 6)?.item.id).toBe('river')
    expect(picker(flat([5, 36])!, 6)?.item.id).toBe('lake')
    expect(picker(flat([5, 25])!, 6)?.item.id).toBe('land')
    expect(picker(flat([20, 20])!, 6)).toBeNull()
    expect(areaPicker([{rings: [Float64Array.of(0, 0, 10, 0, 10, 10)]}])([6, 3], 0)?.kind).toBe('area')
  })
  test('domPicker asks the browser\'s hit test: the pixel first, then a ring at the tolerance; elements outside the host are not resolved', () => {
    const element = (id: string, inside = true) => ({id, inside})
    const host = {getBoundingClientRect: () => ({left: 10, top: 20}), contains: (e: {inside: boolean}) => e.inside, ownerDocument: null}
    const asked = []
    const under = (x: number, y: number) => {
      asked.push([x, y])
      if (x === 110 && y === 120) return [element('outside', false), element('label'), element('region-a')]
      if (x > 216 && x < 220 && Math.abs(y - 220) < 1) return [element('region-b')]
      return []
    }
    const picker = domPicker(host as typeof host & HTMLElement, e => e.id.startsWith('region-') ? e.id.slice(7) : null, {elementsFromPoint: under as typeof under & ((x: number, y: number) => Element[]), kind: () => 'area'})
    expect(picker([100, 100], 6)).toEqual({item: 'a', kind: 'area', distance: 0})
    expect(picker([200, 200], 8)).toEqual({item: 'b', kind: 'area', distance: 8})
    asked.length = 0
    expect(picker([400, 400], 8)).toBeNull()
    expect(asked.length).toBe(9)
    asked.length = 0
    expect(picker([400, 400], 0)).toBeNull()
    expect(asked.length).toBe(1)
  })
})

describe('wheel glide (inertia of the wheel)', () => {
  test('steps add to a target the camera eases to about the pointer; the point under it stays exactly', async () => {
    const frames = manualFrames(), settled = []
    const controller = createCameraController({model: planeCameras(sheet), camera: {longitude: 500, latitude: 250, zoom: 1}, viewport: () => viewport, frames, reducedMotion: () => false, onSettle: c => settled.push(c)})
    const input = new Input() as Input & HTMLElement
    attachGestures(input, controller, [wheelZoom({inertia: true})])
    const point = invertPlanePoint(sheet, controller.camera, viewport, [100, 50])
    fire(input, 'wheel', {...at(100, 50), deltaY: -90, deltaMode: 0, ctrlKey: false})
    // Nothing moved yet: the glide begins at the next frame.
    expect(controller.camera.zoom).toBe(1)
    frames.run(16)
    const early = controller.camera.zoom
    expect(early).toBeGreaterThan(1)
    // Ease-out: more than a linear share of the way after the first frame.
    expect(early - 1).toBeGreaterThan(0.2 * 16 / 220)
    fire(input, 'wheel', {...at(100, 50), deltaY: -90, deltaMode: 0, ctrlKey: false})
    for (let i = 0; i < 20; i++) frames.run(16)
    near(controller.camera.zoom, 1 + 2 * 90 / 450, 1e-12)
    const now = createPlaneProjection(sheet, controller.camera, viewport)(point)
    near(now![0], 100, 1e-6); near(now![1], 50, 1e-6)
    expect(controller.active).toBe(false)
    expect(settled.length).toBe(1)
    // The target stops at the limits.
    for (let i = 0; i < 100; i++) fire(input, 'wheel', {...at(100, 50), deltaY: 200, deltaMode: 0, ctrlKey: false})
    for (let i = 0; i < 20; i++) frames.run(16)
    expect(controller.camera.zoom).toBe(0)
  })
  test('a drag stops a glide, and the next step glides from where the camera is', () => {
    const frames = manualFrames()
    const controller = createCameraController({model: planeCameras(sheet), camera: {longitude: 500, latitude: 250, zoom: 2}, viewport: () => viewport, frames, reducedMotion: () => false, inertia: false})
    const input = new Input() as Input & HTMLElement
    attachGestures(input, controller, [wheelZoom({inertia: {durationMs: 100}})])
    fire(input, 'wheel', {...at(400, 300), deltaY: -450, deltaMode: 0, ctrlKey: false})
    frames.run(16)
    controller.beginGesture()
    const stopped = controller.camera.zoom
    controller.endGesture(false)
    for (let i = 0; i < 10; i++) frames.run(16)
    expect(controller.camera.zoom).toBe(stopped)
    return Promise.resolve().then(() => {
      fire(input, 'wheel', {...at(400, 300), deltaY: -45, deltaMode: 0, ctrlKey: false})
      for (let i = 0; i < 10; i++) frames.run(16)
      near(controller.camera.zoom, stopped + 0.1, 1e-12)
    })
  })
  test('without inertia the wheel zooms at once, as before', () => {
    const controller = createCameraController({model: planeCameras(sheet), camera: {longitude: 500, latitude: 250, zoom: 1}, viewport: () => viewport, frames: manualFrames()})
    const input = new Input() as Input & HTMLElement
    const detach = attachGestures(input, controller, [wheelZoom({settleMs: 1})])
    fire(input, 'wheel', {...at(100, 50), deltaY: -90, deltaMode: 0, ctrlKey: false})
    near(controller.camera.zoom, 1.2)
    detach()
  })
})

describe('fit on a turned map', () => {
  const inside = (projection: import('d3-geo').GeoProjection, bounds: readonly number[], margin: number, wraps?: boolean) => {
    const [w, s, e0, n] = bounds, e = wraps && e0 < w ? e0 + 360 : e0
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let i = 0; i <= 200; i++) for (const [lon, lat] of [[w + (e - w) * i / 200, s], [w + (e - w) * i / 200, n], [w, s + (n - s) * i / 200], [e, s + (n - s) * i / 200]]) {
      const [x, y] = projection([lon, lat])!
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
    return {x0, y0, x1, y1, gaps: [x0 - margin, y0 - margin, viewport.width - margin - x1, viewport.height - margin - y1]}
  }
  for (const [name, model, bounds, tight] of [
    ['plane', rotatingCameras(planeCameras(sheet)), [100, 100, 500, 200], 1e-6],
    ['equirectangular', rotatingCameras(mapCameras('equirectangular')), [-20, 30, 40, 50], 0.5],
    ['orthographic', rotatingCameras(mapCameras('orthographic')), [-10, 35, 30, 55], 0.5],
    ['mercator, across the antimeridian', rotatingCameras(mapCameras('mercator')), [170, -20, -160, 10], 0.5],
  ] as const) {
    test(`${name}: the turned rectangle fills the view, margin clear, and the bearing is kept`, async () => {
      for (const bearing of [30, 90, -135]) {
        const controller = createCameraController({model, camera: {longitude: 0, latitude: 0, zoom: 1, bearing}, viewport: () => viewport, frames: manualFrames(), reducedMotion: () => true})
        await controller.fit(bounds, {margin: 20})
        near(controller.camera.bearing, bearing, 1e-9)
        const {gaps} = inside(model.project(controller.camera, viewport), bounds, 20, model.wraps)
        for (const gap of gaps) expect(gap).toBeGreaterThan(-tight)
        // Tight on one pair of sides.
        expect(Math.min(...gaps)).toBeLessThan(tight + 1e-6)
      }
    })
  }
  test('no bearing is the model\'s fit, to the value; bearing: 0 turns north up', async () => {
    const model = rotatingCameras(planeCameras(sheet)), plain = planeCameras(sheet)
    expect(model.fit!([100, 100, 500, 200], viewport, 20)).toEqual(plain.fit!([100, 100, 500, 200], viewport, 20))
    const controller = createCameraController({model, camera: {longitude: 0, latitude: 0, zoom: 1, bearing: 40}, viewport: () => viewport, frames: manualFrames(), reducedMotion: () => true})
    await controller.fit([100, 100, 500, 200], {margin: 20, bearing: 0})
    expect(controller.camera).toEqual({...plain.fit!([100, 100, 500, 200], viewport, 20), bearing: 0})
    // A turned plane rectangle by 90°: its long side runs up the screen, so it fits the height.
    await controller.fit([100, 100, 500, 200], {bearing: 90})
    const k = 256 * 2 ** controller.camera.zoom / 1000
    near(400 * k, 600, 1e-6)
  })
})
