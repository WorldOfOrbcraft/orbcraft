import {describe, expect, test} from 'bun:test'
import {geoIdentity} from 'd3-geo'
import {createProjection} from '../../src/core/projection.ts'
import {VectorEditor} from '../../src/editor/index.ts'

// #52: a press of the select tool on nothing may keep the selection and only report `deselect` (Azeroth restored it).
const square = (x: number, y: number, s: number) => [[x, y], [x, y + s], [x + s, y + s], [x + s, y], [x, y]]
const features = () => [
  {id: 'p', geometry: {type: 'Point' as const, coordinates: [5, 5]}},
  {id: 'a', geometry: {type: 'Polygon' as const, coordinates: [square(40, 0, 10)]}},
]
const projection = createProjection('mercator', {longitude: 0, latitude: 0, zoom: 2}, {width: 800, height: 600})
const empty = projection([-60, 40])

describe('keepSelection', () => {
  test('default: the press clears the selection, as in 0.15.5', () => {
    const editor = new VectorEditor({features: features()})
    editor.select({featureId: 'a'})
    expect(editor.pointerDown(empty!, projection)).toEqual({action: 'deselect', dragging: false, hit: null})
    expect(editor.state.selection).toBeNull()
  })
  test('per press: the selection stays, no listener hears a change, the report is the same', () => {
    const editor = new VectorEditor({features: features()})
    editor.select({featureId: 'a', vertex: {part: 0, ring: 0, index: 2}})
    const state = editor.state
    let heard = 0
    editor.subscribe(() => heard++)
    expect(editor.pointerDown(empty!, projection, {keepSelection: true})).toEqual({action: 'deselect', dragging: false, hit: null})
    expect(editor.state).toBe(state)
    expect(heard).toBe(0)
    // The release after it moves and records nothing.
    editor.pointerMove(projection([-50, 30])!, projection); editor.pointerUp(projection([-50, 30])!, projection)
    expect(editor.state).toBe(state)
    // false clears for this press.
    expect(editor.pointerDown(empty!, projection, {keepSelection: false}).action).toBe('deselect')
    expect(editor.state.selection).toBeNull()
  })
  test('for the editor, overridden per press; a hit still selects', () => {
    const editor = new VectorEditor({features: features(), keepSelection: true})
    editor.select({featureId: 'p'})
    expect(editor.pointerDown(empty!, projection).action).toBe('deselect')
    expect(editor.state.selection).toEqual({featureId: 'p'})
    editor.pointerUp(empty!, projection)
    expect(editor.pointerDown(projection([45, 5])!, projection).action).toBe('drag-feature')
    expect(editor.state.selection).toEqual({featureId: 'a'})
    editor.pointerUp(projection([45, 5])!, projection)
    expect(editor.pointerDown(empty!, projection, {keepSelection: false}).action).toBe('deselect')
    expect(editor.state.selection).toBeNull()
  })
  test('on a plane, and draw tools ignore it', () => {
    const view = geoIdentity().reflectY(true).scale(10).translate([100, 400])
    const editor = new VectorEditor({features: features(), surface: 'plane', keepSelection: true})
    editor.select({featureId: 'a'})
    expect(editor.pointerDown(view([-30, 30])!, view).action).toBe('deselect')
    expect(editor.state.selection).toEqual({featureId: 'a'})
    editor.pointerUp(view([-30, 30])!, view)
    editor.setTool('point')
    expect(editor.pointerDown(view([-30, 30])!, view, {keepSelection: true}).action).toBe('add')
    expect(editor.state.features).toHaveLength(3)
  })
})
