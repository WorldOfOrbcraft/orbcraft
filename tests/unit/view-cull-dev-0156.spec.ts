import {testContext} from './canvas-fixture'
import {afterEach, describe, expect, test} from 'bun:test'
import {geoAzimuthalEquidistant, geoClipCircle, geoDistance, geoEqualEarth, geoEquirectangular, geoMercator, geoOrthographic, geoPath} from 'd3-geo'
import {geoAitoff, geoGilbert, geoGinzburg6, geoGinzburg9, geoHammerRetroazimuthal, geoVanDerGrinten4} from 'd3-geo-projection'
import {sphereView} from '../../src/overlays/caps.ts'
import {cullingState, culledWarnings} from '../../src/overlays/culling.ts'
import {viewGeometry} from '../../src/overlays/viewGeometry.ts'
import {drawRegions} from '../../src/overlays/regions.ts'
import {planeFrameProjection} from '../../src/overlays/regionDraw.ts'
import {createProjection} from '../../src/core/projection.ts'
import {orthographicFrame, projectionFrames as registeredFrames, registerProjectionFrame} from '../../src/core/frames.ts'
const projectionFrames = registeredFrames as import('../../src/core/frames').ProjectionFrame[]
import {drawn, same} from './frame-corpus.ts'

// 0.15.6 (docs/cull-dev-0156.md): how a view is culled can be asked (`cullingState`) and a development build says once
// when it is not (#48); a map whose frame fits asks d3 no points of its clip circle, which a host counting its stream
// took for ring points (#49); the rectangle's cap of a map without a frame holds where the formula or its inverse
// misses the middle of the map (#46: Ginzburg VI and IX, Van der Grinten IV); and a plane frame draws and bounds the
// Sphere (#56).

const none = () => {}
const sink = () => ({point: none, lineStart: none, lineEnd: none, polygonStart: none, polygonEnd: none, sphere: none})
/** Wraps `projection.stream` to count the points given to it; `perSink` keeps one wrapped stream per sink, as d3 does. */
function counted(projection: import('d3-geo').GeoProjection, perSink: boolean) {
  const original = projection.stream, tally = {n: 0}, made = new WeakMap()
  projection.stream = out => {
    if (perSink && made.has(out)) return made.get(out)
    const inner = original.call(projection, out)
    const wrapped = {point(x: number, y: number, z?: number) {tally.n++; inner.point(x, y, z)}, lineStart: () => inner.lineStart(), lineEnd: () => inner.lineEnd(), polygonStart: () => inner.polygonStart(), polygonEnd: () => inner.polygonEnd(), sphere: () => inner.sphere!()}
    made.set(out, wrapped)
    return wrapped
  }
  return tally
}
const at = (projection: import('d3-geo').GeoProjection, angle?: number) => {
  projection.rotate([-40, -30, 10]).scale(250).translate([400, 300]).clipExtent([[0, 0], [800, 600]]).precision(0.7)
  return angle === undefined ? projection : projection.clipAngle(angle)
}
// A globe nearer than the canvas: its clip rectangle shows a cap, and the line of `agrees` lies far off it.
const globe = () => createProjection('orthographic', {longitude: 20, latitude: 30, zoom: 5}, {width: 1280, height: 860})
const aitoff = () => geoAitoff().rotate([-40, -30, 10]).scale(1500).translate([400, 300]).clipExtent([[0, 0], [800, 600]]).precision(0.7)
if (!globalThis.Path2D) Object.assign(globalThis, {Path2D: class {moveTo() {} lineTo() {} closePath() {} arc() {} rect() {}}})

describe('cullingState (#48)', () => {
  test('tells a registered formula, caps, a plane, and off with the reason', () => {
    expect(cullingState(globe())).toEqual({mode: 'frame', reason: null})
    expect(cullingState(aitoff())).toEqual({mode: 'caps', reason: null})
    expect(cullingState(at(geoGilbert(), 60))).toEqual({mode: 'off', reason: 'own-stream'})
    expect(cullingState(at(geoHammerRetroazimuthal(), 60))).toEqual({mode: 'off', reason: 'circle'})
    expect(cullingState(at(geoOrthographic()).preclip(geoClipCircle(60 * Math.PI / 180)))).toEqual({mode: 'off', reason: 'clip'})
    expect(cullingState(geoMercator())).toEqual({mode: 'off', reason: 'unjudged'})
    expect(cullingState(geoOrthographic().rotate([NaN, 0]))).toEqual({mode: 'off', reason: 'rotation'})
    expect(Reflect.apply(cullingState, undefined, ['no'])).toEqual({mode: 'off' as const, reason: 'not-a-projection'})
    const plane = planeFrameProjection({extent: [0, 0, 100, 50] as [number, number, number, number]}, [400, 200])
    expect(cullingState(plane)).toEqual({mode: 'off', reason: 'unjudged'})
    expect(cullingState(plane, {view: [0, 0, 400, 200]})).toEqual({mode: 'plane', reason: null})
    expect(cullingState(plane.clipExtent([[0, 0], [400, 200]]))).toEqual({mode: 'plane', reason: null})
  })
  test('a stream wrapped anew for every call turns the culling off; one kept per sink does not', () => {
    const fresh = globe()
    counted(fresh, false)
    expect(cullingState(fresh)).toEqual({mode: 'off', reason: 'own-stream'})
    expect(sphereView(fresh)).toBeNull()
    const kept = globe()
    counted(kept, true)
    expect(cullingState(kept)).toEqual({mode: 'frame', reason: null})
    // The view of the wrapped projection is that of the projection itself.
    const plain = sphereView(globe()), wrapped = sphereView(kept)
    expect([...wrapped!.marks]).toEqual([...plain!.marks])
    expect([...wrapped!.shown!]).toEqual([...plain!.shown!])
  })
  test('agrees with what viewGeometry leaves out', () => {
    const line = {type: 'LineString' as const, coordinates: [[-170, -60], [-160, -62], [-150, -61]]}
    for (const [projection, mode] of [[globe(), 'frame'], [aitoff(), 'caps'], [at(geoGilbert(), 60), 'off']] as const) {
      expect(cullingState(projection).mode).toBe(mode)
      // The line lies on the far side of each of these views; only a culled view leaves it out.
      expect(viewGeometry(projection)(line) === line).toBe(mode === 'off')
    }
  })
})

describe('a development build warns once per reason (#48)', () => {
  const warnings: string[] = []
  const original = console.warn
  afterEach(() => {console.warn = original; warnings.length = 0})
  test('viewGeometry and drawRegions warn when a view of a sphere is not culled, once per reason', () => {
    culledWarnings.clear()
    console.warn = message => warnings.push(String(message))
    const fresh = globe()
    counted(fresh, false)
    viewGeometry(fresh)
    viewGeometry(fresh)
    expect(warnings.length).toBe(1)
    expect(warnings[0]).toContain('(own-stream)')
    expect(warnings[0]).toContain('WeakMap')
    const layer = {id: 'a', title: {en: 'a'}, claims: [], regions: [{id: 'a', name: {en: 'a'}, geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [10, 0], [10, 10], [0, 0]]]}}]}
    const ctx = {canvas: {width: 800, height: 600}, getTransform: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}), save: none, restore: none, beginPath: none, fill: none, stroke: none, moveTo: none, lineTo: none, closePath: none, setLineDash: none, fillText: none, measureText: () => ({width: 1})}
    drawRegions(testContext(ctx), at(geoHammerRetroazimuthal(), 60), layer, {})
    expect(warnings.length).toBe(2)
    expect(warnings[1]).toContain('(circle)')
    // A culled view, or a plane, says nothing.
    viewGeometry(globe())
    viewGeometry(planeFrameProjection({extent: [0, 0, 1, 1] as [number, number, number, number]}, [10, 10]))
    expect(warnings.length).toBe(2)
  })
})

// 0.15.8 (docs/view-labels-0158.md, #68): a world map without a clip rectangle is culled by the canvas a region draw is
// made on. `cullingState` tells it when given that canvas, and a development build does not warn of it.
describe('cullingState with a canvas (#68)', () => {
  // Equal Earth zoomed four times about the middle of an 800 × 600 canvas, without a clip rectangle.
  const zoomed = () => geoEqualEarth().scale(600).translate([400, 300]).precision(0.7)
  const warnings: string[] = []
  const original = console.warn
  afterEach(() => {console.warn = original; warnings.length = 0})
  test('a map of a sphere that tells nothing by itself is judged by the canvas', () => {
    expect(cullingState(zoomed())).toEqual({mode: 'off', reason: 'unjudged'})
    expect(cullingState(zoomed(), {canvas: [0, 0, 800, 600]})).toEqual({mode: 'canvas', reason: null})
    // The canvas is not read where the projection tells by itself, or cannot be given a rectangle.
    expect(cullingState(zoomed().clipExtent([[0, 0], [800, 600]]), {canvas: [0, 0, 800, 600]}).mode).not.toBe('canvas')
    expect(cullingState(globe(), {canvas: [0, 0, 1280, 860]})).toEqual({mode: 'frame', reason: null})
    expect(cullingState(at(geoGilbert(), 60), {canvas: [0, 0, 800, 600]})).toEqual({mode: 'off', reason: 'own-stream'})
    expect(cullingState(zoomed(), {canvas: [0, 0, 0, 600]})).toEqual({mode: 'off', reason: 'unjudged'})
    // Asking leaves the projection as it was.
    const projection = zoomed()
    cullingState(projection, {canvas: [0, 0, 800, 600]})
    expect(projection.clipExtent()).toBeNull()
  })
  test('drawRegions on such a map does not warn; with unculled it does, and cullingState agrees', () => {
    culledWarnings.clear()
    console.warn = message => warnings.push(String(message))
    const layer = {id: 'a', title: {en: 'a'}, claims: [], regions: [{id: 'a', name: {en: 'a'}, geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [10, 0], [10, 10], [0, 0]]]}}]}
    const ctx = {canvas: {width: 800, height: 600}, getTransform: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}), save: none, restore: none, beginPath: none, fill: none, stroke: none, moveTo: none, lineTo: none, closePath: none, setLineDash: none, fillText: none, measureText: () => ({width: 1})}
    drawRegions(testContext(ctx), zoomed(), layer, {})
    expect(cullingState(zoomed(), {canvas: [0, 0, 800, 600]}).mode).toBe('canvas')
    expect(warnings).toEqual([])
    drawRegions(testContext(ctx), zoomed(), {...layer}, {unculled: true})
    expect(warnings.length).toBe(1)
    expect(warnings[0]).toContain('(unjudged)')
    expect(warnings[0]).toContain('{canvas}')
    expect(cullingState(zoomed())).toEqual({mode: 'off', reason: 'unjudged'})
  })
})

describe('a map whose frame fits is not asked points of its clip circle (#49)', () => {
  test('a host counting what its stream is given counts nothing for the view of a framed globe', () => {
    const projection = globe(), tally = counted(projection, true)
    const view = sphereView(projection)
    expect(view?.frame).toBeTruthy()
    expect(tally.n).toBe(0)
  })
  test('without the frame, the circle is still asked of d3, and Hammer retroazimuthal still gets no view', () => {
    // createProjection registers the frame of the map it makes: it is taken out after.
    const projection = globe(), tally = counted(projection, true)
    const out = projectionFrames.includes(orthographicFrame)
    if (out) projectionFrames.splice(projectionFrames.indexOf(orthographicFrame), 1)
    try {
      const view = sphereView(projection)
      expect(view).not.toBeNull()
      expect(view!.frame).toBeNull()
      expect(tally.n).toBeGreaterThan(30)
    } finally {if (out) registerProjectionFrame(orthographicFrame)}
    expect(sphereView(at(geoHammerRetroazimuthal(), 60))).toBeNull()
  })
})

const generator = (seed: number) => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}
const wrap = (lon: number) => ((lon + 180) % 360 + 360) % 360 - 180
/** Rings and lines round random places: how many d3 draws otherwise from what viewGeometry leaves. */
function compare(projection: import('d3-geo').GeoProjection, random: () => number, count: number) {
  const view = viewGeometry(projection)
  let wrong = 0
  for (let k = 0; k < count; k++) {
    const lon = random() * 360 - 180, lat = random() * 170 - 85, r = 10 ** (random() * 2.3 - 1), n = 4 + Math.floor(random() * 120), points = []
    for (let i = 0; i < n; i++) {const a = i / n * 2 * Math.PI; points.push([wrap(lon + r * Math.cos(a) / Math.max(0.2, Math.cos(lat * Math.PI / 180))), Math.max(-90, Math.min(90, lat + r * Math.sin(a)))])}
    const geometry = k % 2 ? {type: 'LineString' as const, coordinates: points} : {type: 'Polygon' as const, coordinates: [[...points, points[0]]]}
    let whole
    try {whole = drawn(projection, geometry)} catch {continue}
    if (!same(whole, drawn(projection, view(geometry)))) wrong++
  }
  return wrong
}
/** The views the scan of 0.15.5 found drawn wrong, and where each rule of the fix alone was needed. */
type Pair = [number, number]
type Case = [() => import('d3-geo').GeoProjection, [number, number, number], number, number, Pair, [Pair, Pair], number, Pair]
const VIEWS: Case[] = [
  // Ginzburg IX's inverse misses the middle of the map: the point opposite the cap is shown, inside the clip circle.
  [geoGinzburg9, [-133.09053498320282, 83.96056828089058, 203.0341585725546], 75.28605291736312, 226.34806158651259, [505.5, 164], [[0, 0], [1011, 328]], 0.7, [143.1996398635423, -51.94098317762837]],
  [geoGinzburg9, [-37.121909810230136, -24.325296920724217, 163.14740574918687], 173.05086801061407, 261.91147782260373, [439, 222.5], [[0, 0], [878, 445]], 0.7, [6.149173654660331, 61.545685913879424]],
  // Van der Grinten IV's formula misses the middle of the map: the points round the opposite one are shown.
  [geoVanDerGrinten4, [70.41400308720767, -71.2610897468403, 92.20542934723198], 0, 241.57226142588266, [502, 172.5], [[0, 0], [1004, 345]], 2, [-39.90360423167601, 50.15189565019682]],
]
const made = ([make, rotate, angle, scale, translate, extent, precision]: Case) => {
  const projection = make().rotate(rotate).scale(scale).translate(translate).clipExtent(extent).precision(precision)
  return angle ? projection.clipAngle(angle) : projection
}

describe('the rectangle of a map without a frame (#46)', () => {
  const unframed = (run: () => void) => {
    const saved = (projectionFrames as Array<(typeof projectionFrames)[number]>).splice(0)
    try {return run()} finally {registerProjectionFrame(...saved)}
  }
  test.each(VIEWS.map((view, i): [number, Case] => [i, view]))('view %d of the scan: d3 draws the same of a line round the place it left out', (_, view) => {
    unframed(() => {
      const projection = made(view), [lon, lat] = view[7], points = []
      for (let i = 0; i < 40; i++) {const a = i / 40 * 2 * Math.PI; points.push([lon + 0.1 * Math.cos(a), lat + 0.1 * Math.sin(a)])}
      const line = {type: 'LineString' as const, coordinates: points}, whole = drawn(projection, line)
      expect(whole.length).toBeGreaterThan(0)
      expect(same(whole, drawn(projection, viewGeometry(projection)(line)))).toBe(true)
    })
  })
  test('a point d3 draws inside the clip circle is shown though the inverse misses it and the points round it', () => {
    unframed(() => {
      // Azimuthal equidistant, the rectangle's border beyond a quarter turn all round, so that the cap's centre lies
      // opposite the middle of the map; and an inverse that misses within 5° of the middle, as Ginzburg IX's does at it.
      const inner = geoAzimuthalEquidistant().rotate([-20, -10]).scale(95).translate([400, 300]).clipAngle(176).clipExtent([[200, 100], [600, 500]]).precision(0.7)
      const projection = ((point: [number, number]) => inner(point)) as import('d3-geo').GeoProjection
      for (const name of ['rotate', 'clipAngle', 'clipExtent', 'postclip', 'scale', 'precision', 'translate', 'stream', 'center']) Reflect.set(projection, name, (...args: unknown[]) => {const out = Reflect.apply(Reflect.get(inner, name), inner, args); return out === inner ? projection : out})
      projection.invert = (pixel: [number, number]) => {const point = inner.invert!(pixel); return point && geoDistance(point, [20, 10]) < 5 * Math.PI / 180 ? [point[0] + 40, point[1]] : point}
      // The wrapper passes d3's postclip on, without which a map without a frame gets no view (0.15.9, #46).
      expect(cullingState(projection).mode).toBe('caps')
      const line = {type: 'LineString' as const, coordinates: Array.from({length: 20}, (_, i) => [18 + i * 0.2, 10])}
      expect(same(drawn(projection, line), drawn(projection, viewGeometry(projection)(line)))).toBe(true)
    })
  })
  test('Ginzburg VI and IX and Van der Grinten IV, 120 random views each, with and without clip circles: d3 draws the same', () => {
    unframed(() => {
      for (const make of [geoGinzburg6, geoGinzburg9, geoVanDerGrinten4]) {
        const random = generator(make.name.length * 7919)
        let wrong = 0
        for (let v = 0; v < 120; v++) {
          const w = 300 + Math.floor(random() * 900), h = 300 + Math.floor(random() * 700)
          const projection = make().rotate([random() * 360 - 180, random() * 180 - 90, random() < 0.4 ? random() * 360 : 0]).translate([w / 2, h / 2]).scale(Math.min(w, h) * 2 ** (random() * 5 - 1))
          if (random() < 0.5) projection.clipAngle(10 + random() * 165)
          projection.clipExtent([[0, 0], [w, h]]).precision([0, 0.7, 2][Math.floor(random() * 3)])
          wrong += compare(projection, random, 12)
        }
        expect(`${make.name} ${wrong}`).toBe(`${make.name} 0`)
      }
    })
  })
})

describe('a plane frame and the Sphere (#56)', () => {
  test('geoPath draws, measures and bounds the Sphere as the outline of the frame', () => {
    const projection = planeFrameProjection({extent: [-180, -90, 180, 90] as [number, number, number, number]}, [800, 400], 10), path = geoPath(projection)
    expect(path.bounds({type: 'Sphere'})).toEqual([[20, 10], [780, 390]])
    expect(path.area({type: 'Sphere'})).toBe(760 * 380)
    expect(path({type: 'Sphere'})).toBe('M20,390L780,390L780,10L20,10Z')
    // As the projection is moved, so is the outline; d3 keeps one stream per sink, so the view is still judged.
    projection.translate([0, 0])
    expect(path.bounds({type: 'Sphere'})).toEqual([[-380, -190], [380, 190]])
    const out = sink()
    expect(projection.stream(out)).toBe(projection.stream(out))
    // A plane frame with no extent is the unit square.
    expect(geoPath(planeFrameProjection({}, [100, 100])).bounds({type: 'Sphere'})).toEqual([[0, 0], [100, 100]])
    // fitExtent of the Sphere works on it too.
    expect(geoPath(planeFrameProjection({extent: [0, 0, 2, 1] as [number, number, number, number]}, [10, 10]).fitExtent([[0, 0], [40, 20]], {type: 'Sphere'})).bounds({type: 'Sphere'})).toEqual([[0, 0], [40, 20]])
  })
  test('a spherical projection draws the Sphere as before', () => {
    const projection = geoEquirectangular().scale(100).translate([300, 150])
    expect(geoPath(projection).bounds({type: 'Sphere'})).toEqual([[300 - 100 * Math.PI, 150 - 50 * Math.PI], [300 + 100 * Math.PI, 150 + 50 * Math.PI]])
  })
})
