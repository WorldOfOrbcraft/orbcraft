import {testContext} from './canvas-fixture'
import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {geoEqualEarth, geoPath} from 'd3-geo'
import {drawRegions} from '../../src/overlays/regions.ts'
import {capOfPolygons, capState, sphereView, thinFramed, unitsOf} from '../../src/overlays/caps.ts'
// The frames of the thirteen maps, registered as createProjection or a site registers them.
import './frame-corpus.ts'
import {MapGeometryPathCache, paintMapGeometry} from '../../src/render/geometry.ts'
import {viewGeometry} from '../../src/overlays/viewGeometry.ts'

/** A Path2D that keeps the calls d3 makes on it. */
class Recorded {
  calls: (string | number)[]
  beginPath() {}
  constructor() {this.calls = []}
  moveTo(x: number, y: number) {this.calls.push('M', x, y)}
  lineTo(x: number, y: number) {this.calls.push('L', x, y)}
  closePath() {this.calls.push('Z')}
  arc(x: number, y: number, r: number) {this.calls.push('A', x, y, r)}
  rect(x: number, y: number, w: number, h: number) {this.calls.push('R', x, y, w, h)}
}
const context = () => {
  const painted: [string, Recorded['calls']][] = []
  return {
    painted, canvas: {width: 0, height: 0},
    setTransform() {}, clearRect() {}, setLineDash() {},
    fill(path: Recorded) {painted.push(['fill', path.calls])}, stroke(path: Recorded) {painted.push(['stroke', path.calls])},
  }
}
let before: typeof Path2D
beforeAll(() => {before = globalThis.Path2D; Object.assign(globalThis, {Path2D: Recorded})})
afterAll(() => {globalThis.Path2D = before})

const evo = () => geoEqualEarth().rotate([-10, -30, 0]).scale(256 * 2 ** 4 / 5.413259967393).translate([195, 350]).precision(0.7).clipExtent([[0, 0], [390, 700]])
const round = {type: 'LineString' as const, coordinates: Array.from({length: 12001}, (_, i) => [i / 12000 * 360 - 180, 20 * Math.sin(i / 12000 * 2 * Math.PI * 7)])}
const square = (lon: number, lat: number, r: number) => ({type: 'Polygon' as const, coordinates: [[[lon - r, lat - r], [lon - r, lat + r], [lon + r, lat + r], [lon + r, lat - r], [lon - r, lat - r]]]})
const shapes = [
  {geometry: round, stroke: 'red', width: 1, label: 'round'},
  {geometry: square(150, -40, 2), fill: 'blue', stroke: 'blue', width: 1, label: 'away'},
  {geometry: square(12, 30, 1), fill: 'green', stroke: 'green', width: 1, label: 'here'},
]
const size = {width: 390, height: 700}

describe('paintMapGeometry with a view', () => {
  test('paints the same, without the shapes of which nothing is drawn, and keeps the indices of the hits', () => {
    const plain = context(), viewed = context()
    const whole = paintMapGeometry(testContext(plain), shapes, evo(), size, 1, null, {})
    const culled = paintMapGeometry(testContext(viewed), shapes, evo(), size, 1, null, {}, undefined, {view: viewGeometry})
    // The shape away from the view is drawn by d3 as nothing: an empty fill and stroke, and a hit that cannot be hit.
    // A stroke of the line, then a fill and a stroke of each square.
    expect(plain.painted.length).toBe(5)
    expect([plain.painted[1][1], plain.painted[2][1]]).toEqual([[], []])
    expect(viewed.painted).toEqual(plain.painted.filter(([, calls]) => calls.length))
    expect(whole.hits.map(hit => hit.index)).toEqual([0, 1, 2])
    expect(culled.hits.map(hit => hit.index)).toEqual([0, 2])
    expect(culled.culledPaths).toBe(1)
  })

  test('a shared cache keeps what was left out, and the view is made once a paint', () => {
    const cache = new MapGeometryPathCache(), projection = evo()
    let made = 0
    const counted = (projection: import('d3-geo').GeoProjection) => {made++; return viewGeometry(projection)}
    const first = paintMapGeometry(testContext(context()), shapes, projection, size, 1, null, {}, cache, {view: counted})
    const again = paintMapGeometry(testContext(context()), shapes, projection, size, 1, null, {}, cache, {view: counted})
    expect(made).toBe(1)
    // The outline of the sphere and two shapes.
    expect([first.projectedPaths, first.culledPaths]).toEqual([3, 1])
    expect([again.reusedPaths, again.projectedPaths, again.hits.map(hit => hit.index)]).toEqual([4, 0, [0, 2]])
    // Without a view nothing is asked of it.
    expect(paintMapGeometry(testContext(context()), shapes, evo(), size, 1, null, {}).culledPaths).toBe(0)
  })
})

describe('drawRegions on a map whose formula is known', () => {
  test('a region of many ring points is thinned against the rectangle without sides, with the same path and label point', () => {
    const RAD = Math.PI / 180, ring = []
    // A disc of 30 degrees round 60 east, 0 north, clockwise, half of it east of the canvas.
    for (let k = 0; k < 3000; k++) {const a = -k / 3000 * 2 * Math.PI; ring.push([60 + 30 * Math.cos(a), 30 * Math.sin(a)])}
    ring.push(ring[0])
    const geometry = {type: 'Polygon' as const, coordinates: [ring]}
    const layer = {id: 'l', title: {en: 'l'}, claims: [], regions: [{id: 'r', name: {en: 'r'}, geometry}]}
    const projection = geoEqualEarth().rotate([-20, 0]).scale(600).translate([195, 350]).clipExtent([[0, 0], [390, 700]]).precision(0)
    const texts: [string, number, number][] = [], ctx = {...context(), save() {}, restore() {}, fillText(text: string, x: number, y: number) {texts.push([text, x, y])}}
    const [{path}] = drawRegions(testContext(ctx), projection, layer, {label: () => 'r'})
    const whole = new Recorded()
    geoPath(projection, whole)(geometry)
    expect((path as Path2D & Recorded).calls).toEqual(whole.calls)
    expect(texts).toEqual([['r', ...geoPath(projection).centroid(geometry)]])
    // The region is one whose rings are thinned against the frame, and most of its points go.
    const view = sphereView(projection), units = [[unitsOf(ring, true)]]
    expect(capState(view!, capOfPolygons([[ring]])!)).toBe(4)
    expect(thinFramed([[ring]], units, view!.frame!)[0][0].length).toBeLessThan(1600)
  })
})
