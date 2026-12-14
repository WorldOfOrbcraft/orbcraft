import {coordinatesOf} from './geometry-fixture'
import {describe, expect, test} from 'bun:test'
import {geoArea, geoDistance, geoMercator, geoOrthographic} from 'd3-geo'
import {createProjection} from '../../src/core/projection.ts'
import {
  VectorEditor, applyCommand, arcsMeet, createEditState, execute, fixWinding, pickFeature, pointerToLonLat, redo,
  rotationBetween, segmentPath, selfIntersection, snapPointer, straightOnMap, undo, validateGeometry,
} from '../../src/editor/index.ts'

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {Object.freeze(value); for (const v of Object.values(value)) deepFreeze(v)}
  return value
}
const square = (x: number, y: number, s: number) => [[x, y], [x, y + s], [x + s, y + s], [x + s, y], [x, y]] // clockwise in lon/lat: d3's outer ring
const fixture = () => deepFreeze([
  {id: 'p', geometry: {type: 'Point' as const, coordinates: [5, 5]}, label: 'Point'},
  {id: 'l', geometry: {type: 'LineString' as const, coordinates: [[0, 0], [10, 0], [20, 0], [30, 0]]}, stroke: '#000'},
  {id: 'a', geometry: {type: 'Polygon' as const, coordinates: [square(40, 0, 10)]}, fill: '#f00'},
  {id: 'm', geometry: {type: 'MultiPolygon' as const, coordinates: [[square(-60, 0, 5)], [square(-50, 0, 5)]]}},
])
const json = (value: readonly import('../../src/core/types').VectorFeature[]) => JSON.parse(JSON.stringify(value))
const close = (a: number[], b: number[], digits = 9) => {expect(a[0]).toBeCloseTo(b[0], digits); expect(a[1]).toBeCloseTo(b[1], digits)}

/** Every command, executed on a frozen state: undo gives back the very features before, redo the very ones after. */
const commands: Record<string, import('../../src/editor/vector').VectorCommand> = {
  'add-feature': {type: 'add-feature' as const, feature: {id: 'n', geometry: {type: 'LineString' as const, coordinates: [[1, 1], [2, 2]]}}},
  'delete-feature': {type: 'delete-feature' as const, featureId: 'l'},
  'move-vertex': {type: 'move-vertex' as const, featureId: 'l', vertex: {part: 0, ring: 0, index: 1}, to: [10, 5]},
  'move-vertex (polygon first vertex)': {type: 'move-vertex' as const, featureId: 'a', vertex: {part: 0, ring: 0, index: 0}, to: [39, -1]},
  'insert-vertex': {type: 'insert-vertex' as const, featureId: 'l', vertex: {part: 0, ring: 0, index: 1}, at: [5, 1]},
  'delete-vertex': {type: 'delete-vertex' as const, featureId: 'a', vertex: {part: 0, ring: 0, index: 2}},
  'move-feature': {type: 'move-feature' as const, featureId: 'a', from: [45, 5], to: [100, 30]},
  'set-properties': {type: 'set-properties' as const, featureId: 'p', properties: {label: undefined, fill: '#0f0'}},
  'split-line': {type: 'split-line' as const, featureId: 'l', vertex: {part: 0, ring: 0, index: 2}, newId: 'l2'},
  'merge (polygons)': {type: 'merge' as const, first: 'a', second: 'm'},
  batch: {type: 'batch' as const, commands: [{type: 'delete-feature' as const, featureId: 'p'}, {type: 'move-vertex' as const, featureId: 'l', vertex: {part: 0, ring: 0, index: 0}, to: [-1, -1]}]},
}

describe('vector edit commands', () => {
  for (const [name, command] of Object.entries(commands)) test(`${name}: undo and redo round trip, input untouched`, () => {
    const features = fixture(), before = json(features)
    const s0 = createEditState(features), s1 = execute(s0, command)
    expect(json(features)).toEqual(before)
    expect(s1.features).not.toBe(features)
    expect(s1.past).toHaveLength(1)
    const s2 = undo(s1)
    expect(s2.features).toBe(features)
    const s3 = redo(s2)
    expect(json(s3.features)).toEqual(json(s1.features))
    expect(s3.future).toHaveLength(0)
    // Features the command did not touch are shared.
    const touched = new Set(JSON.stringify(command).match(/"(?:featureId|first|second|id|newId)":"(\w+)"/g)?.map(m => m.split('"')[3]))
    for (const f of s1.features) if (!touched.has(f.id)) expect<readonly import("../../src/core/types").VectorFeature[]>(features).toContain(f)
  })

  test('the result of each command', () => {
    const f = fixture(), by = (fs: readonly import('../../src/core/types').VectorFeature[], id: string) => fs.find(x => x.id === id)
    expect(coordinatesOf(by(applyCommand(f, commands['move-vertex']), 'l')!.geometry, 'LineString')[1]).toEqual([10, 5])
    // Moving the first vertex of a ring moves its closing repeat too.
    const moved = coordinatesOf(by(applyCommand(f, commands['move-vertex (polygon first vertex)']), 'a')!.geometry, 'Polygon')[0]
    expect(moved[0]).toEqual(moved.at(-1)!)
    expect(moved.flat()).toContain(39)
    expect(coordinatesOf(by(applyCommand(f, commands['insert-vertex']), 'l')!.geometry, 'LineString')).toEqual([[0, 0], [5, 1], [10, 0], [20, 0], [30, 0]])
    expect(coordinatesOf(by(applyCommand(f, commands['delete-vertex']), 'a')!.geometry, 'Polygon')[0]).toHaveLength(4)
    expect(by(applyCommand(f, commands['set-properties']), 'p')).toEqual({id: 'p', geometry: {type: 'Point' as const, coordinates: [5, 5]}, fill: '#0f0'})
    const split = applyCommand(f, commands['split-line'])
    expect(coordinatesOf(by(split, 'l')!.geometry, 'LineString')).toEqual([[0, 0], [10, 0], [20, 0]])
    expect(coordinatesOf(by(split, 'l2')!.geometry, 'LineString')).toEqual([[20, 0], [30, 0]])
    expect(by(split, 'l2')!.stroke).toBe('#000')
    expect(split.map(x => x.id)).toEqual(['p', 'l', 'l2', 'a', 'm'])
    const merged = applyCommand(f, commands['merge (polygons)'])
    expect(by(merged, 'a')!.geometry.type).toBe('MultiPolygon')
    expect(coordinatesOf(by(merged, 'a')!.geometry, 'MultiPolygon')).toHaveLength(3)
    expect(by(merged, 'a')!.fill).toBe('#f00')
    expect(by(merged, 'm')).toBeUndefined()
  })

  test('merging lines joins them where they share an end, either way round', () => {
    const line = (id: string, ...c: number[][]) => ({id, geometry: {type: 'LineString' as const, coordinates: c}})
    const join = (a: import('../../src/core/types').VectorFeature, b: import('../../src/core/types').VectorFeature) => applyCommand([a, b], {type: 'merge' as const, first: a.id, second: b.id})[0].geometry
    expect(join(line('a', [0, 0], [1, 0]), line('b', [1, 0], [2, 0]))).toEqual({type: 'LineString' as const, coordinates: [[0, 0], [1, 0], [2, 0]]})
    expect(join(line('a', [0, 0], [1, 0]), line('b', [2, 0], [1, 0]))).toEqual({type: 'LineString' as const, coordinates: [[0, 0], [1, 0], [2, 0]]})
    expect(join(line('a', [1, 0], [2, 0]), line('b', [0, 0], [1, 0]))).toEqual({type: 'LineString' as const, coordinates: [[0, 0], [1, 0], [2, 0]]})
    expect(join(line('a', [1, 0], [2, 0]), line('b', [1, 0], [0, 0]))).toEqual({type: 'LineString' as const, coordinates: [[0, 0], [1, 0], [2, 0]]})
    expect(join(line('a', [0, 0], [1, 0]), line('b', [5, 5], [6, 6])).type).toBe('MultiLineString')
    const points = applyCommand([{id: 'a', geometry: {type: 'Point' as const, coordinates: [1, 2]}}, {id: 'b', geometry: {type: 'Point' as const, coordinates: [3, 4]}}], {type: 'merge' as const, first: 'a', second: 'b'})
    expect(points).toEqual([{id: 'a', geometry: {type: 'MultiPoint' as const, coordinates: [[1, 2], [3, 4]]}}])
    expect(() => applyCommand([line('a', [0, 0], [1, 0]), {id: 'b', geometry: {type: 'Point' as const, coordinates: [0, 0]}}], {type: 'merge' as const, first: 'a', second: 'b'})).toThrow()
  })

  test('commands refuse what would make a geometry invalid', () => {
    const f = fixture()
    expect(() => applyCommand(f, {type: 'delete-vertex' as const, featureId: 'l', vertex: {part: 0, ring: 0, index: 0}})).not.toThrow()
    const two = [{id: 'x', geometry: {type: 'LineString' as const, coordinates: [[0, 0], [1, 1]]}}]
    expect(() => applyCommand(two, {type: 'delete-vertex' as const, featureId: 'x', vertex: {part: 0, ring: 0, index: 0}})).toThrow(/at least 2/)
    const triangle = [{id: 't', geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [0, 1], [1, 0], [0, 0]]]}}]
    expect(() => applyCommand(triangle, {type: 'delete-vertex' as const, featureId: 't', vertex: {part: 0, ring: 0, index: 1}})).toThrow(/at least 3/)
    expect(() => applyCommand(f, {type: 'move-vertex' as const, featureId: 'l', vertex: {part: 0, ring: 0, index: 0}, to: [181, 0]})).toThrow(RangeError)
    expect(() => applyCommand(f, {type: 'move-vertex' as const, featureId: 'l', vertex: {part: 0, ring: 0, index: 0}, to: [0, NaN]})).toThrow(RangeError)
    expect(() => applyCommand(f, {type: 'move-vertex' as const, featureId: 'l', vertex: {part: 0, ring: 0, index: 9}, to: [0, 0]})).toThrow(RangeError)
    expect(() => applyCommand(f, {type: 'add-feature' as const, feature: {id: 'p', geometry: {type: 'Point' as const, coordinates: [0, 0]}}})).toThrow(/Duplicate/)
    expect(() => applyCommand(f, {type: 'add-feature' as const, feature: {id: 'q', geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [0, 1], [1, 1]]]}}})).toThrow()
    expect(() => applyCommand(f, {type: 'split-line' as const, featureId: 'l', vertex: {part: 0, ring: 0, index: 0}, newId: 'z'})).toThrow(RangeError)
    expect(() => applyCommand(f, {type: 'delete-feature' as const, featureId: 'nope'})).toThrow()
    expect(() => Reflect.apply(applyCommand, undefined, [f, {type: 'set-properties', featureId: 'p', properties: {id: 'q'}}])).toThrow()
  })

  test('history: a new command clears redo; the limit drops the oldest step', () => {
    let s = createEditState(fixture(), {historyLimit: 3})
    for (let i = 0; i < 5; i++) s = execute(s, {type: 'move-vertex' as const, featureId: 'l', vertex: {part: 0, ring: 0, index: 0}, to: [i, 0]})
    expect(s.past).toHaveLength(3)
    s = undo(undo(s))
    expect(coordinatesOf(s.features.find(f => f.id === 'l')!.geometry, 'LineString')[0]).toEqual([2, 0])
    s = execute(s, {type: 'delete-feature' as const, featureId: 'p'})
    expect(s.future).toHaveLength(0)
    const bottom = undo(undo(undo(undo(s))))
    expect(bottom.past).toHaveLength(0)
    expect(undo(bottom)).toBe(bottom)
    // Selection of a deleted feature is dropped.
    s = {...s, selection: {featureId: 'l', vertex: {part: 0, ring: 0, index: 3}}}
    expect(execute(s, {type: 'delete-feature' as const, featureId: 'l'}).selection).toBeNull()
    expect(execute(s, {type: 'delete-vertex' as const, featureId: 'l', vertex: {part: 0, ring: 0, index: 3}}).selection).toEqual({featureId: 'l'})
  })

  test('move-feature turns the sphere: from lands on to, distances between vertices are kept', () => {
    // A turn about the pole by 90 degrees (analytic): every longitude grows by 90, latitudes stay.
    const quarter = rotationBetween([0, 0], [90, 0])
    close(quarter([0, 10]), [90, 10]); close(quarter([-120, -45]), [-30, -45])
    const turn = rotationBetween([45, 5], [100, 70])
    close(turn([45, 5]), [100, 70])
    const ring = square(40, 0, 10), turned = ring.map(p => turn(p as [number,number]))
    for (let i = 0; i < ring.length - 1; i++) for (let j = i + 1; j < ring.length; j++)
      expect(geoDistance(turned[i], turned[j])).toBeCloseTo(geoDistance(ring[i] as [number, number], (ring[j] as [number, number])), 12)
    // Its area (d3) is kept as well.
    expect(geoArea({type: 'Polygon' as const, coordinates: [turned]})).toBeCloseTo(geoArea({type: 'Polygon' as const, coordinates: [ring]}), 12)
    expect(() => rotationBetween([0, 0], [180, 0])).toThrow()
  })
})

describe('validation', () => {
  test('ring winding follows d3: outer rings under a hemisphere, holes the other way', () => {
    const ccw = square(0, 0, 10).slice().reverse()
    const fixed = fixWinding({type: 'Polygon' as const, coordinates: [ccw, square(2, 2, 2)]})
    expect(geoArea(fixed)).toBeCloseTo(geoArea({type: 'Polygon' as const, coordinates: [square(0, 0, 10)]}) - geoArea({type: 'Polygon' as const, coordinates: [square(2, 2, 2)]}), 12)
    expect(coordinatesOf(fixed, 'Polygon')[0]).toEqual(square(0, 0, 10))
    const good = {type: 'Polygon' as const, coordinates: [square(0, 0, 10)]}
    expect(fixWinding(good)).toBe(good)
    // A command fixes winding of what it adds.
    const added = applyCommand([], {type: 'add-feature' as const, feature: {id: 'x', geometry: {type: 'Polygon' as const, coordinates: [ccw]}}})
    expect(geoArea(added[0].geometry)).toBeLessThan(0.1)
  })

  test('great-circle arcs meet as they do on the sphere, not as they do on a lon/lat plane', () => {
    expect(arcsMeet([-10, 0], [10, 0], [0, -10], [0, 10])).toBe(true)
    expect(arcsMeet([-10, 0], [10, 0], [20, -10], [20, 10])).toBe(false)
    // Across the antimeridian: the short arc from 170 to -170 crosses the meridian 180.
    expect(arcsMeet([170, 0], [-170, 0], [180, -5], [180, 5])).toBe(true)
    // A great circle arc from (-60, 60) to (60, 60) passes north of latitude 60 (over the pole side), so a short
    // meridian segment at longitude 0 from 61 to 80 meets it: the arc reaches latitude atan(tan 60 / cos 60) = 73.9.
    expect(arcsMeet([-60, 60], [60, 60], [0, 61], [0, 80])).toBe(true)
    expect(arcsMeet([-60, 60], [60, 60], [0, 75], [0, 80])).toBe(false)
  })

  test('self-intersection, minimum points, range, closure', () => {
    const bowtie = {type: 'Polygon' as const, coordinates: [[[0, 0], [10, 10], [10, 0], [0, 10], [0, 0]]]}
    expect(selfIntersection(bowtie.coordinates)).not.toBeNull()
    expect(validateGeometry(bowtie).map(i => i.code)).toEqual(['self-intersection'])
    expect(validateGeometry({type: 'Polygon' as const, coordinates: [square(0, 0, 10)]})).toEqual([])
    // A hole that crosses its outer ring.
    expect(validateGeometry({type: 'Polygon' as const, coordinates: [square(0, 0, 10), square(5, 5, 10).reverse()]}).map(i => i.code)).toEqual(['self-intersection'])
    // A spike that doubles back on itself.
    expect(validateGeometry({type: 'Polygon' as const, coordinates: [[[0, 0], [0, 10], [0, 5], [10, 0], [0, 0]]]}).map(i => i.code)).toEqual(['self-intersection'])
    expect(validateGeometry({type: 'LineString' as const, coordinates: [[0, 0]]}).map(i => i.code)).toEqual(['too-few-points'])
    expect(validateGeometry({type: 'LineString' as const, coordinates: [[0, 0], [0, 91]]}).map(i => i.code)).toEqual(['out-of-range'])
    expect(validateGeometry({type: 'Polygon' as const, coordinates: [[[0, 0], [0, 1], [1, 1], [1, 0]]]}).map(i => i.code)).toEqual(['unclosed-ring'])
    expect(validateGeometry({type: 'GeometryCollection' as const, geometries: []}).map(i => i.code)).toEqual(['unsupported'])
  })
})

describe('interaction', () => {
  const viewport = {width: 800, height: 600}
  const mercator = () => createProjection('mercator', {longitude: 0, latitude: 0, zoom: 2}, viewport)
  const globe = () => createProjection('orthographic', {longitude: 0, latitude: 0, zoom: 1}, viewport)

  test('pointers invert to positions; the far side of a globe and off the map give none', () => {
    for (const projection of [mercator(), globe()]) {
      const p = [12.5, -20.25], pixel = projection(p as [number, number])
      close(pointerToLonLat(projection, pixel!)!, p, 6)
    }
    expect(pointerToLonLat(globe(), [2, 2])).toBeNull()
    expect(pointerToLonLat(geoOrthographic().translate([0, 0]).scale(100), [0, 0])).not.toBeNull()
  })

  test('snap order: vertex, then edge, then graticule, then free; in pixels', () => {
    const projection = mercator(), features = fixture()
    const v = projection([10, 0])
    expect(snapPointer(features, projection, [v![0] + 6, v![1] - 5])).toMatchObject({kind: 'vertex' as const, featureId: 'l', vertex: {part: 0, ring: 0, index: 1}, position: [10, 0] as [number, number]})
    expect(snapPointer(features, projection, [v![0] + 9, v![1] - 9])!.kind).not.toBe('vertex')
    const e = projection([15, 0]), edge = snapPointer(features, projection, [e![0], e![1] + 7])
    expect(edge).toMatchObject({kind: 'edge' as const, featureId: 'l', vertex: {part: 0, ring: 0, index: 2}})
    close(edge!.position, [15, 0], 6)
    const g = projection([-100.3, 30.2]), grid = snapPointer(features, projection, g!, {graticuleDeg: 10, tolerancePx: 5})
    expect(grid!.kind).toBe('graticule')
    expect(grid!.position[1]).toBeCloseTo(30, 9)
    expect(snapPointer(features, projection, g!, {tolerancePx: 5})!.kind).toBe('free')
    // A vertex can be left out (the one being dragged).
    expect(snapPointer(features, projection, v!, {exclude: {featureId: 'l', vertex: {part: 0, ring: 0, index: 1}}, edges: false})!.kind).toBe('free')
  })

  test('edges snap along the great circle that d3 draws, also on a globe', () => {
    const projection = globe(), features = [{id: 'g', geometry: {type: 'LineString' as const, coordinates: [[-40, 50], [40, 50]]}}]
    // The middle of the arc lies at latitude atan(tan 50 / cos 40) = 57.3 (analytic), not 50.
    const mid = [0, Math.atan(Math.tan(50 * Math.PI / 180) / Math.cos(40 * Math.PI / 180)) * 180 / Math.PI]
    const s = snapPointer(features, projection, projection(mid as [number, number])!)
    expect(s!.kind).toBe('edge')
    close(s!.position, mid, 3)
    expect(snapPointer(features, projection, projection([0, 50])!, {tolerancePx: 4})!.kind).toBe('free')
  })

  test('the far side of a globe cannot be picked', () => {
    const projection = globe(), features = [{id: 'far', geometry: {type: 'Point' as const, coordinates: [170, 0]}}, {id: 'near', geometry: {type: 'Point' as const, coordinates: [-30, 0]}}]
    // The far point's raw projection falls on the disc, where the near side shows (10, 0).
    const raw = geoOrthographic().rotate(projection.rotate()).scale(projection.scale()).translate(projection.translate())([170, 0])
    expect(pickFeature(features, projection, raw!)).toBeNull()
    expect(pickFeature(features, projection, projection([-30, 0])!)).toMatchObject({featureId: 'near', vertex: {index: 0}})
    const polygon = [{id: 'a', geometry: {type: 'Polygon' as const, coordinates: [square(-20, -20, 40)]}}]
    expect(pickFeature(polygon, projection, projection([0, 0])!)).toMatchObject({featureId: 'a'})
  })

  test('segments: great-circle keeps the clicks; map-straight follows the straight pixel line', () => {
    const projection = mercator(), clicks: [number,number][] = [[-30, 40], [30, 40]]
    expect(segmentPath(clicks, 'great-circle')).toEqual(clicks)
    const straight = segmentPath(clicks, 'map-straight', projection)
    expect(straight.length).toBeGreaterThan(10)
    // On Mercator the straight line between two points at one latitude stays on that latitude.
    for (const p of straight) expect(p[1]).toBeCloseTo(40, 6)
    // Across the antimeridian of this map the straight line goes the long way round; the great circle does not.
    const across = straightOnMap([170, 0], [-170, 0], createProjection('mercator', {longitude: 0, latitude: 0, zoom: 1}, viewport))
    expect(across.length).toBeGreaterThan(100)
    expect(across.some(p => Math.abs(p[0]) < 3)).toBe(true)
    for (let i = 1; i < across.length; i++) expect(across[i][0]).toBeLessThan(across[i - 1][0])
    expect(() => segmentPath(clicks, 'map-straight')).toThrow()
    expect(() => straightOnMap([0, 0], [170, 0], globe())).toThrow()
  })
})

describe('VectorEditor', () => {
  const projection = createProjection('mercator', {longitude: 0, latitude: 0, zoom: 2}, {width: 800, height: 600})
  const px = (p: [number, number]) => projection(p)
  test('draw a line and a polygon, drag a vertex, undo and redo', () => {
    const editor = new VectorEditor({tool: 'line'})
    let changes = 0
    editor.subscribe(() => changes++)
    editor.pointerDown(px([0, 0])!, projection); editor.pointerDown(px([20, 10])!, projection); editor.pointerDown(px([40, 0])!, projection)
    expect(editor.finishDraft(projection)).toBe(true)
    editor.setTool('polygon')
    for (const p of [[-40, -10], [-40, 10], [-20, 10], [-20, -10]]) editor.pointerDown(px((p as [number, number]))!, projection)
    editor.pointerDown(px([-40, -10])!, projection) // closes on the first vertex
    const [line, area] = editor.state.features
    expect(coordinatesOf(line.geometry, 'LineString').map(p => p.map(v => +v.toFixed(6)))).toEqual([[0, 0], [20, 10], [40, 0]])
    expect(area.geometry.type).toBe('Polygon')
    expect(geoArea(area.geometry)).toBeLessThan(1)
    editor.setTool('select')
    editor.pointerDown(px([20, 10])!, projection)
    editor.pointerMove(px([22, 15])!, projection); editor.pointerMove(px([25, 20])!, projection)
    editor.pointerUp(px([25, 20])!, projection)
    close(coordinatesOf(editor.state.features[0].geometry, 'LineString')[1], [25, 20], 6)
    expect(editor.state.past).toHaveLength(3) // one step for the whole drag
    editor.undo()
    close(coordinatesOf(editor.state.features[0].geometry, 'LineString')[1], [20, 10], 6)
    editor.redo()
    close(coordinatesOf(editor.state.features[0].geometry, 'LineString')[1], [25, 20], 6)
    // Drag the whole polygon: it turns on the sphere.
    editor.pointerDown(px([-30, 0])!, projection); editor.pointerUp(px([-30, 20])!, projection)
    expect(coordinatesOf(editor.state.features[1].geometry, 'Polygon')[0][0][1]).toBeGreaterThan(5)
    // Click on an edge of the selected polygon: a vertex goes in.
    const before = coordinatesOf(editor.state.features[1].geometry, 'Polygon')[0].length
    const edgeMid = coordinatesOf(editor.state.features[1].geometry, 'Polygon')[0].slice(0, 2)
    const m = px([(edgeMid[0][0] + edgeMid[1][0]) / 2, (edgeMid[0][1] + edgeMid[1][1]) / 2])
    editor.pointerDown(m!, projection); editor.pointerUp(m!, projection)
    expect(coordinatesOf(editor.state.features[1].geometry, 'Polygon')[0].length).toBe(before + 1)
    editor.undo()
    expect(coordinatesOf(editor.state.features[1].geometry, 'Polygon')[0].length).toBe(before)
    expect(changes).toBeGreaterThan(5)
    expect(editor.issues()).toEqual([])
  })
})

describe('useVectorEditor', () => {
  test('gives one editor and its state', async () => {
    const {createElement} = await import('react')
    const {renderToString} = await import('react-dom/server')
    const {useVectorEditor} = await import('../../src/react/editor.ts')
    let seen
    const Probe = () => {const {editor, state} = useVectorEditor({features: fixture()}); seen = editor; return createElement('i', null, state.features.length)}
    expect(renderToString(createElement(Probe))).toBe('<i>4</i>')
    expect(seen!.state.features).toHaveLength(4)
  })
})
