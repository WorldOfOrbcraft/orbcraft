import {coordinatesOf} from './geometry-fixture'
import {describe, expect, test} from 'bun:test'
import {geoIdentity} from 'd3-geo'
import {createProjection} from '../../src/core/projection.ts'
import {
  VectorEditor, applyCommand, checkPosition, createEditState, execute, fixWinding, pickFeature, pointerToPlane, redo, ringArea2,
  segmentsMeet, selfIntersection, snapPointer, undo, validateFeature, validateGeometry,
} from '../../src/editor/index.ts'

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {Object.freeze(value); for (const v of Object.values(value)) deepFreeze(v)}
  return value
}
const json = (value: readonly import('../../src/core/types').VectorFeature[]) => JSON.parse(JSON.stringify(value))
// A plan 4,000 by 3,000 units (metres, say) shown at 0.2 px a unit, y pointing up as a plan's does: pixel =
// [x / 5, 600 − y / 5]. Coordinates far outside any range of degrees, on purpose.
const view = () => geoIdentity().reflectY(true).scale(.2).translate([0, 600])
const square = (x: number, y: number, s: number) => [[x, y], [x, y + s], [x + s, y + s], [x + s, y], [x, y]] // clockwise with y up
const fixture = () => deepFreeze([
  {id: 'p', geometry: {type: 'Point' as const, coordinates: [500, 2500]}},
  {id: 'l', geometry: {type: 'LineString' as const, coordinates: [[0, 0], [1000, 0], [2000, 1000], [3000, 1000]]}},
  {id: 'a', geometry: {type: 'Polygon' as const, coordinates: [square(2500, 1500, 1000)]}},
])

describe('plane: commands', () => {
  test('every command keeps its contract; undo gives back the very features, input untouched', () => {
    const commands: import('../../src/editor/vector').VectorCommand[] = [
      {type: 'add-feature' as const, feature: {id: 'n', geometry: {type: 'LineString' as const, coordinates: [[-5000, 1e6], [7000, -3e5]]}}},
      {type: 'move-vertex' as const, featureId: 'l', vertex: {part: 0, ring: 0, index: 1}, to: [1200, -400]},
      {type: 'insert-vertex' as const, featureId: 'l', vertex: {part: 0, ring: 0, index: 1}, at: [500, 0]},
      {type: 'delete-vertex' as const, featureId: 'l', vertex: {part: 0, ring: 0, index: 1}},
      {type: 'move-feature' as const, featureId: 'a', from: [3000, 2000], to: [-1000, 400]},
      {type: 'split-line' as const, featureId: 'l', vertex: {part: 0, ring: 0, index: 2}, newId: 'l2'},
      {type: 'set-properties' as const, featureId: 'p', properties: {label: 'Gate'}},
      {type: 'batch' as const, commands: [{type: 'delete-feature' as const, featureId: 'p'}, {type: 'move-feature' as const, featureId: 'l', from: [0, 0], to: [10, 10]}]},
    ]
    for (const command of commands) {
      const features = fixture(), before = json(features)
      const state = createEditState(features, {surface: 'plane' as const})
      expect(state.surface).toBe('plane')
      const done = execute(state, command)
      expect(json(features)).toEqual(before)
      expect(undo(done).features).toBe(features)
      expect(json(redo(undo(done)).features)).toEqual(json(done.features))
      expect(done.features.flatMap(f => validateFeature(f, 'plane'))).toEqual([])
    }
  })
  test('move-feature translates: every vertex by to − from, shape and orientation kept', () => {
    const moved = applyCommand(fixture(), {type: 'move-feature' as const, featureId: 'a', from: [3000, 2000], to: [-1000, 400]}, 'plane')
    expect(coordinatesOf(moved[2].geometry, 'Polygon')[0]).toEqual(square(-1500, -100, 1000))
    // The sphere would turn it instead: the same command, read on the sphere, refuses positions out of range.
    expect(() => applyCommand(fixture(), {type: 'move-feature' as const, featureId: 'a', from: [3000, 2000], to: [-1000, 400]})).toThrow(RangeError)
    const line = applyCommand(fixture(), {type: 'move-feature' as const, featureId: 'l', from: [1, 2], to: [101, -48]}, 'plane')[1]
    expect(coordinatesOf(line.geometry, 'LineString')).toEqual([[100, -50], [1100, -50], [2100, 950], [3100, 950]])
  })
  test('positions have no range on a plane, but must be finite', () => {
    expect(() => checkPosition([1e9, -1e9], 'plane')).not.toThrow()
    expect(() => checkPosition([1e9, -1e9])).toThrow(RangeError)
    expect(() => checkPosition([NaN, 0], 'plane')).toThrow(RangeError)
    expect(() => applyCommand([], {type: 'add-feature' as const, feature: {id: 'x', geometry: {type: 'Point' as const, coordinates: [Infinity, 0]}}}, 'plane')).toThrow(RangeError)
    expect(validateGeometry({type: 'Point' as const, coordinates: [1e9, 0]}, 'plane')).toEqual([])
    expect(validateGeometry({type: 'Point' as const, coordinates: [NaN, 0]}, 'plane').map(i => [i.code, i.message])).toEqual([['out-of-range', 'A position is not finite']])
  })
})

describe('plane: validation', () => {
  test('winding: outer rings clockwise with y up, holes the other way, as the sphere winds a small ring', () => {
    const anticlockwise = square(0, 0, 10).slice().reverse()
    const polygon = {type: 'Polygon' as const, coordinates: [anticlockwise, square(2, 2, 2)]}
    const fixed = fixWinding(polygon, 'plane')
    expect(ringArea2(coordinatesOf(fixed, 'Polygon')[0])).toBeLessThan(0)
    expect(ringArea2(coordinatesOf(fixed, 'Polygon')[1])).toBeGreaterThan(0)
    // A small ring in longitude and latitude gets the same winding from the sphere.
    expect(coordinatesOf(fixWinding(polygon), 'Polygon')).toEqual(coordinatesOf(fixed, 'Polygon'))
    // Already right: the same object.
    expect(fixWinding(fixed, 'plane')).toBe(fixed)
    // Too big for a hemisphere read as degrees, plain numbers on a plane: wound by its own sense alone.
    const big = {type: 'Polygon' as const, coordinates: [square(-1e5, -1e5, 2e5)]}
    expect(fixWinding(big, 'plane')).toBe(big)
  })
  test('edges are straight segments: a bow tie crosses, in any units', () => {
    expect(segmentsMeet([0, 0], [2, 2], [0, 2], [2, 0])).toBe(true)
    expect(segmentsMeet([0, 0], [1, 1], [1, 1], [2, 0])).toBe(true) // touching at an end
    expect(segmentsMeet([0, 0], [1, 0], [2, 0], [3, 0])).toBe(false) // collinear, apart
    expect(segmentsMeet([0, 0], [2, 0], [1, 0], [3, 0])).toBe(true) // collinear, overlapping
    const bowTie = [[0, 0], [10, 10], [10, 0], [0, 10], [0, 0]]
    expect(selfIntersection([bowTie], 'plane')).toEqual([[0, 0], [0, 2]])
    expect(validateGeometry({type: 'Polygon' as const, coordinates: [bowTie]}, 'plane').map(i => i.code)).toEqual(['self-intersection'])
    // The same bow tie in units no sphere would take.
    expect(selfIntersection([bowTie.map(([x, y]) => [x * 1e4 - 3e5, y * 1e4])], 'plane')).toEqual([[0, 0], [0, 2]])
    expect(selfIntersection([square(-1e6, -1e6, 2e6)], 'plane')).toBeNull()
  })
})

describe('plane: interaction through geoIdentity', () => {
  test('pointers give plane coordinates in the host units', () => {
    expect(pointerToPlane(view(), [100, 400])).toEqual([500, 1000])
    expect(pointerToPlane(view().clipExtent([[0, 0], [800, 600]]), [900, 100])).toBeNull()
  })
  test('edges snap along the straight segment; a polygon is picked by its inside', () => {
    const features = fixture(), v = view()
    // The pixel of (1500, 500), the middle of the line's second edge, nudged 3 px off it.
    const hit = snapPointer(features, v, [300 + 2, 500 + 2], {surface: 'plane' as const, vertices: false})
    expect(hit!.kind).toBe('edge')
    expect(hit!.vertex).toEqual({part: 0, ring: 0, index: 2})
    expect(hit!.position[0]).toBeCloseTo(1500, 6); expect(hit!.position[1]).toBeCloseTo(500, 6)
    expect(snapPointer(features, v, [702, 99], {surface: 'plane' as const})).toEqual({position: [3500, 2500] as [number, number], pixel: [700, 100], kind: 'vertex' as const, featureId: 'a', vertex: {part: 0, ring: 0, index: 2}})
    // A grid of 250 units: the pointer near (1249, 1003) lands on (1250, 1000).
    const grid = snapPointer([], v, [249.8, 399.4], {surface: 'plane' as const, graticuleDeg: 250})
    expect(grid!.kind).toBe('graticule'); expect(grid!.position).toEqual([1250, 1000])
    expect(pickFeature(features, v, [600, 200], 10, 'plane')).toEqual({featureId: 'a', position: [3000, 2000] as [number, number]})
    expect(pickFeature(features, v, [10, 10], 10, 'plane')).toBeNull()
  })
})

describe('VectorEditor on a plane', () => {
  test('draws straight, moves by translation, and has the interface of the sphere', () => {
    const editor = new VectorEditor({surface: 'plane' as const, snap: {tolerancePx: 6}}), v = view()
    expect(editor.surface).toBe('plane')
    const px = (p: [number, number]) => v(p)
    editor.setTool('polygon')
    for (const p of [[1000, 1000], [1000, 2000], [2000, 2000], [2000, 1000]]) editor.pointerDown(px((p as [number, number]))!, v)
    editor.pointerDown(px([1000, 1000])!, v) // closes on the first vertex
    expect(editor.state.features).toHaveLength(1)
    // The clicks are the vertices: no points added along the edges.
    expect(coordinatesOf(editor.state.features[0].geometry, 'Polygon')[0]).toEqual(square(1000, 1000, 1000))
    editor.setTool('select')
    editor.pointerDown(px([1500, 1500])!, v); editor.pointerMove(px([1800, 1300])!, v); editor.pointerUp(px([2100, 900])!, v)
    expect(coordinatesOf(editor.state.features[0].geometry, 'Polygon')[0]).toEqual(square(1600, 400, 1000))
    expect(editor.state.past).toHaveLength(2)
    editor.undo()
    expect(coordinatesOf(editor.state.features[0].geometry, 'Polygon')[0]).toEqual(square(1000, 1000, 1000))
    expect(editor.issues()).toEqual([])
  })
  test('a sphere editor still refuses the same positions', () => {
    const editor = new VectorEditor()
    expect(editor.surface).toBe('sphere')
    expect(() => editor.execute({type: 'add-feature' as const, feature: {id: 'x', geometry: {type: 'Point' as const, coordinates: [500, 2500]}}})).toThrow(RangeError)
  })
})

describe("addOn: 'click'", () => {
  const projection = createProjection('equirectangular', {longitude: 0, latitude: 0, zoom: 1}, {width: 512, height: 256})
  test("'press' (the default) adds on pointer down, as 0.15.2 did", () => {
    const editor = new VectorEditor({tool: 'point'})
    editor.pointerDown([256, 128], projection)
    expect(editor.state.features).toHaveLength(1)
  })
  test('a click adds where the pointer is let go; a drag beyond the tolerance adds nothing', () => {
    const editor = new VectorEditor({tool: 'line', addOn: 'click'})
    editor.pointerDown([100, 100], projection)
    expect(editor.state.draft).toEqual([])
    editor.pointerMove([102, 101], projection); editor.pointerUp([103, 101], projection) // 3.2 px: a click
    expect(editor.state.draft).toHaveLength(1)
    expect(editor.state.draft[0][0]).toBeCloseTo(projection.invert!([103, 101])![0], 9)
    // A drag that returns to where it started is still a drag.
    editor.pointerDown([200, 100], projection); editor.pointerMove([240, 100], projection); editor.pointerUp([200, 100], projection)
    expect(editor.state.draft).toHaveLength(1)
    // Straight past the tolerance between down and up, with no move between.
    editor.pointerDown([200, 100], projection); editor.pointerUp([205, 100], projection)
    expect(editor.state.draft).toHaveLength(1)
    editor.setOptions({clickTolerancePx: 10})
    editor.pointerDown([200, 100], projection); editor.pointerUp([205, 100], projection)
    expect(editor.state.draft).toHaveLength(2)
    // A cancelled press adds nothing.
    editor.pointerDown([300, 100], projection); editor.pointerCancel(); editor.pointerUp([300, 100], projection)
    expect(editor.state.draft).toHaveLength(2)
    expect(editor.finishDraft(projection)).toBe(true)
  })
  test('the select tool grabs on press either way', () => {
    const editor = new VectorEditor({tool: 'select', addOn: 'click', features: [{id: 'p', geometry: {type: 'Point' as const, coordinates: [0, 0]}}]})
    const at = projection([0, 0])
    editor.pointerDown(at!, projection)
    expect(editor.state.selection).toEqual({featureId: 'p', vertex: {part: 0, ring: 0, index: 0}})
    editor.pointerMove([at![0] + 20, at![1]], projection)
    expect(coordinatesOf(editor.state.features[0].geometry, 'Point')[0]).toBeGreaterThan(10)
    // A cancelled drag is taken back, and leaves no history.
    editor.pointerCancel()
    expect(coordinatesOf(editor.state.features[0].geometry, 'Point')).toEqual([0, 0])
    expect(editor.state.past).toHaveLength(0)
  })
})

describe('hover notifications', () => {
  const projection = createProjection('equirectangular', {longitude: 0, latitude: 0, zoom: 1}, {width: 512, height: 256})
  test('subscribeHover hears each change of the hover; subscribe hears only state changes, as before', () => {
    const editor = new VectorEditor({tool: 'line', snap: {tolerancePx: 8}, features: [{id: 'p', geometry: {type: 'Point' as const, coordinates: [0, 0]}}]})
    const hovers: ((import('../../src/core/types').LonLat | "edge" | "vertex" | "graticule" | "free")[] | null)[] = [], states: import('../../src/editor/vector').VectorEditState[] = []
    const stop = editor.subscribeHover(hover => hovers.push(hover && [hover.kind, hover.position]))
    editor.subscribe(() => states.push(editor.state))
    editor.pointerMove([100, 100], projection)
    editor.pointerMove([100, 100], projection) // the same place: no news
    const at = projection([0, 0])
    editor.pointerMove([at![0] + 3, at![1]], projection) // snaps to the point
    editor.pointerMove([at![0] - 2, at![1] + 1], projection) // the same snap
    editor.pointerLeave()
    expect(hovers.map(h => h && h[0])).toEqual(['free', 'vertex', null])
    expect(hovers[1]![1]).toEqual([0, 0])
    expect(states).toEqual([])
    editor.pointerMove([100, 100], projection)
    editor.setTool('select')
    expect(hovers.map(h => h && h[0])).toEqual(['free', 'vertex', null, 'free', null])
    stop()
    editor.setTool('line'); editor.pointerMove([90, 90], projection)
    expect(hovers).toHaveLength(5)
    expect(editor.hover!.kind).toBe('free')
  })
})
