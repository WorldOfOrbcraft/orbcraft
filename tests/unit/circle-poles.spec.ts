import {describe, expect, test} from 'bun:test'
import {geoCircle, geoOrthographic} from 'd3-geo'
import {capOfLine, capOfPolygons, capState, circleHeld, seamHeld, sphereView, unitsOf} from '../../src/overlays/caps.ts'
import {viewGeometry} from '../../src/overlays/viewGeometry.ts'
import {drawn, runPolarCorpus} from './frame-corpus.ts'

const RAD = Math.PI / 180
/** The point at a distance and bearing from another along a great circle, in degrees. */
const offset = ([lon, lat]: [number, number], bearing: number, distance: number) => {
  const p = lat * RAD, d = distance * RAD, b = bearing * RAD
  const q = Math.asin(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(b))
  return [lon + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * Math.sin(q)) / RAD, q / RAD]
}
const unitsIn = (polygons: number[][][][]) => polygons.map(polygon => polygon.map((ring: readonly GeoJSON.Position[]) => unitsOf(ring, true)))
/** The ring through the points, or the same ring the other way round when only that one has a cap. */
const clockwise = (points: number[][]) => {
  const ring = [...points, points[0]]
  return capOfPolygons([[ring]]) ? ring : [...ring].reverse()
}
/** circleHeld of rings under a view, with the cap that holds them. */
const held = (projection: import('d3-geo').GeoProjection, rings: number[][][]) => {
  const polygons = [rings], cap = capOfPolygons(polygons)
  expect(cap).not.toBeNull()
  return circleHeld(sphereView(projection)!, cap!, unitsIn(polygons))
}

describe('polygons round a pole of the turned sphere under a clip circle', () => {
  test('d3 draws the same of every polygon and of what viewGeometry leaves of it, and some round a pole are left out', () => {
    const wrong: unknown[] = [], push = ({name, projection}: {name: string; projection: import("d3-geo").GeoProjection}) => wrong.push([name, projection.rotate(), projection.clipAngle()])
    const smooth = runPolarCorpus({views: 1200, seed: 11, onWrong: push})
    const sharp = runPolarCorpus({views: 1200, seed: 12, sharpness: 0.6, onWrong: push})
    expect(wrong).toEqual([])
    expect(smooth.held).toBeGreaterThan(1000)
    expect(sharp.held).toBeGreaterThan(400)
  })

  test('a region over the edge of a zoomed globe, round the pole that lies on that edge: nothing', () => {
    // As Warhammer's globe at (14, 20) zoomed in: the northern pole of the turned sphere lies on the edge of the globe, above the canvas.
    const projection = geoOrthographic().rotate([-14, -20]).scale(4.15 * 390 / 2).translate([195, 260]).clipExtent([[0, 0], [390, 520]])
    const view = sphereView(projection)
    expect(view!.half).toBe(true)
    const ring = geoCircle().center([190, 62]).radius(14).precision(0.5)().coordinates[0]
    const polygon = {type: 'Polygon' as const, coordinates: [ring]}, cap = capOfPolygons([[ring]])
    expect(capState(view!, cap!)).toBe(3)
    expect(seamHeld(view!, cap!, unitsIn([[ring]]))).toBe(true)
    expect(drawn(projection, polygon)).toEqual([])
    expect(viewGeometry(projection)(polygon)).toBeNull()
    // With the whole globe on the canvas, part of it is drawn: all of it.
    const whole = geoOrthographic().rotate([-14, -20]).scale(180).translate([195, 260]).clipExtent([[0, 0], [390, 520]])
    expect(capState(sphereView(whole)!, cap!)).toBe(1)
    expect(drawn(whole, polygon).length).toBeGreaterThan(0)
  })

  test('d3 draws the whole disc of a ring it reads the other way round, and of rings that cross the circle at one point', () => {
    const projection = geoOrthographic().clipAngle(40).clipExtent([[0, 0], [800, 600]]).translate([400, 300]).scale(300)
    // Wound anticlockwise, outside the circle: d3 reads the start of the circle as inside and draws the whole disc.
    const units = [[unitsOf([[150, 60], [170, 60], [160, 70], [150, 60]], true)]]
    expect(capOfPolygons([[[[150, 60], [170, 60], [160, 70], [150, 60]]]])).toBeNull()
    // A cap that tells nothing of the area, as a cap of polygons does: d3's own measure of it is followed.
    const cap = capOfLine([150, 60, 170, 60, 160, 70])
    expect(drawn(projection, {type: 'Polygon', coordinates: [[[150, 60], [170, 60], [160, 70], [150, 60]]]}).length).toBeGreaterThan(0)
    expect(circleHeld(sphereView(projection)!, cap!, units)).toBe(false)
    // Back and forth along one meridian across the edge of a globe: the crossings fall together and d3 draws the canvas.
    const globe = geoOrthographic().rotate([88.29874129034579, -55.79840459860861, 0]).scale(609.3018402631888).translate([378.4327043303239, 82.85471814667551]).clipExtent([[0, 0], [779, 453]]).precision(2)
    const line = [[-76.92199616819255, -11.618755676289187], [-76.92199616819255, -38.527574519620174], [-76.92199616819255, -8.97599734899794], [-76.92199616819255, -37.96780285033871], [-76.92199616819255, -11.618755676289187]]
    const view = sphereView(globe), lineCap = capOfPolygons([[line]])
    expect(capState(view!, lineCap!)).toBe(3)
    expect(drawn(globe, {type: 'Polygon', coordinates: [line]})).toEqual(['M', 0, 0, 'L', 779, 0, 'L', 779, 453, 'L', 0, 453, 'Z'])
    expect(seamHeld(view!, lineCap!, unitsIn([[line]]))).toBe(false)
    expect(viewGeometry(globe)({type: 'Polygon', coordinates: [line]})).not.toBeNull()
  })

  test('d3 joins across the gap of the circle when it reads the gap as inside: the start, flipped for each crossing before the gap', () => {
    // From the seeded corpus: a ring round the southern pole of the turned sphere, which is where d3 starts along the circle.
    const projection = geoOrthographic().rotate([-26.348797269165516, 66.4315422065556, 202.88443280383945]).scale(511.19452783329825).translate([241.07202455837924, 36.94566282177868]).clipExtent([[0, 0], [324, 212]]).precision(0.7071067811865476)
    const rings = [[[50.08128465211257, 26.319343031810675], [47.66802180329296, 25.73946707285098], [45.97344969503024, 24.103081740723336], [45.39763392123473, 21.92342702521978], [46.06716179692546, 19.76049346217715], [47.79219756706186, 18.205531046960772], [50.08128465211257, 17.631614758349656], [52.40198557310384, 18.151805607892303], [54.10689007086148, 19.753888500012234], [54.79585325223741, 21.922546773587893], [54.26598881194559, 24.140976304214227], [52.52059733717613, 25.77853995810636], [50.08128465211257, 26.319343031810675]], [[20.333396462714404, 64.23268070829093], [26.070251312561936, 62.67726382936625], [31.501032931137615, 60.48730052508427], [30.803619343384298, 56.87274411899432], [26.41545066296544, 54.101669834806486], [20.333396462714404, 53.403311678834946], [14.421924562269965, 54.26790986865251], [12.50530571256354, 57.563790573779954], [11.085257150190728, 60.33425814917892], [13.48423408686233, 63.24852956090902], [20.333396462714404, 64.23268070829093]]], view = sphereView(projection), cap = capOfPolygons([rings])
    expect(capState(view!, cap!)).toBe(3)
    expect(drawn(projection, {type: 'Polygon', coordinates: rings}).length).toBeGreaterThan(0)
    expect(seamHeld(view!, cap!, unitsIn([rings]))).toBe(false)
  })

  test('where the last digits of the turned points might change what d3 reads, nothing is told', () => {
    // Identity turn: a narrow circle round longitude 0, latitude 0, and the default circle of the orthographic map, half the globe.
    const narrow = geoOrthographic().clipAngle(40), wide = geoOrthographic()
    const around = (lat: number) => Array.from({length: 12}, (_, i) => [175 - i * 30, lat])
    // Clear of all of that: told.
    expect(held(narrow, [clockwise(around(70))])).toBe(true)
    // A point on the meridian of the start of the circle.
    expect(held(narrow, [clockwise([...around(70), [180, 72]].sort((a, b) => b[0] - a[0]))])).toBe(false)
    // A point within a ten-thousandth of a radian of a pole.
    expect(held(narrow, [clockwise([...around(70).slice(0, 6), [-5, 89.997], ...around(70).slice(6)])])).toBe(false)
    // Two ends on one meridian, under a circle that is not half the globe, where d3 looks along the edge for a passage
    // through the circle: the codes of the ends share no side of the box of half-width 40° round its middle. Where they
    // share one, d3 does not look, and that is told (0.15.9, #67); under half the globe it is told too.
    expect(held(narrow, [clockwise([[30, 35], [30, 45], [-20, 70], [-100, 70], [-170, 70], [120, 70]])])).toBe(false)
    const meridian = clockwise([[120, 60], [120, 75], [60, 72], [-20, 70], [-100, 70], [-170, 70]])
    expect(held(narrow, [meridian])).toBe(true)
    // Across the edge of the globe: a point within two millionths of a radian of the edge, and a crossing at the pole.
    const crossing = [[175, 70], [120, 70], [60, 70], [10, 70], [-60, 70], [-120, 70]]
    expect(held(wide, [clockwise(crossing)])).toBe(true)
    expect(held(wide, [clockwise([[175, 70], [120, 70], [90 - 1e-7, 70], [60, 70], [10, 70], [-60, 70], [-120, 70]])])).toBe(false)
    // A crossing of the edge of the globe within 10⁻⁹ of the meridian of the start, by the northern pole.
    expect(held(wide, [clockwise([[10, 80], [-170 + 1.72e-7, 80], [-100, 75], [-40, 75]])])).toBe(false)
    // An edge between two ends half a turn of longitude apart, both on the edge of the globe and shown.
    expect(held(wide, [clockwise([[90, 80], [-90, 70], [-30, 60], [30, 60]])])).toBe(false)
    // Two edges that cross the edge of the globe at one point.
    const at = [90, 50], bow = [[30, 4], [210, 3], [150, 3], [330, 4]].map(([bearing, distance]) => offset(at as [number, number], bearing, distance))
    const pinched = clockwise([[80, 70], bow[0], bow[1], [100, 30], bow[2], bow[3]])
    expect(held(wide, [pinched])).toBe(false)
    // The same ring, pinched a hundredth of a degree off the edge of the globe: told.
    expect(held(wide, [pinched.map(([lon, lat]) => [lon + 0.01, lat])])).toBe(true)
    // Rings that enclose no area and do not turn round: d3 reads the start by the last digits of an area of nothing.
    const flat = [[150, 60], [170, 62], [150, 60]]
    expect(circleHeld(sphereView(narrow)!, capOfLine(flat.flat())!, [[unitsOf(flat, true)]])).toBe(false)
    // A ring that does not go round, enclosing less than d3 tells from nothing (10⁻¹² sr and 10⁻¹⁵ a point), and one ten times as large.
    const tiny = (r: number) => clockwise([0, 1, 2, 3, 4, 5].map(i => offset([160, 65], 360 - i * 60, r)))
    expect(capOfPolygons([[tiny(3e-5)]])![6]).toBeLessThan(1e-12)
    expect(held(wide, [tiny(3e-5)])).toBe(false)
    expect(capOfPolygons([[tiny(1e-4)]])![6]).toBeGreaterThan(5e-12)
    expect(held(wide, [tiny(1e-4)])).toBe(true)
    // An edge that crosses the meridian of the start within a ten-millionth of a radian of its latitude, by the southern pole.
    const e = 0.0172
    expect(held(wide, [clockwise([[90 + e, -89.99], [-90 - e, -89.99], [-150, -89], [150, -89]])])).toBe(false)
    expect(held(wide, [clockwise([[90 + 40 * e, -89.99], [-90 - 40 * e, -89.99], [-150, -89], [150, -89]])])).toBe(true)
  })
})
