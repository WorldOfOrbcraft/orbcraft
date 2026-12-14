import {afterAll, beforeAll, expect, test} from 'bun:test'
import {geoArea, geoEqualEarth} from 'd3-geo'
import {featurePaths, woundForSphere} from '../../src/overlays/index.ts'

// 0.19.0 lib-geometry (docs/geometry-0190.md, #125): `polar: 'north' | 'south'`, or a function per geometry, says which
// pole a ring round the pole axis bounds the cap of, whichever is nearer and whichever way the ring runs.
const wrap = (x: number) => ((x + 180) % 360 + 360) % 360 - 180
const polarRing = (lat: number, dir: number, phase = 0, start = -180, n = 90, wiggle = 4) => {
  const ring = Array.from({length: n}, (_, k) => {const t = k / n * 360; return [wrap(start + dir * t), lat + wiggle * Math.sin(t * 3 * Math.PI / 180 + phase)]})
  ring.push([...ring[0]])
  return ring
}
/** The area of the cap north of latitude `lat` (steradians). */
const northOf = (lat: number) => 2 * Math.PI * (1 - Math.sin(lat * Math.PI / 180))
class Rings {
  rings: number[][][] = []
  beginPath() {}
  moveTo(x: number, y: number) {this.rings.push([[x, y]])}
  lineTo(x: number, y: number) {this.rings.at(-1)?.push([x, y])}
  arc() {}
  closePath() {}
  rect() {}
  addPath(other: Rings) {this.rings.push(...other.rings)}
}
let before: typeof Path2D
beforeAll(() => {before = globalThis.Path2D; Object.assign(globalThis, {Path2D: Rings})})
afterAll(() => {globalThis.Path2D = before})

test('north and south choose the cap, whichever pole is nearer and whichever way the ring runs', () => {
  for (const lat of [-60, -20, 0, 20, 60]) for (const dir of [1, -1]) for (const start of [-180, 13]) {
    const g = {type: 'Polygon' as const, coordinates: [polarRing(lat, dir, 0.7, start, 90, 0)]}
    expect(geoArea(woundForSphere(g, 'north'))).toBeCloseTo(northOf(lat), 2)
    expect(geoArea(woundForSphere(g, 'south'))).toBeCloseTo(4 * Math.PI - northOf(lat), 2)
    // `nearer` is the smaller of the two, as before.
    expect(geoArea(woundForSphere(g))).toBeCloseTo(Math.min(northOf(lat), 4 * Math.PI - northOf(lat)), 2)
  }
})

test('a hole round the pole, bands and plain rings', () => {
  // A northern sea reaching to 20°S with an ice cap at 80°N as its hole.
  const sea = {type: 'Polygon' as const, coordinates: [polarRing(-20, 1, 0, -180, 90, 0), polarRing(80, 1, 0, -180, 90, 0)]}
  // Two rings round the pole are a band whichever pole is asked for.
  expect(geoArea(woundForSphere(sea, 'north'))).toBeCloseTo(northOf(-20) - northOf(80), 2)
  expect(geoArea(woundForSphere(sea, 'south'))).toBeCloseTo(northOf(-20) - northOf(80), 2)
  const square = {type: 'Polygon' as const, coordinates: [[[10, 10], [20, 10], [20, 20], [10, 20], [10, 10]]]}
  for (const mode of ['north', 'south', () => 'south' as const] as const) expect(woundForSphere(square, mode)).toEqual(woundForSphere(square, false))
})

test('a function chooses per geometry, and featurePaths keeps each reading apart', () => {
  const cap = {type: 'Polygon' as const, coordinates: [polarRing(-20, 1, 0, -180, 90, 0)]}, other = {type: 'Polygon' as const, coordinates: [polarRing(-20, -1, 0, -180, 90, 0)]}
  const choose: import('../../src/overlays/regions').PolarRings = g => g === cap ? 'north' : 'south'
  expect(geoArea(woundForSphere(cap, choose))).toBeCloseTo(northOf(-20), 2)
  expect(geoArea(woundForSphere(other, choose))).toBeCloseTo(4 * Math.PI - northOf(-20), 2)
  const projection = geoEqualEarth().translate([300, 200]).scale(100)
  const paths = (['nearer', 'north', 'south', choose, () => 'north'] satisfies import('../../src/overlays/regions').PolarRings[]).map(polar => featurePaths(projection, {polar})(cap))
  expect(new Set(paths).size).toBe(5)
  // The same function finds its path again.
  expect(featurePaths(projection, {polar: choose})(cap)).toBe(featurePaths(projection, {polar: choose})(cap))
})
