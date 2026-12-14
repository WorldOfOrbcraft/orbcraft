import {coordinatesOf} from './geometry-fixture'
import {describe, expect, test} from 'bun:test'
import {geoIdentity} from 'd3-geo'
import {createProjection} from '../../src/core/projection.ts'
import {VectorEditor, pickFeature} from '../../src/editor/index.ts'

// #23: pointerDown tells the host what the press did, so that it need not call pickFeature first to decide whether to pan.
const square = (x: number, y: number, s: number) => [[x, y], [x, y + s], [x + s, y + s], [x + s, y], [x, y]]
const features = () => [
  {id: 'p', geometry: {type: 'Point' as const, coordinates: [5, 5]}},
  {id: 'l', geometry: {type: 'LineString' as const, coordinates: [[0, -20], [10, -20], [20, -20]]}},
  {id: 'a', geometry: {type: 'Polygon' as const, coordinates: [square(40, 0, 10)]}},
]
const projection = createProjection('mercator', {longitude: 0, latitude: 0, zoom: 2}, {width: 800, height: 600})
const px = (p: [number, number]) => projection(p)

describe('pointerDown with the select tool', () => {
  test('a vertex: drag-vertex, and the hit is what pickFeature finds', () => {
    const editor = new VectorEditor({features: features()})
    const result = editor.pointerDown(px([10, -20])!, projection)
    expect(result).toEqual({action: 'drag-vertex', dragging: true, hit: pickFeature(features(), projection, px([10, -20])!)})
    expect(result.hit).toMatchObject({featureId: 'l', vertex: {part: 0, ring: 0, index: 1}})
    editor.pointerMove(px([12, -25])!, projection); editor.pointerUp(px([12, -25])!, projection)
    expect(editor.state.past).toHaveLength(1)
    expect(coordinatesOf(editor.state.features[1].geometry, 'LineString')[1].map((v: number) => Math.round(v))).toEqual([12, -25])
  })

  test('a still click on a vertex moves nothing; a move of one pixel does', () => {
    const editor = new VectorEditor({features: features()})
    const at = px([10, -20])
    editor.pointerDown(at!, projection); editor.pointerUp(at!, projection)
    expect(editor.state.past).toHaveLength(0)
    expect(editor.state.selection).toEqual({featureId: 'l', vertex: {part: 0, ring: 0, index: 1}})
    editor.pointerDown(at!, projection); editor.pointerUp([at![0] + 1, at![1]], projection)
    expect(editor.state.past).toHaveLength(1)
    expect(coordinatesOf(editor.state.features[1].geometry, 'LineString')[1][0]).toBeGreaterThan(10)
  })

  test('a point is a vertex too', () => {
    const editor = new VectorEditor({features: features()})
    expect(editor.pointerDown(px([5, 5])!, projection)).toMatchObject({action: 'drag-vertex', dragging: true, hit: {featureId: 'p'}})
  })

  test('press and release without moving: the feature is selected and stays where it was', () => {
    const editor = new VectorEditor({features: features()})
    const before = editor.state.features
    expect(editor.pointerDown(px([45, 5])!, projection)).toMatchObject({action: 'drag-feature', dragging: true, hit: {featureId: 'a', position: expect.any(Array)}})
    editor.pointerUp(px([45, 5])!, projection)
    expect(editor.state.past).toHaveLength(0)
    expect(editor.state.features).toBe(before)
    expect(editor.state.selection).toEqual({featureId: 'a'})
  })

  test('inside a polygon and dragged: the whole feature moves, one step', () => {
    const editor = new VectorEditor({features: features()})
    expect(editor.pointerDown(px([45, 5])!, projection).action).toBe('drag-feature')
    editor.pointerMove(px([45, 15])!, projection); editor.pointerUp(px([45, 15])!, projection)
    expect(editor.state.past).toHaveLength(1)
    expect(coordinatesOf(editor.state.features[2].geometry, 'Polygon')[0][0][1]).toBeGreaterThan(5)
  })

  test('an edge of a feature not selected drags the feature; of the selected one, inserts a vertex', () => {
    const editor = new VectorEditor({features: features()})
    const mid = px([5, -20])
    expect(editor.pointerDown(mid!, projection)).toMatchObject({action: 'drag-feature', dragging: true, hit: {featureId: 'l', edge: {index: 1}}})
    editor.pointerUp(mid!, projection)
    // 0.15.4 moved the line from the place on the edge to the place under the pointer (0.07° here) and kept a step.
    expect(editor.state.features[1]).toEqual(features()[1])
    expect(editor.state.past).toHaveLength(0)
    const result = editor.pointerDown(mid!, projection)
    expect(result).toMatchObject({action: 'insert-vertex', dragging: true, hit: {featureId: 'l', edge: {index: 1}}})
    editor.pointerUp(mid!, projection)
    expect(coordinatesOf(editor.state.features[1].geometry, 'LineString')).toHaveLength(4)
    editor.undo()
    expect(coordinatesOf(editor.state.features[1].geometry, 'LineString')).toHaveLength(3)
  })

  test('nothing under the pointer: deselect, not dragging, no hit', () => {
    const editor = new VectorEditor({features: features()})
    editor.select({featureId: 'a'})
    expect(editor.pointerDown(px([-60, 40])!, projection)).toEqual({action: 'deselect', dragging: false, hit: null})
    expect(editor.state.selection).toBeNull()
    // Off the map altogether.
    expect(editor.pointerDown([-5000, -5000], projection)).toEqual({action: 'deselect', dragging: false, hit: null})
  })

  test('on a plane too', () => {
    const view = geoIdentity().reflectY(true).scale(10).translate([400, 300])
    const editor = new VectorEditor({surface: 'plane', features: [{id: 'r', geometry: {type: 'Polygon', coordinates: [square(0, 0, 10)]}}]})
    expect(editor.pointerDown(view([5, 5])!, view)).toMatchObject({action: 'drag-feature', dragging: true, hit: {featureId: 'r'}})
    editor.pointerCancel()
    expect(editor.pointerDown(view([0, 10])!, view)).toMatchObject({action: 'drag-vertex', dragging: true})
  })
})

describe('pointerDown with the draw tools', () => {
  test('point: add, never dragging', () => {
    const editor = new VectorEditor({tool: 'point'})
    expect(editor.pointerDown(px([1, 1])!, projection)).toEqual({action: 'add', dragging: false, hit: null})
    expect(editor.state.features).toHaveLength(1)
    expect(editor.pointerDown([-5000, -5000], projection)).toEqual({action: 'none', dragging: false, hit: null})
  })

  test('line and polygon: add draft vertices, finish on the last or first', () => {
    const editor = new VectorEditor({tool: 'line'})
    expect(editor.pointerDown(px([0, 0])!, projection).action).toBe('add')
    expect(editor.pointerDown(px([20, 10])!, projection).action).toBe('add')
    expect(editor.pointerDown(px([20, 10])!, projection)).toEqual({action: 'finish', dragging: false, hit: null})
    expect(editor.state.features).toHaveLength(1)
    editor.setTool('polygon')
    for (const p of [[-40, -10], [-40, 10], [-20, 10]]) expect(editor.pointerDown(px((p as [number, number]))!, projection).action).toBe('add')
    expect(editor.pointerDown(px([-40, -10])!, projection).action).toBe('finish')
    expect(editor.state.features).toHaveLength(2)
  })

  test("addOn 'click': the press is pending; the release adds", () => {
    const editor = new VectorEditor({tool: 'point', addOn: 'click'})
    expect(editor.pointerDown(px([1, 1])!, projection)).toEqual({action: 'pending', dragging: false, hit: null})
    expect(editor.state.features).toHaveLength(0)
    editor.pointerUp(px([1, 1])!, projection)
    expect(editor.state.features).toHaveLength(1)
    // The select tool still grabs on press.
    editor.setTool('select')
    expect(editor.pointerDown(px([1, 1])!, projection).action).toBe('drag-vertex')
  })
})
