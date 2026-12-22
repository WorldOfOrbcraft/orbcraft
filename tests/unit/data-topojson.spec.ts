import {expect, test} from 'bun:test'
import type {Topology, TopoGeometry, MeshFilter} from '../../src/data/topojson'
import {createHash} from 'node:crypto'
import topoGolden from '../fixtures/topojson-golden.json'
import {topoFeature, topoMesh, TopoJsonError} from '../../dist/data-topojson.js'
import {lcg as random} from '../fixtures/random'

// Topologies are built here from a grid of cells that share their edges, and read both by the functions under test
// with SHA-256 snapshots generated independently by topojson-client 3.1.0 (JSON with sorted object keys).


/**
 * A topology of columns × rows cells, each edge one arc with a midpoint, cells grouped at random into Polygon and
 * MultiPolygon features; plus a LineString along the bottom, a Point, a MultiPoint and a geometry-less member.
 * With `quantized`, positions are integers, arcs delta-encoded and a transform given.
 */
function gridTopology(rand: () => number, columns: number, rows: number, quantized: boolean, grouped = true) {
  const arcs: number[][][] = [], index = new Map()
  const scale = 4, transform = {scale: [.5, .25] as [number, number], translate: [-10, 20] as [number, number]}
  const edge = (a: number[], b: number[]) => {
    const key = `${a}|${b}`
    if (!index.has(key)) {
      // Midpoint pushed off the straight line so stitched meshes are not trivially collinear.
      const mid = [(a[0] + b[0]) * scale / 2 + (a[1] === b[1] ? 0 : 1), (a[1] + b[1]) * scale / 2 + (a[0] === b[0] ? 0 : 1)]
      index.set(key, arcs.length)
      arcs.push([a.map((v: number) => v * scale), mid, b.map((v: number) => v * scale)])
    }
    return index.get(key)
  }
  const h = (i: number, j: number) => edge([i, j], [i + 1, j]), v = (i: number, j: number) => edge([i, j], [i, j + 1])
  const cells = []
  for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) cells.push([h(i, j), v(i + 1, j), ~h(i, j + 1), ~v(i, j)])
  const geometries: TopoGeometry[] = []
  for (let k = 0; k < cells.length;) {
    const take = grouped ? Math.min(cells.length - k, 1 + Math.floor(rand() * 3)) : 1, group = cells.slice(k, k += take)
    const properties = {name: `g${geometries.length}`, size: take}
    geometries.push(take === 1 ? {type: 'Polygon', arcs: [group[0]], id: geometries.length, properties} : {type: 'MultiPolygon', arcs: group.map(ring => [ring]), id: `m${geometries.length}`, properties})
  }
  const bottom = Array.from({length: columns}, (_, i) => h(i, 0))
  const lines = [{type: 'LineString' as const, arcs: bottom, properties: {kind: 'edge' as const}}, {type: 'MultiLineString' as const, arcs: [[v(0, 0)], [~v(columns, 0)]]}]
  const points = [{type: 'Point' as const, coordinates: [3, 4], properties: {kind: 'p' as const}}, {type: 'MultiPoint' as const, coordinates: [[1, 2], [5, 6]]}, {type: null, id: 'empty'}]
  const topology: Topology = {type: 'Topology', arcs, objects: {cells: {type: 'GeometryCollection', geometries}, lines: {type: 'GeometryCollection', geometries: lines}, points: {type: 'GeometryCollection', geometries: points}, bottom: lines[0]}}
  if (quantized) {
    topology.transform = transform
    topology.arcs = arcs.map(arc => arc.map((p, k: number) => k ? [p[0] - arc[k - 1][0], p[1] - arc[k - 1][1]] : p.slice()))
  }
  return topology
}

/** Unordered set of the segments of a MultiLineString, each written smaller end first. */
function segments(mesh: GeoJSON.MultiLineString) {
  const out = []
  for (const line of mesh.coordinates) for (let i = 1; i < line.length; i++) {
    const a = line[i - 1].join(','), b = line[i].join(',')
    out.push(a < b ? `${a} ${b}` : `${b} ${a}`)
  }
  return out.sort()
}

const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => [key, canonical(item)])) : value
const referenceHash = (value: unknown) => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')

test('topoFeature reads 200 grid topologies exactly as topojson-client does, quantized and not', () => {
  const rand = random(11)
  let compared = 0
  for (let t = 0; t < 200; t++) {
    const topology = gridTopology(rand, 1 + Math.floor(rand() * 6), 1 + Math.floor(rand() * 5), t % 2 === 0)
    const before = JSON.stringify(topology)
    for (const name of Object.keys(topology.objects)) {
      expect(referenceHash(topoFeature(topology, name))).toBe(topoGolden[compared])
      compared++
    }
    expect(JSON.stringify(topology)).toBe(before)
  }
  expect(compared).toBe(800)
})

test('topoMesh has the segments of the topojson-client mesh for every filter, and stitches shared arcs once', () => {
  const rand = random(12)
  let compared = 800
  const filters: (MeshFilter | undefined)[] = [undefined, (a, b) => a !== b, (a, b) => a === b]
  for (let t = 0; t < 200; t++) {
    const columns = 1 + Math.floor(rand() * 6), rows = 1 + Math.floor(rand() * 5)
    const topology = gridTopology(rand, columns, rows, t % 2 === 1)
    for (const filter of filters) {
      const mine = topoMesh(topology, 'cells', filter)
      expect(referenceHash(segments(mine))).toBe(topoGolden[compared++])
      // Every kept arc once: the segments have no repeats.
      expect(new Set(segments(mine)).size).toBe(segments(mine).length)
    }
    expect(referenceHash(segments(topoMesh(topology)))).toBe(topoGolden[compared++])
    // With one cell for each geometry, the outer edge of the grid is one closed line: 2 (columns + rows) arcs of two
    // segments each.
    const outline = topoMesh(gridTopology(rand, columns, rows, t % 2 === 1, false), 'cells', (a, b) => a === b)
    expect(outline.coordinates.length).toBe(1)
    expect(outline.coordinates[0].length).toBe(4 * (columns + rows) + 1)
    expect(outline.coordinates[0][0]).toEqual(outline.coordinates[0].at(-1)!)
  }
  expect(compared).toBe(topoGolden.length)
})

test('topoFeature decodes a quantized topology as the TopoJSON specification defines it', () => {
  // Expected values worked by hand from specification 1.0, 2.1.3 (position = quantized · scale + translate) and 2.2.4
  // (positions of a quantized arc are deltas, summed before the transform).
  const topology: Topology = {
    type: 'Topology', transform: {scale: [.0005, .0001], translate: [100, 0] as [number, number]},
    objects: {
      point: {type: 'Point', coordinates: [4000, 5000]},
      line: {type: 'LineString', arcs: [0]},
      polygon: {type: 'Polygon', arcs: [[1]]},
    },
    arcs: [[[4000, 0], [1999, 9999], [2000, -9999], [2000, 9999]], [[0, 0], [0, 9999], [2000, 0], [0, -9999], [-2000, 0]]],
  }
  expect((topoFeature(topology, 'point') as GeoJSON.Feature<GeoJSON.Point>).geometry.coordinates).toEqual([102, .5])
  const line = (topoFeature(topology, 'line') as GeoJSON.Feature<GeoJSON.LineString>).geometry.coordinates
  expect(line.map(p => p.map(v => +v.toFixed(4)))).toEqual([[102, 0], [102.9995, .9999], [103.9995, 0], [104.9995, .9999]])
  const ring = (topoFeature(topology, 'polygon') as GeoJSON.Feature<GeoJSON.Polygon>).geometry.coordinates[0]
  expect(ring.map(p => p.map(v => +v.toFixed(4)))).toEqual([[100, 0], [100, .9999], [101, .9999], [101, 0], [100, 0]])
})

test('topoFeature and topoMesh refuse what is not a topology or points at arcs it does not have', () => {
  expect(() => Reflect.apply(topoFeature, undefined, [{type: 'FeatureCollection' as const}, 'x'])).toThrow(TopoJsonError)
  const topology = {type: 'Topology' as const, arcs: [[[0, 0], [1, 1]]], objects: {a: {type: 'LineString' as const, arcs: [3]}, b: {type: 'Circle' as const}, e: {type: 'LineString' as const, arcs: []}}}
  expect(() => Reflect.apply(topoFeature, undefined, [topology, 'missing'])).toThrow(/No object/)
  expect(() => Reflect.apply(topoFeature, undefined, [topology, 'a'])).toThrow(/Arc 3/)
  expect(() => Reflect.apply(topoFeature, undefined, [topology, 'b'])).toThrow(/Unknown geometry/)
  expect(() => Reflect.apply(topoFeature, undefined, [topology, 'e'])).toThrow(/without arcs/)
  expect(() => Reflect.apply(topoFeature, undefined, [{...topology, transform: {scale: [1], translate: [0, 0] as [number, number]}}, 'a'])).toThrow(/transform/)
  expect(topoMesh({type: 'Topology', arcs: [], objects: {}})).toEqual({type: 'MultiLineString', coordinates: []})
  // A line that crosses the antimeridian keeps its longitudes as written: no wrapping is applied.
  const crossing = {type: 'Topology' as const, arcs: [[[170, 0], [190, 10]]], objects: {l: {type: 'LineString' as const, arcs: [0]}}}
  expect((topoFeature(crossing, 'l') as GeoJSON.Feature<GeoJSON.LineString>).geometry.coordinates).toEqual([[170, 0], [190, 10]])
})
