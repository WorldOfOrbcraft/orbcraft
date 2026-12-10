import {describe, expect, test} from 'bun:test'
import {geoRotation} from 'd3-geo'
import {beyondFrame, sphereView} from '../../src/overlays/caps.ts'
import {AZIMUTHAL, PSEUDOCYLINDRICAL} from './frame-corpus.mjs'

const RAD = Math.PI / 180
const generator = seed => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}

// beyondFrame as 0.15.2 has it: the formula evaluated at the cap itself, every time.
const POLE_CLEAR = Math.cos(1e-4), ROOM = 1e-12
const spread = (raw, x) => {const angle = Math.max(1e-8, Math.acos(Math.max(-1, Math.min(1, x)))); return raw(angle, 0)[0] / Math.sin(angle)}
const rangeOf = (d, cos, sin) => {const s = Math.sqrt(Math.max(0, 1 - d * d)); return [-d >= cos ? -1 : d * cos - s * sin, d >= cos ? 1 : d * cos + s * sin]}
const productBeyond = (a0, a1, b0, b1, low, high) => a1 * (a1 >= 0 ? b1 : b0) < low - 1e-12 || a0 * (a0 >= 0 ? b0 : b1) > high + 1e-12
function beyondByFormula(frame, cap) {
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
function viewOf(random, name) {
  const azimuthal = name in AZIMUTHAL, make = PSEUDOCYLINDRICAL[name] ?? AZIMUTHAL[name]
  const w = 200 + Math.floor(random() * 1200), h = 200 + Math.floor(random() * 900)
  const lon = random() * 360 - 180, lat = azimuthal ? random() * 180 - 90 : random() * 170 - 85
  const projection = azimuthal ? make().rotate([-lon, -lat, random() < 0.2 ? random() * 360 : 0]).scale(Math.min(w, h) * 2 ** (random() * 10 - 2))
    : make().rotate([-lon, random() < 0.2 ? random() * 60 - 30 : 0, random() < 0.1 ? random() * 40 : 0]).center([0, random() < 0.5 ? lat * 0.9 : 0]).scale(40 * 2 ** (random() * 13))
  projection.translate([w / 2 + (random() < 0.3 ? (random() - 0.5) * w : 0), h / 2 + (random() < 0.3 ? (random() - 0.5) * h : 0)])
  projection.clipExtent([[0, 0], [w, h]]).precision(random() < 0.5 ? 0 : 0.7)
  if (random() < 0.15) projection.clipAngle(name === 'geoGnomonic' ? 20 + random() * 69 : 30 + random() * 130)
  return {projection, w, h}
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
          centre = projection.invert(pixel)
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
      for (const [limit, upper] of [[frame.top + 1e-12, true], [frame.bottom - 1e-12, false]]) {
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
})
