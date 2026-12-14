import {describe, expect, test} from 'bun:test'
import {createProjection, fitZoom} from '../../src/index.ts'
import {
  createPlaneProjection, fitCamera, fitPlaneCamera, fitPlaneZoom, invertPlanePoint, normalizePlaneCamera, panPlaneCamera, planeCameras,
  planePixelsPerUnit, planeScaleBar, zoomPlaneCamera,
} from '../../src/view/index.ts'
import {planeFrameProjection} from '../../src/overlays/index.ts'
import {geoPath} from 'd3-geo'

// 0.16.0 lib-render (docs/render-0160.md, #85/#89/#96): the camera of a plane frame (pan, zoom, fit, scale bar) and
// fitting a map of a sphere to a longitude-latitude rectangle, with the conventions of fitZoom and createProjection.

const viewport = {width: 800, height: 600}
const sheet = {extent: [0, 0, 1000, 500] as [number, number, number, number]}
const near = (a: number, b: number, eps = 1e-9) => expect(Math.abs(a - b)).toBeLessThan(eps)

describe('plane camera', () => {
  test('at zoom z the extent is 256 · 2^z pixels wide, the camera point in the middle', () => {
    const camera = {longitude: 400, latitude: 200, zoom: 2}
    const p = createPlaneProjection(sheet, camera, viewport)
    expect(p([400, 200])).toEqual([400, 300])
    const [x0] = p([0, 0])!, [x1] = p([1000, 0])!
    near(x1 - x0, 1024)
    expect(p([400, 210])![1]).toBeLessThan(300)
    near(planePixelsPerUnit({...sheet, unitWidth: 360}, 0), 256 / 360)
    // The Sphere is the extent, as under planeFrameProjection (here at zoom 0, which the viewport holds whole).
    const [[bx0, by0], [bx1, by1]] = geoPath(createPlaneProjection(sheet, {longitude: 500, latitude: 250, zoom: 0}, viewport)).bounds({type: 'Sphere'})
    near(bx1 - bx0, 256); near(by1 - by0, 128); near(bx0, 272)
  })
  test('pan and zoom are exact and keep the anchored point', () => {
    const camera = {longitude: 500, latitude: 250, zoom: 1}
    const moved = panPlaneCamera(camera, sheet, viewport, 30, -20)
    const before = createPlaneProjection(sheet, camera, viewport)([520, 260]), after = createPlaneProjection(sheet, moved, viewport)([520, 260])
    near(after![0] - before![0], 30); near(after![1] - before![1], -20)
    const anchor = [123, 456], point = invertPlanePoint(sheet, camera, viewport, anchor as [number, number])
    const zoomed = zoomPlaneCamera(camera, sheet, viewport, 3.3, anchor as [number, number])
    expect(zoomed.zoom).toBe(3.3)
    const at = createPlaneProjection(sheet, zoomed, viewport)(point)
    near(at![0], anchor[0], 1e-6); near(at![1], anchor[1], 1e-6)
  })
  test('normalize clamps the zoom and keeps the middle on the extent', () => {
    expect(normalizePlaneCamera({longitude: -5, latitude: 900, zoom: 30}, sheet, {min: -2, max: 6})).toEqual({longitude: 0, latitude: 500, zoom: 6})
  })
  test('fit shows the rectangle centred, as large as the viewport allows', () => {
    const camera = fitPlaneCamera(sheet, [100, 100, 300, 200], viewport, 20, {min: -5, max: 20})
    const p = createPlaneProjection(sheet, camera, viewport)
    const [ax, ay] = p([100, 200])!, [bx, by] = p([300, 100])!
    // 200 × 100 units into 760 × 560 pixels: the width decides.
    near(ax, 20, 1e-6); near(bx, 780, 1e-6)
    near((ay + by) / 2, 300, 1e-6)
    expect(fitPlaneCamera(sheet, [50, 50, 50, 50], viewport).zoom).toBe(14)
    const whole = fitPlaneZoom(sheet, viewport, 0)
    const q = createPlaneProjection(sheet, {longitude: 500, latitude: 250, zoom: whole}, viewport)
    near(q([1000, 0])![0] - q([0, 0])![0], 800, 1e-6)
    expect(() => fitPlaneCamera(sheet, [0, 0, 1, 1], viewport, 400)).toThrow('no room')
  })
  test('a plane camera draws as planeFrameProjection does for the same view', () => {
    const camera = {longitude: 300, latitude: 300, zoom: 0.5}, k = planePixelsPerUnit(sheet, 0.5)
    const x = viewport.width / (2 * k), y = viewport.height / (2 * k)
    const frame = planeFrameProjection({extent: [300 - x, 300 - y, 300 + x, 300 + y]}, [viewport.width, viewport.height], 0)
    const mine = createPlaneProjection(sheet, camera, viewport)
    for (const point of [[0, 0], [300, 300], [711, 42]]) {
      near(mine(point as [number, number])![0], frame(point as [number, number])![0], 1e-6); near(mine(point as [number, number])![1], frame(point as [number, number])![1], 1e-6)
    }
  })
  test('the camera model for mountMapView', () => {
    const model = planeCameras(sheet), camera = {longitude: 500, latitude: 250, zoom: 1}
    expect(model.pan(camera, viewport, 10, 0)).toEqual(panPlaneCamera(camera, sheet, viewport, 10, 0))
    expect(model.zoom(camera, viewport, 2, [0, 0])).toEqual(zoomPlaneCamera(camera, sheet, viewport, 2, [0, 0]))
    expect(model.project(camera, viewport)([500, 250])).toEqual([400, 300])
  })
  test('scale bar in frame units, or in metres', () => {
    const bar = planeScaleBar(sheet, 0)
    // 1000 units over 256 pixels: 3.90625 units a pixel, 120 pixels are 468.75 units, the bar is 200 units.
    expect(bar).toMatchObject({length: 200, unit: 'frame' as const, metresPerPixel: null})
    near(bar.pixels, 51.2)
    const metres = planeScaleBar(sheet, 3, {metresPerUnit: 1000, maxPixels: 100})
    expect(metres.unit).toBe('metre')
    near(metres.metresPerPixel!, 1000 * 1000 / 2048)
    expect(metres.length).toBe(20000)
    near(metres.pixels, 20000 / metres.metresPerPixel!)
    expect(() => planeScaleBar(sheet, 0, {metresPerUnit: 0})).toThrow()
  })
})

describe('fitCamera on a map of a sphere', () => {
  const inside = (kind: import('../../src/core/types').ProjectionId, camera: import('../../src/core/types').Camera, bounds: readonly number[], margin: number) => {
    const p = createProjection(kind, camera, viewport), [w, s, e, n] = bounds
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let i = 0; i <= 16; i++) for (let j = 0; j <= 16; j++) {
      const [x, y] = p([w + (e - w) * i / 16, s + (n - s) * j / 16])!
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
    return {x0, y0, x1, y1, margin}
  }
  for (const kind of ['equirectangular', 'mercator', 'orthographic', 'equal-earth'] as const) {
    test(`${kind}: New England fills the viewport, centred, inside the margin`, () => {
      const bounds = [-73.8, 40.9, -69.8, 47.5] as const, margin = 24
      const camera = fitCamera(kind, bounds, viewport, margin)
      const {x0, y0, x1, y1} = inside(kind, camera, bounds, margin)
      expect(x0).toBeGreaterThan(margin - 0.5); expect(y0).toBeGreaterThan(margin - 0.5)
      expect(x1).toBeLessThan(viewport.width - margin + 0.5); expect(y1).toBeLessThan(viewport.height - margin + 0.5)
      // One side touches the margin: it fills as far as it can.
      expect(Math.min(x0 - margin, y0 - margin, viewport.width - margin - x1, viewport.height - margin - y1)).toBeLessThan(0.5)
      near((x0 + x1) / 2, 400, 1); near((y0 + y1) / 2, 300, 1)
    })
  }
  test('a rectangle across the antimeridian and the whole world', () => {
    const camera = fitCamera('equirectangular', [170, -20, -170, 0], viewport)
    expect(Math.abs(Math.abs(camera.longitude) - 180)).toBeLessThan(1e-6)
    // The whole world fits as fitZoom fits it (clamped at zoom 0 here).
    const world = fitCamera('equal-earth', [-180, -90, 180, 90], viewport, 0, {min: -3, max: 14})
    near(world.zoom, fitZoom('equal-earth', viewport), 0.02)
    expect(fitCamera('mercator', [10, 10, 10, 10], viewport).zoom).toBe(14)
  })
})
