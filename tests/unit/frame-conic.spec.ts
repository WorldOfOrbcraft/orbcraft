import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {geoConicConformal, geoConicConformalRaw, geoConicEqualArea, geoConicEqualAreaRaw, geoConicEquidistant, geoConicEquidistantRaw, geoMercator, geoProjection, geoRotation, geoTransverseMercator, geoTransverseMercatorRaw} from 'd3-geo'
import {beyondFrame, sphereView} from '../../src/overlays/caps.ts'
import {shownShare} from '../../src/overlays/viewShare.ts'
import {conicConformalFrame, conicEqualAreaFrame, conicEquidistantFrame, cones} from '../../src/core/framesConic.ts'
import {transverseMercatorFrame} from '../../src/core/framesTransverse.ts'
import {CONIC, READING, TRANSVERSE, runCorpus, runPolarCorpus} from './frame-corpus.ts'
import {projectionFrames as registeredFrames, registerProjectionFrame} from '../../src/core/frames.ts'
const projectionFrames = registeredFrames as import('../../src/core/frames').ProjectionFrame[]

// The frames that read their own bounds (`FrameReading`): the three conic maps of d3-geo, with any standard parallels,
// and transverse Mercator, whose sphere d3 turns a quarter turn more than `rotate()` reports (docs/frames-more-0155.md).
// They are registered while this file runs, and taken out after it: other tests take these maps for unknown ones.
beforeAll(() => registerProjectionFrame(...Object.values(READING)))
afterAll(() => {for (const frame of Object.values(READING)) projectionFrames.splice(projectionFrames.indexOf(frame), 1)})
const RAD = Math.PI / 180
const generator = (seed: number) => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}
const framed = (projection: import('d3-geo').GeoProjection, width = 800, height = 500) => projection.translate([width / 2, height / 2]).clipExtent([[0, 0], [width, height]])
const capAt = (lon: number, lat: number, r: number) => {
  const c = Math.cos(lat * RAD)
  return Float64Array.of(c * Math.cos(lon * RAD), c * Math.sin(lon * RAD), Math.sin(lat * RAD), r, Math.cos(r), Math.sin(r))
}
const KINDS = [
  ['conformal', conicConformalFrame, geoConicConformalRaw, geoConicConformal, cones.conformal],
  ['equal-area', conicEqualAreaFrame, geoConicEqualAreaRaw, geoConicEqualArea, cones.equalArea],
  ['equidistant', conicEquidistantFrame, geoConicEquidistantRaw, geoConicEquidistant, cones.equidistant],
] as const
const PARALLELS: [number, number][] = [[30, 30], [0, 60], [20, 50], [-10, 70], [-60, -20], [-35, -35], [45, 89], [-80, 10], [5, 6]]
const identity = Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1)
const tany = (y: number) => Math.tan((Math.PI / 2 + y) / 2)
/** ρ0, the apex of each kind of cone above the origin of the formula, as d3 makes it of the parallels in radians. */
function rho0Of(kind: string, y0: number, y1: number) {
  const n = nOf(kind, y0, y1)
  if (kind === 'conformal') return Math.cos(y0) * Math.pow(tany(y0), n) / n
  if (kind === 'equal-area') return Math.sqrt(1 + Math.sin(y0) * (2 * n - Math.sin(y0))) / n
  return Math.cos(y0) / n + y0
}
/** n of each kind of cone, as d3 makes it of the parallels in radians. */
function nOf(kind: string, y0: number, y1: number) {
  if (kind === 'conformal') return y0 === y1 ? Math.sin(y0) : Math.log(Math.cos(y0) / Math.cos(y1)) / Math.log(tany(y1) / tany(y0))
  if (kind === 'equal-area') return (Math.sin(y0) + Math.sin(y1)) / 2
  return y0 === y1 ? Math.sin(y0) : (Math.cos(y0) - Math.cos(y1)) / (y1 - y0)
}

/** The box of a cap that keeps clear of the poles and the cut, as beyondFrame takes it: [west, east, least, most]. */
function boxOf(cap: Float64Array<ArrayBuffer>) {
  const [x, y, z, , cos, sin] = cap
  const sz = Math.sqrt(Math.max(0, 1 - z * z)), least = -z >= cos ? -1 : z * cos - sz * sin, most = z >= cos ? 1 : z * cos + sz * sin
  const lon = Math.atan2(y, x), half = Math.asin(Math.min(1, sin / sz)) + 1e-9
  return [lon - half, lon + half, least, most]
}

describe('conic maps and transverse Mercator are known by their formula', () => {
  test('the formulas are d3-geo\'s to the bit, for any parallels; the culling\'s is the same moved to put the middle at 0', () => {
    for (const [, frame, d3Raw, , cone] of KINDS) {
      for (const [a, b] of PARALLELS) {
        const mine = cone(a * RAD, b * RAD)?.raw, theirs = d3Raw(a * RAD, b * RAD), read = frame.read!({parallels: () => [a, b]} as import('d3-geo').GeoConicProjection)!
        expect(!!read).toBe(!!mine)
        if (!mine) {
          // d3 makes another map of these parallels: only where n is below its epsilon.
          expect(theirs(1, 0.5)).not.toEqual(d3Raw(30 * RAD, 50 * RAD)(1, 0.5))
          continue
        }
        let differ = 0
        for (let j = 0; j < 20000; j++) {
          const lambda = (j * 0.61803398875 % 1 * 2 - 1) * Math.PI, phi = (j * 0.7548776662 % 1 * 2 - 1) * Math.PI / 2
          const [p, q] = mine(lambda, phi), [r, s] = theirs(lambda, phi), [u, v] = read.raw(lambda, phi)
          if (!Object.is(p, r) || !Object.is(q, s)) differ++
          // The culling's: x to the bit, y less d3's at the middle of the turned sphere, to its last digits.
          if (!Object.is(u, r) || !(Math.abs(v - (s - theirs(0, 0)[1])) <= 4e-16 * (Math.abs(s) + Math.abs(theirs(0, 0)[1])))) differ++
        }
        expect(differ).toBe(0)
        expect(frame.raw).not.toBe(read.raw)
      }
    }
    // The frame's own formula is d3's for its default parallels.
    for (const [, frame, d3Raw, make] of KINDS) {
      const [a, b] = make().parallels()
      expect(frame.raw(0.7, -0.3)).toEqual(d3Raw(a * RAD, b * RAD)(0.7, -0.3))
    }
    let differ = 0
    for (let j = 0; j < 20000; j++) {
      const lambda = (j * 0.61803398875 % 1 * 2 - 1) * Math.PI, phi = (j * 0.7548776662 % 1 * 2 - 1) * Math.PI / 2
      const [p, q] = transverseMercatorFrame.raw(lambda, phi), [r, s] = geoTransverseMercatorRaw(lambda, phi)
      if (!Object.is(p, r) || !Object.is(q, s)) differ++
    }
    expect(differ).toBe(0)
  })

  test('the formulas have the shape: ρ(φ) of one sign and falling, about a fixed apex; x of transverse Mercator rising', () => {
    for (const [kind, , , , cone] of KINDS) {
      for (const [a, b] of PARALLELS) {
        const raw = cone(a * RAD, b * RAD)?.raw
        if (!raw) continue
        const n = nOf(kind, a * RAD, b * RAD), rho0 = rho0Of(kind, a * RAD, b * RAD), rho = (phi: number) => rho0 - raw(0, phi)[1]
        let previous = Infinity, bad = 0
        const sign = Math.sign(rho(0))
        for (let i = -4000; i <= 4000; i++) {
          const phi = i / 4000 * (Math.PI / 2 - 1e-4), r = rho(phi)
          // One sign, falling with the latitude, and the point ρ round the apex at the angle nλ, for a few λ.
          if (Math.sign(r) !== sign || !(r <= previous + 1e-12 * Math.abs(r))) bad++
          previous = r
          for (const lambda of [-3, -1.2, 0.4, 2.9]) {
            const [x, y] = raw(lambda, phi)
            if (!(Math.abs(x - r * Math.sin(n * lambda)) <= 1e-12 * (Math.abs(r) + 1) && Math.abs(y - (rho0 - r * Math.cos(n * lambda))) <= 1e-12 * (Math.abs(rho0) + Math.abs(r) + 1))) bad++
          }
        }
        expect(bad).toBe(0)
      }
    }
    let bad = 0
    for (let i = -4000; i < 4000; i++) if (!(transverseMercatorFrame.raw(0, (i + 1) / 4000 * (Math.PI / 2 - 1e-4))[0] > transverseMercatorFrame.raw(0, i / 4000 * (Math.PI / 2 - 1e-4))[0])) bad++
    expect(bad).toBe(0)
  })

  test('however the sphere is turned, with any parallels; and not turned on the canvas, mirrored, or another map', () => {
    for (const [kind, frame, , make] of KINDS) {
      for (const parallels of PARALLELS) {
        const reading = frame.read!({parallels: () => parallels} as import('d3-geo').GeoConicProjection)!
        for (const rotate of [[0, 0, 0], [-100, 0, 0], [40, -30, 0], [170, 25, 60]] as ([number, number] | [number, number, number])[]) {
          const view = sphereView(framed(make().parallels(parallels).rotate(rotate).scale(900).center([0, 20])))
          if (!reading) {expect(view?.frame ?? null).toBeNull(); continue}
          expect([kind, view!.frame!.cylindrical, view!.frame!.monotone, !!view!.frame!.reading]).toEqual([kind, false, false, true])
        }
      }
      for (const other of [make().angle(1e-4), make().reflectX(true), make().reflectY(true), make().parallels([20, 50]).angle(-1e-4)]) {
        expect(sphereView(framed(other.rotate([-30, 10]).scale(900)))?.frame ?? null).toBeNull()
      }
      // A projection whose parallels are not those of its formula, and the formula without parallels to read.
      const liar = geoProjection(frame.read!({parallels: () => [20, 50]} as import('d3-geo').GeoConicProjection)!.raw)
      Object.assign(liar, {parallels: () => [20, 51]})
      expect(sphereView(framed(liar.rotate([-30, 10]).scale(900)))?.frame ?? null).toBeNull()
      expect(sphereView(framed(geoProjection(frame.raw).rotate([-30, 10]).scale(900)))?.frame ?? null).toBeNull()
    }
    // The equal-area conic of parallels symmetric about the equator is a cylindrical map, which is not registered.
    expect(sphereView(framed(geoConicEqualArea().parallels([-30, 30]).scale(900)))?.frame ?? null).toBeNull()
    for (const rotate of [[0, 0], [-100, 0], [40, -30], [170, 25, 60], [10, 80, -45]] as ([number, number] | [number, number, number])[]) {
      const view = sphereView(framed(geoTransverseMercator().rotate(rotate).scale(300)))
      expect(view!.frame!.reading!.raw).toBe(transverseMercatorFrame.raw)
    }
    for (const other of [geoTransverseMercator().angle(1e-4), geoTransverseMercator().reflectX(true), geoTransverseMercator().reflectY(true), geoMercator().angle(90), geoMercator().angle(-90)]) {
      expect(sphereView(framed(other.rotate([-30, 10]).scale(300)))?.frame ?? null).toBeNull()
    }
  })

  test('the turn of transverse Mercator is the one d3 applies: its marks are the poles of that turn', () => {
    // d3 adds 90° to the third angle it reports; the poles of the turned sphere it measures polygons against go with it.
    const view = sphereView(framed(geoTransverseMercator().rotate([-30, -40, 20]).scale(300)))
    const unit = ([lon, lat]: [number, number]) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)]
    const applied = unit(geoRotation([-30, -40, 110]).invert([0, -90])), reported = unit(geoRotation([-30, -40, 20]).invert([0, -90]))
    for (let i = 0; i < 3; i++) expect(view!.marks[i]).toBeCloseTo(applied[i], 12)
    expect(Math.hypot(...reported.map((v, i) => v - applied[i]))).toBeGreaterThan(1)
  })
})

describe('beyondFrame of a conic and the transverse Mercator frame', () => {
  test('answers as the box of the cap does, at and across the sides, with peaks of sin nλ and cos nλ inside it', () => {
    const random = generator(20261211)
    let checked = 0, peaks = 0
    const frameOf = (reading: import("../../src/core/frames").FrameReading, sides: { left: number; } | { right: number; } | { bottom: number; } | { top: number; }) => ({rows: identity, cylindrical: false, monotone: false, raw: reading.raw, reach: -1, reading, left: -1e9, right: 1e9, top: 1e9, bottom: -1e9, ...sides})
    for (const [kind, frame] of KINDS) {
      for (const [a, b] of PARALLELS) {
        const reading = frame.read!({parallels: () => [a, b]} as import('d3-geo').GeoConicProjection)!
        if (!reading) continue
        const n = nOf(kind, a * RAD, b * RAD)
        for (let trial = 0; trial < 400; trial++) {
          // Half the caps round a turned longitude where nλ is a quarter or a half turn, or 0, where the box has a peak.
          const toward = [90, -90, 0, 180, -180][trial % 5] / n
          const lon = trial % 2 && Math.abs(toward) < 170 ? toward + (random() - 0.5) * 4 : (random() * 2 - 1) * 175
          const lat = (random() * 2 - 1) * 80, r = 10 ** (random() * 2.5 - 3)
          const cap = capAt(lon, lat, r), [west, east, least, most] = boxOf(cap)
          if (!(west > -Math.PI + 1e-6 && east < Math.PI - 1e-6) || !(most < Math.cos(1e-4) && least > -Math.cos(1e-4))) continue
          if (n * west < Math.PI / 2 && n * east > Math.PI / 2 || n * west < 0 && n * east > 0) peaks++
          // x and y are ρ(φ) sin nλ and ρ0 - ρ(φ) cos nλ, ρ monotone in φ: their extremes over the box lie at its least or
          // most latitude, here sampled at 257 longitudes.
          let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
          for (let i = 0; i <= 256; i++) for (const s of [least, most]) {
            const [x, y] = reading.raw(west + (east - west) * i / 256, Math.asin(s))
            x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
          }
          const span = Math.max(x1 - x0, y1 - y0)
          // A side a millionth of the span inside what the box reaches: the cap is not beyond it. A side a twentieth of
          // the span past it: the cap is.
          for (const [inside, outside] of [[{left: x1 - 1e-6 * span}, {left: x1 + 0.05 * span}], [{right: x0 + 1e-6 * span}, {right: x0 - 0.05 * span}],
            [{bottom: y1 - 1e-6 * span}, {bottom: y1 + 0.05 * span}], [{top: y0 + 1e-6 * span}, {top: y0 - 0.05 * span}]]) {
            expect(beyondFrame(frameOf(reading, inside), cap)).toBe(false)
            expect(beyondFrame(frameOf(reading, outside), cap)).toBe(true)
          }
          checked++
        }
      }
    }
    expect(checked).toBeGreaterThan(8000)
    expect(peaks).toBeGreaterThan(500)
  })

  test('no point of a cap it puts beyond a side is drawn into the rectangle, on seeded views of the four maps', () => {
    const random = generator(77)
    let caps = 0, points = 0
    const makers = [...Object.values(CONIC), ...Object.values(TRANSVERSE)]
    for (let v = 0; v < 240; v++) {
      const make = makers[v % makers.length], w = 300 + Math.floor(random() * 900), h = 200 + Math.floor(random() * 700)
      const projection = make().rotate([random() * 360 - 180, random() * 60 - 30, random() < 0.3 ? random() * 90 : 0]).scale(80 * 2 ** (random() * 6))
      if (make !== geoTransverseMercator && random() < 0.7) {const a = random() * 160 - 80; (projection as import('d3-geo').GeoConicProjection).parallels([a, Math.max(-89, Math.min(89, a + (random() - 0.5) * 100))])}
      projection.translate([w / 2, h / 2]).clipExtent([[0, 0], [w, h]])
      const view = sphereView(projection)
      if (!view?.frame) continue
      for (let k = 0; k < 40; k++) {
        const centre = projection.invert!([random() * w * 3 - w, random() * h * 3 - h])
        if (!centre || !centre.every(Number.isFinite)) continue
        const r = 10 ** (random() * 2.5 - 3.5), cap = capAt(centre[0], centre[1], r)
        if (!beyondFrame(view.frame, cap)) continue
        caps++
        for (let i = 0; i < 300; i++) {
          // A point of the cap.
          const a = random() * 2 * Math.PI, d = r * Math.sqrt(random()), lat = centre[1] * RAD, lon = centre[0] * RAD
          const q = Math.asin(Math.sin(lat) * Math.cos(d) + Math.cos(lat) * Math.sin(d) * Math.cos(a))
          const l = lon + Math.atan2(Math.sin(a) * Math.sin(d) * Math.cos(lat), Math.cos(d) - Math.sin(lat) * Math.sin(q))
          const [px, py] = projection([l / RAD, q / RAD])!
          if (px >= 0 && px <= w && py >= 0 && py <= h) points++
        }
      }
    }
    expect(caps).toBeGreaterThan(1500)
    expect(points).toBe(0)
  })

  test('the room on ρ and on x: a cap beyond a side by less than a part in 10¹² of the numbers is not beyond', () => {
    // The equidistant conic of one parallel, 30°: ρ is g - φ, and a cap's least x is ρ sin(n west) at its least ρ.
    const reading = conicEquidistantFrame.read!({parallels: () => [30, 30]} as import('d3-geo').GeoConicProjection)!, y0 = 30 * RAD, n = Math.sin(y0), g = Math.cos(y0) / n + y0
    const cap = capAt(30, 0, 0.05), [west, east, least, most] = boxOf(cap)
    const ra = Math.min(g - Math.asin(least), g - Math.asin(most)), rb = Math.max(g - Math.asin(least), g - Math.asin(most))
    const s0 = Math.min(Math.sin(n * west), Math.sin(n * east)), s1 = Math.max(Math.sin(n * west), Math.sin(n * east))
    const x0 = Math.min(ra * s0, rb * s0, ra * s1, rb * s1), room = 1e-12 * (Math.abs(g) + Math.abs(ra) + Math.abs(rb)) + 1e-12
    const frameOf = (reading: import('../../src/core/frames').FrameReading | null, sides: Partial<Record<"left" | "right" | "top" | "bottom", number>>) => ({rows: identity, cylindrical: false, monotone: false, raw: reading!.raw, reach: -1, reading, left: -1e9, right: 1e9, top: 1e9, bottom: -1e9, ...sides})
    expect(beyondFrame(frameOf(reading, {right: x0 - room * 0.5}), cap)).toBe(false)
    expect(beyondFrame(frameOf(reading, {right: x0 - room * 2}), cap)).toBe(true)
    // Transverse Mercator: the least y of a cap is minus its eastern longitude, its largest x g at its most latitude. A
    // cap far east and far north, where the relative room is larger than the absolute part in 10¹².
    const tmCap = capAt(150, 75, 0.05), [tWest, tEast, tLeast, tMost] = boxOf(tmCap)
    const tm = transverseMercatorFrame.read!(geoTransverseMercator()), ry = 1e-12 * Math.max(Math.abs(tWest), Math.abs(tEast)) + 1e-12
    expect(beyondFrame(frameOf(tm, {top: -tEast - ry * 0.5}), tmCap)).toBe(false)
    expect(beyondFrame(frameOf(tm, {top: -tEast - ry * 2}), tmCap)).toBe(true)
    const x1 = tm!.raw(0, Math.asin(tMost))[0], rx = 1e-12 * Math.max(Math.abs(tm!.raw(0, Math.asin(tLeast))[0]), Math.abs(x1)) + 1e-12
    expect(beyondFrame(frameOf(tm, {left: x1 + rx * 0.5}), tmCap)).toBe(false)
    expect(beyondFrame(frameOf(tm, {left: x1 + rx * 2}), tmCap)).toBe(true)
    expect(ry).toBeGreaterThan(2.5e-12)
    expect(rx).toBeGreaterThan(2.5e-12)
  })

  test('shownShare lies within 0.03 of the share of 40,000 points of the sphere', () => {
    const random = generator(5)
    const pts = Array.from({length: 40000}, () => [random() * 360 - 180, Math.asin(random() * 2 - 1) / RAD])
    const makers = [...Object.values(CONIC), ...Object.values(TRANSVERSE)]
    let views = 0
    for (let v = 0; v < 120; v++) {
      const make = makers[v % makers.length], w = 300 + Math.floor(random() * 900), h = 200 + Math.floor(random() * 700)
      const projection = make().rotate([random() * 360 - 180, random() * 40 - 20]).scale(60 * 2 ** (random() * 3))
      if (make !== geoTransverseMercator && random() < 0.5) {const a = random() * 120 - 60; (projection as import('d3-geo').GeoConicProjection).parallels([a, a + 20])}
      projection.translate([w / 2, h / 2]).clipExtent([[0, 0], [w, h]])
      const view = sphereView(projection), share = shownShare(view!)
      if (!(share >= 0)) continue
      let inside = 0
      for (const p of pts) {const q = projection(p as [number, number]); if (q && q[0] >= 0 && q[0] <= w && q[1] >= 0 && q[1] <= h) inside++}
      expect(Math.abs(share - inside / pts.length)).toBeLessThan(0.03)
      views++
    }
    expect(views).toBe(120)
  })
})

describe('the corpus on the four maps', () => {
  test('d3 draws the same of every geometry, first and second view, lines judged and given whole; and under clip circles', () => {
    let wrong = 0, framed = 0, views = 0, given = 0, all = 0
    for (let seed = 1; seed <= 4; seed++) {
      for (const whole of [false, true]) {
        const stats = runCorpus({views: 40, seed: 20261211 + seed, maps: [...Object.keys(CONIC), ...Object.keys(TRANSVERSE)], meridians: 0.3, crowd: 0.3, whole})
        wrong += stats.wrong + stats.differs; framed += stats.framed; views += stats.views; given += stats.given; all += stats.all
      }
      const polar = runPolarCorpus({views: 30, seed: 20261211 + seed, sharpness: 0.3, meridians: 0.3, cylinders: [...Object.keys(CONIC), ...Object.keys(TRANSVERSE)], cylinderShare: 0.5})
      wrong += polar.wrong
    }
    expect(wrong).toBe(0)
    expect(framed).toBe(views)
    expect(given).toBeLessThan(all * 0.6)
  }, 120000)
})
