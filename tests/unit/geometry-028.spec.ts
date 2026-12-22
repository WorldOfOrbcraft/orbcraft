// geometry-028 (docs/geometry-028.md): Douglas–Peucker measured against the great-circle arcs d3 draws, in the display
// detail of zoom and drag previews, and the view culling of `drawVectors`.
import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import type {Position} from '../../src/core/geojson'
import {lcg} from '../../src/core/random.ts'
import {douglasPeucker, douglasPeuckerWeights, keptPoints, maskOfWeights, sphericalDouglasPeucker, sphericalDouglasPeuckerWeights} from '../../src/geometry/simplify.ts'
import {mapDisplayDetail} from '../../src/geometry/mapDisplayDetail.ts'
import {createProjection} from '../../src/core/projection.ts'
import {drawVectors} from '../../src/render/vectors.ts'
import {viewGeometry} from '../../src/overlays/viewGeometry.ts'
import type {VectorLayer} from '../../src/core/types.ts'
import {RecordedPath} from '../fixtures/canvas'
import {arcDistance, worstDeviation} from '../../tools/perf/geometry-028-arc.ts'

const wrap = (lon: number) => ((lon + 540) % 360) - 180
function walk(seed: number, n: number, lon: number, lat: number, step: number): Position[] {
  const random = lcg(seed), out: Position[] = []
  let heading = random() * 2 * Math.PI
  for (let k = 0; k < n; k++) {
    out.push([wrap(lon), lat])
    heading += (random() - 0.5) * 0.8
    lon += step * Math.cos(heading) / Math.max(0.2, Math.cos(lat * Math.PI / 180)); lat = Math.max(-89, Math.min(89, lat + step * Math.sin(heading)))
  }
  return out
}
const parallel = (lat: number, west: number, span: number, step: number): Position[] =>
  Array.from({length: Math.floor(span / step) + 1}, (_, k) => [wrap(west + k * step), lat])
const tolerances = [2, 0.5, 0.1, 0.02]
const lines: [string, Position[]][] = [
  ['coast near the equator', walk(1, 3000, 10, 0, 0.01)],
  ['coast at 70°S across the antimeridian', walk(2, 3000, 175, -70, 0.02)],
  ['route round the north pole', walk(3, 3000, 0, 86, 0.05)],
  ['parallel at 60°N, 340° long', parallel(60, -170, 340, 2)],
  ['parallel at 45°S over the antimeridian', parallel(-45, 100, 200, 1)],
  ['equator from -100 to 100 (more than half way round)', parallel(0, -100, 200, 5)],
]

describe('sphericalDouglasPeuckerWeights', () => {
  test('every dropped point lies within the tolerance of the great-circle edge that replaces it', () => {
    for (const [name, line] of lines) for (const t of tolerances) {
      const mask = maskOfWeights(sphericalDouglasPeuckerWeights(line), t)
      const worst = worstDeviation(line, mask)
      if (worst > t * 1.01) throw new Error(`${name} at ${t}°: a dropped point lies ${worst}° from its edge`)
    }
  })
  test('the planar measure in degrees does not hold that (why 0.28 changed the display detail)', () => {
    const line = parallel(60, -170, 340, 2), mask = douglasPeucker(line, 2)
    expect(keptPoints(line, mask)).toEqual([[-170, 60], [170, 60]])
    expect(worstDeviation(line, mask)).toBeGreaterThan(20)
  })
  test('weights threshold to nested masks that keep the ends and the kept points, the same as the mask function', () => {
    const line = walk(4, 2000, -30, 40, 0.05), keep = (i: number) => i % 500 === 0
    const weights = sphericalDouglasPeuckerWeights(line, {keep})
    let previous: Uint8Array | null = null
    for (const t of [5, 1, 0.2, 0.05, 0.01]) {
      const mask = maskOfWeights(weights, t)
      expect(Array.from(mask)).toEqual(Array.from(sphericalDouglasPeucker(line, t, {keep})))
      expect([mask[0], mask[line.length - 1]]).toEqual([1, 1])
      for (let i = 0; i < line.length; i += 500) expect(mask[i]).toBe(1)
      if (previous) for (let i = 0; i < mask.length; i++) if (previous[i]) expect(mask[i]).toBe(1)
      previous = mask
    }
  })
  test('at short range it weighs as the planar measure does', () => {
    // A small coast near the equator: the arcs are the chords to within far less than the tolerances.
    const line = walk(5, 1500, 20, 0.5, 0.002)
    const planar = douglasPeuckerWeights(line), sphere = sphericalDouglasPeuckerWeights(line)
    for (const t of [0.05, 0.01]) {
      const a = maskOfWeights(planar, t), b = maskOfWeights(sphere, t)
      let differ = 0, kept = 0
      for (let i = 0; i < a.length; i++) {kept += a[i]; if (a[i] !== b[i]) differ++}
      expect(differ).toBeLessThanOrEqual(Math.max(2, kept * 0.02))
    }
  })
  test('rings, poles, repeated and non-finite points', () => {
    const ring = parallel(-75, -180, 359, 1); ring.push(ring[0])
    const mask = sphericalDouglasPeucker(ring, 1, {ring: true})
    expect(mask.length).toBe(ring.length)
    expect(mask[0]).toBe(1); expect(mask[ring.length - 1]).toBe(1)
    expect(keptPoints(ring, mask).length).toBeGreaterThan(8)
    const polar: Position[] = [[0, 80], [0, 90], [90, 90], [180, 80], [-90, 89.9999], [0, 80]]
    for (const w of sphericalDouglasPeuckerWeights(polar)) expect(Number.isNaN(w)).toBe(false)
    const flat: Position[] = Array.from({length: 50}, () => [10, 10])
    expect(Array.from(sphericalDouglasPeucker(flat, 0.1)).filter(Boolean).length).toBe(2)
    const broken: Position[] = [[0, 0], [1, NaN], [2, 0.5], [3, 0], [NaN, 1], [5, 0]]
    const out = sphericalDouglasPeucker(broken, 0.1)
    expect(out.length).toBe(broken.length)
    expect([out[0], out[5]]).toEqual([1, 1])
  })
  // A plain, slow statement of the measure (east and north from the trigonometry of each point, the arc's pole
  // normalised, every point measured, ranges searched by recursion), against which the table, the unnormalised
  // pole and the bound that skips points of the library kernel are checked.
  function referenceWeights(points: Position[], ring = false, keep?: (i: number) => boolean, count = points.length): number[] {
    const R = Math.PI / 180, unit = (p: Position) => [Math.cos(p[1] * R) * Math.cos(p[0] * R), Math.cos(p[1] * R) * Math.sin(p[0] * R), Math.sin(p[1] * R)]
    const sub = (a: number[], b: number[]) => a.map((v, i) => v - b[i]), dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
    const measure = (k: number, v: number[]) => {
      const lon = points[k][0] * R, lat = points[k][1] * R, c = Math.abs(Math.cos(lat))
      if (c < 1e-12) return dot(v, v)
      const east = [-Math.sin(lon), Math.cos(lon), 0].map(x => x * Math.sign(Math.cos(lat)))
      const north = cross(unit(points[k]), east)
      return dot(v, east) ** 2 * Math.min(1 / (c * c), 1e4) + dot(v, north) ** 2
    }
    const nearer = (k: number, a: number[], b: number[]) => {
      const p = unit(points[k]), va = sub(p, a), vb = sub(p, b)
      return dot(va, va) <= dot(vb, vb) ? measure(k, va) : measure(k, vb)
    }
    const u = (i: number) => unit(points[i === count ? 0 : i])
    const weights = new Array(count + (ring ? 1 : 0)).fill(Infinity)
    let far = -1
    if (ring) for (let k = 1, best = 0; k < count; k++) {const d = nearer(k, u(0), u(0)); if (far < 0) far = k; if (d > best) {best = d; far = k}}
    const last = ring ? count : count - 1, anchors = [0]
    for (let k = 1; k < last; k++) if (k === far || keep?.(k)) anchors.push(k)
    anchors.push(last)
    const split = (a: number, b: number): void => {
      if (b - a < 2) return
      const A = u(a), B = u(b), raw = cross(A, B), length = Math.sqrt(dot(raw, raw)), n = raw.map(x => x / length)
      let d = -1, best = -1
      for (let k = a + 1; k < b; k++) {
        const p = unit(points[k])
        const e = length > 1e-12 && dot(p, cross(n, A)) >= 0 && dot(p, cross(B, n)) >= 0 ? measure(k, n.map(x => x * dot(p, n))) : nearer(k, A, B)
        if (e > d) {d = e; best = k}
      }
      weights[best] = Math.min(d / R / R, weights[a], weights[b])
      split(a, best); split(best, b)
    }
    for (let i = 1; i < anchors.length; i++) split(anchors[i - 1], anchors[i])
    return weights
  }
  test('weighs as a plain statement of the measure: coasts, poles, micro-steps, rings, kept points, count', () => {
    const near = (a: ArrayLike<number>, b: ArrayLike<number>) => {
      expect(a.length).toBe(b.length)
      // As distances in degrees: a part in ten million, or 1e-11° where both are the rounding of unit vectors.
      for (let i = 0; i < a.length; i++) {
        const x = Math.sqrt(a[i]), y = Math.sqrt(b[i])
        if (x !== y && !(Math.abs(x - y) <= 1e-7 * y + 1e-11)) throw new Error(`weight ${i}: ${a[i]} against ${b[i]}`)
      }
    }
    const polar = walk(11, 600, 30, 89.5, 0.03); polar.splice(100, 0, [0, 90], [45, 90]); polar.push([-120, -90])
    const cases: [Position[], boolean, ((i: number) => boolean) | undefined, number | undefined][] = [
      [walk(12, 2000, -40, 10, 0.05), false, undefined, undefined],
      [walk(13, 2000, 178, -60, 0.4), false, i => i % 300 === 0, undefined],
      [polar, false, undefined, undefined],
      // Steps of a ten-millionth of a degree: the skipping bound and the measure differ by less than rounding there.
      [walk(14, 1500, 5, 45, 1e-7), false, undefined, undefined],
      [(() => {const r = walk(15, 800, 120, -20, 0.1); r.push(r[0]); return r})(), true, undefined, undefined],
      [walk(16, 900, -10, 70, 0.2), true, i => i === 450, 700],
    ]
    for (const [line, ring, keep, count] of cases) {
      const options = {ring, keep, count}
      const reference = referenceWeights(line, ring, keep, count ?? (ring && line[0] === line[line.length - 1] ? line.length - 1 : line.length))
      near(sphericalDouglasPeuckerWeights(line, options), reference)
    }
  })
  test('a point beyond ±90° of latitude, and ends that are the same or opposite points', () => {
    const line: Position[] = [[0, 0], [10, 95], [20, 100], [30, 1], [0, 0], [3, 1], [180, 0], [90, 1], [-180, 0]]
    const weights = sphericalDouglasPeuckerWeights(line), reference = referenceWeights(line)
    for (let i = 0; i < line.length; i++) expect(weights[i]).toBeCloseTo(reference[i], 9)
  })
  test('inputs are not modified', () => {
    const line = walk(6, 500, 179, 10, 0.1), copy = structuredClone(line)
    sphericalDouglasPeuckerWeights(line, {ring: false}); sphericalDouglasPeucker(line, 0.3)
    expect(line).toEqual(copy)
  })
})

describe('mapDisplayDetail on the sphere', () => {
  const levelTolerance = (zoom: number) => 360 / (256 * 2 ** Math.ceil(zoom))
  const deviation = (source: Position[], kept: Position[]) => {
    const mask = new Uint8Array(source.length)
    for (let i = 0, j = 0; i < source.length && j < kept.length; i++) if (source[i] === kept[j]) {mask[i] = 1; j++}
    return worstDeviation(source, mask)
  }
  test('a long parallel and a line round the antimeridian keep their course at every preview zoom', () => {
    for (const line of [parallel(60, -170, 340, 2), parallel(-45, 100, 200, 0.5), walk(7, 4000, 160, -20, 0.03)]) {
      for (const zoom of [0, 1.5, 3, 6]) {
        const out = mapDisplayDetail({type: 'LineString', coordinates: line}, zoom) as GeoJSON.LineString
        expect(deviation(line, out.coordinates)).toBeLessThanOrEqual(levelTolerance(zoom) * 1.01)
      }
    }
  })
  test('polygons: the source is untouched, levels are cached, holes and seam vertices stay', () => {
    const outer = parallel(-60, -180, 359, 0.5); outer.push(outer[0])
    const hole = walk(8, 400, 30, -70, 0.02); hole.push(hole[0])
    const source = {type: 'Polygon' as const, coordinates: [outer, hole]}, copy = structuredClone(source)
    const out = mapDisplayDetail(source, 1) as GeoJSON.Polygon
    expect(mapDisplayDetail(source, 0.6)).toBe(out)
    expect(source).toEqual(copy)
    expect(out.coordinates.length).toBe(2)
    expect(out.coordinates[0]).toContainEqual([-180, -60])
    expect(deviation(outer, out.coordinates[0])).toBeLessThanOrEqual(levelTolerance(1) * 1.01)
  })
})

describe('drawVectors with a view', () => {
  let before: typeof Path2D
  beforeAll(() => {before = globalThis.Path2D; Object.assign(globalThis, {Path2D: RecordedPath})})
  afterAll(() => {globalThis.Path2D = before})
  const context = () => {
    const painted: [string, (string | number)[]][] = []
    const target = {
      painted, canvas: {width: 0, height: 0}, globalAlpha: 1, fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', lineJoin: 'round',
      setTransform() {}, clearRect() {}, fillText() {}, strokeText() {},
      fill(path: RecordedPath) {painted.push(['fill', path.calls])}, stroke(path: RecordedPath) {painted.push(['stroke', path.calls])},
    }
    return target as unknown as CanvasRenderingContext2D & {painted: typeof painted}
  }
  const near = walk(9, 6000, 12, 45, 0.003), far = walk(10, 6000, -120, -30, 0.003)
  // Wound clockwise, as d3 reads an outline (drawVectors gives polygons to d3 as they run).
  const square = (lon: number, lat: number, r: number) => ({type: 'Polygon' as const, coordinates: [[[lon - r, lat - r], [lon - r, lat + r], [lon + r, lat + r], [lon + r, lat - r], [lon - r, lat - r]]]})
  const layers: VectorLayer[] = [{id: 'l', visible: true, features: [
    {id: 'near', geometry: {type: 'LineString', coordinates: near}, stroke: 'red'},
    {id: 'far', geometry: {type: 'LineString', coordinates: far}, stroke: 'red'},
    {id: 'farSquare', geometry: square(-120, -30, 1), fill: 'blue'},
    {id: 'nearSquare', geometry: square(near[3000][0], near[3000][1], 0.01), fill: 'blue', stroke: 'blue'},
    {id: 'point', geometry: {type: 'Point', coordinates: [12, 45]}, fill: 'green', label: 'p'},
  ]}]
  const viewport = {width: 800, height: 600}
  test('paints the same pixels without the features of which nothing is drawn', () => {
    for (const kind of ['orthographic', 'mercator', 'equal-earth'] as const) for (const zoom of [3, 7]) {
      for (const preview of [null, zoom]) {
        const projection = () => createProjection(kind, {longitude: near[3000][0], latitude: near[3000][1], zoom}, viewport)
        const plain = context(), viewed = context()
        const all = drawVectors(plain, projection(), viewport, 1, layers, {}, preview, null)
        const culled = drawVectors(viewed, projection(), viewport, 1, layers, {}, preview, null, 200, {view: viewGeometry})
        const drawn = (painted: [string, (string | number)[]][]) => painted.filter(([, calls]) => calls.length).map(([op, calls]) => [op, calls.filter(c => typeof c === 'string').length])
        // The same fills and strokes, but for the empty ones of features of which nothing is drawn.
        expect(drawn(viewed.painted)).toEqual(drawn(plain.painted))
        expect(all.map(hit => hit.feature.id)).toEqual(['near', 'far', 'farSquare', 'nearSquare', 'point'])
        expect(culled.map(hit => hit.feature.id)).toEqual(['near', 'nearSquare', 'point'])
        // The near line's strokes draw the same points.
        const points = (painted: [string, (string | number)[]][]) => painted.filter(([op, calls]) => op === 'stroke' && calls.length).flatMap(([, calls]) => calls.filter(c => typeof c === 'number') as number[])
        const a = points(plain.painted), b = points(viewed.painted)
        expect(b.length).toBe(a.length)
        for (let i = 0; i < a.length; i++) expect(Math.abs(a[i] - b[i])).toBeLessThan(1e-6)
      }
    }
  })
})

test('arcDistance (the judge of these tests) measures the shorter arc', () => {
  expect(arcDistance([0, 0], [-100, 0], [100, 0])).toBeCloseTo(100, 9)
  expect(arcDistance([180, 0], [-100, 0], [100, 0])).toBeCloseTo(0, 9)
  expect(arcDistance([0, 10], [-10, 0], [10, 0])).toBeCloseTo(10, 9)
})
