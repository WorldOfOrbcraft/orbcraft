import {describe, expect, test} from 'bun:test'
import {existsSync, readFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {createEarthLighting, lightingRange, readEarthLightingHeader} from '../../src/geodesy/earthLighting.ts'

// Earth lighting (docs/earth-lighting.md). Synthetic packs check the reader's arithmetic; the published pack, when
// present (ORBCRAFT_EARTH_LIGHTING, or the sibling worldoforbcraft.github.io checkout), is checked against
// tools/solar/lighting/reference.json (CSPICE + ERFA truth, no series) across 2000-2050 and at every segment seam.

const R = Math.PI / 180
function separation([l1, p1]:readonly number[], [l2, p2]:readonly number[]) {
  const a = [Math.cos(p1 * R) * Math.cos(l1 * R), Math.cos(p1 * R) * Math.sin(l1 * R), Math.sin(p1 * R)]
  const b = [Math.cos(p2 * R) * Math.cos(l2 * R), Math.cos(p2 * R) * Math.sin(l2 * R), Math.sin(p2 * R)]
  const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  return Math.atan2(Math.hypot(c[0], c[1], c[2]), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / R
}

const J2000_UNIX_MS = 946728000000
/** A pack with constant positions (Chebyshev degree 0) and constant UT1 - UTC, for exact expectations. */
function syntheticPack(sun:number[], moon:number[], ut1MinusUtc = 0, mutate?:(header:Record<string, unknown>) => void) {
  const range = [Date.UTC(1999, 11, 31), Date.UTC(2000, 0, 3)]
  const days = 4
  const header:Record<string, unknown> = {
    format: 'orbcraft-earth-lighting', version: 1, range, ttStart: (range[0] - J2000_UNIX_MS) / 1000 + 32 + 32.184 - 10, ttEnd: 0,
    bodies: {sun: {segments: 1, degree: 0, segmentSeconds: 400000, offset: 0}, moon: {segments: 1, degree: 0, segmentSeconds: 400000, offset: 3}},
    eop: {startMjd: 51543, count: days, observedEnd: '', predictedEnd: '', heldUt1MinusUtc: ut1MinusUtc, ut1MinusTai: 6, xp: 6 + days, yp: 6 + 2 * days},
    leapSeconds: [[Date.UTC(1999, 0, 1), 32]], leapSecondsKnownUntil: '', sources: {},
  }
  mutate?.(header)
  const floats = [...sun, ...moon, ...Array(days).fill(ut1MinusUtc - 32), ...Array(2 * days).fill(0)]
  const text = new TextEncoder().encode(JSON.stringify(header))
  const pad = (4 - (12 + text.length) % 4) % 4
  const buffer = new ArrayBuffer(12 + text.length + pad + floats.length * 4)
  const view = new DataView(buffer)
  view.setUint32(0, 0x504c454f, true)
  view.setUint32(4, 1, true)
  view.setUint32(8, text.length + pad, true)
  new Uint8Array(buffer).set(text, 12)
  new Uint8Array(buffer).fill(32, 12 + text.length, 12 + text.length + pad)
  new Float32Array(buffer, 12 + text.length + pad).set(floats)
  return buffer
}

describe('earth lighting reader', () => {
  test('rotates CIRS by the Earth Rotation Angle at UT1', () => {
    // At UT1 = J2000 the ERA is 2π × 0.7790572732640 (280.46061837504°): a direction along CIRS x lies at -ERA east.
    const light = createEarthLighting(syntheticPack([1.5e8, 0, 0], [0, 4e5, 0]))
    const at = light(J2000_UNIX_MS)
    expect(separation(at.sun, [-280.46061837504, 0])).toBeLessThan(1e-9)
    expect(separation(at.moon, [-190.46061837504, 0])).toBeLessThan(1e-9)
    expect(at.sunDistanceKm).toBe(1.5e8)
    expect(at.moonDistanceKm).toBe(4e5)
    // Sun and Moon at right angles seen from the Earth: the Moon is a little more than half lit.
    expect(at.illuminated).toBeCloseTo((1 + 4e5 / Math.hypot(1.5e8, 4e5)) / 2, 12)
    // A second of UT1 turns the Earth 360.98564736629° / 86400 eastward, so the Sun moves west.
    const late = createEarthLighting(syntheticPack([1.5e8, 0, 0], [0, 4e5, 0], 1))(J2000_UNIX_MS)
    expect(late.sun[0] - at.sun[0]).toBeCloseTo(-360.98564736629 / 86400, 9)
  })
  test('full Moon and new Moon', () => {
    expect(createEarthLighting(syntheticPack([1.5e8, 0, 0], [-4e5, 0, 0]))(J2000_UNIX_MS).illuminated).toBe(1)
    expect(createEarthLighting(syntheticPack([1.5e8, 0, 0], [4e5, 0, 0]))(J2000_UNIX_MS).illuminated).toBe(0)
  })
  test('refuses instants outside the range and malformed packs', () => {
    const pack = syntheticPack([1, 0, 0], [0, 1, 0])
    const light = createEarthLighting(pack)
    const [from, to] = readEarthLightingHeader(pack).range
    expect(() => light(from - 1)).toThrow(RangeError)
    expect(() => light(to + 1)).toThrow(RangeError)
    expect(() => light(Number.NaN)).toThrow(RangeError)
    expect(() => light(from)).not.toThrow()
    expect(() => light(to)).not.toThrow()
    expect(() => createEarthLighting(new ArrayBuffer(16))).toThrow(TypeError)
    const short = syntheticPack([1, 0, 0], [0, 1, 0], 0, header => { (header.eop as {count:number}).count = 400 })
    expect(() => createEarthLighting(short)).toThrow(TypeError)
  })
  test('does not mutate the input buffer', () => {
    const pack = syntheticPack([1, 2, 3], [3, 2, 1])
    const before = new Uint8Array(pack.slice(0))
    createEarthLighting(pack)(J2000_UNIX_MS)
    expect(new Uint8Array(pack)).toEqual(before)
  })
})

const root = resolve(import.meta.dir, '../..')
const packPath = process.env.ORBCRAFT_EARTH_LIGHTING ?? join(root, '../worldoforbcraft.github.io/assets/lighting/earth.bin')
const hasPack = existsSync(packPath)
type Rec = {utcMs:number, iso:string, sun:[number, number], moon:[number, number], illuminated:number, sunDistanceKm:number, moonDistanceKm:number, eop:string}

describe.skipIf(!hasPack)('published Earth lighting pack', () => {
  const file = hasPack ? readFileSync(packPath) : Buffer.alloc(0)
  const data = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer
  const reference = JSON.parse(readFileSync(join(root, 'tools/solar/lighting/reference.json'), 'utf8')) as {records:Rec[]}

  test('covers lightingRange and stays small', () => {
    const header = readEarthLightingHeader(data)
    expect(header.range).toEqual([...lightingRange])
    expect(data.byteLength).toBeLessThan(5 * 1024 * 1024)
    const light = createEarthLighting(data)
    expect(() => light(lightingRange[0] - 1)).toThrow(RangeError)
    expect(() => light(lightingRange[1] + 1)).toThrow(RangeError)
  })
  test('matches CSPICE + ERFA truth in every year 2000-2050', () => {
    const light = createEarthLighting(data)
    const years = new Set<number>()
    for (const r of reference.records) {
      const v = light(r.utcMs)
      years.add(new Date(r.utcMs).getUTCFullYear())
      expect(separation(v.sun, r.sun), r.iso).toBeLessThan(1e-5)
      expect(separation(v.moon, r.moon), r.iso).toBeLessThan(2e-5)
      expect(Math.abs(v.illuminated - r.illuminated), r.iso).toBeLessThan(1e-6)
      expect(Math.abs(v.sunDistanceKm - r.sunDistanceKm), r.iso).toBeLessThan(30)
      expect(Math.abs(v.moonDistanceKm - r.moonDistanceKm), r.iso).toBeLessThan(0.1)
      expect(v.sun[0]).toBeGreaterThanOrEqual(-180)
      expect(v.sun[0]).toBeLessThanOrEqual(180)
    }
    expect(years.size).toBe(51)
  })
  test('the leap second at the end of 2016 is a real second of rotation', () => {
    const light = createEarthLighting(data)
    const before = light(Date.UTC(2016, 11, 31, 23, 59, 59, 999)), after = light(Date.UTC(2017, 0, 1))
    // 1.001 s of time passes between these unix labels: the Sun's longitude falls by 1.001 s of the Earth's turn
    // (360.98564736629° a day of UT1) less the Sun's own eastward motion in right ascension (about 1.1° a day at the
    // December solstice); without the leap second it would fall by a thousandth of that.
    expect(before.sun[0] - after.sun[0]).toBeCloseTo(1.001 * (360.98564736629 - 1.1) / 86400, 5)
  })
  test('segments join continuously', () => {
    const header = readEarthLightingHeader(data)
    const light = createEarthLighting(data)
    const utcOf = (tt:number) => {
      let ms = J2000_UNIX_MS + (tt - 32.184 - 37) * 1000
      for (let k = 0; k < 2; k++) {
        let dat = 0
        for (const [start, seconds] of header.leapSeconds) if (ms >= start) dat = seconds
        ms = J2000_UNIX_MS + (tt - 32.184 - dat) * 1000
      }
      return ms
    }
    for (const name of ['sun', 'moon'] as const) {
      const b = header.bodies[name]
      let worst = 0, worstKm = 0
      for (let i = 1; i < b.segments; i++) {
        const at = utcOf(header.ttStart + i * b.segmentSeconds)
        if (at - 3 < header.range[0] || at + 1 > header.range[1]) continue
        const p = light(at - 3), a = light(at - 1), c = light(at + 1)
        // The seam's own jump: the step across it less the step just before it (the real motion).
        const lon = 2 * a[name][0] - p[name][0]
        worst = Math.max(worst, separation([lon > 180 ? lon - 360 : lon < -180 ? lon + 360 : lon, 2 * a[name][1] - p[name][1]], c[name]))
        const key = `${name}DistanceKm` as const
        worstKm = Math.max(worstKm, Math.abs(2 * a[key] - p[key] - c[key]) / c[key])
      }
      expect(worst, name).toBeLessThan(3e-5)
      expect(worstKm, name).toBeLessThan(3e-7)
    }
  })
})
