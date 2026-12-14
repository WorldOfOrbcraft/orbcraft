import {describe, expect, test} from 'bun:test'
import {geoRotation} from 'd3-geo'
import {geoAitoff, geoHammer, geoWinkel3, geoWinkel3Raw} from 'd3-geo-projection'
import {beyondFrame, sphereView} from '../../src/overlays/caps.ts'
import {shownShare} from '../../src/overlays/viewShare.ts'
import {winkelTripelFrame} from '../../src/projections/frames.ts'
import {runCorpus, runPolarCorpus} from './frame-corpus.ts'

// The monotone shape of frame (`ProjectionFrame`), of which the library has Winkel tripel: x odd in the longitude and
// even in the latitude, y the other way round; x rises with the longitude and its size falls away from the equator, y
// rises with the latitude and its size away from the middle meridian (docs/frames-0154.md).
const RAD = Math.PI / 180
const generator = (seed: number) => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}
const framed = (projection: import('d3-geo').GeoProjection, width = 800, height = 500) => projection.translate([width / 2, height / 2]).clipExtent([[0, 0], [width, height]])
const capAt = (lon: number, lat: number, r: number) => {
  const c = Math.cos(lat * RAD)
  return Float64Array.of(c * Math.cos(lon * RAD), c * Math.sin(lon * RAD), Math.sin(lat * RAD), r, Math.cos(r), Math.sin(r))
}

// beyondFrame of a monotone map with the formula alone: x and y at the corners of the box of turned longitudes and
// latitudes that holds the cap, as the shape has them.
const POLE_CLEAR = Math.cos(1e-4), ROOM = 1e-12
const rangeOf = (d: number, cos: number, sin: number) => {const s = Math.sqrt(Math.max(0, 1 - d * d)); return [-d >= cos ? -1 : d * cos - s * sin, d >= cos ? 1 : d * cos + s * sin]}
function beyondByFormula(frame: import('../../src/overlays/caps').ViewFrame, cap: Float64Array<ArrayBuffer>) {
  const rows = frame.rows, x = cap[0], y = cap[1], z = cap[2], cos = cap[4], sin = cap[5], raw = frame.raw
  const dz = rows[6] * x + rows[7] * y + rows[8] * z, [least, most] = rangeOf(dz, cos, sin)
  if (!(most < POLE_CLEAR && least > -POLE_CLEAR)) return false
  const sz = Math.sqrt(Math.max(0, 1 - dz * dz))
  if (!(sz > sin)) return false
  const lon = Math.atan2(rows[3] * x + rows[4] * y + rows[5] * z, rows[0] * x + rows[1] * y + rows[2] * z), half = Math.asin(Math.min(1, sin / sz)) + 1e-9
  if (!(lon - half > -Math.PI + 1e-6 && lon + half < Math.PI - 1e-6)) return false
  const west = lon - half, east = lon + half, south = Math.asin(least), north = Math.asin(most)
  const nearest = south > 0 ? south : north < 0 ? north : 0
  // x: the most at the eastern edge, the least at the western one, each at the latitude that makes it larger or smaller.
  const xs = [raw(east, nearest)[0], raw(east, south)[0], raw(east, north)[0]], xw = [raw(west, nearest)[0], raw(west, south)[0], raw(west, north)[0]]
  const mostX = Math.max(...xs.map(v => v * (v > 0 ? 1 + ROOM : 1 - ROOM))), leastX = Math.min(...xw.map(v => v * (v < 0 ? 1 + ROOM : 1 - ROOM)))
  const middle = west > 0 ? west : east < 0 ? east : 0
  const yn = [raw(middle, north)[1], raw(west, north)[1], raw(east, north)[1]], ys = [raw(middle, south)[1], raw(west, south)[1], raw(east, south)[1]]
  const mostY = Math.max(...yn.map(v => v * (v > 0 ? 1 + ROOM : 1 - ROOM))), leastY = Math.min(...ys.map(v => v * (v < 0 ? 1 + ROOM : 1 - ROOM)))
  return mostX < frame.left - 1e-12 || leastX > frame.right + 1e-12 || mostY < frame.bottom - 1e-12 || leastY > frame.top + 1e-12
}

/** A seeded view of Winkel tripel, as frame-corpus makes views of a map that is not azimuthal. */
function viewOf(random: () => number) {
  const w = 200 + Math.floor(random() * 1200), h = 200 + Math.floor(random() * 900)
  const lon = random() * 360 - 180, lat = random() * 170 - 85
  const projection = geoWinkel3().rotate([-lon, random() < 0.2 ? random() * 60 - 30 : 0, random() < 0.1 ? random() * 40 : 0]).center([0, random() < 0.5 ? lat * 0.9 : 0]).scale(40 * 2 ** (random() * 13))
  projection.translate([w / 2 + (random() < 0.3 ? (random() - 0.5) * w : 0), h / 2 + (random() < 0.3 ? (random() - 0.5) * h : 0)])
  projection.clipExtent([[0, 0], [w, h]]).precision(random() < 0.5 ? 0 : 0.7)
  return {projection, w, h}
}

describe('Winkel tripel is known by its formula, as a monotone map', () => {
  test('however the sphere is turned, and not turned on the canvas, mirrored or made otherwise; Aitoff and Hammer are not known', () => {
    for (const rotate of [[0, 0, 0], [-100, 0, 0], [40, -30, 0], [170, 25, 60]] as ([number, number] | [number, number, number])[]) {
      const frame = sphereView(framed(geoWinkel3().rotate(rotate).scale(900)))!.frame
      expect([frame!.monotone, frame!.cylindrical, frame!.raw]).toEqual([true, false, winkelTripelFrame.raw])
    }
    for (const other of [geoWinkel3().angle(1e-4), geoWinkel3().reflectX(true), geoWinkel3().reflectY(true), geoAitoff(), geoHammer()]) {
      expect(sphereView(framed(other.rotate([-30, 10]).scale(900)))?.frame ?? null).toBeNull()
    }
  })

  test('the formula is d3-geo-projection\'s to the bit, and has the shape: sampled every 0.0045 arc seconds or so', () => {
    const raw = winkelTripelFrame.raw
    let differ = 0
    for (let j = 0; j < 20000; j++) {
      const lambda = (j * 0.61803398875 % 1 * 2 - 1) * Math.PI, phi = (j * 0.7548776662 % 1 * 2 - 1) * Math.PI / 2
      const [a, b] = raw(lambda, phi), [c, d] = geoWinkel3Raw(lambda, phi)
      if (!Object.is(a, c) || !Object.is(b, d)) differ++
    }
    expect(differ).toBe(0)
    // Along 200 meridians and parallels: x falls and y rises away from the equator; x and y rise away from the middle
    // meridian; x is odd in the longitude and y in the latitude.
    let bad = 0, sampled = 0
    for (let m = 0; m <= 200; m++) {
      const lambda = m / 200 * Math.PI
      let x0 = Infinity, y0 = -Infinity
      for (let i = 0; i <= 4000; i++) {
        const phi = Math.asin(i / 4000 * POLE_CLEAR), [x, y] = raw(lambda, phi)
        if (x > x0 || y < y0) bad++
        const [a, b] = raw(-lambda, phi), [c, d] = raw(lambda, -phi)
        if (!Object.is(a, -x) || !Object.is(b, y) || !Object.is(c, x) || !Object.is(d, -y)) bad++
        x0 = x; y0 = y; sampled++
      }
    }
    for (let p = 0; p <= 200; p++) {
      const phi = Math.asin(p / 200 * POLE_CLEAR)
      let x0 = -Infinity, y0 = -Infinity
      for (let i = 0; i <= 4000; i++) {
        const [x, y] = raw(i / 4000 * Math.PI, phi)
        if (x < x0 || y < y0) bad++
        x0 = x; y0 = y; sampled++
      }
    }
    expect(bad).toBe(0)
    expect(sampled).toBeGreaterThan(1600000)
  })
})

describe('what a monotone frame tells of a cap', () => {
  test('beyondFrame answers as the formula does at the corners of the cap\'s box, on caps at and across the sides of the map', () => {
    const random = generator(53)
    let compared = 0, beyond = 0, near = 0
    for (let v = 0; v < 400; v++) {
      const {projection, w, h} = viewOf(random), frame = sphereView(projection)?.frame
      expect(frame?.monotone).toBe(true)
      for (let k = 0; k < 200; k++) {
        let centre
        if (random() < 0.8) {
          const side = Math.floor(random() * 4), along = random(), by = (random() - 0.5) * 10 ** (random() * 4 - 2)
          const pixel = side === 0 ? [along * w, by] : side === 1 ? [w + by, along * h] : side === 2 ? [along * w, h + by] : [by, along * h]
          centre = projection.invert!(pixel as [number, number])
        } else centre = [random() * 360 - 180, Math.asin(random() * 2 - 1) / RAD]
        if (!centre || !Number.isFinite(centre[0]) || !Number.isFinite(centre[1])) continue
        const pixels = 10 ** (random() * 4 - 2), r = Math.min(1.2, pixels / projection.scale() * (random() < 0.5 ? 1 : 0.2))
        const cap = capAt(centre[0], centre[1], r), expected = beyondByFormula(frame!, cap)
        expect([v, k, beyondFrame(frame!, cap)]).toEqual([v, k, expected])
        compared++
        if (expected) beyond++
        if (pixels < 1) near++
      }
    }
    expect(compared).toBeGreaterThan(60000)
    expect(beyond).toBeGreaterThan(compared * 0.2)
    expect(near).toBeGreaterThan(compared * 0.3)
  })

  test('on the cells of its grid: caps whose box has a corner on a grid point, or a ten-billionth of a radian beside it, and a side by that corner', () => {
    // A cap north of the equator and east of the middle meridian whose southern edge lies at a grid latitude and whose
    // eastern (or western) edge at a grid longitude, give or take; the left side (or the top) of the canvas through the
    // map of that corner, a hundred-billionth of it either way.
    const random = generator(59), raw = winkelTripelFrame.raw, k = 1000, clear = 1e-3 + 1e-9 * k
    let compared = 0, beyond = 0
    for (let n = 0; n < 2000; n++) {
      const i = 1 + Math.floor(random() * 62), j = 1 + Math.floor(random() * 60), r = 10 ** (-4 + random() * 2), top = random() < 0.5
      for (const by of [-1e-10, 0, 1e-10]) {
        for (const e of [-1e-11, 1e-11]) {
          const phi = Math.asin(j / 64) + r + by, half = Math.asin(Math.sin(r) / Math.cos(phi)) + 1e-9
          const lambda = i / 64 * Math.PI + (top ? half : -half) + by, south = Math.asin(Math.sin(phi - r))
          const [x, y] = raw(lambda, phi), corner = top ? raw(lambda - half, south)[1] : raw(lambda + half, south)[0]
          const projection = geoWinkel3().scale(k)
          // The left side at the corner's x, the canvas round the cap's y; or the top at the corner's y.
          if (top) projection.translate([200 - k * x, -clear + corner * (1 - e) * k])
          else projection.translate([-clear - corner * (1 + e) * k, 200 + k * y])
          projection.clipExtent([[0, 0], [400, 400]])
          const frame = sphereView(projection)!.frame, cap = capAt(lambda / RAD, phi / RAD, r), expected = beyondByFormula(frame!, cap)
          expect([n, by, e, beyondFrame(frame!, cap)]).toEqual([n, by, e, expected])
          compared++
          if (expected) beyond++
        }
      }
    }
    expect(compared).toBe(12000)
    expect(beyond).toBeGreaterThan(4000)
    expect(beyond).toBeLessThan(8000)
  })

  test('no point of a cap beyond a side is drawn into the rectangle', () => {
    const random = generator(61)
    let beyond = 0, wrong = 0
    for (let v = 0; v < 200; v++) {
      const {projection, w, h} = viewOf(random), frame = sphereView(projection)!.frame
      for (let c = 0; c < 40; c++) {
        const centre = [random() * 360 - 180, Math.asin(random() * 2 - 1) / RAD], radius = 10 ** (random() * 2.4 - 1.4) * RAD
        if (!beyondFrame(frame!, capAt(centre[0], centre[1], radius))) continue
        beyond++
        for (let k = 0; k < 300; k++) {
          // A point of the cap: at a random bearing and a distance up to its radius, on its edge for the first hundred.
          const d = radius * (k < 100 ? 1 : Math.sqrt(random())), b = random() * 2 * Math.PI, p = centre[1] * RAD
          const q = Math.asin(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(b))
          const l = centre[0] * RAD + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * Math.sin(q))
          const at = projection([l / RAD, q / RAD])
          if (at && at[0] > 0 && at[0] < w && at[1] > 0 && at[1] < h) wrong++
        }
      }
    }
    expect(wrong).toBe(0)
    expect(beyond).toBeGreaterThan(2000)
  })

  test('shownShare: within 0.03 of the share of 40,000 points of the sphere the map draws into the rectangle; NaN under a clip circle', () => {
    const random = generator(67)
    let compared = 0, most = 0
    for (let v = 0; v < 200; v++) {
      const {projection} = viewOf(random)
      if (v % 2) projection.scale(projection.scale() / 2 ** (random() * 12))
      const share = shownShare(sphereView(projection)!), [[x0, y0], [x1, y1]] = projection.clipExtent()!
      let shown = 0
      for (let i = 0; i < 40000; i++) {
        const z = 1 - (2 * i + 1) / 40000, lon = (i * 2.399963229728653) % (2 * Math.PI) - Math.PI
        const at = projection(geoRotation(projection.rotate()).invert([lon / RAD, Math.asin(z) / RAD]))
        if (at && at[0] >= x0 && at[0] <= x1 && at[1] >= y0 && at[1] <= y1) shown++
      }
      expect([v, Math.abs(share - shown / 40000) < 0.03]).toEqual([v, true])
      compared++
      if (shown / 40000 > 0.55) most++
    }
    expect(compared).toBe(200)
    expect(most).toBeGreaterThan(30)
    expect(Number.isNaN(shownShare(sphereView(framed(geoWinkel3().clipAngle(120)))!))).toBe(true)
  })
})

describe('seeded views of Winkel tripel', () => {
  test('d3 draws the same of what is left, command for command, on twenty seeds, with lines judged and given whole', () => {
    let wrong = 0, lines = 0, framed = 0, gone = 0
    for (let seed = 1; seed <= 20; seed++) {
      for (const whole of [false, true]) {
        const stats = runCorpus({views: 26, seed: 20261211 + seed, maps: ['geoWinkel3'], crowd: 0.5, meridians: 0.2, whole})
        wrong += stats.wrong; lines += stats.lines; framed += stats.framed; gone += stats.gone
      }
    }
    expect(wrong).toBe(0)
    expect(framed).toBe(1040)
    expect(lines).toBeGreaterThan(5000)
    expect(gone).toBeGreaterThan(1500)
  }, 120000)

  test('and under clip circles, with polygons round the poles', () => {
    let wrong = 0, polygons = 0
    for (let seed = 1; seed <= 20; seed++) {
      const stats = runPolarCorpus({views: 30, seed: 20261211 + seed, sharpness: 0.3, meridians: 0.2, cylinders: ['geoWinkel3'], cylinderShare: 1})
      wrong += stats.wrong; polygons += stats.polygons
    }
    expect(wrong).toBe(0)
    expect(polygons).toBeGreaterThan(6000)
  }, 120000)
})
