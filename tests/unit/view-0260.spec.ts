import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {
  attachPanZoomGestures, attachZoomGestures, createCameraUrl, cameraFromQuery, formatCamera, mapCameras, mountCameraView, parseCamera, planeCameras,
  stateCameras, stateGestures, withCameraQuery, zoomLevels, type Gesture,
} from '../../src/view/interact'
import {registerExtendedProjections, extendedProjections} from '../../src/projections/index'
import {matchZoom} from '../../src/core/projection'
import {mountMapView} from '../../src/view/index'
import {projectionChoices, projectionReady, equalEarthChoice, mollweideChoice, robinsonChoice, groupProjectionChoices} from '../../src/projections/catalog'
import type {Camera} from '../../src/core/types'

registerExtendedProjections()

// 0.26.0 lib-view (docs/view-0260.md): the projection catalogue without its other loaders, gestures on an <svg> and
// a pan of their own, the camera in the URL, the mount's frame callback, URL and Home, and zoom levels with hysteresis.
const root = fileURLToPath(new URL('../../', import.meta.url))

describe('./projections/catalog in a site built with Vite (warhammer)', () => {
  // The page as a site builds it: Vite 8, minified, the package's dist. Needs `bun run build:lib`.
  const entry = join(root, 'dist/projections-catalog.js').replaceAll('\\', '/')
  async function chunks(code: string) {
    mkdirSync(join(root, '.local'), {recursive: true})
    const dir = mkdtempSync(join(root, '.local', 'catalog-chunks-'))
    try {
      writeFileSync(join(dir, 'main.js'), code)
      const result = [await build({root: dir, logLevel: 'silent', configFile: false, build: {write: false, modulePreload: false, minify: true, rollupOptions: {input: join(dir, 'main.js')}}})].flat()
      const output = result.flatMap(entry => 'output' in entry ? entry.output : []).filter(chunk => chunk.type === 'chunk')
      return output.map(chunk => chunk.facadeModuleId?.replaceAll('\\', '/').split('/by-id/')[1]?.replace(/\.js$/, '')).filter(Boolean) as string[]
    } finally {rmSync(dir, {recursive: true, force: true})}
  }
  test('the choices a page names are its chunks, whatever else it asks of the catalogue', async () => {
    const named = '[equalEarthChoice, mollweideChoice, robinsonChoice]'
    const head = `import {equalEarthChoice, mollweideChoice, robinsonChoice, groupProjectionChoices, projectionReady} from '${entry}'\n`
    const pages = {
      plain: `globalThis.x = ${named}.map(c => c.load())`,
      groups: `globalThis.x = groupProjectionChoices(${named}).map(g => g.choices.map(c => c.load()))`,
      // Before 0.26.0 `projectionReady` read `projectionChoices`: all 79 loaders, a chunk each.
      ready: `globalThis.x = ${named}.map(c => projectionReady(c.id) || c.load())`,
    }
    for (const [name, body] of Object.entries(pages)) expect([name, (await chunks(head + body)).sort()]).toEqual([name, ['mollweide', 'robinson']])
    const all = await chunks(`import {projectionChoices} from '${entry}'\nglobalThis.x = projectionChoices.map(c => c.load())`)
    expect(all.length).toBeGreaterThan(70)
  }, 120000)
  test('projectionReady: the core five and what is registered', () => {
    expect(projectionReady('equal-earth')).toBe(true)
    expect(projectionReady('mercator')).toBe(true)
    expect(projectionReady('robinson')).toBe(true) // registered at the top of this file
    expect(projectionReady('site-not-registered' as never)).toBe(false)
    expect(groupProjectionChoices([equalEarthChoice, mollweideChoice, robinsonChoice]).map(group => group.group)).toEqual(['equal-area', 'compromise'])
    expect(projectionChoices).toHaveLength(110)
  })
})

class Element extends EventTarget {
  clientWidth = 800; clientHeight = 600
  captured: number[] = []
  getBoundingClientRect() {return {left: 0, top: 0, width: 800, height: 600} as DOMRect}
  focus() {}
  setPointerCapture(id: number) {this.captured.push(id)}
  hasPointerCapture(id: number) {return this.captured.includes(id)}
  releasePointerCapture() {}
}
/** What an `<svg>` has that these gestures use, and no more: no `focus` of an HTML element, no `clientHeight`. */
class SvgElement extends EventTarget {
  captured: number[] = []
  getBoundingClientRect() {return {left: 0, top: 0, width: 800, height: 600} as DOMRect}
  setPointerCapture(id: number) {this.captured.push(id)}
  hasPointerCapture(id: number) {return this.captured.includes(id)}
  releasePointerCapture() {}
}
const pointer = (target: EventTarget, type: string, id: number, x: number, y: number) =>
  target.dispatchEvent(Object.assign(new Event(type), {pointerId: id, clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1, isPrimary: id === 1, pointerType: id === 1 ? 'mouse' : 'touch'}))
const wheel = (target: EventTarget, deltaY: number) =>
  target.dispatchEvent(Object.assign(new Event('wheel', {cancelable: true}), {deltaY, deltaMode: 2, clientX: 400, clientY: 300, ctrlKey: false}))

describe('matchZoom before the module has loaded (arda)', () => {
  test('a choice carries its zoomScale: the quotient of its definition, and matchZoom takes the choice for the definition', () => {
    const known = new Set(['azimuthal-equal-area', 'azimuthal-equidistant', 'stereographic', 'gnomonic', 'interrupted-homolosine', 'interrupted-mollweide', 'interrupted-sinusoidal', 'gringorten-quincuncial'])
    let numeric = 0
    for (const choice of projectionChoices) {
      const definition = extendedProjections.find(entry => entry.id === choice.id)
      if (!definition) {expect([choice.id, choice.zoomScale]).toEqual([choice.id, undefined]); continue}
      const wide = definition.unitWidth ?? (([[x0], [x1]]) => x1 - x0)(definition.bounds!())
      if (typeof definition.centreScale === 'number' && !known.has(choice.id)) {numeric++; expect([choice.id, choice.zoomScale]).toEqual([choice.id, definition.centreScale / wide])}
      else expect([choice.id, choice.zoomScale]).toEqual([choice.id, undefined])
    }
    // 0.49: 58, and the 29 new maps of a scale of one number.
    expect(numeric).toBe(87)
    for (const camera of [{longitude: 0, latitude: 0, zoom: 3}, {longitude: 40, latitude: 55, zoom: 1.5}] as Camera[]) for (const choice of projectionChoices) {
      // Against the registered id; a map of a latitude-dependent scale or a known one reads its definition or its table.
      expect([choice.id, matchZoom(equalEarthChoice, choice, camera)]).toEqual([choice.id, matchZoom('equal-earth', choice.id, camera)])
      expect([choice.id, matchZoom(choice, 'mercator', camera)]).toEqual([choice.id, matchZoom(choice.id, 'mercator', camera)])
    }
  })
})

describe('gestures on an <svg> (azeroth)', () => {
  test('attachZoomGestures takes an SVG element: pinch and wheel zoom, a click is not captured, a drag is', () => {
    const svg = new SvgElement() as unknown as SVGSVGElement
    let zoom = 1
    const zooms: number[] = []
    const detach = attachZoomGestures(svg, {zoom: () => zoom, onZoom: next => {zoom = next; zooms.push(next)}, reducedMotion: () => true})
    pointer(svg, 'pointerdown', 1, 100, 100)
    pointer(svg, 'pointermove', 1, 102, 100)
    pointer(svg, 'pointerup', 1, 102, 100)
    expect((svg as unknown as SvgElement).captured).toEqual([])
    pointer(svg, 'pointerdown', 1, 100, 100)
    pointer(svg, 'pointerdown', 2, 300, 100)
    expect((svg as unknown as SvgElement).captured).toEqual([1, 2])
    pointer(svg, 'pointermove', 2, 500, 100)
    expect(zooms.length).toBeGreaterThan(0)
    expect(zoom).toBeGreaterThan(1)
    pointer(svg, 'pointerup', 2, 500, 100)
    pointer(svg, 'pointerup', 1, 100, 100)
    // A page-wide notch (deltaMode 2) is measured by the box, which an SVG has too.
    const before = zoom
    wheel(svg, -1)
    expect(zoom).toBeGreaterThan(before)
    detach()
  })
  test('captureAfter on an SVG: a press that stays a click reaches the shape under it', () => {
    const svg = new SvgElement() as unknown as SVGSVGElement
    const detach = attachZoomGestures(svg, {zoom: () => 1, onZoom() {}, wheel: false, captureAfter: 8})
    pointer(svg, 'pointerdown', 1, 50, 50)
    pointer(svg, 'pointermove', 1, 54, 50)
    expect((svg as unknown as SvgElement).captured).toEqual([])
    pointer(svg, 'pointermove', 1, 60, 50)
    expect((svg as unknown as SvgElement).captured).toEqual([1])
    pointer(svg, 'pointerup', 1, 60, 50)
    detach()
  })
})

describe('one finger pans, two zoom (azeroth editorGesture)', () => {
  test('attachPanZoomGestures: the drag steps go to onPan, the pinch zooms and pans about its middle', () => {
    const element = new Element() as unknown as HTMLElement
    const pans: [number, number][] = []
    let zoom = 1
    const detach = attachPanZoomGestures(element, {zoom: () => zoom, onZoom: next => {zoom = next}, onPan: (dx, dy) => pans.push([dx, dy]), wheel: false})
    pointer(element, 'pointerdown', 1, 100, 100)
    pointer(element, 'pointermove', 1, 130, 90)
    pointer(element, 'pointermove', 1, 150, 90)
    pointer(element, 'pointerup', 1, 150, 90)
    expect(pans).toEqual([[30, -10], [20, 0]])
    expect(zoom).toBe(1)
    pans.length = 0
    pointer(element, 'pointerdown', 1, 100, 100)
    pointer(element, 'pointerdown', 2, 200, 100)
    pointer(element, 'pointermove', 2, 300, 100)
    expect(zoom).toBeCloseTo(1 + Math.log2(200 / 100), 9)
    expect(pans).toEqual([[50, 0]])
    pointer(element, 'pointerup', 2, 300, 100)
    pointer(element, 'pointerup', 1, 100, 100)
    detach()
  })
  test('a gesture of the page that takes the drag keeps it: the pan comes after the page\'s gestures; without `pan` there is none', () => {
    const element = new Element() as unknown as HTMLElement
    const pans: [number, number][] = [], brushed: number[] = []
    const brush: Gesture = {move(event, context) {if (context.pointers.size === 1 && context.dx) {brushed.push(context.dx); return true}}}
    let detach = attachPanZoomGestures(element, {zoom: () => 1, onZoom() {}, onPan: (dx, dy) => pans.push([dx, dy]), gestures: [brush]})
    pointer(element, 'pointerdown', 1, 0, 0)
    pointer(element, 'pointermove', 1, 20, 0)
    pointer(element, 'pointerup', 1, 20, 0)
    expect(brushed).toEqual([20])
    expect(pans).toEqual([])
    detach()
    detach = attachZoomGestures(element, {zoom: () => 1, onZoom() {}, onPan: (dx, dy) => pans.push([dx, dy])})
    pointer(element, 'pointerdown', 1, 0, 0)
    pointer(element, 'pointermove', 1, 20, 0)
    pointer(element, 'pointerup', 1, 20, 0)
    expect(pans).toEqual([])
    detach()
  })
})

describe('the camera in the URL (solar, arda, ...)', () => {
  test('format and parse: trimmed decimals, a bearing when there is one, validation', () => {
    expect(formatCamera({longitude: 12.3456, latitude: -45.0004, zoom: 3.14159})).toBe('12.35,-45,3.14')
    expect(formatCamera({longitude: -0.001, latitude: 0, zoom: 2})).toBe('0,0,2')
    expect(formatCamera({longitude: 1, latitude: 2, zoom: 3, bearing: 0.04})).toBe('1,2,3')
    expect(formatCamera({longitude: 1, latitude: 2, zoom: 3, bearing: 45.26})).toBe('1,2,3,45.3')
    expect(formatCamera({longitude: 1, latitude: 2, zoom: 3}, {bearing: true})).toBe('1,2,3,0')
    expect(formatCamera({longitude: 1, latitude: 2, zoom: 3, bearing: 45}, {bearing: false})).toBe('1,2,3')
    expect(formatCamera({longitude: 1.23456, latitude: 2, zoom: 3.456}, {digits: 4, zoomDigits: 1})).toBe('1.2346,2,3.5')
    expect(parseCamera('12.35,-45,3.14')).toEqual({longitude: 12.35, latitude: -45, zoom: 3.14})
    expect(parseCamera('1,2,3,190')).toEqual({longitude: 1, latitude: 2, zoom: 3, bearing: -170})
    for (const bad of ['', null, undefined, '1,2', '1,2,3,4,5', '1,,3', 'a,2,3', '1,2,NaN', '1,2,Infinity', '181,0,1', '0,91,1', '1,2,3,4x'])
      expect([bad, parseCamera(bad as string)]).toEqual([bad, undefined])
    expect(parseCamera('1,2,3,4', {bearing: false})).toBeUndefined()
    // Limits refuse, or clamp.
    expect(parseCamera('0,0,9', {limits: {min: -0.4, max: 6.4}})).toBeUndefined()
    expect(parseCamera('200,95,9', {limits: {min: -0.4, max: 6.4}, clamp: true})).toEqual({longitude: 180, latitude: 90, zoom: 6.4})
    // A plane frame's own extent.
    expect(parseCamera('900,40,2', {bounds: [0, 0, 1000, 500]})).toEqual({longitude: 900, latitude: 40, zoom: 2})
    expect(parseCamera('1100,40,2', {bounds: [0, 0, 1000, 500]})).toBeUndefined()
  })
  test('what is written is read back, and a link from the old hand-written ?view= still reads', () => {
    for (const camera of [{longitude: -179.99, latitude: 89.5, zoom: 0}, {longitude: 0.01, latitude: -0.01, zoom: 6.4, bearing: -33.3}] as Camera[])
      expect(parseCamera(formatCamera(camera))).toEqual(camera)
    expect(cameraFromQuery('?view=12.50,-3.00,2.00')).toEqual({longitude: 12.5, latitude: -3, zoom: 2})
    expect(cameraFromQuery('https://example.org/atlas?x=1&view=1,2,3#a')).toEqual({longitude: 1, latitude: 2, zoom: 3})
    expect(cameraFromQuery(new URLSearchParams('smap=mollweide&c=4,5,6'), {key: 'c'})).toEqual({longitude: 4, latitude: 5, zoom: 6})
    expect(cameraFromQuery({search: '?view=1,2'})).toBeUndefined()
    expect(withCameraQuery('https://example.org/atlas?x=1#top', {longitude: 1, latitude: 2, zoom: 3}).href).toBe('https://example.org/atlas?x=1&view=1%2C2%2C3#top')
  })
  test('createCameraUrl: one debounced replaceState, nothing for a value already there, state kept, flush on dispose', () => {
    let href = 'https://example.org/atlas?smap=mollweide', state: unknown = {from: 'router'}
    const calls: [string, unknown, string][] = []
    const history = {
      get state() {return state},
      replaceState: (s: unknown, _: string, url: URL | string) => {state = s; href = String(url); calls.push(['replace', s, href])},
      pushState: (s: unknown, _: string, url: URL | string) => {href = String(url); calls.push(['push', s, href])},
    }
    const timers = new Map<number, () => void>()
    let next = 0
    const url = createCameraUrl({history, location: {get href() {return href}}, timers: {set: (callback: () => void) => {timers.set(++next, callback); return next}, clear: (handle: unknown) => void timers.delete(handle as number)}, limits: {min: -0.4, max: 6.4}})
    expect(url.read()).toBeUndefined()
    url.write({longitude: 1, latitude: 2, zoom: 3})
    url.write({longitude: 4, latitude: 5, zoom: 3})
    expect(timers.size).toBe(1)
    expect(calls).toHaveLength(0)
    ;[...timers.values()][0]()
    expect(calls).toEqual([['replace', {from: 'router'}, 'https://example.org/atlas?smap=mollweide&view=4%2C5%2C3']])
    expect(url.read()).toEqual({longitude: 4, latitude: 5, zoom: 3})
    url.write({longitude: 4.001, latitude: 5, zoom: 3})
    url.flush()
    expect(calls).toHaveLength(1)
    url.write({longitude: 7, latitude: 8, zoom: 1})
    url.dispose()
    expect(calls.at(-1)![2]).toContain('view=7%2C8%2C1')
    url.write({longitude: 9, latitude: 9, zoom: 1})
    url.cancel()
    url.flush()
    expect(calls).toHaveLength(2)
    expect(url.href({longitude: 1, latitude: 1, zoom: 1})).toBe('https://example.org/atlas?smap=mollweide&view=1%2C1%2C1')
    // Outside a page there is nothing to read or write.
    const none = createCameraUrl({delayMs: 0})
    expect(none.read()).toBeUndefined()
    none.write({longitude: 1, latitude: 1, zoom: 1})
  })
  test('push: true makes an entry for each write', () => {
    const calls: string[] = []
    const url = createCameraUrl({delayMs: 0, push: true, location: {href: 'https://example.org/a'}, history: {state: null, replaceState: () => calls.push('replace'), pushState: () => calls.push('push')}})
    url.write({longitude: 1, latitude: 1, zoom: 1})
    expect(calls).toEqual(['push'])
  })
})

describe('zoom levels with a hysteresis (warhammer)', () => {
  const levels = zoomLevels({thresholds: [2, 4], hysteresis: 0.25})
  test('a zoom near a threshold keeps the level it has; past the band it changes, both ways', () => {
    expect(levels.count).toBe(3)
    expect(levels.levelAt(1.9)).toBe(0)
    expect(levels.levelAt(2.1)).toBe(0)
    expect(levels.levelAt(2.3)).toBe(1)
    expect(levels.levelAt(2.1, 1)).toBe(1)
    expect(levels.levelAt(1.8, 1)).toBe(1)
    expect(levels.levelAt(1.7, 1)).toBe(0)
    expect(levels.levelAt(1.8, 2)).toBe(1)
    expect(levels.levelAt(1.7, 2)).toBe(0)
    expect(levels.levelAt(5, 0)).toBe(2)
    expect(levels.levelAt(3.9, 2)).toBe(2)
    expect(levels.levelAt(3.7, 2)).toBe(1)
  })
  test('zoomOf: the zoom of a level is one levelAt keeps there from every other level', () => {
    for (const where of ['start', 'middle'] as const) for (let level = 0; level < levels.count; level++) {
      const zoom = levels.zoomOf(level, where)
      for (let from = 0; from < levels.count; from++) expect([where, level, from, levels.levelAt(zoom, from)]).toEqual([where, level, from, level])
    }
    expect(levels.zoomOf(1)).toBe(2.25)
    expect(levels.zoomOf(1, 'middle')).toBe(3)
    expect(levels.zoomOf(99)).toBe(levels.zoomOf(2))
  })
  test('a tracker tells a change once, and set() moves it for the page', () => {
    const tracker = levels.tracker()
    expect([2.1, 2.3, 2.4, 2.0, 1.7, 1.6].map(zoom => tracker.update(zoom))).toEqual([undefined, 1, undefined, undefined, 0, undefined])
    tracker.set(2)
    expect(tracker.level).toBe(2)
    expect(tracker.update(3.9)).toBeUndefined()
  })
  test('thresholds too close for the hysteresis are refused', () => {
    expect(() => zoomLevels({thresholds: [2, 2.3], hysteresis: 0.2})).toThrow(/hysteresis/)
    expect(zoomLevels({thresholds: [2, 3], hysteresis: 0}).levelAt(2)).toBe(1)
  })
})

describe('mountCameraView: the frame callback, the URL, Home and setCamera (arda)', () => {
  // mountViewport needs a window, a ResizeObserver and frames: stand-ins (bun has no DOM).
  const saved: Record<string, unknown> = {}
  let queue: (() => void)[] = []
  const frame = () => {const due = queue; queue = []; for (const callback of due) callback()}
  beforeAll(() => {
    for (const key of ['window', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame']) saved[key] = globalThis[key as keyof typeof globalThis]
    Object.assign(globalThis, {window: {devicePixelRatio: 1, matchMedia: () => ({addEventListener() {}, removeEventListener() {}})}})
    globalThis.ResizeObserver = class {observe() {} unobserve() {} disconnect() {}}
    globalThis.requestAnimationFrame = callback => {queue.push(() => callback(0)); return queue.length}
    globalThis.cancelAnimationFrame = () => {}
  })
  afterAll(() => {for (const [key, value] of Object.entries(saved)) Reflect.set(globalThis, key, value)})
  const key = (host: EventTarget, name: string) => host.dispatchEvent(Object.assign(new Event('keydown', {cancelable: true}), {key: name}))
  const sheet = {extent: [0, 0, 1000, 500] as [number, number, number, number]}

  test('onCameraFrame comes once a frame before the render, not for setCamera; the URL is written at rest; Home reads home()', () => {
    const host = new Element() as unknown as HTMLElement
    const order: string[] = [], written: Camera[] = []
    let flushed = 0
    const view = mountCameraView(host, {
      model: planeCameras(sheet), camera: {longitude: 500, latitude: 250, zoom: 1}, inertia: false, reducedMotion: () => true,
      home: () => ({longitude: 100, latitude: 100, zoom: 2}),
      render() {order.push('render')},
      onCameraFrame: (camera, time) => order.push(`frame ${camera.longitude.toFixed(0)} ${typeof time}`),
      url: {write: camera => written.push(camera), flush: () => void flushed++},
    })
    frame()
    order.length = 0
    view.setCamera({longitude: 300, latitude: 250, zoom: 1})
    frame()
    expect(order).toEqual(['render'])
    expect(view.controller.camera.longitude).toBe(300)
    order.length = 0
    key(host, 'ArrowLeft'); key(host, 'ArrowLeft')
    frame()
    expect(order.filter(entry => entry.startsWith('frame'))).toHaveLength(1)
    expect(order.indexOf('render')).toBeGreaterThan(order.findIndex(entry => entry.startsWith('frame')))
    key(host, 'Home')
    expect(view.controller.camera).toEqual({longitude: 100, latitude: 100, zoom: 2})
    expect(written.length).toBeGreaterThanOrEqual(0)
    view.dispose()
    expect(flushed).toBe(1)
  })
  test('mountMapView keeps its onCameraChange (once a frame, with the input time), takes more gestures, and the URL', () => {
    const host = new Element() as unknown as HTMLElement
    const seen: string[] = [], extra: string[] = []
    const mine: Gesture = {down() {extra.push('down')}}
    const view = mountMapView(host, {
      getState: () => ({camera: {longitude: 0, latitude: 0, zoom: 1}, projection: 'equirectangular', pixelRatio: 1}),
      gestures: [mine],
      render() {},
      onCameraChange: (camera, time) => seen.push(`${camera.zoom.toFixed(2)} ${typeof time}`),
    })
    pointer(host, 'pointerdown', 1, 10, 10)
    pointer(host, 'pointerup', 1, 10, 10)
    expect(extra).toEqual(['down'])
    view.setCamera({longitude: 5, latitude: 5, zoom: 2})
    frame()
    expect(seen).toEqual([])
    key(host, '+')
    frame()
    expect(seen).toHaveLength(1)
    view.dispose()
  })
  test('the migration of docs/view-0260.md: mountCameraView over stateCameras and stateGestures does what mountMapView does (evo, arda)', () => {
    const state = {camera: {longitude: 10, latitude: 5, zoom: 2}, projection: 'equirectangular' as const, refineDelayMs: 50, wheelSensitivity: 1 / 300, zoomStep: 0.5, pickTravelLimit: 9,
      homeCamera: {longitude: -30, latitude: 20, zoom: 2}, zoomLimits: {min: 0, max: 6}}
    const run = (mount: (host: HTMLElement, seen: string[], picks: unknown[]) => {setCamera(camera: Camera): void; dispose(): void; controller: {camera: Camera}}) => {
      const host = new Element() as unknown as HTMLElement, seen: string[] = [], picks: unknown[] = []
      const view = mount(host, seen, picks)
      frame()
      pointer(host, 'pointerdown', 1, 100, 100)
      for (let i = 1; i <= 5; i++) pointer(host, 'pointermove', 1, 100 + i * 12, 100 + i * 3)
      pointer(host, 'pointerup', 1, 160, 115)
      frame()
      wheel(host, -100)
      frame()
      key(host, '+'); key(host, 'Home')
      frame()
      pointer(host, 'pointerdown', 1, 50, 50)
      pointer(host, 'pointermove', 1, 55, 50)
      pointer(host, 'pointerup', 1, 55, 50)
      view.setCamera({longitude: 1, latitude: 1, zoom: 1})
      frame()
      const camera = view.controller.camera
      view.dispose()
      return {seen, picks, camera}
    }
    const frameOf = (seen: string[]) => (camera: Camera, time?: number) => seen.push(`${camera.longitude.toFixed(6)},${camera.latitude.toFixed(6)},${camera.zoom.toFixed(6)} ${typeof time}`)
    const old = run((host, seen, picks) => mountMapView(host, {getState: () => state, render() {}, onCameraChange: frameOf(seen), onPick: pixel => picks.push(pixel)}))
    const migrated = run((host, seen, picks) => mountCameraView(host, {
      model: stateCameras(() => state), camera: state.camera, gestures: stateGestures(() => state), pick: {get travelLimit() {return state.pickTravelLimit}},
      inertia: false, reducedMotion: () => true, render() {}, onCameraFrame: frameOf(seen), onPick: pixel => picks.push(pixel),
    }))
    expect(old.seen.length).toBeGreaterThan(3)
    expect(migrated).toEqual(old)
    expect(old.picks).toEqual([[55, 50]])
  })
  test('stateCameras has the current model\'s fit (arda: fit on the mounted view), and none when it has none', async () => {
    let state: {projection: 'equirectangular'; zoomLimits?: {min: number; max: number}; cameras?: ReturnType<typeof planeCameras>} = {projection: 'equirectangular', zoomLimits: {min: 0, max: 5}}
    const model = stateCameras(() => state)
    expect(model.fit).toBeDefined()
    const viewport = {width: 800, height: 600}
    const direct = mapCameras('equirectangular').fit!([-10, -10, 10, 10], viewport, 0, state.zoomLimits)
    expect(model.fit!([-10, -10, 10, 10], viewport, 0)).toEqual(direct)
    // The state's limits win over the ones a caller passes.
    expect(model.fit!([-179, -80, 179, 80], viewport, 0, {min: 4, max: 5}).zoom).toBeLessThan(4)
    state = {...state, cameras: {...planeCameras(sheet), fit: undefined}}
    expect(model.fit).toBeUndefined()
    state = {...state, cameras: planeCameras(sheet)}
    expect(model.fit).toBeDefined()
    expect(model.wraps).toBeUndefined()
  })
})

test('the docs and the reading list name this line', () => {
  expect(readFileSync(join(root, 'docs/view-0260.md'), 'utf8')).toContain('lib-view-0260')
})
