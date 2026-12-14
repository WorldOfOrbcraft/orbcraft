import {afterEach, describe, expect, test} from 'bun:test'
import {geoConicConformal, geoConicEqualArea, geoOrthographic, geoTransverseMercator} from 'd3-geo'
import {geoBerghaus, geoGilbert, geoHammerRetroazimuthal, geoPolyhedralWaterman} from 'd3-geo-projection'
import {sphereView} from '../../src/overlays/caps.ts'
import {viewGeometry} from '../../src/overlays/viewGeometry.ts'
import {viewRuns} from '../../src/overlays/viewRuns.ts'
import {LINES_WHOLE_FIRST, shownShare} from '../../src/overlays/viewShare.ts'
import {projectionFrames as registeredFrames, registerProjectionFrame} from '../../src/core/frames.ts'
const projectionFrames = registeredFrames as import('../../src/core/frames').ProjectionFrame[]
import {conicConformalFrame, conicEqualAreaFrame} from '../../src/core/framesConic.ts'
import {transverseMercatorFrame} from '../../src/core/framesTransverse.ts'
import {drawn, runPolarCorpus, same} from './frame-corpus.ts'

// 0.15.5 (docs/frames-core-0155.md): maps that turn or clip otherwise than `rotate()` and `clipAngle()` say are culled
// on the turn d3 applies (transverse Mercator, with no frame registered) or not at all (d3-geo-projection's Gilbert,
// Hammer retroazimuthal, polyhedral and interrupted maps); and the conic maps and transverse Mercator, whose frames the
// definitions now carry, give a line seen the first time to d3 whole from the share their frame says.

/** Runs `run` with the frames given taken out of the registry, and puts them back. */
function without<T>(frames: import('../../src/core/frames').ProjectionFrame[], run: () => T) {
  const out = frames.filter((frame: import('../../src/core/frames').ProjectionFrame) => projectionFrames.includes(frame))
  for (const frame of out) projectionFrames.splice(projectionFrames.indexOf(frame), 1)
  try {return run()} finally {registerProjectionFrame(...out)}
}
/** Runs `run` with the frames given registered, and takes those it added out again. */
function withFrames<T>(frames: import('../../src/core/frames').ProjectionFrame[], run: () => T) {
  const added = frames.filter((frame: import('../../src/core/frames').ProjectionFrame) => !projectionFrames.includes(frame))
  registerProjectionFrame(...added)
  try {return run()} finally {for (const frame of added) projectionFrames.splice(projectionFrames.indexOf(frame), 1)}
}
const generator = (seed: number) => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}
/** Rings and lines round random places, some across the clip circle: what d3 draws of each, and of what viewGeometry leaves. */
function compare(projection: import('d3-geo').GeoProjection, seed: number, count = 24) {
  const random = generator(seed), view = viewGeometry(projection)
  let wrong = 0, kept = 0
  for (let k = 0; k < count; k++) {
    const lon = random() * 360 - 180, lat = random() * 170 - 85, r = 10 ** (random() * 2.3 - 1), n = 4 + Math.floor(random() * 120), points = []
    for (let i = 0; i < n; i++) {
      const a = i / n * 2 * Math.PI
      points.push([((lon + r * Math.cos(a) / Math.max(0.2, Math.cos(lat * Math.PI / 180))) % 360 + 540) % 360 - 180, Math.max(-90, Math.min(90, lat + r * Math.sin(a)))])
    }
    const geometry = k % 2 ? {type: 'LineString' as const, coordinates: points} : {type: 'Polygon' as const, coordinates: [[...points, points[0]]]}
    let whole
    try {whole = drawn(projection, geometry)} catch {continue}
    for (let twice = 0; twice < 2; twice++) {
      const viewed = view(geometry)
      if (viewed === geometry) kept++
      if (!same(whole, drawn(projection, viewed))) wrong++
    }
  }
  return {wrong, kept}
}

describe('transverse Mercator with no frame registered', () => {
  test('is culled on the turn d3 applies, a quarter turn more than rotate() says: the marks are those of its frame', () => {
    for (const [rotate, angle] of [[[30, -40, 0], 70], [[-120, 10, 35], 150], [[5, 80, 200], 0]] as const) {
      const make = () => {
        const projection = geoTransverseMercator().rotate([...rotate]).scale(300).translate([400, 300]).clipExtent([[0, 0], [800, 600]]).precision(0.7)
        return angle ? projection.clipAngle(angle) : projection
      }
      const framed = withFrames([transverseMercatorFrame], () => sphereView(make())), bare = without([transverseMercatorFrame], () => sphereView(make()))
      expect(framed!.frame?.reading).toBeTruthy()
      expect(bare!.frame).toBeNull()
      expect([...bare!.marks]).toEqual([...framed!.marks])
      expect(bare!.turn && [...bare!.turn]).toEqual(framed!.turn && [...framed!.turn])
    }
  })
  test('under clip circles, rings round the poles of the turned sphere and on its meridians: d3 draws the same', () => {
    // FRAMELESS keeps the corpus from registering the frame of transverse Mercator (`withReading`).
    const before = process.env.FRAMELESS
    process.env.FRAMELESS = '1'
    try {
      without([transverseMercatorFrame], () => {
        let wrong = 0, views = 0
        for (let seed = 1; seed <= 4; seed++) {
          const stats = runPolarCorpus({views: 60, seed, sharpness: 0.3, meridians: 0.3, cylinders: ['geoTransverseMercator'], cylinderShare: 1})
          wrong += stats.wrong; views += stats.views
        }
        expect(views).toBe(240)
        expect(wrong).toBe(0)
      })
    } finally {
      if (before === undefined) delete process.env.FRAMELESS; else process.env.FRAMELESS = before
    }
  })
})

describe('maps that clip otherwise than they say are not culled', () => {
  const at = (projection: import('d3-geo').GeoProjection, angle?: number) => {
    projection.rotate([-40, -30, 10]).scale(250).translate([400, 300]).clipExtent([[0, 0], [800, 600]]).precision(0.7)
    return angle === undefined ? projection : projection.clipAngle(angle)
  }
  test('Hammer retroazimuthal under a clip circle turns the sphere otherwise than rotate() says: no view where the rectangle shows it, and d3 draws the same', () => {
    for (const angle of [20, 40, 60, 75, 90, 100, 120, 150]) {
      const projection = at(geoHammerRetroazimuthal(), angle)
      // Under the wide circles the rectangle shows nothing that tells the circles apart.
      if (angle <= 100) expect(sphereView(projection)).toBeNull()
      expect(compare(projection, angle).wrong).toBe(0)
    }
  })
  test('a projection that draws a point elsewhere than it projects it is not culled', () => {
    // An orthographic map whose own call is turned 30° from what its stream draws, as Gilbert's turned map is.
    const inner = at(geoOrthographic(), 80), shifted = (point: [number,number]) => inner([point[0] + 30, point[1]])
    for (const name of ['rotate', 'clipAngle', 'clipExtent', 'postclip', 'scale', 'precision', 'translate', 'stream']) Reflect.set(shifted, name, (...args: unknown[]) => Reflect.apply(Reflect.get(inner, name), inner, args))
    shifted.invert = (pixel: [number, number]) => {const point = inner.invert!(pixel); return point && [point[0] - 30, point[1]]}
    expect(sphereView(inner)).not.toBeNull()
    expect(sphereView(shifted as import('d3-geo').GeoProjection)).toBeNull()
  })
  test('projections that make a stream of their own each time (Gilbert, polyhedral, interrupted) are not culled, and d3 draws the same', () => {
    for (const make of [() => at(geoGilbert(), 60), () => at(geoGilbert()), () => at(geoPolyhedralWaterman()), () => at(geoBerghaus())]) {
      const projection = make()
      expect(projection.stream(drawnSink)).not.toBe(projection.stream(drawnSink))
      expect(sphereView(projection)).toBeNull()
      expect(compare(projection, 7)).toEqual({wrong: 0, kept: expect.any(Number)})
    }
    // d3's own maps give the stream they made for a sink again.
    const plain = at(geoConicConformal())
    expect(plain.stream(drawnSink)).toBe(plain.stream(drawnSink))
  })
})
const none = () => {}
const drawnSink = {point: none, lineStart: none, lineEnd: none, polygonStart: none, polygonEnd: none, sphere: none}

describe('the first sight of a line on a map whose frame reads its own bounds', () => {
  let callbacks: IdleRequestCallback[] = []
  afterEach(() => {Reflect.deleteProperty(globalThis, 'requestIdleCallback'); viewRuns.idle = true; callbacks = []})
  const coast = (seed: number) => {
    const random = generator(seed), lines = []
    for (let n = 0; n < 200; n++) {
      let x = random() * 360 - 180, y = random() * 160 - 80
      const line = []
      for (let i = 2 + Math.floor(random() * 30); i > 0; i--) {line.push([((x + 540) % 360) - 180, y]); x += (random() - 0.5) * 0.4; y = Math.max(-85, Math.min(85, y + (random() - 0.5) * 0.4))}
      lines.push(line)
    }
    return {type: 'MultiLineString' as const, coordinates: lines}
  }
  // A phone at a zoom that shows 0.1 to 0.3 of the sphere: below LINES_WHOLE_FIRST.
  const phone = (projection: import('d3-geo').GeoProjection, zoom: number, centre: number[]) => {
    projection.scale(390 / 6.3 * zoom).translate([0, 0]).precision(0)
    const [x, y] = projection(centre as [number, number])!
    return projection.translate([195 - x, 422 - y]).clipExtent([[0, 0], [390, 844]])
  }
  test('a cone gives a line it has not prepared to d3 whole at any share, transverse Mercator from a fifth of the sphere, and the view after the preparation judges it', () => {
    globalThis.requestIdleCallback = callback => callbacks.push(callback)
    withFrames([conicConformalFrame, conicEqualAreaFrame, transverseMercatorFrame], () => {
      const cases: [import('d3-geo').GeoProjection, boolean][] = [
        [phone(geoConicConformal().parallels([30, 60]).rotate([-10, 0]), 7, [10, 48]), true],
        [phone(geoConicEqualArea().parallels([20, 50]).rotate([-110, 0]), 12, [110, 35]), true],
        [phone(geoTransverseMercator().rotate([-10, -48]), 4.5, [10, 48]), true],
        [phone(geoTransverseMercator().rotate([-10, -48]), 7, [10, 48]), false],
      ]
      for (const [projection, whole] of cases) {
        const share = shownShare(sphereView(projection)!)
        expect(share).toBeLessThan(LINES_WHOLE_FIRST)
        const lines = coast(Math.round(share * 1000)), first = viewGeometry(projection)(lines)
        expect([share, first === lines]).toEqual([share, whole])
        expect(same(drawn(projection, lines), drawn(projection, first))).toBe(true)
        for (let rounds = 0; callbacks.length && rounds < 1000; rounds++) callbacks.shift()!({timeRemaining: () => 50, didTimeout: false})
        const after = viewGeometry(projection)(lines)
        expect(after).not.toBe(lines)
        expect(same(drawn(projection, lines), drawn(projection, after))).toBe(true)
      }
    })
  })
})
