import {afterEach, describe, expect, test} from 'bun:test'
import {geoConicEqualArea, geoRotation} from 'd3-geo'
import {beyondFrame, sphereView} from '../../src/overlays/caps.ts'
import {createProjection} from '../../src/core/projection.ts'
import {viewGeometry} from '../../src/overlays/viewGeometry.ts'
import {viewRuns} from '../../src/overlays/viewRuns.ts'
import {LINES_WHOLE_FROM, shownShare} from '../../src/overlays/viewShare.ts'
import {AZIMUTHAL, PSEUDOCYLINDRICAL, drawn, pointsOf, runCorpus, same, withoutReading} from './frame-corpus.ts'
import {lcg as generator} from '../fixtures/random'

const RAD = Math.PI / 180

// beyondFrame as 0.15.2 has it: the formula evaluated at the cap itself, every time.
const POLE_CLEAR = Math.cos(1e-4), ROOM = 1e-12
const spread = (raw: import("d3-geo").GeoRawProjection, x: number) => {const angle = Math.max(1e-8, Math.acos(Math.max(-1, Math.min(1, x)))); return raw(angle, 0)[0] / Math.sin(angle)}
const rangeOf = (d: number, cos: number, sin: number) => {const s = Math.sqrt(Math.max(0, 1 - d * d)); return [-d >= cos ? -1 : d * cos - s * sin, d >= cos ? 1 : d * cos + s * sin]}
const productBeyond = (a0: number, a1: number, b0: number, b1: number, low: number, high: number) => a1 * (a1 >= 0 ? b1 : b0) < low - 1e-12 || a0 * (a0 >= 0 ? b0 : b1) > high + 1e-12
function beyondByFormula(frame: import('../../src/overlays/caps').ViewFrame, cap: Float64Array<ArrayBuffer>) {
  const rows = frame.rows, x = cap[0], y = cap[1], z = cap[2], cos = cap[4], sin = cap[5], raw = frame.raw
  const dz = rows[6] * x + rows[7] * y + rows[8] * z, [least, most] = rangeOf(dz, cos, sin)
  const dy = rows[3] * x + rows[4] * y + rows[5] * z
  if (!frame.cylindrical) {
    const [low, high] = rangeOf(rows[0] * x + rows[1] * y + rows[2] * z, cos, sin)
    const from = Math.max(low, frame.reach)
    if (!(from <= high)) return false
    const s0 = spread(raw, high) * (1 - ROOM), s1 = spread(raw, from) * (1 + ROOM)
    if (productBeyond(least, most, s0, s1, frame.bottom, frame.top)) return true
    const [west, east] = rangeOf(dy, cos, sin)
    return productBeyond(west, east, s0, s1, frame.left, frame.right)
  }
  if (!(most < POLE_CLEAR && least > -POLE_CLEAR)) return false
  const south = Math.asin(least), north = Math.asin(most)
  if (raw(0, south)[1] > frame.top + 1e-12 || raw(0, north)[1] < frame.bottom - 1e-12) return true
  const sz = Math.sqrt(Math.max(0, 1 - dz * dz))
  if (!(sz > sin)) return false
  const lon = Math.atan2(dy, rows[0] * x + rows[1] * y + rows[2] * z), half = Math.asin(Math.min(1, sin / sz)) + 1e-9
  if (!(lon - half > -Math.PI + 1e-6 && lon + half < Math.PI - 1e-6)) return false
  const nearest = south > 0 ? south : north < 0 ? -north : 0, farthest = Math.max(-south, north)
  return productBeyond(lon - half, lon + half, raw(1, farthest)[0] * (1 - ROOM), raw(1, nearest)[0] * (1 + ROOM), frame.left, frame.right)
}

/** A seeded view of one of the thirteen maps, as frame-corpus makes them. */
function viewOf(random: () => number, name: string) {
  const azimuthal = name in AZIMUTHAL, make = PSEUDOCYLINDRICAL[name as keyof typeof PSEUDOCYLINDRICAL] ?? AZIMUTHAL[name as keyof typeof AZIMUTHAL]
  const w = 200 + Math.floor(random() * 1200), h = 200 + Math.floor(random() * 900)
  const lon = random() * 360 - 180, lat = azimuthal ? random() * 180 - 90 : random() * 170 - 85
  const projection = azimuthal ? make().rotate([-lon, -lat, random() < 0.2 ? random() * 360 : 0]).scale(Math.min(w, h) * 2 ** (random() * 10 - 2))
    : make().rotate([-lon, random() < 0.2 ? random() * 60 - 30 : 0, random() < 0.1 ? random() * 40 : 0]).center([0, random() < 0.5 ? lat * 0.9 : 0]).scale(40 * 2 ** (random() * 13))
  projection.translate([w / 2 + (random() < 0.3 ? (random() - 0.5) * w : 0), h / 2 + (random() < 0.3 ? (random() - 0.5) * h : 0)])
  projection.clipExtent([[0, 0], [w, h]]).precision(random() < 0.5 ? 0 : 0.7)
  if (random() < 0.15) projection.clipAngle(name === 'geoGnomonic' ? 20 + random() * 69 : 30 + random() * 130)
  return {projection, w, h}
}

afterEach(() => {viewRuns.on = true; viewRuns.whole = true})

/** Short lines in clusters, as a coastline overview is, and a few long ones. */
function coast(seed: number, points = 30000) {
  const random = generator(seed), wrap = (lon: number) => ((lon + 180) % 360 + 360) % 360 - 180, bound = (lat: number) => Math.max(-89.9, Math.min(89.9, lat))
  const lines = []
  let total = 0
  while (total < points) {
    const lon = random() * 360 - 180, lat = random() * 150 - 75
    for (let n = 20 + Math.floor(random() * 150); n > 0; n--) {
      const count = random() < 0.01 ? 300 + Math.floor(random() * 900) : 2 + Math.floor(random() * 30), line = []
      let x = lon + (random() - 0.5) * 30, y = lat + (random() - 0.5) * 20, heading = random() * 2 * Math.PI
      for (let i = 0; i < count; i++) {line.push([wrap(x), bound(y)]); heading += (random() - 0.5) * 0.8; x += Math.cos(heading) * 0.05; y += Math.sin(heading) * 0.05}
      lines.push(line); total += count
    }
  }
  return {type: 'MultiLineString' as const, coordinates: lines}
}

/** The share of the sphere a projection draws into its clip rectangle, from 40,000 points spread evenly over it. */
function sampledShare(projection: import('d3-geo').GeoProjection) {
  const [[x0, y0], [x1, y1]] = projection.clipExtent()!, count = 40000
  let shown = 0, at = null
  const stream = projection.stream({point(x: number, y: number) {at = [x, y]}, lineStart() {}, lineEnd() {}, polygonStart() {}, polygonEnd() {}, sphere() {}})
  for (let i = 0; i < count; i++) {
    const z = 1 - (2 * i + 1) / count, lon = (i * 2.399963229728653) % (2 * Math.PI) - Math.PI
    at = null
    stream.point(lon / RAD, Math.asin(z) / RAD)
    if (at && at[0] >= x0 && at[0] <= x1 && at[1] >= y0 && at[1] <= y1) shown++
  }
  return shown / count
}

describe('the cost of viewGeometry', () => {
  test('beyondFrame answers as the formula does at the cap itself, on caps at and across the sides of thirteen maps', () => {
    const random = generator(41), names = [...Object.keys(PSEUDOCYLINDRICAL), ...Object.keys(AZIMUTHAL)]
    let compared = 0, beyond = 0, near = 0
    for (let v = 0; v < 1300; v++) {
      const {projection, w, h} = viewOf(random, names[v % names.length]), frame = sphereView(projection)?.frame
      if (!frame) continue
      for (let k = 0; k < 120; k++) {
        // Most caps round a point a few pixels from a side or a corner of the canvas, the rest anywhere.
        let centre
        if (random() < 0.8) {
          const side = Math.floor(random() * 4), along = random(), by = (random() - 0.5) * 10 ** (random() * 4 - 2)
          const pixel = side === 0 ? [along * w, by] : side === 1 ? [w + by, along * h] : side === 2 ? [along * w, h + by] : [by, along * h]
          centre = projection.invert!(pixel as [number, number])
        } else centre = [random() * 360 - 180, Math.asin(random() * 2 - 1) / RAD]
        if (!centre || !Number.isFinite(centre[0]) || !Number.isFinite(centre[1])) continue
        const pixels = 10 ** (random() * 4 - 2), r = Math.min(1.2, pixels / projection.scale() * (random() < 0.5 ? 1 : 0.2))
        const c = Math.cos(centre[1] * RAD), cap = Float64Array.of(c * Math.cos(centre[0] * RAD), c * Math.sin(centre[0] * RAD), Math.sin(centre[1] * RAD), r, Math.cos(r), Math.sin(r))
        const expected = beyondByFormula(frame, cap)
        expect([names[v % names.length], v, k, beyondFrame(frame, cap)]).toEqual([names[v % names.length], v, k, expected])
        compared++
        if (expected) beyond++
        if (pixels < 1) near++
      }
    }
    expect(compared).toBeGreaterThan(100000)
    expect(beyond).toBeGreaterThan(compared * 0.2)
    expect(near).toBeGreaterThan(compared * 0.3)
  })

  test('and so it does for caps whose edge lies within a billionth of the latitude at which a pseudocylindrical map crosses the top or the bottom', () => {
    const random = generator(43), names = Object.keys(PSEUDOCYLINDRICAL)
    let compared = 0, beyond = 0
    for (let v = 0; v < 400; v++) {
      const {projection} = viewOf(random, names[v % names.length]), frame = sphereView(projection)?.frame
      if (!frame?.cylindrical) continue
      const turn = geoRotation(projection.rotate())
      for (const [limit, upper] of [[frame.top + 1e-12, true], [frame.bottom - 1e-12, false]] as const) {
        // The sine of the latitude at which y reaches the limit, to the last digits.
        let low = -0.9999, high = 0.9999
        if (!(frame.raw(0, Math.asin(low))[1] < limit && frame.raw(0, Math.asin(high))[1] > limit)) continue
        for (let i = 0; i < 80; i++) {const middle = (low + high) / 2; if (frame.raw(0, Math.asin(middle))[1] > limit) high = middle; else low = middle}
        for (let k = -12; k <= 12; k++) {
          // A cap whose lower edge (above the top) or upper edge (below the bottom) lies at that sine, give or take k times 4e-11.
          const r = 10 ** (-4 + random() * 2), edge = Math.asin(Math.max(-1, Math.min(1, high + k * 4e-11)))
          // At the turned longitude of the middle of the canvas, so that only the top or the bottom tells.
          const lat = upper ? edge + r : edge - r, lon = Math.max(-3, Math.min(3, (frame.left + frame.right) / 2 / frame.raw(1, lat)[0]))
          const centre = turn.invert([lon / RAD, lat / RAD])
          const c = Math.cos(centre[1] * RAD), cap = Float64Array.of(c * Math.cos(centre[0] * RAD), c * Math.sin(centre[0] * RAD), Math.sin(centre[1] * RAD), r, Math.cos(r), Math.sin(r))
          const expected = beyondByFormula(frame, cap)
          expect([v, k, upper, beyondFrame(frame, cap)]).toEqual([v, k, upper, expected])
          compared++
          if (expected) beyond++
        }
      }
    }
    expect(compared).toBeGreaterThan(5000)
    expect(beyond).toBeGreaterThan(compared * 0.35)
    expect(beyond).toBeLessThan(compared * 0.65)
  })

  // About 3 s unloaded: each of 520 views projects 40,000 points of the sphere to measure its share.
  test('shownShare is the share of the sphere that a map whose formula is known draws into its clip rectangle, and NaN for any other', () => {
    const random = generator(47), names = [...Object.keys(PSEUDOCYLINDRICAL), ...Object.keys(AZIMUTHAL)]
    let compared = 0, most = 0, worst = 0
    for (let v = 0; v < 520; v++) {
      const {projection} = viewOf(random, names[v % names.length])
      // Zoomed out, as views that show most of the sphere are.
      if (v % 2) projection.scale(projection.scale() / 2 ** (random() * 12))
      const view = sphereView(projection), share = view ? shownShare(view) : NaN
      if (!view?.frame || view.frame.cylindrical && view.outer) {expect(Number.isNaN(share)).toBe(true); continue}
      const sampled = sampledShare(projection)
      worst = Math.max(worst, Math.abs(share - sampled))
      expect([v, Math.abs(share - sampled) < 0.03]).toEqual([v, true])
      compared++
      if (sampled > LINES_WHOLE_FROM) most++
    }
    expect(compared).toBeGreaterThan(300)
    expect(most).toBeGreaterThan(40)
    // A projection that is not known by its formula.
    expect(withoutReading(() => Number.isNaN(shownShare(sphereView(geoConicEqualArea().translate([400, 300]).clipExtent([[0, 0], [800, 600]]).precision(0.5)) ?? ({frame: null} as import('../../src/overlays/caps').SphereView))))).toBe(true)
  }, 30_000)

  // About 2 s unloaded: 200 views of a coastline, each drawn three times.
  test('where a view shows LINES_WHOLE_FROM of the sphere or more, lines go to d3 as they are and polygons are judged; below it lines are judged', () => {
    expect(LINES_WHOLE_FROM).toBe(0.55)
    // A polygon at 87° N, beyond what a Mercator map draws.
    const lines = coast(5), polygon = {type: 'Polygon' as const, coordinates: [[[10, 86], [10, 88], [20, 88], [20, 86], [10, 86]]]}
    let whole = 0, judged = 0, polygonsGone = 0
    for (const kind of ['mercator', 'equal-earth', 'equirectangular', 'natural-earth', 'orthographic'] as const) for (const size of [{width: 390, height: 844}, {width: 1440, height: 900}]) {
      for (let zoom = 0.4; zoom < 3.4; zoom += 0.15) {
        const projection = createProjection(kind, {longitude: -60, latitude: 20, zoom}, size).precision(0)
        const share = shownShare(sphereView(projection)!)
        viewRuns.wholeViews = 0
        const view = viewGeometry(projection), viewed = view(lines), path = drawn(projection, lines)
        expect(same(drawn(projection, viewed), path)).toBe(true)
        const left = view(polygon)
        if (share >= LINES_WHOLE_FROM) {
          expect([kind, zoom, viewRuns.wholeViews, viewed === lines]).toEqual([kind, zoom, 1, true])
          whole++
          if (left === null) polygonsGone++
        } else {
          expect([kind, zoom, viewRuns.wholeViews]).toEqual([kind, zoom, 0])
          if (viewed !== lines) judged++
        }
        // With the rule off, the same view judges the lines, and leaves out some of them where the share is below 1.
        viewRuns.whole = false
        const judge = viewGeometry(projection), all = judge(lines)
        viewRuns.whole = true
        // Polygons are judged as they are without the rule.
        expect(judge(polygon)).toBe(left)
        expect(same(drawn(projection, all), path)).toBe(true)
        if (share >= LINES_WHOLE_FROM && share < 0.95) expect(pointsOf(all)).toBeLessThan(pointsOf(lines))
      }
    }
    expect(whole).toBeGreaterThan(30)
    expect(polygonsGone).toBeGreaterThan(5)
    expect(judged).toBeGreaterThan(60)
    // The globe never shows more than half of the sphere.
    expect(shownShare(sphereView(createProjection('orthographic', {longitude: 0, latitude: 0, zoom: 0.5}, {width: 1440, height: 900}))!)).toBeCloseTo(0.5, 5)
  }, 30_000)

  test('the first view of a geometry makes no runs or groups of its lines, and the second one judges them, with the same path', () => {
    const lines = coast(9)
    const projection = createProjection('mercator', {longitude: 100, latitude: 10, zoom: 3.4}, {width: 390, height: 844}).precision(0)
    const path = drawn(projection, lines)
    viewRuns.stretches = viewRuns.lines = 0
    const first = viewGeometry(projection)(lines)
    expect([viewRuns.stretches, viewRuns.lines]).toEqual([0, 0])
    const second = viewGeometry(projection)(lines)
    expect(viewRuns.lines).toBeGreaterThan(1000)
    expect(same(drawn(projection, first), path)).toBe(true)
    expect(same(drawn(projection, second), path)).toBe(true)
    expect(pointsOf(first)).toBe(pointsOf(second))
    expect(pointsOf(first)).toBeLessThan(pointsOf(lines) * 0.3)
    // A line array seen once and then in another geometry: its stretches are kept, its runs made on that second view.
    const again = {type: 'MultiLineString' as const, coordinates: lines.coordinates.slice()}
    viewRuns.stretches = viewRuns.lines = 0
    expect(same(drawn(projection, viewGeometry(projection)(again)), path)).toBe(true)
    expect(viewRuns.lines).toBe(0)
  })

  // About 6 s of d3 drawing unloaded (520 views); the limit leaves room for a loaded machine.
  test('corpus: with lines given whole where most of the sphere shows, d3 draws the same of every geometry, on twenty seeds', () => {
    let wrong = 0, lines = 0, wholeViews = 0
    viewRuns.wholeViews = 0
    for (let seed = 1; seed <= 20; seed++) {
      const stats = runCorpus({views: 26, seed: 20261211 + seed, crowd: 0.5, meridians: 0.2, whole: true})
      wrong += stats.wrong; lines += stats.lines
    }
    wholeViews = viewRuns.wholeViews
    expect(wrong).toBe(0)
    expect(lines).toBeGreaterThan(3000)
    expect(wholeViews).toBeGreaterThan(20)
  }, 60_000)
})
