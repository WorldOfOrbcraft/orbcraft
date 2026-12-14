import {testContext} from './canvas-fixture'
import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {geoArea, geoEqualEarth, geoOrthographic, geoPath} from 'd3-geo'
import {geoMollweide} from 'd3-geo-projection'
import {splitAtAntimeridian, splitLayerAtAntimeridian} from '../../src/content/antimeridian.ts'
import {createRegionPainter, drawRegions, featurePaths, woundForSphere} from '../../src/overlays/index.ts'

// 0.18.0 lib-render (docs/render-0180.md, item 1): the painters read rings that wind round a pole without a split
// first. 0.17.0 found 57 of 96 such polygons (caps north and south, equatorial bands, written as d3 reads them)
// wound wrongly by the painters' planar turn; `splitLayerAtAntimeridian` was the way round it.

const wrap = (x: number) => ((x + 180) % 360 + 360) % 360 - 180
/** A closed ring once round the pole axis at about `lat`, running east (dir 1) or west (-1) from `start` (as in geometry-0170). */
const polarRing = (lat: number, dir: number, phase: number, start = -180, n = 90, wiggle = 4) => {
  const ring = Array.from({length: n}, (_, k) => {const t = k / n * 360; return [wrap(start + dir * t), lat + wiggle * Math.sin(t * 3 * Math.PI / 180 + phase)]})
  ring.push([...ring[0]])
  return ring
}
const reversed = (ring: number[][]) => [...ring].reverse()
/** Every case of geometry-0170's #108 test: 96 polygons wound for d3. */
const cases = () => {
  const out = []
  for (let phase = 0; phase < 6.28; phase += 0.8) for (const start of [-180, -97, 13, 150]) out.push(
    {type: 'Polygon' as const, coordinates: [polarRing(60, -1, phase, start)]},
    {type: 'Polygon' as const, coordinates: [polarRing(-60, 1, phase, start)]},
    {type: 'Polygon' as const, coordinates: [polarRing(30, 1, phase, start), polarRing(-30, -1, phase + 1, start + 40)]},
  )
  return out
}

/** A Path2D that keeps its subpaths, for measuring what a painter gives the canvas. */
class Rings {
  rings: number[][][] = []
  beginPath() {}
  moveTo(x: number, y: number) {this.rings.push([[x, y]])}
  lineTo(x: number, y: number) {this.rings.at(-1)?.push([x, y])}
  arc(x: number, y: number, r: number) {for (let k = 0; k < 64; k++) (k ? this.lineTo : this.moveTo).call(this, x + r * Math.cos(k / 32 * Math.PI), y + r * Math.sin(k / 32 * Math.PI))}
  closePath() {}
  rect() {}
  addPath(other: Rings) {this.rings.push(...other.rings)}
}
/**
 * The area the even-odd fill of a path covers, by the sum of its subpaths' absolute areas (nested holes count twice).
 * The painters' shared empty path may have been made by another test's stand-in: it has no rings.
 */
const covered = (path: Rings | Path2D) => ((path as Rings).rings ?? []).reduce((s: number, ring: number[][]) => {
  let a = 0
  for (let i = 0; i < ring.length; i++) {const p = ring[i], q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]}
  return s + Math.abs(a) / 2
}, 0)
let before: typeof Path2D
beforeAll(() => {before = globalThis.Path2D; Object.assign(globalThis, {Path2D: Rings})})
afterAll(() => {globalThis.Path2D = before})

/** A context that keeps the paths it fills. */
const context = (width = 600, height = 400) => {
  const filled: Path2D[] = []
  const transform = {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}
  return {
    filled, canvas: {width, height}, lineJoin: 'round', miterLimit: 10, globalCompositeOperation: 'source-over',
    save() {}, restore() {}, getTransform: () => transform, transform() {}, beginPath() {}, rect() {}, clip() {},
    fill(path: Path2D) {filled.push(path)}, stroke() {}, fillText() {}, measureText: (text: string) => ({width: text.length * 6}),
  }
}
const layerOf = (geometries: { type: "Polygon"; coordinates: number[][][]; }[]) => ({id: 'polar', title: {en: 'Polar'}, frame: 'earth' as const, claims: [],
  regions: geometries.map((geometry, i: number) => ({id: `r${i}`, name: {en: `r${i}`}, geometry}))})
const projections = () => [geoOrthographic().rotate([20, -40]).translate([300, 200]).scale(180), geoEqualEarth().translate([300, 200]).scale(100), geoMollweide().translate([300, 200]).scale(100)]

describe('the painters read rings round a pole (0.18.0)', () => {
  test('woundForSphere: 0 of 96 polar polygons wound wrongly by default; 57 as in 0.17.0 with polar: false', () => {
    let now = 0, then = 0, n = 0
    for (const source of cases()) {
      n++
      const want = geoArea(source)
      if (Math.abs(geoArea(woundForSphere(source)) - want) > 1e-6 * want) now++
      if (Math.abs(geoArea(woundForSphere(source, false)) - want) > 1e-3) then++
      // Whichever way the rings run: the nearer cap, the band.
      const flipped = {type: 'Polygon' as const, coordinates: source.coordinates.map(reversed)}
      expect(Math.abs(geoArea(woundForSphere(flipped)) - want)).toBeLessThan(1e-6 * want)
      // The input is not changed, and a polygon wound for d3 already comes back as it is.
      expect(woundForSphere(source)).toBe(source)
    }
    expect([n, now, then]).toEqual([96, 0, 57])
  })
  test('drawRegions and createRegionPainter fill what d3 draws of the source, unsplit, under three maps', () => {
    const sources = cases(), layer = layerOf(sources), painter = createRegionPainter(layer)
    let compared = 0, worst = 0
    for (const projection of projections()) {
      const want = sources.map(source => {const path = new Rings(); geoPath(projection, path)(source); return covered(path)})
      const ctx = context()
      const paths = drawRegions(testContext(ctx), projection, layer, {strokeWidth: 0, unculled: true})
      const painted = context()
      painter.draw(testContext(painted), projection, {strokeWidth: 0})
      const drawn = new Map(painted.filled.map(path => [path, covered(path)]))
      for (let i = 0; i < sources.length; i++) {
        const a = covered(paths[i].path), b = want[i]
        worst = Math.max(worst, Math.abs(a - b) / Math.max(b, 100))
        compared++
      }
      // The painter fills the regions it sees; each has d3's area of its source.
      const areas = [...drawn.values()].sort((x, y) => x - y), wanted = want.filter(a => a > 0.5).sort((x, y) => x - y)
      expect(areas.length).toBe(wanted.length)
      areas.forEach((a, k) => expect(Math.abs(a - wanted[k])).toBeLessThan(2e-3 * Math.max(wanted[k], 100)))
    }
    expect(compared).toBe(288)
    expect(worst).toBeLessThan(2e-3)
  })
  test("polar: 'd3' keeps caps larger than a hemisphere, as d3 reads them; 'nearer' takes the smaller cap", () => {
    let bad = 0, n = 0
    for (let phase = 0; phase < 6.28; phase += 0.8) for (const start of [-180, -97, 13, 150]) for (const lat of [-60, -20, 20, 60]) for (const dir of [1, -1]) {
      const source = {type: 'Polygon' as const, coordinates: [polarRing(lat, dir, phase, start)]}
      n++
      const want = geoArea(source)
      if (Math.abs(geoArea(woundForSphere(source, 'd3')) - want) > 1e-9 * want) bad++
      expect(geoArea(woundForSphere(source))).toBeLessThan(2 * Math.PI)
    }
    expect([n, bad]).toEqual([256, 0])
    const big = {type: 'Polygon' as const, coordinates: [polarRing(-20, -1, 0)]}
    const ctx = context(), projection = geoEqualEarth().translate([300, 200]).scale(100)
    const layer = layerOf([big])
    drawRegions(testContext(ctx), projection, layer, {strokeWidth: 0, polar: 'd3', unculled: true})
    const wide = new Rings(); geoPath(projection, wide)(big)
    expect(Math.abs(covered(ctx.filled[0]) - covered(wide))).toBeLessThan(1e-6 * covered(wide))
    // The default reading of the same layer is kept apart (another key) and is the smaller southern cap.
    const again = context()
    drawRegions(testContext(again), projection, layer, {strokeWidth: 0, unculled: true})
    expect(covered(again.filled[0])).toBeLessThan(covered(wide) / 2)
    const painter = createRegionPainter(layer, {polar: 'd3'}), painted = context()
    painter.draw(testContext(painted), projection, {strokeWidth: 0})
    expect(Math.abs(covered(painted.filled[0]) - covered(wide))).toBeLessThan(1e-6 * covered(wide))
  })
  test('layers split at the antimeridian are read as before: their pole closures are steps of the plane', () => {
    for (const caps of ['nearer', 'd3'] as const) for (const source of [...cases(), {type: 'Polygon' as const, coordinates: [polarRing(-20, -1, 0)]}]) {
      const split = splitAtAntimeridian(source, {caps})
      expect(woundForSphere(split)).toEqual(woundForSphere(split, false))
    }
    const layer = splitLayerAtAntimeridian(layerOf([{type: 'Polygon', coordinates: [polarRing(-20, -1, 0)]}]), {caps: 'd3'})
    expect(geoArea(woundForSphere(layer.regions[0].geometry))).toBeGreaterThan(2 * Math.PI)
  })
  test('featurePaths reads polar rings the same way, and keeps each reading apart', () => {
    const projection = geoEqualEarth().translate([300, 200]).scale(100)
    for (const source of cases()) {
      const want = new Rings(); geoPath(projection, want)(source)
      const flipped = {type: 'Polygon' as const, coordinates: source.coordinates.map(reversed)}
      expect(Math.abs(covered(featurePaths(projection)(flipped)) - covered(want))).toBeLessThan(2e-3 * Math.max(covered(want), 100))
    }
    const big = {type: 'Feature' as const, properties: {}, geometry: {type: 'Polygon' as const, coordinates: [polarRing(-20, -1, 0)]}}
    const nearer = featurePaths(projection)(big), asD3 = featurePaths(projection, {polar: 'd3'})(big)
    expect(asD3).not.toBe(nearer)
    expect(covered(asD3)).toBeGreaterThan(covered(nearer))
  })
  test('plain regions are wound exactly as before', () => {
    const square = {type: 'Polygon' as const, coordinates: [[[10, 10], [20, 10], [20, 20], [10, 20], [10, 10]], [[12, 12], [12, 14], [14, 14], [14, 12], [12, 12]]]}
    const across = {type: 'MultiPolygon' as const, coordinates: [[[[170, 0], [-170, 0], [-170, 10], [170, 10], [170, 0]]]]}
    for (const g of [square, across]) for (const mode of ['nearer', 'd3'] as const) expect(woundForSphere(g, mode)).toEqual(woundForSphere(g, false))
  })
})
