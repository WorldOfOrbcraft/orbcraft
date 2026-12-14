import {testContext} from './canvas-fixture'
// Views in which d3 draws something of a geometry that no rule of the cap tells of: a line cut at a point on the cut of
// a map, edges along the meridian of the centre of a clip circle that is not half the globe, and a point on a clip
// circle a hair wider than half the globe. Each case comes from the seeded corpora (`frame-corpus.ts`) or a search
// built on them, and fails when the rule that keeps it is taken out.
import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {geoAzimuthalEquidistant, geoMercator, geoOrthographic, geoPath, geoRotation, geoStereographic} from 'd3-geo'
import {readFileSync} from 'node:fs'
import {capOfPolygons, capState, chordFree, circleHeld, sphereView, thinPolygons, unitsOf} from '../../src/overlays/caps.ts'
import {createRegionPainter, drawRegions} from '../../src/overlays/regions.ts'
import {viewGeometry} from '../../src/overlays/viewGeometry.ts'
import {drawn, runCorpus, runPolarCorpus, same} from './frame-corpus.ts'

const MAPS = {geoAzimuthalEquidistant, geoMercator, geoOrthographic, geoStereographic}
const make = ({name, rotate, center, scale, translate, extent, precision, angle}: {name: keyof typeof MAPS; rotate: [number, number, number]; center?: [number, number]; scale: number; translate: [number, number]; extent: [[number, number], [number, number]]; precision: number; angle?: number}) => {
  const projection = MAPS[name]().rotate(rotate).scale(scale).translate(translate).clipExtent(extent).precision(precision)
  if (center) projection.center(center)
  if (angle) projection.clipAngle(angle)
  return projection
}
/** What d3 draws of all of a geometry is what it draws of what viewGeometry leaves of it. */
const kept = (projection: import('d3-geo').GeoProjection, geometry: GeoJSON.Geometry) => same(drawn(projection, geometry), drawn(projection, viewGeometry(projection)(geometry)))

/** A Path2D that keeps the calls d3 makes on it, and a context that draws nothing. */
class Recorded {
  calls: (string | number)[]
  beginPath() {}
  constructor() {this.calls = []}
  moveTo(x: number, y: number) {this.calls.push('M', x, y)}
  lineTo(x: number, y: number) {this.calls.push('L', x, y)}
  closePath() {this.calls.push('Z')}
  arc(x: number, y: number, r: number) {this.calls.push('A', x, y, r)}
  rect(x: number, y: number, w: number, h: number) {this.calls.push('R', x, y, w, h)}
  addPath(path: Recorded) {this.calls.push(...path.calls)}
}
let before: typeof Path2D
beforeAll(() => {before = globalThis.Path2D; Object.assign(globalThis, {Path2D: Recorded})})
afterAll(() => {globalThis.Path2D = before})
const painter = (width: number, height: number, log: [string, (string | number)[]][] = []) => new Proxy({canvas: {width, height}, getTransform: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}),
  fill(path: Recorded) {log.push(['fill', path.calls])}, stroke(path: Recorded) {log.push(['stroke', path.calls])},
  measureText: (text: string) => ({width: text.length * 6, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 0, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2})},
{get: (t, key) => key in t ? Reflect.get(t, key) : () => {}, set: () => true})
/** The calls of the path drawRegions makes of one region. */
const regionCalls = (projection: import('d3-geo').GeoProjection, geometry: { type: "Polygon"; coordinates: number[][][]; }) => {
  const [[x0, y0], [x1, y1]] = projection.clipExtent()!
  return (drawRegions(testContext(painter(x1 - x0, y1 - y0)), projection, {id: 'test', title: {en: 'Test'}, claims: [], regions: [{id: 'r', name: {en:'r'}, geometry}]})[0].path as Path2D & Recorded).calls
}
const whole = (projection: import('d3-geo').GeoProjection, geometry: import('geojson').Geometry | null) => {const path = new Recorded(); geoPath(projection, path)(geometry!); return path.calls}

describe('a line on a map without a clip circle is not cut at a point on the cut of the map', () => {
  test('from the south pole to the north pole after an edge across the cut (runCorpus, seed 7)', () => {
    // The south pole lies on the antimeridian of the turned sphere. After the first edge, which crosses it, d3 moves the
    // pole a millionth of a radian off the cut and keeps that longitude: the edge to the north pole crosses nothing. Cut
    // at the pole, the line would start there unmoved, and d3 would read the edge as passing a pole: a line down the map.
    const projection = make({name: 'geoMercator', rotate: [43.66334058344364, -27.248669997788966, 0], center: [0, -11.470976792508736] as [number, number], scale: 36845.585637167365, translate: [521, 185] as [number, number], extent: [[0, 0], [1042, 370]], precision: 4})
    const line = {type: 'LineString' as const, coordinates: [[-44.46693999959194, -39.80127619107442], [22.750648363196547, -90], [26.148855205533152, 90]]}
    expect(geoRotation(projection.rotate())(line.coordinates[1] as [number, number])[0]).toBe(180)
    expect(drawn(projection, line)).toEqual([])
    expect(drawn(projection, {type: 'LineString', coordinates: line.coordinates.slice(1)}).length).toBeGreaterThan(0)
    expect(viewGeometry(projection)(line)).not.toBeNull()
    expect(kept(projection, line)).toBe(true)
  })

  test('nor at a pole of the turned sphere, whose longitude says nothing (runCorpus)', () => {
    const projection = make({name: 'geoMercator', rotate: [-171.44332786090672, -25.485726459883153, 0], center: [0, 0] as [number, number], scale: 6822.538516232737, translate: [1335.5769904749468, 375.5] as [number, number], extent: [[4, 4], [1390, 747]], precision: 4})
    const line = {type: 'LineString' as const, coordinates: [[63.58794995583594, -44.71860425546765], [171.44332786090672, -64.51427354011686], [-8.55667213909328, 81.55553932295818]]}
    expect(Math.abs(geoRotation(projection.rotate())(line.coordinates[1] as [number, number])[1])).toBeGreaterThan(90 - 1e-9)
    expect(kept(projection, line)).toBe(true)
  })
})

describe('edges along the meridian of the centre of a clip circle that is not half the globe', () => {
  // A stereographic map under its default circle (runCorpus, seed 1): both ends lie on the meridian of the centre, on
  // either side of it in the last digits, so d3 asks the edge for a passage through the circle by latitude alone and
  // draws a chord across the map, of an edge that lies wholly beyond the view.
  const projection = make({name: 'geoStereographic', rotate: [-115.20741750486197, -43.069272483699024, 347.62410420924425], scale: 40694.820233188795, translate: [541, 909.2079847794957] as [number, number], extent: [[0, 0], [1082, 1015]], precision: 0, angle: 142})
  const a = [132.5543855365511, -44.062336693925374], b = [118.80469559065837, 28.436140754021356]

  test('a line: the stretch stays', () => {
    const line = {type: 'LineString' as const, coordinates: [a, b]}
    const [ta, tb] = ([a, b] as [number, number][]).map(geoRotation(projection.rotate()))
    expect(Math.sign(ta[0]) !== Math.sign(tb[0]) && Math.abs(ta[0]) < 1e-12 && Math.abs(tb[0]) < 1e-12).toBe(true)
    expect(drawn(projection, line)).toEqual(['M', 541.0000000000055, 1015, 'L', 541.0000000000056, 0])
    expect(viewGeometry(projection)(line)).toBe(line)
  })

  test('a polygon that the cap puts beyond the view: it stays, in viewGeometry and in drawRegions', () => {
    const polygon = {type: 'Polygon' as const, coordinates: [[a, b, [b[0] + 0.5, b[1]], a]]}, view = sphereView(projection)
    const cap = capOfPolygons([polygon.coordinates])
    expect(capState(view!, cap!)).toBe(0)
    expect(chordFree(view!, [polygon.coordinates.map(ring => unitsOf(ring, true))])).toBe(false)
    expect(drawn(projection, polygon).length).toBeGreaterThan(0)
    expect(viewGeometry(projection)(polygon)).toBe(polygon)
    expect(regionCalls(projection, polygon)).toEqual(whole(projection, polygon))
    // A painter fills it and strokes its border, the chord among it.
    const log: [string, (string | number)[]][] = []
    createRegionPainter({id: 'test', title: {en: 'Test'}, claims: [], regions: [{id: 'r', name: {en:'r'}, geometry: polygon}]}).draw(testContext(painter(1082, 1015, log)), projection, {strokeWidth: 1})
    expect(log.map(([kind, calls]) => [kind, calls.length > 0])).toEqual([['fill', true], ['stroke', true]])
    expect(log[0][1]).toEqual(whole(projection, polygon))
  })

  test('on a globe centred on 0°, a border along 0° (runCorpus, seed 2)', () => {
    const globe = make({name: 'geoStereographic', rotate: [3.7330224830657244, 26.59561879467219, 0], scale: 4874.851185465174, translate: [523.5, 252.5] as [number, number], extent: [[30, 30], [1017, 475]], precision: 0.7, angle: 142})
    const line = {type: 'LineString' as const, coordinates: [[176.26697751693428, -66.14373590827942], [-3.7330224830657244, -44.04649145901204]]}
    expect(drawn(globe, line).length).toBeGreaterThan(0)
    expect(kept(globe, line)).toBe(true)
  })

  test('a polygon thinned beyond a side: the edge that thinning makes along the meridian is not made', () => {
    // From a search of polygons that reach beyond a side of the view along the meridian of the centre: the points between
    // two on that meridian lie off it, and thinning would join the two.
    const fixture = JSON.parse(readFileSync(new URL('./fixtures/thinned-meridian.json', import.meta.url), 'utf8'))
    const globe = make(fixture), polygon = {type: 'Polygon' as const, coordinates: [fixture.ring]}, view = sphereView(globe)
    const units = [polygon.coordinates.map(ring => unitsOf(ring, true))]
    expect(capState(view!, capOfPolygons([polygon.coordinates])!)).toBe(2)
    expect(chordFree(view!, units)).toBe(true)
    const left = thinPolygons([polygon.coordinates], units, view!.sides!)
    expect(chordFree(view!, [left![0].map(ring => unitsOf(ring, true))])).toBe(false)
    expect(same(drawn(globe, polygon), drawn(globe, {type: 'Polygon', coordinates: left![0]}))).toBe(false)
    expect(viewGeometry(globe)(polygon)).toBe(polygon)
    expect(regionCalls(globe, polygon)).toEqual(whole(globe, polygon))
  })
})

describe('a clip circle a hair wider than half the globe', () => {
  test('a point on its edge is one that d3 shows: circleHeld leaves the ring to d3 (runPolarCorpus, seed 2)', () => {
    // d3 shows what lies within the cosine of the angle, -1.7·10⁻⁸ here, and its first point lies at 90° to the last digit.
    const projection = make({name: 'geoOrthographic', rotate: [-107.96834106557071, 67.44412283878773, 0], scale: 1195.6662475700025, translate: [93.9782960114024, 266.8385170392759] as [number, number], extent: [[0, 0], [434, 480]], precision: 2, angle: 90.000001})
    const ring = [[-140.79815196245264, -8.554836003789477], [-81.22901047579944, 9.989317003637552], [-81.2205165263715, 9.989317003637552], [-140.79815196245264, -8.554836003789477]]
    const polygon = {type: 'Polygon' as const, coordinates: [ring]}, view = sphereView(projection), cap = capOfPolygons([[ring]])
    expect(view!.half).toBe(true)
    expect(capState(view!, cap!)).toBe(3)
    expect(drawn(projection, polygon)).toEqual(['M', 0, 0, 'L', 434, 0, 'L', 434, 480, 'L', 0, 480, 'Z'])
    expect(circleHeld(view!, cap!, [[unitsOf(ring, true)]])).toBe(false)
    expect(kept(projection, polygon)).toBe(true)
    expect(regionCalls(projection, polygon)).toEqual(whole(projection, polygon))
  })
})

describe('seeded views with points on exact meridians and the poles', () => {
  test('d3 draws the same of every geometry and of what viewGeometry leaves of it', () => {
    const wrong: unknown[] = [], push = ({name, projection}: {name: string; projection: import('d3-geo').GeoProjection}) => wrong.push([name, projection.rotate(), projection.clipAngle()])
    const maps = runCorpus({views: 1300, seed: 5, meridians: 0.5, onWrong: push})
    const polar = runPolarCorpus({views: 1200, seed: 6, sharpness: 0.3, meridians: 0.5, onWrong: push})
    expect(wrong).toEqual([])
    // Much is still left out: lines and polygons on meridians beyond the view go when no chord can come of them.
    expect(maps.gone).toBeGreaterThan(2300)
    expect(maps.left).toBeGreaterThan(900)
    expect(polar.left).toBeGreaterThan(1800)
  })
})
