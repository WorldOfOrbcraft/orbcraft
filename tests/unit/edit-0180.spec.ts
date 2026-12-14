import {coordinatesOf} from './geometry-fixture'
import {describe, expect, test} from 'bun:test'
import {geoArea, geoIdentity} from 'd3-geo'
import {createProjection, visiblePointProjector} from '../../src/core/projection.ts'
import {cullingState} from '../../src/overlays/culling.ts'
import {viewGeometry} from '../../src/overlays/viewGeometry.ts'
import {
  VectorEditor, applyCommand, createEditState, createSnapIndex, deleteSharedVertex, editorGesture, execute, insertSharedVertex, joinRegions,
  joinTool, moveSharedVertex, ringArea2, sharedTopology, sharedVertices, snapPointer, splitRegion, splitTool, undo, redo, pickFeature,
} from '../../src/editor/index.ts'
import {featuresAsRegions, repairFeatures, topologyCheck} from '../../src/editor/check.ts'
import {
  attachGestures, createCameraController, dragPan, interpolateCamera, mapCameras, pinchZoom, planeCameras, rotateGesture, rotatingCameras,
} from '../../src/view/interact.ts'

// 0.18.0 lib-edit (docs/edit-0180.md): topology-keeping edits, region split and join, a snap index, pluggable tools,
// checks by ./content, the editor as a gesture of ./view/interact, a camera bearing and zoom inertia.

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {Object.freeze(value); for (const v of Object.values(value)) deepFreeze(v)}
  return value
}
const near = (a: number | undefined, b: number, eps = 1e-9) => expect(Math.abs(a! - b)).toBeLessThan(eps)
const square = (id: string, x: number, y: number, s = 10) => ({id, geometry: {type: 'Polygon' as const, coordinates: [[[x, y], [x, y + s], [x + s, y + s], [x + s, y], [x, y]]]}})
const ring = (feature: import('../../src/core/types').VectorFeature) => coordinatesOf(feature.geometry, 'Polygon')[0]
const area = (feature: import('../../src/core/types').VectorFeature) => Math.abs(feature.geometry.type === 'Polygon' ? ringArea2(ring(feature)) / 2 : coordinatesOf(feature.geometry, 'MultiPolygon').reduce((s: number, p) => s + Math.abs(ringArea2(p[0])) / 2, 0))
const byId = (features: readonly import('../../src/core/types').VectorFeature[], id: string) => features.find(f => f.id === id)
// Two squares side by side on a plane, sharing the edge x = 10, and a line along it.
const squares = () => deepFreeze([square('a', 0, 0), square('b', 10, 0)])
const pair = () => deepFreeze([square('a', 0, 0), square('b', 10, 0), {id: 'river', geometry: {type: 'LineString' as const, coordinates: [[10, -5], [10, 0], [10, 10], [10, 15]]}}, {id: 'town', geometry: {type: 'Point' as const, coordinates: [10, 10]}}])

describe('replace-features', () => {
  test('replaces, removes and adds after, checked and wound; undo and redo; the input is not changed', () => {
    const features = pair(), state = createEditState(features, {surface: 'plane' as const})
    // An anticlockwise outer ring is wound clockwise as add-feature does.
    const turned = {id: 'b', geometry: {type: 'Polygon' as const, coordinates: [[[10, 0], [20, 0], [20, 10], [10, 10], [10, 0]]]}}
    const next = execute(state, {type: 'replace-features' as const, replace: [turned], remove: ['town'], add: [{feature: square('c', 30, 0), after: 'a'}]})
    expect(next.features.map(f => f.id)).toEqual(['a', 'c', 'b', 'river'])
    expect(ringArea2(ring(byId(next.features, 'b')!))).toBeLessThan(0)
    expect(next.features[0]).toBe(features[0])
    expect(undo(next).features).toBe(features)
    expect(redo(undo(next)).features.map(f => f.id)).toEqual(['a', 'c', 'b', 'river'])
    expect(() => applyCommand(features, {type: 'replace-features' as const, replace: [square('zz', 0, 0)]}, 'plane')).toThrow('No feature zz')
    expect(() => applyCommand(features, {type: 'replace-features' as const, add: [{feature: square('a', 0, 0)}]}, 'plane')).toThrow('Duplicate')
    expect(() => applyCommand(features, {type: 'replace-features' as const, replace: [{id: 'a', geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [1, 1], [0, 0]]]}}]}, 'plane')).toThrow()
  })
})

describe('shared vertices and edges', () => {
  test('sharedVertices finds every line and polygon vertex at a place, not points; moving them moves all', () => {
    const features = pair()
    const found = sharedVertices(features, [10, 10])
    expect(found).toEqual([{featureId: 'a', vertex: {part: 0, ring: 0, index: 2}}, {featureId: 'b', vertex: {part: 0, ring: 0, index: 1}}, {featureId: 'river', vertex: {part: 0, ring: 0, index: 2}}])
    const moved = applyCommand(features, moveSharedVertex(features, found, [11, 12]), 'plane')
    expect(ring(byId(moved, 'a')!)[2]).toEqual([11, 12])
    expect(ring(byId(moved, 'b')!)[1]).toEqual([11, 12])
    expect(coordinatesOf(byId(moved, 'river')!.geometry, 'LineString')[2]).toEqual([11, 12])
    expect(byId(moved, 'town')).toBe(features[3])
    // The border is still shared: the two squares meet along the same two vertices.
    expect(checkPartition(moved)).toEqual([])
    // A polygon's first vertex moves its closing repeat too.
    const first = sharedVertices(features, [10, 0]), m2 = applyCommand(features, moveSharedVertex(features, first, [10, -1]), 'plane')
    const rb = ring(byId(m2, 'b')!)
    expect(rb[0]).toEqual(rb.at(-1)!)
  })
  test('a vertex put into a border goes into both regions; deleting a shared vertex deletes it from all', () => {
    const features = pair()
    const inserted = applyCommand(features, insertSharedVertex(features, 'a', {part: 0, ring: 0, index: 3}, [10, 5]), 'plane')
    expect(ring(byId(inserted, 'a')!).some(p => p[0] === 10 && p[1] === 5)).toBe(true)
    expect(ring(byId(inserted, 'b')!).some(p => p[0] === 10 && p[1] === 5)).toBe(true)
    expect(coordinatesOf(byId(inserted, 'river')!.geometry, 'LineString')).toEqual([[10, -5], [10, 0], [10, 5], [10, 10], [10, 15]])
    expect(checkPartition(inserted)).toEqual([])
    const gone = applyCommand(inserted, deleteSharedVertex(inserted, sharedVertices(inserted, [10, 5])), 'plane')
    expect(ring(byId(gone, 'a')!)).toEqual(ring(features[0]))
    expect(() => deleteSharedVertex(features, sharedVertices(features, [10, 10]).concat(sharedVertices(features, [10, 0])).concat(sharedVertices(features, [0, 0])))).toThrow('at least')
  })
})
const checkPartition = (features: readonly import('../../src/core/types').VectorFeature[]) => topologyCheck({changedOnly: false})(features, [])

describe('split and join', () => {
  test('a cut from a vertex to an edge parts a square; the end goes into the neighbour too', () => {
    const features = pair()
    // From the top left corner across to the middle of the right edge (the border with b).
    const command = splitRegion(features, 'a', [[0, 10], [4, 6], [10, 5]], 'a2', {surface: 'plane' as const})
    const next = applyCommand(features, command, 'plane')
    expect(next.map(f => f.id)).toEqual(['a', 'a2', 'b', 'river', 'town'])
    near(area(byId(next, 'a')!) + area(byId(next, 'a2')!), 100)
    expect(ring(byId(next, 'b')!).some(p => p[0] === 10 && p[1] === 5)).toBe(true)
    expect(checkPartition(next)).toEqual([])
    const unshared = applyCommand(features, splitRegion(features, 'a', [[0, 10], [10, 5]], 'a2', {surface: 'plane' as const, shared: false}), 'plane')
    expect(byId(unshared, 'b')).toBe(features[1])
    expect(checkPartition(unshared).map(p => p.code)).toContain('t-junction')
  })
  test('holes go with the piece that holds them; cuts that leave the region or end where they start are refused', () => {
    const holed = deepFreeze([{id: 'h', geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]], [[6, 2], [8, 2], [8, 4], [6, 4], [6, 2]]]}}])
    const next = applyCommand(holed, splitRegion(holed, 'h', [[5, 10], [5, 0]], 'h2', {surface: 'plane' as const}), 'plane')
    const withHole = next.find(f => coordinatesOf(f.geometry, 'Polygon').length === 2)
    expect(coordinatesOf(withHole!.geometry, 'Polygon')[0].every(p => p[0] >= 5)).toBe(true)
    near(area(next[0]) + area(next[1]), 100)
    expect(() => splitRegion(holed, 'h', [[5, 10], [5, 20], [5, 0]], 'x', {surface: 'plane' as const})).toThrow('leaves')
    expect(() => splitRegion(holed, 'h', [[0, 0], [5, 5], [0, 0]], 'x', {surface: 'plane' as const})).toThrow('another vertex')
    expect(() => splitRegion(holed, 'h', [[3, 3], [5, 0]], 'x', {surface: 'plane' as const})).toThrow('boundary')
    expect(() => splitRegion(holed, 'h', [[7, 10], [7, 0]], 'x', {surface: 'plane' as const})).toThrow()
  })
  test('on the sphere: pieces cover the region, wound for d3', () => {
    const features = deepFreeze([{id: 's', geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [0, 20], [20, 20], [20, 0], [0, 0]]]}}])
    const fixed = execute(createEditState(features), {type: 'set-properties' as const, featureId: 's', properties: {}}).features
    const next = applyCommand(fixed, splitRegion(fixed, 's', [[0, 10], [20, 10]], 's2'))
    // The cut ends are on great-circle edges (meridians), added as vertices.
    const total = geoArea(fixed[0].geometry)
    near(geoArea(next[0].geometry) + geoArea(next[1].geometry), total, 1e-12)
    expect(geoArea(next[0].geometry)).toBeLessThan(total)
  })
  test('joinRegions dissolves a shared border; regions that share none, or two stretches, are refused', () => {
    const features = pair()
    const joined = applyCommand(features, joinRegions(features, 'a', 'b', 'plane'), 'plane')
    expect(joined.map(f => f.id)).toEqual(['a', 'river', 'town'])
    near(area(joined[0]), 200)
    expect(ring(joined[0]).length).toBe(7)
    expect(() => joinRegions([square('a', 0, 0), square('c', 30, 0)], 'a', 'c', 'plane')).toThrow('share no edge')
    // Split then join gives the area back and the shared vertices of the cut go.
    const cut = applyCommand(features, splitRegion(features, 'a', [[0, 10], [4, 6], [10, 5]], 'a2', {surface: 'plane' as const}), 'plane')
    const back = applyCommand(cut, joinRegions(cut, 'a', 'a2', 'plane'), 'plane')
    near(area(byId(back, 'a')!), 100)
    expect(ring(byId(back, 'a')!).some(p => p[0] === 4 && p[1] === 6)).toBe(false)
    // A U round a square: two stretches of border.
    const u = {id: 'u', geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [0, 30], [30, 30], [30, 0], [20, 0], [20, 20], [10, 20], [10, 0], [0, 0]]]}}
    const inside = {id: 'in', geometry: {type: 'Polygon' as const, coordinates: [[[10, 0], [10, 20], [20, 20], [20, 0], [10, 0]]]}}
    expect(applyCommand([u, inside], joinRegions([u, inside], 'u', 'in', 'plane'), 'plane')).toHaveLength(1)
    const ring2 = {id: 'in', geometry: {type: 'Polygon' as const, coordinates: [[[10, 10], [10, 20], [20, 20], [20, 10], [10, 10]]]}}
    const o = {id: 'o', geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [0, 30], [30, 30], [30, 0], [0, 0]], [[10, 10], [20, 10], [20, 20], [10, 20], [10, 10]]]}}
    expect(() => joinRegions([o, ring2], 'o', 'in', 'plane')).toThrow()
  })
})

describe('snap index', () => {
  const random = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  function features(rand: () => number, surface: string | import('d3-geo').GeoProjection | import('d3-geo').GeoIdentityTransform) {
    const out = []
    for (let f = 0; f < 60; f++) {
      const cx = surface === 'plane' ? rand() * 400 : rand() * 120 - 60, cy = surface === 'plane' ? rand() * 300 : rand() * 100 - 50, n = 3 + Math.floor(rand() * 8), r = surface === 'plane' ? 5 + rand() * 30 : 1 + rand() * 6
      const pts = Array.from({length: n}, (_, i) => [cx + r * Math.cos(i / n * 2 * Math.PI), cy + r * Math.sin(i / n * 2 * Math.PI)])
      out.push(f % 3 ? {id: 'f' + f, geometry: {type: 'Polygon' as const, coordinates: [[...pts, pts[0]]]}} : {id: 'f' + f, geometry: {type: 'LineString' as const, coordinates: pts}})
    }
    return out
  }
  for (const [surface, projection] of [['plane', geoIdentity().reflectY(true).translate([0, 300])], ['sphere', createProjection('orthographic', {longitude: 10, latitude: 20, zoom: 1}, {width: 800, height: 600})]] as const) {
    test(`answers as snapPointer does (${surface})`, () => {
      const rand = random(7), list = features(rand, surface), index = createSnapIndex(list, projection, surface)
      let snapped = 0
      for (let k = 0; k < 2000; k++) {
        const pixel = [rand() * 800, rand() * 600], exclude = k % 5 === 0 ? {featureId: 'f' + (k % 60), vertex: {part: 0, ring: 0, index: 1}} : k % 7 === 0 ? [{featureId: 'f1'}, {featureId: 'f2', vertex: {part: 0, ring: 0, index: 0}}] : undefined
        const options = {surface, tolerancePx: 12, graticuleDeg: k % 2 ? 0 : 10, exclude}
        const plain = snapPointer(list, projection, pixel as [number, number], options), fast = snapPointer(list, projection, pixel as [number, number], {...options, index})
        expect(fast).toEqual(plain)
        if (plain && plain.kind !== 'free' && plain.kind !== 'graticule') snapped++
      }
      expect(snapped).toBeGreaterThan(100)
      expect(() => snapPointer(list.slice(1), projection, [0, 0], {surface, index})).toThrow('Snap index')
    })
  }
})

// A plane view where a unit is a pixel, y up from the bottom of a 400 px view.
const view = geoIdentity().reflectY(true).scale(10).translate([0, 400])
const px = ([x, y]: [number, number]) => [x * 10, 400 - y * 10]

describe('the editor', () => {
  test('with sharedTopology a dragged border vertex takes both regions and the river; one step of history', () => {
    // (The town on the corner would be found first: a point is picked over the vertices under it, and moves alone.)
    const editor = new VectorEditor({features: pair().slice(0, 3), surface: 'plane' as const, topology: sharedTopology, snap: {tolerancePx: 4}})
    const r = editor.pointerDown((px([10, 10]) as [number, number]), view)
    expect(r.action).toBe('drag-vertex')
    editor.pointerMove((px([12, 11]) as [number, number]), view)
    editor.pointerMove((px([13, 12]) as [number, number]), view)
    editor.pointerUp((px([13, 12]) as [number, number]), view)
    const f = editor.state.features
    expect(ring(byId(f, 'a')!)[2]).toEqual([13, 12])
    expect(ring(byId(f, 'b')!)[1]).toEqual([13, 12])
    expect(coordinatesOf(byId(f, 'river')!.geometry, 'LineString')[2]).toEqual([13, 12])
    expect(editor.state.past).toHaveLength(1)
    editor.undo()
    expect(editor.state.features).toEqual(pair().slice(0, 3))
    // Without a topology the vertex goes alone (as before).
    const alone = new VectorEditor({features: pair().slice(0, 3), surface: 'plane' as const, snap: {tolerancePx: 4}})
    alone.pointerDown((px([10, 10]) as [number, number]), view); alone.pointerMove((px([13, 12]) as [number, number]), view); alone.pointerUp((px([13, 12]) as [number, number]), view)
    expect(ring(byId(alone.state.features, 'b')!)[1]).toEqual([10, 10])
  })
  test('a vertex put into a selected border goes into both sides; deleteSelection removes it from both', () => {
    const editor = new VectorEditor({features: [...squares(), pair()[3]], surface: 'plane' as const, topology: sharedTopology, snap: {tolerancePx: 4}})
    // On the border the later of the two regions is found.
    editor.select({featureId: 'b'})
    const r = editor.pointerDown((px([10, 4]) as [number, number]), view)
    expect(r.action).toBe('insert-vertex')
    editor.pointerMove((px([11, 4]) as [number, number]), view); editor.pointerUp((px([11, 4]) as [number, number]), view)
    expect(ring(byId(editor.state.features, 'b')!).some(p => p[0] === 11 && p[1] === 4)).toBe(true)
    expect(editor.state.past).toHaveLength(1)
    expect(editor.deleteSelection()).toBe(true)
    expect(ring(byId(editor.state.features, 'b')!)).toEqual(ring(pair()[1]))
    expect(ring(byId(editor.state.features, 'a')!)).toEqual(ring(pair()[0]))
    editor.select({featureId: 'town'})
    expect(editor.deleteSelection()).toBe(true)
    expect(byId(editor.state.features, 'town')).toBeUndefined()
    expect(editor.deleteSelection()).toBe(false)
  })
  test('check: report lists problems; reject keeps the features as they were', () => {
    const report = new VectorEditor({features: squares(), surface: 'plane' as const, snap: {tolerancePx: 4}, check: topologyCheck()})
    report.pointerDown((px([10, 10]) as [number, number]), view); report.pointerMove((px([6, 10]) as [number, number]), view); report.pointerUp((px([6, 10]) as [number, number]), view)
    expect(report.problems.every(p => p.code === 'overlap' || p.code === 'self-intersection' || p.code === 't-junction')).toBe(true)
    expect(report.problems.length).toBeGreaterThan(0)
    expect(report.state.past).toHaveLength(1)
    const reject = new VectorEditor({features: squares(), surface: 'plane' as const, snap: {tolerancePx: 4}, check: topologyCheck(), checkPolicy: 'reject'})
    let heard = 0
    reject.subscribe(() => heard++)
    reject.pointerDown((px([10, 10]) as [number, number]), view); reject.pointerMove((px([6, 10]) as [number, number]), view); reject.pointerUp((px([6, 10]) as [number, number]), view)
    expect(reject.state.features).toEqual(squares())
    expect(reject.state.past).toHaveLength(0)
    expect(reject.problems.length).toBeGreaterThan(0)
    expect(heard).toBeGreaterThan(0)
    // With the topology the same drag keeps the partition and is taken.
    const kept = new VectorEditor({features: squares(), surface: 'plane' as const, snap: {tolerancePx: 4}, check: topologyCheck(), checkPolicy: 'reject', topology: sharedTopology})
    kept.pointerDown((px([10, 10]) as [number, number]), view); kept.pointerMove((px([6, 10]) as [number, number]), view); kept.pointerUp((px([6, 10]) as [number, number]), view)
    expect(kept.problems).toEqual([])
    expect(kept.state.past).toHaveLength(1)
    expect(kept.execute({type: 'move-vertex' as const, featureId: 'a', vertex: {part: 0, ring: 0, index: 1}, to: [15, 5]})).toBe(false)
  })
  test('repairFeatures puts a lost vertex into the border as one command', () => {
    const broken = applyCommand(pair(), splitRegion(pair(), 'a', [[0, 10], [10, 5]], 'a2', {surface: 'plane' as const, shared: false}), 'plane')
    const {command, report} = repairFeatures(broken)
    expect(report.remaining).toEqual([])
    const fixed = applyCommand(broken, command!, 'plane')
    expect(checkPartition(fixed)).toEqual([])
    expect(featuresAsRegions(broken).regions.map(r => r.id)).toEqual(['a', 'a2', 'b'])
    expect(repairFeatures(pair()).command).toBe(null)
  })
  test('tools of one\'s own: split and join by clicks; a failed cut reports and changes nothing', () => {
    let n = 0
    const editor = new VectorEditor({features: pair(), surface: 'plane' as const, snap: {tolerancePx: 4}, tools: {split: splitTool({newId: () => 'cut-' + ++n}), join: joinTool()}})
    editor.setTool('split')
    expect(editor.pointerDown((px([5, 5]) as [number, number]), view).action).toBe('none')
    expect(editor.pointerDown((px([0, 10]) as [number, number]), view).action).toBe('add')
    expect(editor.pointerDown((px([4, 6]) as [number, number]), view).action).toBe('add')
    expect(editor.state.draft).toHaveLength(2)
    expect(editor.pointerDown((px([10, 5]) as [number, number]), view).action).toBe('finish')
    expect(editor.state.features.map(f => f.id)).toEqual(['a', 'cut-1', 'b', 'river', 'town'])
    expect(editor.state.draft).toEqual([])
    // A cut out of the region is refused.
    const before = editor.state.features
    editor.pointerDown((px([0, 0]) as [number, number]), view); editor.pointerDown((px([-3, 5]) as [number, number]), view); editor.pointerDown((px([0, 5]) as [number, number]), view)
    expect(editor.state.features).toBe(before)
    expect(editor.error).toBeInstanceOf(Error)
    editor.setTool('join')
    expect(editor.pointerDown((px([2, 9]) as [number, number]), view).action).toBe('select')
    expect(editor.pointerDown((px([8, 1]) as [number, number]), view).action).toBe('finish')
    near(area(byId(editor.state.features, 'a')!), 100)
    expect(editor.state.past).toHaveLength(2)
    editor.setTool('nothing-of-that-name')
    expect(editor.pointerDown((px([2, 2]) as [number, number]), view).action).toBe('none')
  })
  test('the snap index is kept for the features and projection of a drag, and gives the same snaps', () => {
    const editor = new VectorEditor({features: pair(), surface: 'plane' as const, snap: {tolerancePx: 4}})
    editor.setTool('line')
    for (const p of [[3, 3], [9.8, 3], [10.1, 9.9], [5, 0.2]]) editor.pointerMove((px(p as [number, number]) as [number, number]), view)
    expect(editor.hover).toEqual(snapPointer(pair(), view, (px([5, 0.2]) as [number, number]), {tolerancePx: 4, surface: 'plane' as const}))
  })
})

// A stand-in for an element and pointer events (bun has no DOM), as tests/unit/interact-0170.spec.ts.
class Input extends EventTarget {
  captured: Set<number>
  clientWidth: number
  clientHeight: number
  constructor() {super(); this.clientWidth = 800; this.clientHeight = 600; this.captured = new Set()}
  getBoundingClientRect() {return {left: 0, top: 0, width: 800, height: 600}}
  focus() {}
  setPointerCapture(id: number) {this.captured.add(id)}
  hasPointerCapture(id: number) {return this.captured.has(id)}
  releasePointerCapture(id: number) {this.captured.delete(id)}
}
function fire(target: Input, type: string, fields: object) {
  const event = new Event(type, {cancelable: true})
  for (const [key, value] of Object.entries({button: 0, isPrimary: true, pointerType: 'mouse', pointerId: 1, ...fields})) Object.defineProperty(event, key, {value})
  target.dispatchEvent(event)
  return event
}
const at = ([x, y]: [number, number], extra = {}) => ({clientX: x, clientY: y, ...extra})
function manualFrames() {
  let time = 0, queue: { id: number; callback: FrameRequestCallback; }[] = [], handles = 0
  return {
    now: () => time,
    request(callback: FrameRequestCallback) {queue.push({id: ++handles, callback}); return handles},
    cancel(id: number) {queue = queue.filter(entry => entry.id !== id)},
    run(ms = 16) {time += ms; const due = queue; queue = []; for (const {callback} of due) callback(time); return due.length},
    get pending() {return queue.length},
  }
}
const viewport = {width: 800, height: 600}

describe('the editor as a gesture', () => {
  const sheet = {extent: [0, 0, 100, 100] as [number, number, number, number], unitWidth: 100}
  const setup = (editorOptions = {}) => {
    const input = new Input() as Input & HTMLElement, frames = manualFrames()
    // Zoom 0: 256 px for 100 units, the sheet's middle in the middle of the view.
    const controller = createCameraController({model: planeCameras(sheet), camera: {longitude: 50, latitude: 50, zoom: 0}, viewport: () => viewport, frames, reducedMotion: () => false, inertia: false})
    const features = deepFreeze([square('a', 40, 40), square('b', 50, 40)])
    const editor = new VectorEditor({features, surface: 'plane' as const, snap: {tolerancePx: 6}, topology: sharedTopology, ...editorOptions})
    const detach = attachGestures(input, controller, [editorGesture(editor), dragPan(), pinchZoom()])
    const pixel = (p: [number, number]) => controller.model.project(controller.camera, viewport)(p)
    return {input, controller, editor, detach, pixel}
  }
  test('a press on a vertex drags it and not the map; a press on nothing pans', () => {
    const {input, controller, editor, pixel, detach} = setup()
    const start = controller.camera, from = pixel([50, 50])
    fire(input, 'pointerdown', at(from!))
    fire(input, 'pointermove', at([from![0] + 10, from![1]]))
    fire(input, 'pointerup', at([from![0] + 10, from![1]]))
    expect(controller.camera).toEqual(start)
    const moved = ring(byId(editor.state.features, 'a')!)[2]
    near(moved[0], 50 + 10 / 2.56, 1e-9)
    expect(ring(byId(editor.state.features, 'b')!)[1]).toEqual(moved)
    fire(input, 'pointerdown', at([700, 500]))
    fire(input, 'pointermove', at([720, 500]))
    fire(input, 'pointerup', at([720, 500]))
    near(controller.camera.longitude, 50 - 20 / 2.56, 1e-9)
    expect(editor.state.past).toHaveLength(1)
    // Ctrl + Z undoes, Delete removes the selection.
    fire(input, 'keydown', {key: 'z', ctrlKey: true})
    expect(editor.state.past).toHaveLength(0)
    fire(input, 'keydown', {key: 'y', ctrlKey: true})
    expect(editor.state.past).toHaveLength(1)
    detach()
  })
  test('under addOn click a click adds and a drag pans; a double click finishes a line; Escape drops the draft', () => {
    const {input, controller, editor, pixel} = setup({addOn: 'click'})
    editor.setTool('line')
    const camera = controller.camera
    const click = (p: [number, number], time: number) => {fire(input, 'pointerdown', at(p, {timeStamp: time})); fire(input, 'pointerup', at(p, {timeStamp: time + 5}))}
    click([100, 100], 0)
    expect(editor.state.draft).toHaveLength(1)
    // A drag: the map pans, nothing is added.
    fire(input, 'pointerdown', at([200, 100])); fire(input, 'pointermove', at([260, 100])); fire(input, 'pointerup', at([260, 100]))
    expect(editor.state.draft).toHaveLength(1)
    expect(controller.camera).not.toEqual(camera)
    click([300, 300], 1000)
    click([300, 300], 1100)
    expect(editor.state.draft).toEqual([])
    expect(editor.state.features.at(-1)!.geometry.type).toBe('LineString')
    click([50, 50], 3000)
    fire(input, 'keydown', {key: 'Escape'})
    expect(editor.state.draft).toEqual([])
    expect(pixel([0, 0])).toBeDefined()
  })
  test('a second finger hands the press to the pinch', () => {
    const {input, controller, editor, pixel} = setup()
    const from = pixel([50, 50]), zoom = controller.camera.zoom
    fire(input, 'pointerdown', at(from!, {pointerType: 'touch'}))
    fire(input, 'pointerdown', at([from![0] + 100, from![1]], {pointerType: 'touch', pointerId: 2, isPrimary: false}))
    fire(input, 'pointermove', at([from![0] + 200, from![1]], {pointerType: 'touch', pointerId: 2}))
    expect(controller.camera.zoom).toBeGreaterThan(zoom)
    fire(input, 'pointerup', at([from![0], from![1]], {pointerType: 'touch'}))
    fire(input, 'pointerup', at([from![0] + 200, from![1]], {pointerType: 'touch', pointerId: 2}))
    expect(editor.state.features).toEqual(deepFreeze([square('a', 40, 40), square('b', 50, 40)]))
  })
})

describe('bearing', () => {
  const sphere = mapCameras('equal-earth'), turned = rotatingCameras(sphere), camera = {longitude: 10, latitude: 20, zoom: 2}
  test('without a bearing the turning model is the model', () => {
    expect(turned.normalize(camera)).toEqual(sphere.normalize(camera))
    expect(turned.pan(camera, viewport, 30, -10)).toEqual(sphere.pan(camera, viewport, 30, -10))
    expect(turned.zoom(camera, viewport, 3, [100, 200])).toEqual(sphere.zoom(camera, viewport, 3, [100, 200]))
    expect(turned.project(camera, viewport)([30, 40])).toEqual(sphere.project(camera, viewport)([30, 40]))
    expect(turned.wraps).toBe(true)
  })
  for (const [name, model, cam] of [['equal-earth', turned, {...camera, bearing: 30}], ['orthographic', rotatingCameras(mapCameras('orthographic')), {...camera, bearing: -120}], ['plane', rotatingCameras(planeCameras({extent: [0, 0, 1000, 500] as [number, number, number, number]})), {longitude: 500, latitude: 250, zoom: 1, bearing: 75}]] as const) {
    test(`a bearing turns the view about its middle; pan and zoom stay exact (${name})`, () => {
      const p = model.project(cam, viewport), centre = p([cam.longitude, cam.latitude])
      near(centre![0], 400, 1e-6); near(centre![1], 300, 1e-6)
      // North (+y) points `bearing` degrees anticlockwise from up.
      const step = name === 'plane' ? 1 : 0.01, north = p([cam.longitude, cam.latitude + step])
      const angle = Math.atan2(north![0] - centre![0], centre![1] - north![1]) * 180 / Math.PI
      near(angle, -cam.bearing, 0.05)
      // A pan is the model's with the pixels turned back: exact on a plane; on a sphere panCamera keeps another point
      // than the middle under the pointer (as without a bearing), within a pixel or two of it here.
      const moved = model.pan(cam, viewport, 25, -15), q = model.project(moved, viewport)([cam.longitude, cam.latitude])
      near(q![0], 425, name === 'plane' ? 1e-6 : 2); near(q![1], 285, name === 'plane' ? 1e-6 : 2)
      expect(moved.bearing).toBe(cam.bearing)
      const anchor = [600, 150], there = p.invert!(anchor as [number, number]), zoomed = model.zoom(cam, viewport, 3.5, anchor as [number, number]), r = model.project(zoomed, viewport)(there!)
      near(r![0], 600, 0.05); near(r![1], 150, 0.05)
      expect(model.normalize({...cam, bearing: 370}).bearing).toBe(10)
    })
  }
  test('the view culling does not take a turned map for its formula, and culls only what lies off the view', () => {
    const warn = console.warn
    console.warn = () => {}
    for (const kind of ['equal-earth', 'mercator', 'orthographic'] as const) {
      const model = rotatingCameras(mapCameras(kind)), cam = {longitude: 30, latitude: 35, zoom: 3, bearing: 40}
      const projection = model.project(cam, viewport), state = cullingState(projection)
      // Not by the formula (it does not fit a turned map): by what the clip rectangle shows, or (Equal Earth) not at all.
      expect(state.mode).toBe(kind === 'equal-earth' ? 'off' : 'caps')
      const view = viewGeometry(projection), visible = visiblePointProjector(projection)
      let culled = 0
      for (let x = -40; x < 100; x += 2) for (let y = -10; y < 80; y += 2) {
        const cell = {type: 'Polygon' as const, coordinates: [[[x, y], [x, y + 2], [x + 2, y + 2], [x + 2, y], [x, y]]]}
        if (view(cell)) continue
        culled++
        // Nothing of a culled cell is on the view: test points along its edges and inside.
        for (let u = 0; u <= 1; u += 0.125) for (let v = 0; v <= 1; v += 0.125) {
          const at = visible([x + 2 * u, y + 2 * v])
          expect(!at || at[0] < 0 || at[1] < 0 || at[0] > 800 || at[1] > 600).toBe(true)
        }
      }
      if (kind === 'orthographic') expect(culled).toBeGreaterThan(100)
    }
    console.warn = warn
  })
  test('transitions turn the shorter way; a model\'s own interpolate keeps the bearing', async () => {
    expect(interpolateCamera({longitude: 0, latitude: 0, zoom: 1, bearing: 170}, {longitude: 0, latitude: 0, zoom: 1, bearing: -170}, 0.5).bearing).toBe(180)
    expect(interpolateCamera({longitude: 0, latitude: 0, zoom: 1}, {longitude: 0, latitude: 0, zoom: 1}, 0.5)).toEqual({longitude: 0, latitude: 0, zoom: 1})
    const own = rotatingCameras({...planeCameras({extent: [0, 0, 10, 10] as [number, number, number, number]}), interpolate: (a, b, t) => ({longitude: a.longitude + (b.longitude - a.longitude) * t, latitude: a.latitude, zoom: a.zoom})})
    expect(own.interpolate!({longitude: 0, latitude: 0, zoom: 1, bearing: 10}, {longitude: 4, latitude: 0, zoom: 1, bearing: 30}, 0.5)).toEqual({longitude: 2, latitude: 0, zoom: 1, bearing: 20})
    const frames = manualFrames()
    const controller = createCameraController({model: turned, camera, viewport: () => viewport, frames, reducedMotion: () => false})
    const done = controller.animateTo({...camera, bearing: 90}, {durationMs: 100})
    frames.run(50)
    near(controller.camera.bearing, 45, 1e-9)
    while (frames.pending) frames.run(16)
    expect(await done).toBe(true)
    expect(controller.camera.bearing).toBe(90)
  })
  test('rotateGesture: a twist turns about the fingers\' middle past a threshold; Alt-drag and Shift+arrows turn', () => {
    const input = new Input() as Input & HTMLElement, frames = manualFrames(), model = rotatingCameras(planeCameras({extent: [0, 0, 1000, 500] as [number, number, number, number]}))
    const controller = createCameraController({model, camera: {longitude: 500, latitude: 250, zoom: 1}, viewport: () => viewport, frames, reducedMotion: () => false, inertia: false})
    attachGestures(input, controller, [rotateGesture(), dragPan()])
    const touch = (type: string, id: number, p: [number, number]) => fire(input, type, at(p, {pointerType: 'touch', pointerId: id, isPrimary: id === 1}))
    // The first finger holds still at (300, 300); the second goes round it at 200 px.
    const round = (d: number) => {const r = d * Math.PI / 180; return [300 + 200 * Math.cos(r), 300 + 200 * Math.sin(r)]}
    touch('pointerdown', 1, [300, 300]); touch('pointerdown', 2, (round(0) as [number, number]))
    touch('pointermove', 2, (round(5) as [number, number]))
    expect(controller.camera.bearing ?? 0).toBe(0)
    // Past the threshold the map takes the whole twist, about the fingers' middle then, which stays where it was.
    const hold = round(20), middle = [(300 + hold[0]) / 2, (300 + hold[1]) / 2], under = controller.model.project(controller.camera, viewport).invert!(middle as [number, number])
    touch('pointermove', 2, (hold as [number, number]))
    near(controller.camera.bearing, -20, 1e-9)
    const held = controller.model.project(controller.camera, viewport)(under!)
    near(held![0], middle[0], 1e-6); near(held![1], middle[1], 1e-6)
    touch('pointermove', 2, (round(30) as [number, number]))
    near(controller.camera.bearing, -30, 1e-9)
    touch('pointerup', 1, [300, 300]); touch('pointerup', 2, (round(30) as [number, number]))
    // Alt-drag a quarter turn about the middle of the view: clockwise on the screen.
    fire(input, 'pointerdown', at([600, 300], {altKey: true}))
    const lon = controller.camera.longitude
    fire(input, 'pointermove', at([400, 500]))
    near(controller.camera.bearing, -120, 1e-6)
    near(controller.camera.longitude, lon, 1e-9)
    fire(input, 'pointerup', at([400, 500]))
    fire(input, 'keydown', {key: 'ArrowRight', shiftKey: true})
    near(controller.camera.bearing, -105, 1e-9)
    fire(input, 'keydown', {key: 'ArrowUp', shiftKey: true})
    expect(controller.camera.bearing).toBe(0)
  })
})

describe('zoom inertia', () => {
  const sheet = {extent: [0, 0, 1000, 500] as [number, number, number, number]}
  test('a flicked zoom goes on about its anchor, slows and settles; none with zoom: false or after holding still', () => {
    const frames = manualFrames(), settled: import('../../src/core/types').Camera[] = []
    const controller = createCameraController({model: planeCameras(sheet), camera: {longitude: 500, latitude: 250, zoom: 1}, viewport: () => viewport, frames, reducedMotion: () => false, onSettle: c => settled.push(c)})
    const anchor = [200, 100], point = controller.model.project(controller.camera, viewport).invert!(anchor as [number, number])
    controller.beginGesture()
    for (let k = 1; k <= 6; k++) controller.zoomGesture(1 + k * 0.05, anchor as [number, number], k * 16)
    controller.endGesture(false, 6 * 16, true)
    expect(controller.active).toBe(true)
    const zoomAtEnd = controller.camera.zoom
    let frames_ = 0
    while (frames.pending && frames_ < 500) {frames.run(16); frames_++}
    expect(controller.active).toBe(false)
    expect(settled).toHaveLength(1)
    // 0.05 levels per 16 ms over τ = 200 ms: about 0.6 levels more, less where it stopped below the least speed.
    expect(controller.camera.zoom - zoomAtEnd).toBeGreaterThan(0.4)
    expect(controller.camera.zoom - zoomAtEnd).toBeLessThan(0.63)
    const held = controller.model.project(controller.camera, viewport)(point!)
    near(held![0], 200, 1e-6); near(held![1], 100, 1e-6)
    const still = createCameraController({model: planeCameras(sheet), camera: {longitude: 500, latitude: 250, zoom: 1}, viewport: () => viewport, frames, reducedMotion: () => false})
    still.beginGesture()
    for (let k = 1; k <= 6; k++) still.zoomGesture(1 + k * 0.05, anchor as [number, number], k * 16)
    still.endGesture(false, 6 * 16 + 100, true)
    expect(still.active).toBe(false)
    const off = createCameraController({model: planeCameras(sheet), camera: {longitude: 500, latitude: 250, zoom: 1}, viewport: () => viewport, frames, reducedMotion: () => false, inertia: {zoom: false}})
    off.beginGesture()
    for (let k = 1; k <= 6; k++) off.zoomGesture(1 + k * 0.05, anchor as [number, number], k * 16)
    off.endGesture(false, 6 * 16, true)
    expect(off.active).toBe(false)
  })
  test('a pinch let go while moving flings the zoom; its pan does not fling', () => {
    const input = new Input() as Input & HTMLElement, frames = manualFrames()
    const controller = createCameraController({model: planeCameras(sheet), camera: {longitude: 500, latitude: 250, zoom: 1}, viewport: () => viewport, frames, reducedMotion: () => false})
    attachGestures(input, controller, [dragPan(), pinchZoom()])
    const t = performance.now()
    const touch = (type: string, id: number, x: number, time: number) => fire(input, type, at([x, 300], {pointerType: 'touch', pointerId: id, isPrimary: id === 1, timeStamp: time}))
    touch('pointerdown', 1, 350, t); touch('pointerdown', 2, 450, t)
    for (let k = 1; k <= 5; k++) touch('pointermove', 2, 450 + k * 20, t + k * 16)
    const zoom = controller.camera.zoom
    touch('pointerup', 1, 350, t + 80); touch('pointerup', 2, 550, t + 81)
    expect(controller.active).toBe(true)
    while (frames.pending) frames.run(16)
    expect(controller.camera.zoom).toBeGreaterThan(zoom + 0.1)
  })
})
