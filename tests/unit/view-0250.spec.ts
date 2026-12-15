import {describe, expect, test} from 'bun:test'
import {geoPath, geoMercator, geoStereographic, type GeoProjection} from 'd3-geo'
import {createProjection, matchZoom} from '../../src/core/projection'
import {registered} from '../../src/core/projectionRegistry'
import {extendedProjections, registerExtendedProjections} from '../../src/projections'
import * as catalog from '../../src/projections/catalog'
import {projectionNames} from '../../src/core/projectionNames'
import {woundForSphere} from '../../src/overlays/regions'
import {createCameraController} from '../../src/view/controller'
import {attachGestures, attachZoomGestures} from '../../src/view/gestures'
import {mapCameras} from '../../src/view/mapCameras'
import {createPlaneProjection, planeCameras, UNBOUNDED_PLANE, type PlaneCameraFrame} from '../../src/view/planeCamera'
import {createPresentedPlaneProjection, planePresentations, presentedPlaneCameras} from '../../src/view/planePresentation'
import {projectionCameras} from '../../src/view/projectionCameras'
import type {Camera, Viewport} from '../../src/core/types'

// 0.25.0 lib-view (docs/view-0250.md): fills under the maps cut into lobes, the gestures that leave a click alone,
// the projection picker's catalogue and the camera models of page-built projections and presented planes.

registerExtendedProjections()
const LOBED = ['interrupted-homolosine', 'interrupted-mollweide', 'interrupted-boggs', 'interrupted-sinusoidal', 'berghaus', 'peirce-quincuncial', 'gringorten-quincuncial']
const viewport: Viewport = {width: 800, height: 600}

// A cell of longitudes and latitudes, its edges sampled every 5°.
function cell(x0: number, y0: number, x1: number, y1: number): GeoJSON.Polygon {
  const ring: [number, number][] = []
  for (let t = x0; t < x1; t += 5) ring.push([t, y0])
  for (let t = y0; t < y1; t += 5) ring.push([x1, t])
  for (let t = x1; t > x0; t -= 5) ring.push([t, y1])
  for (let t = y1; t > y0; t -= 5) ring.push([x0, t])
  ring.push(ring[0])
  return woundForSphere({type: 'Polygon', coordinates: [ring]}) as GeoJSON.Polygon
}
function grid(size: number, offset: number) {
  const cells: GeoJSON.Polygon[] = []
  for (let x = -180 + offset; x < 180 + offset; x += size) for (let y = -90; y < 90; y += size) cells.push(cell(x, y, x + size, Math.min(90, y + size)))
  return cells
}
const unclipped = (id: string, latitude: number) => {
  const projection = createProjection(id as never, {longitude: 0.37, latitude, zoom: 0}, viewport)
  projection.clipExtent(null as never)
  return projection
}

describe('fills under the maps cut into lobes (stellaris, dune)', () => {
  test('a grid of cells covers the map once: no cell is filled as its complement, at the equator and at 62°N', () => {
    const wrong: string[] = []
    for (const id of LOBED) for (const latitude of [0, 62]) for (const [size, offset] of [[30, 0], [45, 0], [20, 7], [36, 18], [90, 0]]) {
      const path = geoPath(unclipped(id, latitude)), sphere = path.area({type: 'Sphere'})
      let sum = 0
      for (const c of grid(size, offset)) {
        const area = path.area(c)
        sum += area
        if (area > sphere * 0.6) wrong.push(`${id} ${latitude} ${size}/${offset} ${c.coordinates[0][0]}`)
      }
      if (Math.abs(sum / sphere - 1) > 0.03) wrong.push(`${id} ${latitude} ${size}/${offset} sum ${(sum / sphere).toFixed(3)}`)
    }
    expect(wrong).toEqual([])
  })
  test('a polygon that reaches a pole and crosses the first seam (the cut that began at the pole, inverted before)', () => {
    for (const id of LOBED) {
      const path = geoPath(unclipped(id, 0)), sphere = path.area({type: 'Sphere'})
      // The south polar cap below 60°S, and a band of the north between 60° and 90° that is one polygon.
      for (const c of [cell(-180, -90, 180, -60), cell(-180, 60, 180, 90), cell(-170, -90, -10, -50)]) {
        const area = path.area(c), share = Math.abs(Math.sin(c.coordinates[0].reduce((m, p) => Math.max(m, Math.abs(p[1])), 0) * Math.PI / 180))
        expect(area / sphere).toBeLessThan(0.3)
        expect(share).toBeGreaterThan(0)
      }
    }
  })
  test('a cell whose corner is the tip of a seam on the equator (the cuts at the end of one edge and the start of the next)', () => {
    for (const id of ['interrupted-homolosine', 'interrupted-mollweide', 'interrupted-sinusoidal', 'interrupted-boggs']) {
      const path = geoPath(unclipped(id, 0)), sphere = path.area({type: 'Sphere'})
      const area = path.area(cell(-90, 0, 0, 90))
      expect(area / sphere).toBeGreaterThan(0.05)
      expect(area / sphere).toBeLessThan(0.2)
    }
  })
})

describe('frames of the star maps', () => {
  test('the three star maps register a frame read by cells, so views cull what lies off them', async () => {
    const {sphereView} = await import('../../src/overlays/caps')
    for (const id of ['berghaus', 'peirce-quincuncial', 'gringorten-quincuncial']) {
      const view = sphereView(createProjection(id as never, {longitude: 20, latitude: 30, zoom: 3}, viewport))
      expect(view?.frame).toBeTruthy()
    }
  })
})

describe('matchZoom knows the equal-area interrupted and star maps without their modules (arda)', () => {
  test('the scale written for each is that of its definition', () => {
    const camera: Camera = {longitude: 10, latitude: 40, zoom: 2}
    for (const id of ['interrupted-homolosine', 'interrupted-mollweide', 'interrupted-sinusoidal', 'gringorten-quincuncial']) {
      const definition = extendedProjections.find(d => d.id === id)!
      expect(matchZoom('equirectangular', id as never, camera)).toBeCloseTo(matchZoom('equirectangular', {...definition, id: `site-${id}`} as never, camera), 9)
    }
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
const pointer = (target: EventTarget, type: string, id: number, x: number, y: number) =>
  target.dispatchEvent(Object.assign(new Event(type), {pointerId: id, clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1, isPrimary: id === 1, pointerType: id === 1 ? 'mouse' : 'touch'}))

describe('gestures capture the pointer once it has moved (azeroth)', () => {
  test('attachZoomGestures: a click is not captured; a drag past 5 px is, and so is a second pointer', () => {
    const element = new Element()
    let zoom = 1
    const detach = attachZoomGestures(element as unknown as HTMLElement, {zoom: () => zoom, onZoom: next => {zoom = next}, onPan: () => {}, wheel: false})
    pointer(element, 'pointerdown', 1, 100, 100)
    pointer(element, 'pointermove', 1, 103, 101)
    pointer(element, 'pointerup', 1, 103, 101)
    expect(element.captured).toEqual([])
    pointer(element, 'pointerdown', 1, 100, 100)
    pointer(element, 'pointermove', 1, 106, 100)
    expect(element.captured).toEqual([1])
    pointer(element, 'pointerup', 1, 106, 100)
    pointer(element, 'pointerdown', 2, 100, 100)
    pointer(element, 'pointerdown', 3, 300, 100)
    expect(element.captured).toEqual([1, 2, 3])
    pointer(element, 'pointerup', 2, 100, 100)
    pointer(element, 'pointerup', 3, 300, 100)
    detach()
  })
  test('captureAfter: 0 captures on the press as before 0.25.0', () => {
    const element = new Element()
    const detach = attachZoomGestures(element as unknown as HTMLElement, {zoom: () => 1, onZoom: () => {}, wheel: false, captureAfter: 0})
    pointer(element, 'pointerdown', 1, 100, 100)
    expect(element.captured).toEqual([1])
    pointer(element, 'pointerup', 1, 100, 100)
    detach()
  })
  test('attachGestures with a controller: the drag still pans from the press', () => {
    const element = new Element()
    const controller = createCameraController({model: mapCameras('equirectangular'), camera: {longitude: 0, latitude: 0, zoom: 1}, viewport: () => viewport, inertia: false, reducedMotion: () => true,
      frames: {request: () => 0, cancel: () => {}, now: () => 0}})
    const detach = attachGestures(element as unknown as HTMLElement, controller)
    pointer(element, 'pointerdown', 1, 100, 100)
    pointer(element, 'pointermove', 1, 103, 100)
    expect(element.captured).toEqual([])
    pointer(element, 'pointermove', 1, 140, 100)
    expect(element.captured).toEqual([1])
    pointer(element, 'pointerup', 1, 140, 100)
    expect(controller.camera.longitude).toBeLessThan(0)
    detach()
  })
})

describe('the projection picker\'s catalogue', () => {
  test('a choice for every name, in Chinese and English, each in a group; the core five load nothing', () => {
    expect(catalog.projectionChoices.map(c => c.id)).toEqual(projectionNames.map(n => n.id))
    for (const c of catalog.projectionChoices) {
      expect(c.name.zh.length).toBeGreaterThan(0)
      expect(catalog.projectionGroups.some(g => g.id === c.group)).toBe(true)
    }
    expect(catalog.projectionChoices.filter(c => c.core).map(c => c.id)).toEqual(['equal-earth', 'mercator', 'orthographic', 'equirectangular', 'natural-earth'])
    expect(catalog.peirceQuincuncialChoice.group).toBe('interrupted')
    expect(catalog.stereographicChoice.group).toBe('azimuthal')
    expect(catalog.mollweideChoice.group).toBe('equal-area')
    const grouped = catalog.groupProjectionChoices([catalog.mollweideChoice, catalog.mercatorChoice, catalog.equalEarthChoice])
    expect(grouped.map(g => [g.group, g.choices.map(c => c.id)])).toEqual([['equal-area', ['mollweide', 'equal-earth']], ['conformal', ['mercator']]])
  })
  test('load() registers the projection once; a failed fetch may be tried again', async () => {
    let calls = 0, fail = true
    const own = catalog.projectionChoice({id: 'site-test-map' as never, name: {en: 'Test', zh: '测试'}, family: 'other' as never, properties: []},
      async () => {calls++; if (fail) throw Error('offline'); return {register() {registered.set('site-test-map' as never, {} as never)}}})
    await expect(own.load()).rejects.toThrow('offline')
    fail = false
    await own.load(); await own.load()
    expect(calls).toBe(2)
    expect(catalog.projectionReady('site-test-map' as never)).toBe(true)
    registered.delete('site-test-map' as never)
    expect(catalog.projectionReady('equal-earth')).toBe(true)
  })
})

const near = (a: [number, number] | null, b: [number, number], within = 1e-6) => {
  expect(a).not.toBeNull()
  expect(Math.hypot(a![0] - b[0], a![1] - b[1])).toBeLessThan(within)
}

describe('projectionCameras: the camera model of a projection the page makes (solar)', () => {
  test('rotate: a polar stereographic view; zoom 0 is the page\'s framing, a zoom keeps the anchor, a pan moves by the pixels', () => {
    const make = (v: Viewport) => geoStereographic().rotate([0, -90, 15]).clipAngle(90).fitExtent([[10, 10], [v.width - 10, v.height - 10]], {type: 'Sphere'})
    const model = projectionCameras(make)
    const camera = model.fitted(viewport)
    expect(camera).toEqual({longitude: 0, latitude: 90, zoom: 0})
    const page = make(viewport), ours = model.project(camera, viewport)
    near(ours([30, 60]) as [number, number], page([30, 60]) as [number, number])
    const zoomed = model.zoom(camera, viewport, 1.5, [500, 200])
    near(model.project(zoomed, viewport)(ours.invert!([500, 200])!) as [number, number], [500, 200], 0.1)
    // A drag turns the sphere so that the point that lay (dx, dy) before the centre of the map comes to the centre
    // (in steps of 24 px, as panCamera: within a pixel).
    const at = model.project(zoomed, viewport), [cx, cy] = at.translate(), point = at.invert!([cx - 40, cy + 25])!
    near(model.project(model.pan(zoomed, viewport, 40, -25), viewport)(point) as [number, number], [cx, cy], 1)
    expect(model.wraps).toBe(true)
  })
  test('translate: a map fitted to a box slides; fit shows a rectangle', () => {
    const model = projectionCameras(v => geoMercator().fitExtent([[0, 0], [v.width, v.height]], {type: 'Polygon', coordinates: [[[-40, -30], [40, -30], [40, 30], [-40, 30], [-40, -30]]]} as GeoJSON.Polygon))
    const camera = model.fitted(viewport)
    expect(camera.longitude).toBeCloseTo(0, 9)
    const panned = model.pan(camera, viewport, 100, 0), before = model.project(camera, viewport).invert!([300, 300])!
    near(model.project(panned, viewport)(before) as [number, number], [400, 300], 1e-6)
    const fitted = model.fit!([100, 10, 120, 30], viewport, 0)
    const p: GeoProjection = model.project(fitted, viewport), [x0, y0] = p([100, 30])!, [x1, y1] = p([120, 10])!
    expect(Math.min(x0, y0)).toBeGreaterThan(-1)
    expect(Math.max(x1 - viewport.width, y1 - viewport.height)).toBeLessThan(1)
    expect(Math.max(x1 - x0 - viewport.width, y1 - y0 - viewport.height)).toBeGreaterThan(-2)
  })
})

describe('plane cameras: clip margin, unbounded planes and presentations (traveller, lands-between)', () => {
  const frame: PlaneCameraFrame = {extent: [0, 0, 1000, 500]}
  test('clipMargin widens the clip rectangle by its pixels on every side', () => {
    const camera = {longitude: 500, latitude: 250, zoom: 0}
    const clip = (p: GeoProjection) => p.clipExtent()!.map(c => c.map(v => v + 0))
    expect(clip(createPlaneProjection(frame, camera, viewport))).toEqual([[0, 0], [800, 600]])
    expect(clip(createPlaneProjection(frame, camera, viewport, {clipMargin: 8}))).toEqual([[-8, -8], [808, 608]])
    expect(clip(planeCameras(frame, {clipMargin: 8}).project(camera, viewport))).toEqual([[-8, -8], [808, 608]])
    expect(clip(mapCameras('equirectangular', {clipMargin: 8}).project({longitude: 0, latitude: 0, zoom: 1}, viewport))).toEqual([[-8, -8], [808, 608]])
  })
  test('an unbounded plane draws its Sphere as the view and pans anywhere', () => {
    const plane = planeCameras({extent: UNBOUNDED_PLANE, unitWidth: 1000})
    const camera = plane.normalize({longitude: 1e6, latitude: -1e6, zoom: 2})
    expect([camera.longitude, camera.latitude]).toEqual([1e6, -1e6])
    const area = geoPath(plane.project(camera, viewport)).area({type: 'Sphere'})
    expect(area).toBeGreaterThanOrEqual(800 * 600)
  })
  test('the plan is planeCameras; an isometric view pans, zooms and fits exactly', () => {
    const camera = {longitude: 400, latitude: 200, zoom: 1}
    const plan = createPresentedPlaneProjection(frame, planePresentations.plan, camera, viewport), plain = createPlaneProjection(frame, camera, viewport)
    near(plan([123, 456]) as [number, number], plain([123, 456]) as [number, number], 1e-9)
    const model = presentedPlaneCameras(frame, planePresentations.isometric), p0 = model.project(camera, viewport)
    near(p0.invert!(p0([321, 123])!) as [number, number], [321, 123], 1e-9)
    // Both axes at 30° to the horizontal, alike foreshortened.
    const o = p0([400, 200])!, x = p0([500, 200])!, y = p0([400, 300])!
    expect(Math.abs(Math.atan2(o[1] - x[1], x[0] - o[0]) * 180 / Math.PI)).toBeCloseTo(30, 9)
    expect(Math.hypot(x[0] - o[0], x[1] - o[1])).toBeCloseTo(Math.hypot(y[0] - o[0], y[1] - o[1]), 9)
    const point = p0.invert!([250, 350])!, panned = model.pan(camera, viewport, 30, -20)
    near(model.project(panned, viewport)(point) as [number, number], [280, 330], 1e-6)
    const zoomed = model.zoom(camera, viewport, 2.3, [250, 350])
    near(model.project(zoomed, viewport)(point) as [number, number], [250, 350], 1e-6)
    const fitted = model.fit!([100, 100, 300, 200], viewport, 10), p = model.project(fitted, viewport)
    const corners = [[100, 100], [300, 100], [300, 200], [100, 200]].map(c => p(c as [number, number])!)
    expect(Math.min(...corners.map(c => c[0]))).toBeGreaterThan(9.99)
    expect(Math.max(...corners.map(c => c[1]))).toBeLessThan(590.01)
    expect(Math.min(Math.min(...corners.map(c => c[0])) - 10, Math.min(...corners.map(c => c[1])) - 10)).toBeLessThan(1e-6)
  })
})

describe('the controller: insets and centreOn (lands-between)', () => {
  test('centreOn puts a point in the middle of what the insets leave; fit fits to it', async () => {
    const insets = {bottom: 200}
    const controller = createCameraController({model: planeCameras({extent: [0, 0, 1000, 500]}), camera: {longitude: 500, latitude: 250, zoom: 0}, viewport: () => viewport, insets: () => insets,
      inertia: false, reducedMotion: () => true, frames: {request: () => 0, cancel: () => {}, now: () => 0}})
    await controller.centreOn([300, 400], {zoom: 1})
    const p = controller.model.project(controller.camera, viewport)
    near(p([300, 400]) as [number, number], [400, 200], 1e-6)
    await controller.fit([200, 200, 400, 300], {margin: 0})
    const q = controller.model.project(controller.camera, viewport), a = q([200, 300])!, b = q([400, 200])!
    expect(a[1]).toBeGreaterThan(-1e-6)
    expect(b[1]).toBeLessThan(400 + 1e-6)
    expect((a[0] + b[0]) / 2).toBeCloseTo(400, 6)
    expect((a[1] + b[1]) / 2).toBeCloseTo(200, 6)
  })
})
