import {expect, test} from 'bun:test'
import {clearPlanetCanvasCaches, locateOnPlanetDisc, projectOnPlanetDisc, rasterPlanetDisc, type DiscRaster} from '../../src/gpu/discs/canvas'
import {bodyTidalFigure, planetDiscFrame, tidalMatricesOnPlanetDisc, viewToBodyOnPlanetDisc} from '../../src/gpu/discs/coordinates'
import {isViewTide, prolateTide, tidalFrame, tidalMatrices, type TidalFigure, type Vec3, type ViewTidalFigure} from '../../src/gpu/tide'
import type {PlanetDisc} from '../../src/gpu/planetDiscs'
import * as gpu from '../../src/gpu/index'
import type {SphereLens} from '../../src/simulation/impactCamera'

// 0.32 (Doomsday library-needs-0310 items 5 and 6): `PlanetDisc.tide` in view coordinates, and the figure on lens discs.
const base: PlanetDisc = {x: 100, y: 100, radius: 80, seed: 7, angle: 0, biome: 'desert', color: '#806040', accent: '#c0a070', shadow: '#201810', atmosphere: 0}
const raster: DiscRaster = {left: 10, top: 10, width: 180, height: 180, step: 1}
const unit = (v: readonly number[]): Vec3 => {const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]}
/** World axes in camera coordinates from three turns: a tilted, rolled camera. */
function axesOf(yaw: number, tilt: number, roll: number): SphereLens['axes'] {
  const rz = (v: Vec3): Vec3 => [Math.cos(roll) * v[0] - Math.sin(roll) * v[1], Math.sin(roll) * v[0] + Math.cos(roll) * v[1], v[2]]
  const rx = (v: Vec3): Vec3 => [v[0], Math.cos(tilt) * v[1] - Math.sin(tilt) * v[2], Math.sin(tilt) * v[1] + Math.cos(tilt) * v[2]]
  const ry = (v: Vec3): Vec3 => [Math.cos(yaw) * v[0] + Math.sin(yaw) * v[2], v[1], -Math.sin(yaw) * v[0] + Math.cos(yaw) * v[2]]
  const turn = (v: Vec3) => [...rz(rx(ry(v)))] as [number, number, number]
  return [turn([1, 0, 0]), turn([0, 1, 0]), turn([0, 0, 1])]
}
const straight: SphereLens = {center: [0, 0, -4], x: 100, y: 100, focal: 300, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]]}
const turned: SphereLens = {center: [.25, -.15, -4.2], x: 100, y: 100, focal: 300, axes: axesOf(.6, -.35, .2)}
/** The view (camera, under a lens) direction of a body-fixed vector: the disc's forward turn, written from
 * `planetDiscFrame` (clockwise screen y) and the lens columns as `projectOnPlanetDisc` uses them. */
function toView(disc: PlanetDisc, b: readonly number[]): Vec3 {
  const p = planetDiscFrame(disc)(b[0], b[1], b[2]), w: Vec3 = [p.x, -p.y, p.depth]
  if (!disc.lens) return w
  const [A, B, C] = disc.lens.axes
  return [A[0] * w[0] + B[0] * w[1] + C[0] * w[2], A[1] * w[0] + B[1] * w[1] + C[1] * w[2], A[2] * w[0] + B[2] * w[1] + C[2] * w[2]]
}
function render(body: PlanetDisc) {
  // The Canvas path caches a surface map once a disc has been drawn a few times: compare in the cached state.
  const out = new Uint8ClampedArray(raster.width * raster.height * 4)
  for (let i = 0; i < 4; i++) rasterPlanetDisc(body, raster, out)
  return out
}
function extent(px: Uint8ClampedArray) {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  for (let y = 0; y < raster.height; y++) for (let x = 0; x < raster.width; x++) {
    if (px[4 * (x + raster.width * y) + 3] < 128) continue
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
  }
  return {width: right - left + 1, height: bottom - top + 1}
}

test('viewToBodyOnPlanetDisc undoes the disc turn, with and without a lens', () => {
  const views = [[.6, .3, .74], [-.2, .9, .1], [0, 0, 1], [.3, -.4, -.86]].map(unit)
  for (const lens of [undefined, straight, turned]) for (const angle of [0, .7, 2.9, -1.3, 9.5]) for (const pitch of [0, .4, -1.1, 2]) {
    const disc = {...base, angle, pitch, lens}
    for (const v of views) {
      const back = toView(disc, viewToBodyOnPlanetDisc(disc, v))
      for (let k = 0; k < 3; k++) expect(back[k]).toBeCloseTo(v[k], 12)
    }
  }
})

test('a body-fixed tide resolves to itself and to the matrices of 0.31, cached by identity', () => {
  const tide: TidalFigure = {axis: [1, 0, 1], elongation: .25}
  for (const lens of [undefined, turned]) {
    const disc = {...base, angle: 1.1, pitch: .3, lens, tide}
    expect(isViewTide(tide)).toBe(false)
    expect(bodyTidalFigure(disc)).toBe(tide)
    const m = tidalMatricesOnPlanetDisc(disc)!
    expect(m).toEqual(tidalMatrices(tide))
    expect(tidalMatricesOnPlanetDisc({...disc, angle: 2})).toBe(m)
  }
  expect(bodyTidalFigure(base)).toBeUndefined()
  expect(tidalMatricesOnPlanetDisc(base)).toBeUndefined()
})

test('a view tide is the body tide along viewToBody and keeps its long axis on the view direction as the body turns', () => {
  const direction: Vec3 = [.6, .3, .74], tide: ViewTidalFigure = {direction, elongation: .25, across: [0, 1, 0]}
  expect(isViewTide(tide)).toBe(true)
  for (const lens of [undefined, straight, turned]) for (const angle of [0, .7, 2.9, -1.3]) for (const pitch of [0, .4, -1.1]) {
    const disc = {...base, angle, pitch, lens, tide}
    const body = bodyTidalFigure(disc)!
    expect(body.axis).toEqual(viewToBodyOnPlanetDisc(disc, direction))
    expect(body.across).toEqual(viewToBodyOnPlanetDisc(disc, [0, 1, 0]))
    const m = tidalMatricesOnPlanetDisc(disc)!
    expect(m).toEqual(tidalMatrices(body))
    expect(tidalMatricesOnPlanetDisc({...disc})).toBe(m)
    // Rows of the frame: middle, short, long. In view axes the long one is the direction, the middle one the
    // requested `across` made perpendicular to it.
    const {rows} = tidalFrame(body), long = toView(disc, rows[2]), middle = toView(disc, rows[0]), d = unit(direction)
    for (let k = 0; k < 3; k++) expect(long[k]).toBeCloseTo(d[k], 6)
    const up = [-d[1] * d[0], 1 - d[1] * d[1], -d[1] * d[2]], ul = Math.hypot(up[0], up[1], up[2])
    for (let k = 0; k < 3; k++) expect(middle[k]).toBeCloseTo(up[k] / ul, 6)
  }
  // A new pose is a new figure.
  const a = tidalMatricesOnPlanetDisc({...base, angle: .2, tide}), b = tidalMatricesOnPlanetDisc({...base, angle: .3, tide})
  expect(a).not.toEqual(b)
})

test('Canvas draws a view tide as the body tide it resolves to, pixel for pixel, with and without a lens', () => {
  clearPlanetCanvasCaches()
  for (const lens of [undefined, turned]) {
    const disc = {...base, angle: .9, pitch: .3, lens}, direction: Vec3 = [.5, -.4, .3]
    const view = render({...disc, tide: {direction, elongation: .3}})
    const body = render({...disc, tide: {axis: viewToBodyOnPlanetDisc(disc, direction), elongation: .3}})
    expect(view).toEqual(body)
    expect(view).not.toEqual(render(disc))
  }
})

test('a view tide across the screen keeps the same outline while the body spins and tilts', () => {
  clearPlanetCanvasCaches()
  const {ratios} = prolateTide(.3)
  for (const [angle, pitch] of [[0, 0], [1.2, 0], [2.5, .6], [-.8, -1]]) {
    const size = extent(render({...base, angle, pitch, tide: {direction: [1, 0, 0], elongation: .3}}))
    expect(Math.abs(size.width - 160)).toBeLessThanOrEqual(2)
    expect(Math.abs(size.height - 160 * ratios[2])).toBeLessThanOrEqual(2)
  }
})

test('a lens disc draws the tidal figure, and picking lands inside what the Canvas covers', () => {
  clearPlanetCanvasCaches()
  const {ratios} = prolateTide(.3)
  const lensDisc = {...base, angle: .4, lens: straight}
  const sphere = render(lensDisc), size = extent(sphere)
  const tidalDisc = {...lensDisc, tide: {direction: [1, 0, 0] as Vec3, elongation: .3}}
  const tidal = render(tidalDisc), figure = extent(tidal)
  // Centred on the optical axis at d = 4 radii, focal f = 300 px: the sphere spans 2f/√(d² − 1), the figure with its
  // long axis across 2f/√(d² − c²) across and 2fc/√(d² − c²) up (c the short semiaxis over the long one).
  const f = 300, d = 4, c = ratios[2]
  expect(Math.abs(size.width - 2 * f / Math.sqrt(d * d - 1))).toBeLessThanOrEqual(2)
  expect(Math.abs(figure.width - 2 * f / Math.sqrt(d * d - c * c))).toBeLessThanOrEqual(2)
  expect(Math.abs(figure.height - 2 * f * c / Math.sqrt(d * d - c * c))).toBeLessThanOrEqual(2)
  for (const [disc, pixels] of [[tidalDisc, tidal], [{...tidalDisc, lens: turned, tide: {direction: [.4, .7, .2] as Vec3, elongation: .3}}, undefined]] as const) {
    const px = pixels ?? render(disc)
    let checked = 0
    for (let j = 0; j < raster.height; j++) for (let i = 0; i < raster.width; i++) {
      const alpha = px[4 * (i + raster.width * j) + 3], hit = locateOnPlanetDisc(disc, raster.left + i + .5, raster.top + j + .5)
      if (alpha >= 250) {expect(hit).toBeDefined(); checked++}
      else if (alpha <= 5) expect(hit).toBeUndefined()
      if (!hit) continue
      // And projection takes the picked location back to the pixel.
      const p = projectOnPlanetDisc(disc, hit.lon, hit.lat)
      expect(Math.hypot(p.x - (raster.left + i + .5), p.y - (raster.top + j + .5))).toBeLessThan(1e-3)
      expect(p.depth).toBeGreaterThan(-1e-6)
    }
    expect(checked).toBeGreaterThan(2000)
  }
})

test('invalid figures: axis and direction together draw and pick a sphere; tidalFrame refuses a view direction', () => {
  clearPlanetCanvasCaches()
  const both = {axis: [1, 0, 0], direction: [1, 0, 0], elongation: .3} as unknown as ViewTidalFigure
  const disc = {...base, tide: both}
  expect(() => bodyTidalFigure(disc)).toThrow(RangeError)
  expect(tidalMatricesOnPlanetDisc(disc)).toBeUndefined()
  expect(render(disc)).toEqual(render(base))
  expect(locateOnPlanetDisc(disc, 100, 100 - 75)).toEqual(locateOnPlanetDisc(base, 100, 100 - 75))
  expect(() => tidalFrame({direction: [1, 0, 0]} as unknown as TidalFigure)).toThrow(RangeError)
  expect(tidalMatricesOnPlanetDisc({...base, tide: {direction: [0, 0, 0], elongation: .3}})).toBeUndefined()
  expect(tidalMatricesOnPlanetDisc({...base, tide: {direction: [NaN, 0, 1], elongation: .3}})).toBeUndefined()
})

test('the gpu entry exports the view-tide helpers', () => {
  expect(gpu.isViewTide).toBe(isViewTide)
})
