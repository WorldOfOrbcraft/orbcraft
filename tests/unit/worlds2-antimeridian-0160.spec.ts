import {testContext} from './canvas-fixture'
import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {geoArea, geoContains, geoEquirectangular, geoOrthographic} from 'd3-geo'
import {isSeamEdge, isSeamStep, splitAtAntimeridian, splitLayerAtAntimeridian} from '../../src/content/antimeridian.ts'
import {
  buildRegionTopology, checkRegionTopology, decodeRegionTopology, encodeRegionTopology, refineRegionLayer, regionAt, topologyToLayers,
} from '../../src/content/index.ts'
import {createRegionPainter, drawRegions} from '../../src/overlays/regions.ts'
import {RecordedPath} from '../fixtures/canvas'

// 0.16.0 lib-worlds2 (docs/worlds2-0160.md, #78): polygons written for the sphere (crossing the antimeridian, rings
// round a pole, world-atlas's Antarctica) made into a partition of the lon/lat plane that the whole region pipeline
// takes. Proof: the audit finds nothing, every source vertex is kept, planar areas are conserved to 1e-9, d3's
// spherical areas and point tests agree with the source, the layer goes through topology, encoding, decoding and
// refinement clean, and the painters stroke no seam.
const generator = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647
const random = generator(78)
const jag = (n: number, size: number) => Array.from({length: n + 1}, (_, k) => k === 0 || k === n ? 0 : (random() - 0.5) * size)
/** Points from a to b (unwrapped lon/lat) every `step` degrees, moved off the line by up to `size`. */
function edge(a: number[], b: number[], step: number, size: number) {
  const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)), off = jag(n, size)
  const nx = -(b[1] - a[1]), ny = b[0] - a[0], len = Math.hypot(nx, ny)
  return Array.from({length: n + 1}, (_, k) => [a[0] + (b[0] - a[0]) * k / n + off[k] * nx / len, a[1] + (b[1] - a[1]) * k / n + off[k] * ny / len])
}
const rev = (line: number[][]) => [...line].reverse()
const chain = (...lines: number[][][]) => {const out = []; for (const line of lines) out.push(...(out.length ? line.slice(1) : line)); return out}
const wrap = (ring: number[][]) => ring.map(([x, y]) => [x > 180 ? x - 360 : x < -180 ? x + 360 : x, y])
const shoelace = (ring: number[][]) => {let s = 0; for (let i = 0; i + 1 < ring.length; i++) s += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]; return s / 2}
/** Planar area south of a curve that runs once round the pole axis (unwrapped, any direction), in deg². */
const southOf = (curve: number[][]) => {let s = 0; for (let i = 0; i + 1 < curve.length; i++) s += (curve[i + 1][0] - curve[i][0]) * ((curve[i][1] + curve[i + 1][1]) / 2 + 90); return Math.abs(s)}

// Unwrapped source rings, wound as d3 reads a sphere (the region on the right of every ring).
const mAB = edge([160, 66], [190, 66], 0.5, 0.6), wA = edge([160, 60], [160, 66], 0.5, 0.4), wB = edge([160, 66], [160, 72], 0.5, 0.4)
const southA = edge([190, 60], [160, 60], 0.5, 0.5), eastA = edge([190, 66], [190, 60], 0.5, 0.4)
const northB = edge([160, 72], [190, 72], 0.5, 0.5), eastB = edge([190, 72], [190, 66], 0.5, 0.4)
const westC = edge([150, 60], [150, 72], 0.5, 0.4), northC = edge([150, 72], [160, 72], 0.5, 0.3), southC = edge([160, 60], [150, 60], 0.5, 0.3)
const ringA = chain(wA, mAB, eastA, southA), ringB = chain(wB, northB, eastB, rev(mAB)), ringC = chain(westC, northC, rev(wB), rev(wA), southC)
// Holes run the other way round (counter-clockwise), as d3 reads them.
const lake = chain(edge([178, 62], [183, 62], 0.5, 0.2), edge([183, 62], [183, 64], 0.5, 0.2), edge([183, 64], [178, 64], 0.5, 0.2), edge([178, 64], [178, 62], 0.5, 0.2))
// Antarctica as world-atlas writes it: a ring at -89.999 running west, the coast as the second ring running east, from -180.
const tiny = Array.from({length: 241}, (_, k) => [180 - k * 1.5, -89.999])
const coast = chain(edge([-180, -70], [180, -70], 1, 6))
const arctic = chain(edge([180, 80], [-180, 80], 1, 5))
const bandLow = chain(edge([175, -5], [-185, -5], 0.75, 2)), bandHigh = chain(edge([-185, 5], [175, 5], 0.75, 2))
const strait = chain(edge([178, -1], [182, -1], 0.5, 0.2), edge([182, -1], [182, 1], 0.5, 0.2), edge([182, 1], [178, 1], 0.5, 0.2), edge([178, 1], [178, -1], 0.5, 0.2))
const square = [[10, 10], [10, 20], [20, 20], [20, 10], [10, 10]]
// B's north edge passes 180: write that vertex as -180, as world-atlas does where a ring meets the antimeridian.
const writtenB = wrap(ringB).map(p => p[0] === 180 && p[1] > 71 ? [-180, p[1]] : p)
const sources = [
  {id: 'a', unwrapped: [ringA, lake], geometry: {type: 'Polygon' as const, coordinates: [wrap(ringA), wrap(lake)]}, area: Math.abs(shoelace(ringA)) - Math.abs(shoelace(lake))},
  {id: 'b', geometry: {type: 'Polygon' as const, coordinates: [writtenB]}, area: Math.abs(shoelace(ringB))},
  {id: 'c', geometry: {type: 'Polygon' as const, coordinates: [wrap(ringC)]}, area: Math.abs(shoelace(ringC))},
  {id: 'antarctica', geometry: {type: 'Polygon' as const, coordinates: [tiny, wrap(coast)]}, area: southOf(coast) - southOf(tiny)},
  {id: 'arctic', geometry: {type: 'Polygon' as const, coordinates: [wrap(arctic)]}, area: 360 * 180 - southOf(arctic)},
  {id: 'band', geometry: {type: 'Polygon' as const, coordinates: [wrap(bandLow), wrap(bandHigh), wrap(strait)]}, area: southOf(bandHigh) - southOf(bandLow) - Math.abs(shoelace(strait))},
  {id: 'plain', geometry: {type: 'Polygon' as const, coordinates: [square]}, area: 100},
]
const layer = {id: 'world', title: {en: 'World'}, frame: 'earth' as const, claims: [], regions: sources.map(({id, geometry}) => ({id, name: {en: id}, geometry}))}
const polygonsOf = (g: GeoJSON.Polygon | GeoJSON.MultiPolygon) => g.type === 'Polygon' ? [g.coordinates] : g.coordinates
const planar = (g: GeoJSON.Polygon | GeoJSON.MultiPolygon) => polygonsOf(g).reduce((s: number, polygon) => s + Math.abs(shoelace(polygon[0])) - polygon.slice(1).reduce((h: number, r: number[][]) => h + Math.abs(shoelace(r)), 0), 0)
/** Wound for d3: exteriors clockwise in lon/lat with north up, holes counter-clockwise. */
const forD3 = (g: GeoJSON.Polygon | GeoJSON.MultiPolygon) => ({type: 'MultiPolygon' as const, coordinates: polygonsOf(g).map(p => p.map((r: number[][], h: number) => (h === 0 ? shoelace(r) > 0 : shoelace(r) < 0) ? rev(r) : r))})

const split = splitLayerAtAntimeridian(layer)

describe('splitting at the antimeridian and closing along the poles', () => {
  test('the source is the sphere d3 reads', () => {
    for (const s of sources) expect(geoArea(s.geometry), s.id).toBeLessThan(2 * Math.PI)
    expect(geoArea(sources[3].geometry)).toBeGreaterThan(0.2)
  })

  test('a partition of the plane: audit clean, inside the lon/lat rectangle, regions that need no cut kept', () => {
    expect(checkRegionTopology(split, {tolerance: 1e-9})).toEqual([])
    expect(checkRegionTopology(layer, {tolerance: 1e-9}).length).toBeGreaterThan(0)
    for (const region of split.regions) for (const polygon of polygonsOf(region.geometry)) for (const ring of polygon) for (const [x, y] of ring) {
      expect(Math.abs(x)).toBeLessThanOrEqual(180)
      expect(Math.abs(y)).toBeLessThanOrEqual(90)
    }
    expect(split.regions[2]).toBe(layer.regions[2])
    expect(split.regions[6]).toBe(layer.regions[6])
    expect(splitAtAntimeridian(layer.regions[6].geometry)).toBe(layer.regions[6].geometry)
    // A and B share the border that crosses 180 and the vertex on it; C is unchanged and still their neighbour.
    expect(polygonsOf(split.regions[0].geometry).length).toBe(2)
    expect(polygonsOf(split.regions[1].geometry).length).toBe(2)
  })

  test('every source vertex is kept as it was (±180 written with the sign of its side)', () => {
    sources.forEach((s, i) => {
      const out = new Set()
      for (const polygon of polygonsOf(split.regions[i].geometry)) for (const ring of polygon) for (const [x, y] of ring) out.add(`${x},${y}`)
      for (const polygon of polygonsOf(s.geometry)) for (const ring of polygon) for (const [x, y] of ring) {
        // world-atlas's ring at -89.999 and the band's are kept too; a vertex on ±180 may be written with either sign.
        expect(out.has(`${x},${y}`) || Math.abs(x) === 180 && out.has(`${-x},${y}`), `${s.id} ${x},${y}`).toBe(true)
      }
    })
  })

  test('planar areas are conserved to 1e-9; spherical ones as d3 reads them to 1e-7', () => {
    sources.forEach((s, i) => {
      const area = planar(split.regions[i].geometry)
      expect(Math.abs(area - s.area) / s.area, s.id).toBeLessThan(1e-9)
      const before = geoArea(s.geometry), after = geoArea(forD3(split.regions[i].geometry))
      expect(Math.abs(after - before) / before, s.id).toBeLessThan(1e-7)
    })
  })

  test('points lie in the same region as d3 finds on the sphere', () => {
    const wrapped = sources.map(s => s.geometry)
    let tested = 0, inside = 0
    for (let k = 0; k < 4000; k++) {
      const p = [random() * 360 - 180, Math.asin(random() * 2 - 1) * 180 / Math.PI]
      const expected = wrapped.findIndex(g => geoContains(g, p as [number, number]))
      // Away from every border: the same answer 0.05° away in four directions.
      const near = [[0.05, 0], [-0.05, 0], [0, 0.05], [0, -0.05]].map(([dx, dy]) => wrapped.findIndex(g => geoContains(g, [p[0] + dx, Math.max(-90, Math.min(90, p[1] + dy))])))
      if (near.some(n => n !== expected)) continue
      tested++
      if (expected >= 0) inside++
      expect(regionAt(split, p)?.id ?? null).toBe(expected >= 0 ? sources[expected].id : null)
    }
    expect(tested).toBeGreaterThan(3500)
    expect(inside).toBeGreaterThan(400)
  })

  test('topology, encoding, decoding and refinement keep it clean', () => {
    const topology = buildRegionTopology(split)
    const decoded = topologyToLayers(decodeRegionTopology(encodeRegionTopology(topology, {digits: 7, version: 2})).topology)[0]
    expect(checkRegionTopology(decoded, {tolerance: 1e-6})).toEqual([])
    const refined = refineRegionLayer(split, {maxSegment: 0.2, seed: 'w78', lock: e => isSeamEdge(e.a, e.b)})
    expect(checkRegionTopology(refined.layer, {tolerance: 1e-9})).toEqual([])
    expect(refined.stats.locked).toBeGreaterThan(0)
    // The seams stay straight: each seam edge of the split layer is an edge of the refined one.
    const edges = (layer: import('../../src/content/types').RegionLayer) => {
      const out = new Set()
      for (const region of layer.regions) for (const polygon of polygonsOf(region.geometry)) for (const ring of polygon) for (let k = 1; k < ring.length; k++) {
        const a = ring[k - 1], b = ring[k]
        if (isSeamEdge(a, b)) out.add([a, b].map(String).sort().join('|'))
      }
      return out
    }
    const before = edges(split), after = edges(refined.layer)
    expect(before.size).toBeGreaterThan(5)
    for (const key of before) expect(after.has(key)).toBe(true)
  })

  test('mistakes are named', () => {
    const twice = Array.from({length: 73}, (_, k) => [((k * 10) % 360) - 180, 40 + (k % 2)])
    twice.push(twice[0])
    expect(() => splitAtAntimeridian({type: 'Polygon', coordinates: [twice]})).toThrow(RangeError)
    const ring = (lat: number) => [...Array.from({length: 37}, (_, k) => [180 - k * 10, lat])]
    expect(() => splitAtAntimeridian({type: 'Polygon', coordinates: [ring(10), ring(20), ring(30)]})).toThrow(/more than two/)
  })
})

describe('the painters stroke no seam', () => {
  type Ops = (['M' | 'L', number, number] | ['Z'])[]
  // The shared path double (tests/fixtures/canvas.ts), its calls read as moves, lines and closes.
  const opsOf = (path: RecordedPath): Ops => {
    const out: Ops = [], c = path.calls
    for (let i = 0; i < c.length;) {
      const code = c[i]
      if (code === 'Z') {out.push(['Z']); i++}
      else if (code === 'M' || code === 'L') {out.push([code, c[i + 1] as number, c[i + 2] as number]); i += 3}
      else i += ({A: 4, R: 5, C: 7, Q: 5} as Record<string, number>)[code as string]
    }
    return out
  }
  let before: typeof Path2D
  beforeAll(() => {before = globalThis.Path2D; Object.assign(globalThis, {Path2D: RecordedPath})})
  afterAll(() => {globalThis.Path2D = before})
  const canvas = (width: number, height: number, strokes: Ops[]) => {
    let transform = {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}
    return new Proxy({canvas: {width, height}, getTransform: () => transform, setTransform() {}, transform(a: number, b: number, c: number, d: number, e: number, f: number) {transform = {a, b, c, d, e, f}},
      save() {}, restore() {}, stroke(path: RecordedPath) {strokes.push(opsOf(path))}, measureText: (text: string) => ({width: text.length * 6})},
    {get: (t, key) => key in t ? Reflect.get(t, key) : () => {}, set: () => true})
  }
  /** Stroked segments that run along the antimeridian or a pole, in lon/lat through `invert`. */
  const seamSegments = (strokes: Ops[], invert: (p: [number, number]) => [number, number] | null) => {
    let count = 0
    for (const ops of strokes) for (let k = 1; k < ops.length; k++) {
      if (ops[k][0] !== 'L' || ops[k - 1][0] === 'Z') continue
      const a = invert([ops[k - 1][1]!, ops[k - 1][2]!] ), b = invert([ops[k][1]!, ops[k][2]!] )
      if (!a || !b || Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6) continue
      const meridian = Math.abs(Math.abs(a[0]) - 180) < 1e-6 && Math.abs(Math.abs(b[0]) - 180) < 1e-6
      const pole = Math.abs(Math.abs(a[1]) - 90) < 1e-6 && Math.abs(Math.abs(b[1]) - 90) < 1e-6
      if (meridian || pole) count++
    }
    return count
  }
  const views: [string, () => import('d3-geo').GeoProjection, {straightEdges?: boolean}][] = [
    ['turned globe', () => geoOrthographic().rotate([-180, -30]).scale(300).translate([400, 300]), {}],
    ['turned plate carrée', () => geoEquirectangular().rotate([-180, 0]).scale(800 / (2 * Math.PI)).translate([400, 200]), {}],
    ['plate carrée, straight edges', () => geoEquirectangular().scale(800 / (2 * Math.PI)).translate([400, 200]), {straightEdges: true}],
  ]
  for (const [name, make, painterOptions] of views) test(`createRegionPainter, ${name}: borders and outlines`, () => {
    const projection = make()
    const transformed = !!painterOptions.straightEdges
    const invert = transformed ? (p: [number, number]) => p : (p: [number, number]) => projection.invert!(p)
    const without: Ops[] = [], withSeams: Ops[] = []
    const style = {hovered: 'a', selected: 'antarctica'}
    createRegionPainter(split, painterOptions).draw(testContext(canvas(800, 600, without)), projection, style)
    createRegionPainter(split, {...painterOptions, seams: isSeamStep}).draw(testContext(canvas(800, 600, withSeams)), projection, style)
    expect(seamSegments(without, invert)).toBeGreaterThan(0)
    expect(seamSegments(withSeams, invert)).toBe(0)
    // The outline of one region alone.
    const outlined: Ops[] = []
    createRegionPainter(split, {...painterOptions, seams: isSeamStep}).outline(testContext(canvas(800, 600, outlined)), projection, ['b', 'arctic'])
    expect(outlined.length).toBe(2)
    expect(outlined.every(ops => ops.length > 10)).toBe(true)
    expect(seamSegments(outlined, invert)).toBe(0)
  })
  test('drawRegions', () => {
    const projection = geoOrthographic().rotate([-180, -30]).scale(300).translate([400, 300])
    const without: Ops[] = [], withSeams: Ops[] = []
    drawRegions(testContext(canvas(800, 600, without)), projection, split, {unculled: true})
    drawRegions(testContext(canvas(800, 600, withSeams)), projection, split, {unculled: true, seams: isSeamStep})
    expect(seamSegments(without, (p: [number, number]) => projection.invert!(p))).toBeGreaterThan(0)
    expect(seamSegments(withSeams, (p: [number, number]) => projection.invert!(p))).toBe(0)
    expect(withSeams.length).toBe(without.length)
  })
})
