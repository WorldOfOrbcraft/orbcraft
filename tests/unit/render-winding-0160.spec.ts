import {testContext} from './canvas-fixture'
import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {geoIdentity, geoOrthographic, geoPath} from 'd3-geo'
import {decodeRecordLayers, decodeRecords, encodeRecordLayers, encodeRecords} from '../../src/content/index.ts'
import {drawRegions, featurePaths, warmFeaturePaths} from '../../src/overlays/index.ts'

// 0.16.0 lib-render (docs/render-0160.md, #97): polygons decoded from orbcraft.records/v1 keep the winding they were
// encoded with. GeoJSON as RFC 7946 winds it (outlines counter-clockwise) is, to d3 on a sphere, the rest of the globe:
// featurePaths filled the whole disc for it. It now winds polygons for d3 by their planar turn, as drawRegions does.

/** A Path2D that keeps the points it is given. */
class Points {
  points: number[][] = []
  beginPath() {}
  moveTo(x: number, y: number) {this.points.push([x, y])}
  lineTo(x: number, y: number) {this.points.push([x, y])}
  arc(x: number, y: number) {this.points.push([x, y])}
  closePath() {}
  rect() {}
  addPath() {}
}
let before: typeof Path2D
beforeAll(() => {before = globalThis.Path2D; Object.assign(globalThis, {Path2D: Points})})
afterAll(() => {globalThis.Path2D = before})

const extent = (recording: Path2D | Pick<Points, "points">) => {
  const path = recording as Pick<Points, "points">
  const xs = path.points.map(p => p[0]), ys = path.points.map(p => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}
// A square around Boston, its outline counter-clockwise (RFC 7946), with a clockwise hole.
const outline = [[-72, 41], [-70, 41], [-70, 43], [-72, 43], [-72, 41]]
const hole = [[-71.5, 41.5], [-71.5, 42.5], [-70.5, 42.5], [-70.5, 41.5], [-71.5, 41.5]]
const rfc = {type: 'Feature' as const, id: 'square', properties: {}, geometry: {type: 'Polygon' as const, coordinates: [outline, hole]}}
const projection = () => geoOrthographic().rotate([71, -42]).scale(200).translate([200, 200]).clipAngle(90)

describe('records/v1 polygons under featurePaths (#97)', () => {
  test('a decoded RFC 7946 polygon is the square, not the rest of the globe', () => {
    const [decoded] = decodeRecords<typeof rfc>(encodeRecords([rfc]))
    expect(decoded.geometry.coordinates).toEqual(rfc.geometry.coordinates)
    const [x0, y0, x1, y1] = extent(featurePaths(projection())(decoded))
    // About 2° of 360 on a disc of radius 200: some 14 px across, far from the 400 px of the disc.
    expect(x1 - x0).toBeLessThan(20)
    expect(y1 - y0).toBeLessThan(20)
    // The input is not changed.
    expect(decoded.geometry.coordinates[0]).toEqual(outline)
  })
  test('asWound gives d3 the rings as they run: the bug as it was', () => {
    const [decoded] = decodeRecords<typeof rfc>(encodeRecords([rfc]))
    const [x0, , x1] = extent(featurePaths(projection(), {asWound: true})(decoded))
    expect(x1 - x0).toBeGreaterThan(390)
  })
  test('d3-wound input, collections and multipolygons give the same paths either way', () => {
    const d3wound = {type: 'Polygon' as const, coordinates: [outline.slice().reverse(), hole.slice().reverse()]}
    const multi = {type: 'MultiPolygon' as const, coordinates: [[outline, hole], [[[-60, 10], [-58, 10], [-58, 12], [-60, 10]]]]}
    const collection = {type: 'FeatureCollection' as const, features: [rfc, {type: 'Feature' as const, properties: {}, geometry: {type: 'GeometryCollection' as const, geometries: [multi, {type: 'Point' as const, coordinates: [-71, 42]}]}}]}
    const p = projection()
    const a = (featurePaths(p)(d3wound) as Path2D & Points).points, b = (featurePaths(p)(rfc.geometry) as Path2D & Points).points
    expect(extent({points: a})).toEqual(extent({points: b}))
    const all = extent(featurePaths(p)(collection))
    expect(all[2] - all[0]).toBeLessThan(120)
  })
  test('warmFeaturePaths builds the wound paths featurePaths then returns', async () => {
    const [decoded] = decodeRecords<typeof rfc>(encodeRecords([rfc]))
    const p = projection()
    expect(await warmFeaturePaths(p, [decoded])).toBe(true)
    const [x0, , x1] = extent(featurePaths(p)(decoded))
    expect(x1 - x0).toBeLessThan(20)
  })
  test('plane projections are left as they are', () => {
    const plane = geoIdentity().reflectY(true).scale(10)
    const ref = new Points()
    geoPath(plane, ref)(rfc)
    expect((featurePaths(plane as import('d3-geo').GeoProjection)(rfc) as Path2D & Points).points).toEqual(ref.points)
  })
  test('drawRegions draws decoded record layers inside their outlines too', () => {
    const [layer] = decodeRecordLayers(encodeRecordLayers([{id: 'l', claims: [], title: {en: 'L'}, regions: [{id: 'square', name: {en: 'Square'}, geometry: rfc.geometry}]}]))
    const ctx = new Proxy({canvas: {width: 400, height: 400}, getTransform: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}), globalCompositeOperation: 'source-over'},
      {get: (t, key) => key in t ? Reflect.get(t, key) : () => {}, set: () => true})
    const [{path}] = drawRegions(testContext(ctx), projection(), layer)
    const [x0, , x1] = extent(path)
    expect(x1 - x0).toBeLessThan(20)
  })
})
