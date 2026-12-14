import {describe, expect, test} from 'bun:test'
import {geoAzimuthalEquidistant, geoClipRectangle, geoEqualEarth, geoEquirectangular, geoGnomonic, geoGraticule, geoIdentity, geoMercator, geoOrthographic, geoPath, geoStereographic, geoTransform, geoTransverseMercator} from 'd3-geo'
import {viewGeometry} from '../../src/overlays/viewGeometry.ts'
import {TIGHT, capBeyondSide, capOfPolygons, capOfUnits, capState, clearOfCircle, sphereView, stretchUnseen, unitsOf} from '../../src/overlays/caps.ts'
// The frames of the thirteen maps, registered as createProjection or a site registers them.
import {withoutReading} from './frame-corpus.ts'

const RAD = Math.PI / 180
/** A point `distance` degrees from `centre` in the direction `bearing`: degrees, clockwise from north. */
const offset = (centre: number[], bearing: number, distance: number) => {
  const lat1 = centre[1] * RAD, lon1 = centre[0] * RAD, b = bearing * RAD, d = distance * RAD
  const lat2 = Math.asin(Math.max(-1, Math.min(1, Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b))))
  const lon2 = lon1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2))
  return [lon2 / RAD, lat2 / RAD]
}
/** What d3 draws of a geometry: the calls it makes on a canvas, one after the other. */
const drawn = (projection: import('d3-geo').GeoProjection, geometry: import('d3-geo').GeoPermissibleObjects | null) => {
  const out: (string | number)[] = []
  const context = {
    beginPath() {},
    moveTo(x: number, y: number) {out.push('M', x, y)}, lineTo(x: number, y: number) {out.push('L', x, y)}, closePath() {out.push('Z')},
    arc(x: number, y: number, r: number) {out.push('A', x, y, r)}, rect(x: number, y: number, w: number, h: number) {out.push('R', x, y, w, h)},
  }
  if (geometry) geoPath(projection, context)(geometry)
  return out
}
/** The same calls with the same numbers, to the last bit. */
const same = (a: readonly (string | number)[], b: readonly (string | number)[]) => a.length === b.length && a.every((v, i: number) => Object.is(v, b[i]))
const mercator = (lon: number, lat: number, zoom: number, width = 800, height = 500) =>
  geoMercator().rotate([-lon, 0]).center([0, lat]).scale(256 * 2 ** zoom / (2 * Math.PI)).translate([width / 2, height / 2]).clipExtent([[0, 0], [width, height]])
const globe = (lon: number, lat: number, scale: number, width = 800, height = 500) =>
  geoOrthographic().rotate([-lon, -lat]).scale(scale).translate([width / 2, height / 2]).clipExtent([[0, 0], [width, height]])
const lineOf = (coordinates: number[][]) => ({type: 'LineString' as const, coordinates})
const partsOf = (left: GeoJSON.LineString | GeoJSON.MultiLineString | null) => !left ? [] : left.type === 'LineString' ? [left.coordinates] : left.coordinates
/** Where each part of what is left of a line starts and ends in that line. */
const spans = (line: number[][], left: GeoJSON.LineString | GeoJSON.MultiLineString | null) => partsOf(left).map(part => [line.indexOf(part[0]), line.indexOf(part[part.length - 1])])
const pointsIn = (left: GeoJSON.LineString | GeoJSON.MultiLineString | null) => partsOf(left).reduce((sum, part) => sum + part.length, 0)
const frozen = <T>(value: T): T => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value)) frozen(value[key as keyof T])
  }
  return value
}
/** A ring round a point, clockwise on a map with north up unless told otherwise. */
const ring = (lon: number, lat: number, radius: number, steps = 24, clockwise = true) => {
  const points = []
  for (let k = 0; k < steps; k++) {
    const a = (clockwise ? -1 : 1) * k / steps * 2 * Math.PI
    points.push([lon + radius * Math.cos(a) / Math.cos(lat * RAD), lat + radius * Math.sin(a)])
  }
  points.push(points[0])
  return points
}
const rng = (seed: number) => () => {
  seed = (seed + 0x6D2B79F5) | 0
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed)
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
  return ((t ^ t >>> 14) >>> 0) / 4294967296
}
/** A parallel of latitude 10 from longitude 0 to 90, a point every quarter of a degree. */
const parallel = () => {
  const line = []
  for (let i = 0; i <= 360; i++) line.push([i * 0.25, 10])
  return line
}

describe('a line under a view of a sphere', () => {
  test('comes back without the stretches the view does not show, and d3 draws the same path of it', () => {
    const line = parallel(), geometry = frozen(lineOf(line))
    const before = JSON.stringify(geometry)
    let fewest = Infinity
    for (const zoom of [5, 7, 9, 11]) {
      const projection = mercator(45, 10, zoom)
      const left = viewGeometry(projection)(geometry)
      expect(left).not.toBe(geometry)
      expect(left!.type).toBe('LineString')
      expect(left!.coordinates.length).toBeLessThan(line.length * 0.7)
      fewest = Math.min(fewest, left!.coordinates.length)
      // The positions are those of the line, not copies of them.
      const [[first, last]] = spans(line, left)
      for (let i = 0; i < left!.coordinates.length; i++) expect(left!.coordinates[i]).toBe(line[first + i])
      expect(last - first + 1).toBe(left!.coordinates.length)
      const whole = drawn(projection, geometry)
      expect(whole.length).toBeGreaterThan(6)
      expect(same(whole, drawn(projection, left))).toBe(true)
    }
    expect(fewest).toBe(32)
    expect(JSON.stringify(geometry)).toBe(before)
  })

  test('comes back in parts when it leaves the view and returns', () => {
    // Up and down across a view five degrees high, twenty degrees either way.
    const line = []
    for (let i = 0; i <= 4000; i++) line.push([35 + i * 0.005, 10 + 20 * Math.sin(i / 40)])
    const geometry = frozen(lineOf(line)), projection = mercator(45, 10, 7)
    const left = viewGeometry(projection)(geometry)
    expect(left!.type).toBe('MultiLineString')
    if (left?.type !== 'MultiLineString') throw Error('Expected a split line')
    expect(left!.coordinates.length).toBeGreaterThan(4)
    expect(pointsIn(left)).toBeLessThan(line.length / 2)
    for (const part of left!.coordinates) expect(part.length).toBeGreaterThan(1)
    // The parts follow one another along the line and share no edge.
    const where = spans(line, left)
    for (let k = 1; k < where.length; k++) expect(where[k][0]).toBeGreaterThan(where[k - 1][1])
    const whole = drawn(projection, geometry)
    expect(whole.filter(v => v === 'M').length).toBeGreaterThan(4)
    expect(same(whole, drawn(projection, left))).toBe(true)
  })

  test('is the argument itself when nothing can be left out, and null when nothing of it is drawn', () => {
    const geometry = lineOf(parallel())
    // All of it in view.
    expect(viewGeometry(mercator(45, 10, 3))(geometry)).toBe(geometry)
    // The whole world in a canvas wider than the map: nothing is told of such a view.
    const world = mercator(45, 10, 1)
    expect(sphereView(world)).toMatchObject({shown: null, sides: null})
    expect(viewGeometry(world)(geometry)).toBe(geometry)
    const far = mercator(-100, -40, 7)
    expect(viewGeometry(far)(geometry)).toBeNull()
    expect(drawn(far, geometry)).toEqual([])
    // Too few points to make a line of: left to d3.
    for (const short of [lineOf([]), lineOf([[150, 60]])]) expect(viewGeometry(far)(short)).toBe(short)
  })

  test('is cut only where a stretch ends: after 31 edges, sooner where its points lie far apart', () => {
    const line = parallel(), geometry = lineOf(line)
    for (const zoom of [5, 7, 9]) {
      const [[first, last]] = spans(line, viewGeometry(mercator(45, 10, zoom))(geometry))
      expect(first % 31).toBe(0)
      expect(last % 31).toBe(0)
      expect(first).toBeGreaterThan(0)
      expect(last).toBeLessThan(360)
    }
    // Four degrees a step: the fifth point lies more than 15 degrees from the first, so a stretch has three edges.
    const sparse = []
    for (let i = 0; i <= 30; i++) sparse.push([i * 4, 0])
    for (const [lon, zoom] of [[60, 6], [61, 7], [58, 8]]) {
      const projection = mercator(lon, 0, zoom), left = viewGeometry(projection)(lineOf(sparse))
      const [[first, last]] = spans(sparse, left)
      expect(first % 3).toBe(0)
      expect(last % 3).toBe(0)
      expect(last - first).toBeLessThanOrEqual(9)
      expect(same(drawn(projection, lineOf(sparse)), drawn(projection, left))).toBe(true)
    }
    // An edge of twenty degrees is a stretch by itself: it goes, and the line starts at its far end.
    const long = [[0, 0], [20, 0]] as [[number, number], [number, number]]
    for (let i = 1; i <= 20; i++) long.push([20 + i * 0.5, 0])
    const near = mercator(23, 0, 9), left = viewGeometry(near)(lineOf(long))
    expect(spans(long, left)).toEqual([[1, 21]])
    expect(same(drawn(near, lineOf(long)), drawn(near, left))).toBe(true)
    // With that end in view the edge stays.
    const kept = lineOf(long)
    expect(viewGeometry(mercator(20.5, 0, 9))(kept)).toBe(kept)
  })

  test('is never cut at a point that d3 takes for the one before it', () => {
    // Under a clip circle d3 leaves out a point within a millionth of a radian of the one before it.
    const projection = globe(100, 0, 20000).clipAngle(90)
    const make = (gap: number) => {
      const line = []
      // Thirty-one points west of the view: the stretch they start would end at the next point.
      for (let i = 0; i <= 30; i++) line.push([98.2 + i * 0.01, 0.2])
      line.push([98.5, 0.2 + gap])
      // On into the view and out of it to the east.
      for (let i = 0; i < 200; i++) line.push([98.9 + i * 0.05, 0.25 + 0.1 * Math.sin(i / 3)])
      return line
    }
    // Half a millionth of a radian from the point before: d3 draws from that point, not from this one.
    const tight = make(3e-5), whole = drawn(projection, lineOf(tight))
    expect((3e-5 * RAD) ** 2).toBeLessThan(TIGHT)
    expect(same(whole, drawn(projection, lineOf(tight.slice(30))))).toBe(true)
    expect(same(whole, drawn(projection, lineOf(tight.slice(31))))).toBe(false)
    const left = viewGeometry(projection)(lineOf(tight))
    expect(left!.coordinates.length).toBeLessThan(tight.length)
    expect(spans(tight, left)[0][0]).toBe(0)
    expect(same(whole, drawn(projection, left))).toBe(true)
    // Three and a half millionths: an end like any other.
    const loose = make(2e-4), cut = viewGeometry(projection)(lineOf(loose))
    expect((2e-4 * RAD) ** 2).toBeGreaterThan(TIGHT)
    expect(spans(loose, cut)[0][0]).toBe(31)
    expect(same(drawn(projection, lineOf(loose)), drawn(projection, cut))).toBe(true)
  })

  test('a stretch with one long edge among short ones is judged by the long one', () => {
    // As for a map that is not known by its formula, which tells this of a Mercator map whatever the edges.
    const projection = mercator(45, 10, 7), view = {...sphereView(projection)!, frame: null}
    // North of the view: a tenth of a degree, then nine degrees on. d3 may draw so long an arc off its course.
    const long = [[44, 16.5], [44.1, 16.5], [46, 25.4]], short = [[44, 14], [44.1, 14], [44.3, 14.2], [44.4, 14.5]]
    for (const points of [long, short]) expect(capState(view, capOfUnits(unitsOf(points), points.length)!, false)).toBe(2)
    // Its cap lies beyond the north side: with edges as short as its first it would go, and with its second it stays.
    const cap = capOfUnits(unitsOf(long), 3), units = unitsOf(long)
    const edge = (at: number) => units[at] * units[at + 3] + units[at + 1] * units[at + 4] + units[at + 2] * units[at + 5]
    expect(Math.acos(edge(0)) / RAD).toBeCloseTo(0.0959, 3)
    expect(Math.acos(edge(3)) / RAD).toBeCloseTo(9.075, 2)
    expect(capBeyondSide(view.sides!, cap!, edge(0))).toBe(true)
    expect(capBeyondSide(view.sides!, cap!, edge(3))).toBe(false)
    expect(stretchUnseen(view, cap!, edge(0))).toBe(1)
    expect(stretchUnseen(view, cap!, edge(3))).toBe(0)
    // A map that is not known by its formula keeps the line with the long edge: the same view on a Mercator map turned
    // a quarter on the canvas, which d3 draws the same way.
    const unknown = mercator(45, 10, 7).angle(90).clipExtent([[150, -150], [650, 650]])
    expect(sphereView(unknown)!.frame).toBeNull()
    const geometry = lineOf(long)
    expect(viewGeometry(unknown)(geometry)).toBe(geometry)
    expect(viewGeometry(unknown)(lineOf(short))).toBeNull()
    // The long edge first, or last: the same.
    const turned = lineOf([[46, 25.4], [44.1, 16.5], [44, 16.5]])
    expect(viewGeometry(unknown)(turned)).toBe(turned)
    // The Mercator map itself puts every point of both lines above the rectangle, and d3 draws nothing of either.
    for (const line of [geometry, turned, lineOf(short)]) {
      expect(drawn(projection, line)).toEqual([])
      expect(viewGeometry(projection)(line)).toBeNull()
    }
    // And between short ones, where a cap round them all still reaches what the view shows.
    const points = [[43.8, 16.5], [43.9, 16.5], [44, 16.5], [46, 25.4], [46.1, 25.4]], between = lineOf(points)
    expect(capState(view, capOfUnits(unitsOf(points), 5)!, false)).toBe(2)
    expect(viewGeometry(unknown)(between)).toBe(between)
    // With as many points at either end the cap is narrower and lies clear of the view: nothing of it is drawn.
    const clear = [[43.9, 16.5], [44, 16.5], [46, 25.4], [46.1, 25.4]]
    expect(capState(view, capOfUnits(unitsOf(clear), 4)!, false)).toBe(0)
    expect(drawn(projection, lineOf(clear))).toEqual([])
    expect(viewGeometry(projection)(lineOf(clear))).toBeNull()
  })

  test('keeps a stretch that no cap can be vouched for', () => {
    // One edge of 170 degrees: its ends lie too far apart for a cap, and d3 may draw it anywhere.
    const line = [[-80, 0], [90, 0], [90.5, 1], [91, 2]], geometry = lineOf(line)
    expect(capOfUnits(unitsOf(line.slice(0, 2)), 2)).toBeNull()
    const projection = mercator(-150, -50, 6), left = viewGeometry(projection)(geometry)
    expect(spans(line, left)).toEqual([[0, 1]])
    expect(same(drawn(projection, geometry), drawn(projection, left))).toBe(true)
  })

  test('each line of several is judged by itself, and the parts of a cut line take its place', () => {
    const wave = []
    for (let i = 0; i <= 2000; i++) wave.push([40 + i * 0.005, 10 + 20 * Math.sin(i / 40)])
    const inside = [[44, 9], [45, 10], [46, 9.5]], away = [[120, -30], [121, -31], [122, -30]], along = [[43, 11], [47, 11.5]]
    const geometry = frozen({type: 'MultiLineString' as const, coordinates: [inside, wave, away, along]})
    const projection = mercator(45, 10, 7), left = viewGeometry(projection)(geometry)
    expect(left!.type).toBe('MultiLineString')
    if (left?.type !== 'MultiLineString') throw Error('Expected a split line')
    expect(left!.coordinates[0]).toBe(inside)
    expect(left!.coordinates[left!.coordinates.length - 1]).toBe(along)
    expect(left!.coordinates.includes(away)).toBe(false)
    expect(left!.coordinates.includes(wave)).toBe(false)
    expect(left!.coordinates.length).toBeGreaterThan(4)
    for (const part of left!.coordinates.slice(1, -1)) expect(wave.includes(part[0])).toBe(true)
    expect(same(drawn(projection, geometry), drawn(projection, left))).toBe(true)
    // All of them whole: the geometry itself. None of them drawn: nothing.
    const whole = {type: 'MultiLineString' as const, coordinates: [inside, along]}
    expect(viewGeometry(projection)(whole)).toBe(whole)
    expect(viewGeometry(projection)({type: 'MultiLineString' as const, coordinates: [away, [[100, 50], [101, 51]]]})).toBeNull()
    // Only the first is cut, only the last goes.
    const first = viewGeometry(projection)({type: 'MultiLineString' as const, coordinates: [wave, inside]})
    expect(first!.coordinates[first!.coordinates.length - 1]).toBe(inside)
    expect(first!.coordinates.length).toBeGreaterThan(3)
    expect(viewGeometry(projection)({type: 'MultiLineString' as const, coordinates: [inside, away]})!.coordinates).toEqual([inside])
    const empty = {type: 'MultiLineString' as const, coordinates: []}
    expect(viewGeometry(projection)(empty)).toBe(empty)
  })
})

describe('a line under a clip circle', () => {
  test('behind a globe it goes, and so does a stretch across the edge of the globe that the view does not show', () => {
    // A meridian from pole to pole, seen from close by on the far side of the globe from most of it.
    const line = []
    for (let lat = -90; lat <= 90; lat += 0.25) line.push([10, lat])
    const geometry = lineOf(line), projection = globe(12, 40, 6000).clipAngle(90)
    const view = sphereView(projection)
    expect(view!.half).toBe(true)
    const left = viewGeometry(projection)(geometry)
    expect(left!.type).toBe('LineString')
    // What is left lies around latitude 40; the stretch across the edge of the globe, near latitude -50, is not in it.
    expect(left!.coordinates.length).toBeLessThan(100)
    for (const point of (left as GeoJSON.LineString).coordinates) expect(Math.abs(point[1] - 40)).toBeLessThan(12)
    const whole = drawn(projection, geometry)
    expect(whole.length).toBeGreaterThan(6)
    expect(same(whole, drawn(projection, left))).toBe(true)
    // All of a line behind the globe.
    expect(viewGeometry(projection)(lineOf([[-170, -40], [-169, -41], [-168, -40]]))).toBeNull()
    // Without a clip rectangle only what lies behind the globe goes.
    const bare = geoOrthographic().rotate([-12, -40]).scale(6000).translate([400, 250]).clipAngle(90)
    const front = viewGeometry(bare)(geometry)
    expect(front!.coordinates.length).toBeGreaterThan(540)
    expect(front!.coordinates.length).toBeLessThan(620)
    expect(same(drawn(bare, geometry), drawn(bare, front))).toBe(true)
  })

  test('a stretch that ends on the edge of a globe is given to d3, which starts from the edge and leaves that end out', () => {
    const eye = [100, 0], projection = globe(100, 0, 2000).clipAngle(90), view = sphereView(projection)
    const make = (hair: number) => [offset(eye, 285, 100), offset(eye, 280, 90 - hair), [98, 2], [130, 12]]
    // A third of a millionth of a radian inside the edge: d3 takes the point for the one where the edge is crossed.
    const near = make(2e-5), whole = drawn(projection, lineOf(near))
    const cap = capOfUnits(unitsOf(near.slice(0, 2)), 2), end = unitsOf([near[1]])
    expect(stretchUnseen(view!, cap!, Math.cos(12 * RAD))).toBe(2)
    expect(clearOfCircle(view!, end[0], end[1], end[2])).toBe(false)
    expect(same(whole, drawn(projection, lineOf(near.slice(1))))).toBe(false)
    const geometry = lineOf(near)
    expect(viewGeometry(projection)(geometry)).toBe(geometry)
    // Three and a half millionths inside: the line may start there.
    const clear = make(2e-4), left = viewGeometry(projection)(lineOf(clear)), point = unitsOf([clear[1]])
    expect(clearOfCircle(view!, point[0], point[1], point[2])).toBe(true)
    expect(spans(clear, left)).toEqual([[1, 3]])
    expect(same(drawn(projection, lineOf(clear)), drawn(projection, left))).toBe(true)
  })

  test('and one that starts there: seen from where a millionth of a radian fills the view', () => {
    // An edge that enters half the globe at 45 degrees to its edge, where that edge crosses the equator of the turned sphere.
    const entry = [90, 0]
    const make = () => geoStereographic().clipAngle(90).rotate([0, 0]).scale(1e10).precision(0.5)
    const at = make()(entry as [number, number]), start = make().translate()
    const projection = make().translate([400 - (at![0] - start[0]), 250 - (at![1] - start[1])]).clipExtent([[0, 0], [800, 500]])
    const view = sphereView(projection)
    expect(view!.half).toBe(true)
    expect(view!.shown![3]).toBeLessThan(1.2e-6)
    const make3 = (reach: number) => [offset(entry, 135, 14), offset(entry, 315, reach / RAD), offset(entry, 315, 25)]
    // The second point lies 0.9 millionths inside the edge and as far along it: d3 leaves it out and draws on from the edge.
    const near = make3(1.2728e-6), whole = drawn(projection, lineOf(near))
    const cap = capOfUnits(unitsOf(near.slice(1)), 2), first = unitsOf([near[1]]), last = unitsOf([near[2]])
    // Nothing of the second edge is in the view, and its far end is clear of the circle: only its first point holds it.
    expect(stretchUnseen(view!, cap!, Math.cos(25 * RAD))).toBe(2)
    expect(clearOfCircle(view!, first[0], first[1], first[2])).toBe(false)
    expect(clearOfCircle(view!, last[0], last[1], last[2])).toBe(true)
    expect(whole.length).toBe(6)
    expect(drawn(projection, lineOf(near.slice(0, 2))).length).toBe(3)
    const geometry = lineOf(near)
    expect(viewGeometry(projection)(geometry)).toBe(geometry)
    // More than two millionths inside, the point is drawn as it is and the second edge goes.
    const clear = make3(3.2e-6), left = viewGeometry(projection)(lineOf(clear))
    expect(spans(clear, left)).toEqual([[0, 1]])
    expect(same(drawn(projection, lineOf(clear)), drawn(projection, left))).toBe(true)
  })

  test('a stretch that a circle other than half the globe cuts is always given to d3: a point on the circle', () => {
    // Between two hidden points d3 looks for a passage through such a circle, and takes a point on the circle for one:
    // it then draws the chord of the circle along the edge, right across the map.
    const eye = [100, 0]
    const projection = geoGnomonic().clipAngle(60).rotate([-100, 0]).scale(600).translate([400, 250]).clipExtent([[0, 0], [800, 500]])
    const view = sphereView(projection)
    expect(view!.half).toBe(false)
    let chords = 0
    for (let bearing = 0; bearing < 360; bearing += 0.5) {
      const line = [offset(eye, bearing + 4, 72), offset(eye, bearing, 60), offset(eye, bearing, 60.0003), offset(eye, bearing - 4, 72)]
      const geometry = lineOf(line)
      let whole
      // d3 itself fails on some lines that touch its clip circle.
      try {whole = drawn(projection, geometry)} catch {continue}
      const cap = capOfUnits(unitsOf(line), 4)
      // Nothing of the stretch lies in the view, and both its ends are clear of the circle.
      expect(capState(view!, cap!, false)).toBe(0)
      expect(stretchUnseen(view!, cap!, Math.cos(13 * RAD))).toBe(0)
      const left = viewGeometry(projection)(geometry)
      expect(same(whole, drawn(projection, left))).toBe(true)
      if (whole.length) {
        chords++
        expect(left).toBe(geometry)
      }
    }
    expect(chords).toBeGreaterThan(20)
  })

  test('and a chain of points d3 leaves out, from the first of which it draws past the point opposite the centre', () => {
    // A circle of 179.999 degrees hides a thousandth of a degree round the far point. d3 asks of each edge whether it
    // passes through that, and draws from the last point it passed on: the first of the chain, on the other side.
    const eye = [-120, 30]
    const projection = geoAzimuthalEquidistant().rotate([120, -30]).scale(3000).translate([400, 250]).clipExtent([[0, 0], [800, 500]])
    const view = sphereView(projection)
    expect(view!.half).toBe(false)
    expect(projection.clipAngle()).toBeCloseTo(179.999, 9)
    const line = [offset(eye, 70, 140), offset(eye, 70, 178)]
    for (let i = 1; i <= 60; i++) line.push(offset(line[1], 160, i * 8e-7 / RAD))
    line.push(offset(eye, 250, 160))
    for (let i = 1; i <= 80; i++) line.push(offset(eye, 250 + i * 0.3, 160 - i * 0.2))
    const geometry = lineOf(line), whole = drawn(projection, geometry)
    // One straight line through the view, although every point of the line lies far from it.
    expect(whole.length).toBe(6)
    expect(drawn(projection, {type: 'MultiLineString' as const, coordinates: [line.slice(0, 2), line.slice(62)]})).toEqual([])
    const left = viewGeometry(projection)(geometry)
    expect(spans(line, left)).toEqual([[1, 62]])
    expect(same(whole, drawn(projection, left))).toBe(true)
  })
})

describe('what a view makes of a stretch of a line', () => {
  const capOf = (points: readonly GeoJSON.Position[]) => capOfUnits(unitsOf(points), points.length)
  const short = Math.cos(0.3 * RAD)
  const row = (lon: number, lat: number, count = 12, step = 0.25) => Array.from({length: count}, (_, i) => [lon + i * step, lat])

  test('a cap for a stretch, from its points as unit vectors', () => {
    const points = [[10, 10], [12, 14], [20, 11], [15, 5]], units = unitsOf(points), cap = capOfUnits(units, 4)
    for (let k = 0; k < 4; k++) expect(units[k * 3] * cap![0] + units[k * 3 + 1] * cap![1] + units[k * 3 + 2] * cap![2]).toBeGreaterThanOrEqual(cap![4])
    expect(cap![3] / RAD).toBeGreaterThan(4)
    expect(cap![3] / RAD).toBeLessThan(8)
    // Only the points asked for.
    expect(capOfUnits(units, 2)![3] / RAD).toBeLessThan(2.5)
    // Opposite points have no mean direction; points 85 degrees either side of it are too far apart.
    expect(capOfUnits(unitsOf([[0, 0], [180, 0]]), 2)).toBeNull()
    expect(capOfUnits(unitsOf([[-85, 0], [85, 0]]), 2)).toBeNull()
    expect(capOfUnits(unitsOf([[-75, 0], [75, 0]]), 2)![3] / RAD).toBeCloseTo(75, 6)
  })

  test('beyond one side of a map view: short edges go, long ones only from far off', () => {
    const projection = mercator(45, 10, 7), view = {...sphereView(projection)!, frame: null}, sides = view.sides
    expect(view.half).toBe(false)
    expect(view.rim).toBeNull()
    // The view reaches about 4.4 degrees east and west of its centre and 2.7 north and south; an arc of up to half its radius is short.
    expect(sides!.chord).toBeGreaterThan(Math.cos(4 * RAD))
    expect(sides!.chord).toBeLessThan(Math.cos(2.5 * RAD))
    const east = capOf(row(49.8, 10)), inside = capOf(row(44, 10)), north = capOf(row(44, 15.3))
    for (const cap of [east, north]) {
      expect(capState(view, cap!, false)).toBe(2)
      expect(capBeyondSide(sides!, cap!, short)).toBe(true)
      expect(stretchUnseen(view, cap!, short)).toBe(1)
    }
    expect(capBeyondSide(sides!, inside!, short)).toBe(false)
    expect(stretchUnseen(view, inside!, short)).toBe(0)
    // Across a corner of the view: beyond no one side.
    const corner = capOf([[48.5, 13.2], [50, 12.2], [50.6, 11.8]])
    expect(capState(view, corner!, false)).toBe(2)
    expect(capBeyondSide(sides!, corner!, short)).toBe(false)
    // An edge of 8 degrees is longer than short: it goes only when the whole cap lies four times as far from the centre of the view.
    const eight = Math.cos(8 * RAD)
    expect(capBeyondSide(sides!, east!, eight)).toBe(false)
    expect(stretchUnseen(view, east!, eight)).toBe(0)
    // Farther off, the cap lies beyond what the view shows altogether, and nothing more is asked.
    const distant = capOf(row(85, 10))
    expect(capState(view, distant!, false)).toBe(0)
    expect(stretchUnseen(view, distant!, eight)).toBe(1)
    expect(capBeyondSide(sides!, distant!, eight)).toBe(true)
    expect(capBeyondSide(sides!, capOf(row(70, 10))!, eight)).toBe(false)
    // More than 10 degrees is never short enough.
    expect(capBeyondSide(sides!, distant!, Math.cos(10.5 * RAD))).toBe(false)
    expect(capBeyondSide(sides!, distant!, Math.cos(9.5 * RAD))).toBe(true)
    expect(capBeyondSide(sides!, capOf(row(100, 10))!, Math.cos(10.5 * RAD))).toBe(false)
    expect(capBeyondSide(sides!, capOf(row(100, 10))!, Math.cos(9.5 * RAD))).toBe(true)
    // A cap that holds the centre of the view lies beyond none of its sides.
    expect(capBeyondSide(sides!, capOf([[30, 0], [60, 20], [45, 12]])!, eight)).toBe(false)
  })

  test('a cap as wide as a side does not lie beyond it', () => {
    // From farther off a globe shows more, and less lies beyond each side of the view.
    const view = sphereView(globe(100, 0, 700).clipAngle(90)), sides = view!.sides
    for (let k = 0; k < 8; k++) {
      const width = Math.acos(sides!.t[k])
      expect(width).toBeLessThan(70 * RAD)
      expect(width).toBeGreaterThan(45 * RAD)
      const cap = (radius: number) => Float64Array.of(sides!.m[k * 3], sides!.m[k * 3 + 1], sides!.m[k * 3 + 2], radius, Math.cos(radius), Math.sin(radius))
      // Round the centre of the side: beyond it while narrower, and not once it reaches past the side on every hand.
      expect(capBeyondSide(sides!, cap(width - 2 * RAD), short)).toBe(true)
      expect(capBeyondSide(sides!, cap(width + 2 * RAD), short)).toBe(false)
    }
  })

  test('within ten degrees of a pole of the turned sphere a stretch beyond a side stays', () => {
    const projection = mercator(0, 75, 4), view = {...sphereView(projection)!, frame: null}
    const north = capOf(row(-2, 85.5, 12, 0.3)), south = capOf(row(-2, 62.5, 12, 0.3))
    expect(capBeyondSide(view.sides!, north!, short)).toBe(true)
    expect(capState(view, north!, false)).toBe(1)
    expect(stretchUnseen(view, north!, short)).toBe(0)
    expect(capState(view, south!, false)).toBe(2)
    expect(stretchUnseen(view, south!, short)).toBe(1)
  })

  test('under half a globe: what the edge cuts waits on its two ends', () => {
    const projection = globe(100, 0, 2000).clipAngle(90), view = sphereView(projection)
    expect(view!.half).toBe(true)
    expect(view!.rim![2]).toBeCloseTo(Math.PI / 2 - 2e-6, 12)
    expect(view!.rim![0]).toBeCloseTo(Math.cos(Math.PI / 2 - 2e-6), 15)
    expect(view!.rim![1]).toBeCloseTo(Math.cos(Math.PI / 2 + 2e-6), 15)
    expect(view!.rim![3]).toBeCloseTo(1, 10)
    // In view, behind the globe, on its near side away from the view, and across its edge.
    expect(stretchUnseen(view!, capOf(row(99, 1))!, short)).toBe(0)
    expect(stretchUnseen(view!, capOf(row(-80, 5))!, short)).toBe(1)
    expect(stretchUnseen(view!, capOf(row(150, 30))!, short)).toBe(1)
    expect(stretchUnseen(view!, capOf(row(189, 20))!, short)).toBe(2)
    // Wholly on the near side, but less than two millionths of a radian from the edge.
    const eye = [100, 0]
    const inside = (hair: number) => capOf([offset(eye, 40, 90 - hair), offset(eye, 40, 88), offset(eye, 40, 87)])
    expect(stretchUnseen(view!, inside(6e-5)!, short)).toBe(2)
    expect(stretchUnseen(view!, inside(2e-4)!, short)).toBe(1)
    // d3's own globe, clipped a millionth of a degree past the quarter turn, is half a globe too.
    expect(sphereView(geoOrthographic().scale(300))!.half).toBe(true)
  })

  test('a point is clear of a clip circle from two millionths of a radian', () => {
    const eye = [100, 0], view = sphereView(globe(100, 0, 2000).clipAngle(90))
    const clear = (away: number) => {
      const [x, y, z] = unitsOf([offset(eye, 200, 90 + away / RAD)])
      return clearOfCircle(view!, x, y, z)
    }
    for (const away of [0, 1e-6, -1e-6, 1.9e-6, -1.9e-6]) expect(clear(away)).toBe(false)
    for (const away of [2.1e-6, -2.1e-6, 1e-3, -1]) expect(clear(away)).toBe(true)
    // No circle: every point is clear.
    expect(clearOfCircle(sphereView(mercator(45, 10, 7))!, 0, 0, 1)).toBe(true)
  })

  test('under any other circle: what the circle cuts stays', () => {
    const eye = [100, 0]
    const narrow = sphereView(geoGnomonic().clipAngle(60).rotate([-100, 0]).scale(600).translate([400, 250]).clipExtent([[0, 0], [800, 500]]))
    expect(narrow!.half).toBe(false)
    const across = capOf([offset(eye, 40, 58), offset(eye, 40, 60), offset(eye, 40, 62)])
    expect(capState(narrow!, across!, false)).toBe(0)
    expect(stretchUnseen(narrow!, across!, short)).toBe(0)
    // Clear of the circle on either side of it, and of the view.
    expect(stretchUnseen(narrow!, capOf([offset(eye, 40, 63), offset(eye, 41, 65)])!, short)).toBe(1)
    expect(stretchUnseen(narrow!, capOf([offset(eye, 40, 55), offset(eye, 41, 57)])!, short)).toBe(1)
    expect(stretchUnseen(narrow!, capOf([offset(eye, 40, 5), offset(eye, 41, 6)])!, short)).toBe(0)
    // The circles d3 gives its other maps, and one a little off the quarter turn.
    for (const projection of [geoStereographic(), geoAzimuthalEquidistant(), geoOrthographic().clipAngle(90.0001), geoOrthographic().clipAngle(89.9999)]) expect(sphereView(projection)!.half).toBe(false)
    for (const projection of [geoOrthographic().clipAngle(90), geoStereographic().clipAngle(90), geoOrthographic().clipAngle(90.00002)]) expect(sphereView(projection)!.half).toBe(true)
  })
})

describe('polygons, points and what holds them, under a view of a sphere', () => {
  test('a polygon goes when nothing of it is drawn, and is read as d3 reads it', () => {
    const projection = mercator(45, 10, 7), inView = viewGeometry(projection)
    const polygon = (...rings: number[][][]) => ({type: 'Polygon' as const, coordinates: rings})
    const here = polygon(ring(45, 10, 1)), there = polygon(ring(80, 30, 1))
    expect(inView(here)).toBe(here)
    expect(inView(there)).toBeNull()
    expect(drawn(projection, there)).toEqual([])
    // Wound the other way d3 takes the ring for everything but its inside, and fills the view: it is not turned round here.
    const rest = polygon(ring(80, 30, 1, 24, false))
    expect(drawn(projection, rest).length).toBeGreaterThan(9)
    expect(inView(rest)).toBe(rest)
  })

  test('a polygon at the cut of the map goes when d3 closes its rings inside its cap, and is left to d3 otherwise', () => {
    const projection = mercator(45, 10, 7), inView = viewGeometry(projection), view = sphereView(projection)
    // The map is cut at longitude -135, half a turn from its centre.
    const across = {type: 'Polygon' as const, coordinates: [ring(-135, 20, 3)]}
    expect(capState(view!, capOfUnits(unitsOf(across.coordinates[0]), 24)!)).toBe(3)
    expect(drawn(projection, across)).toEqual([])
    expect(inView(across)).toBeNull()
    // A corner at the pole itself: what d3 makes of that is not told.
    const polar = {type: 'Polygon' as const, coordinates: [[[-140, 80], [0, 90], [-130, 80], [-135, 78], [-140, 80]]]}
    expect(capState(view!, capOfUnits(unitsOf(polar.coordinates[0]), 4)!)).toBe(3)
    expect(inView(polar)).toBe(polar)
  })

  test('each polygon of several is judged by itself', () => {
    const projection = mercator(45, 10, 7), inView = viewGeometry(projection)
    const a = [ring(44, 10, 1)], b = [ring(80, 30, 1)], c = [ring(46, 9, 0.5)], d = [ring(-60, -20, 2)]
    const geometry = frozen({type: 'MultiPolygon' as const, coordinates: [a, b, c, d]})
    const left = inView(geometry)
    expect(left!.type).toBe('MultiPolygon')
    expect(left!.coordinates.length).toBe(2)
    expect(left!.coordinates[0]).toBe(a)
    expect(left!.coordinates[1]).toBe(c)
    expect(same(drawn(projection, geometry), drawn(projection, left))).toBe(true)
    const whole = {type: 'MultiPolygon' as const, coordinates: [a, c]}
    expect(inView(whole)).toBe(whole)
    expect(inView({type: 'MultiPolygon' as const, coordinates: [b, d]})).toBeNull()
    // One cap for all of them would hold the view, and with one of them wound the other way there would be none.
    const mixed = {type: 'MultiPolygon' as const, coordinates: [b, [ring(45, 10, 1, 24, false)]]}
    expect(inView(mixed)!.coordinates).toEqual([mixed.coordinates[1]])
  })

  test('a polygon of 64 ring points or more is given without the runs of them beyond one side of the view', () => {
    const projection = mercator(45, 10, 7), inView = viewGeometry(projection)
    const large = frozen({type: 'Polygon' as const, coordinates: [ring(52, 10, 9, 720)]})
    const left = inView(large)
    expect(left).not.toBe(large)
    expect(left!.coordinates[0].length).toBeLessThan(400)
    expect(left!.coordinates[0].length).toBeGreaterThan(8)
    const whole = drawn(projection, large)
    expect(whole.length).toBeGreaterThan(9)
    expect(same(whole, drawn(projection, left))).toBe(true)
    // Fewer points: as it is.
    const small = {type: 'Polygon' as const, coordinates: [ring(52, 10, 9, 60)]}
    expect(inView(small)).toBe(small)
    // In a list of polygons, the thinned one takes its place.
    const both = {type: 'MultiPolygon' as const, coordinates: [[ring(44, 10, 1)], large.coordinates]}
    const thinned = inView(both)
    expect(thinned!.coordinates[0]).toBe(both.coordinates[0])
    expect(thinned!.coordinates[1][0].length).toBe(left!.coordinates[0].length)
    expect(same(drawn(projection, both), drawn(projection, thinned))).toBe(true)
  })

  test('a polygon whose ring points all lie beyond one side of the view goes, though its cap holds the view', () => {
    const projection = mercator(45, 10, 7), inView = viewGeometry(projection), view = sphereView(projection)
    // A band north of the view, from 30 to 60 degrees east: 83 ring points, clockwise as d3 reads an outline.
    const band = []
    for (let i = 0; i <= 40; i++) band.push([30 + i * 0.75, 17])
    for (let i = 0; i <= 40; i++) band.push([60 - i * 0.75, 16])
    band.push(band[0])
    const cap = capOfPolygons([[band]])
    expect(cap![3] / RAD).toBeGreaterThan(14)
    expect(capState(view!, cap!)).toBe(2)
    const geometry = frozen({type: 'Polygon' as const, coordinates: [band]})
    expect(drawn(projection, geometry)).toEqual([])
    expect(inView(geometry)).toBeNull()
    // With fewer ring points it is not looked at so closely, and d3 finds out for itself.
    const coarse = {type: 'Polygon' as const, coordinates: [[[30, 17], [45, 17.5], [60, 17], [60, 16], [45, 16.5], [30, 16], [30, 17]]]}
    expect(capState(view!, capOfPolygons([coarse.coordinates])!)).toBe(2)
    expect(inView(coarse)).toBe(coarse)
    // Among several, it alone goes.
    const several = {type: 'MultiPolygon' as const, coordinates: [[ring(44, 10, 1)], [band], [ring(46, 11, 1)]]}
    const kept = inView(several)
    expect(kept!.coordinates.length).toBe(2)
    expect(kept!.coordinates[0]).toBe(several.coordinates[0])
    expect(kept!.coordinates[1]).toBe(several.coordinates[2])
  })

  test('features and lists keep what they carry; points are returned as they are', () => {
    const projection = mercator(45, 10, 7), inView = viewGeometry(projection)
    const line = lineOf(parallel()), away = lineOf([[120, -30], [121, -31]]), inside = lineOf([[44, 9], [46, 11]])
    const feature = <G extends GeoJSON.Geometry>(geometry: G) => ({type: 'Feature' as const, id: 7, properties: {name: 'coast'}, geometry})
    const cut = frozen(feature(line)), left = inView(cut)
    expect(left).not.toBe(cut)
    expect(left!.type).toBe('Feature')
    expect(left!.id).toBe(7)
    expect(left!.properties).toBe(cut.properties)
    expect((left!.geometry as GeoJSON.LineString).coordinates.length).toBeLessThan(line.coordinates.length)
    const whole = feature(inside), gone = feature(away), bare = feature(null!)
    expect(inView(whole)).toBe(whole)
    expect(inView(gone)).toBeNull()
    expect(inView(bare)).toBe(bare)
    const list = frozen({type: 'FeatureCollection' as const, name: 'lines', features: [whole, cut, gone, bare]})
    const kept = inView(list)
    expect(kept!.type).toBe('FeatureCollection')
    expect((kept as typeof list).name).toBe('lines')
    expect(kept!.features.length).toBe(3)
    expect(kept!.features[0]).toBe(whole)
    expect((kept!.features[1].geometry as GeoJSON.LineString).coordinates.length).toBe((left!.geometry as GeoJSON.LineString).coordinates.length)
    expect(kept!.features[2]).toBe(bare)
    expect(same(drawn(projection, list), drawn(projection, kept))).toBe(true)
    const same1 = {type: 'FeatureCollection' as const, features: [whole, bare]}
    expect(inView(same1)).toBe(same1)
    expect(inView({type: 'FeatureCollection' as const, features: [gone, feature(away)]})).toBeNull()
    // Points and what is no line or polygon: as they are, wherever they lie.
    const point = {type: 'Point' as const, coordinates: [120, -30]}, points = {type: 'MultiPoint' as const, coordinates: [[120, -30], [45, 10]]}
    expect(inView(point)).toBe(point)
    expect(inView(points)).toBe(points)
    const sphere = {type: 'Sphere' as const}
    expect(Reflect.apply(inView, undefined, [sphere])).toBe(sphere)
    // A collection of geometries, and one inside another.
    const nested = {type: 'GeometryCollection' as const, geometries: [away, inside]}
    const collection = frozen({type: 'GeometryCollection' as const, geometries: [point, line, away, nested, inside]})
    const some = inView(collection)
    expect(some!.type).toBe('GeometryCollection')
    expect(some!.geometries.length).toBe(4)
    expect(some!.geometries[0]).toBe(point)
    expect((some!.geometries[1] as GeoJSON.LineString).coordinates.length).toBe((left!.geometry as GeoJSON.LineString).coordinates.length)
    expect((some!.geometries[2] as GeoJSON.GeometryCollection).geometries).toEqual([inside])
    expect(some!.geometries[3]).toBe(inside)
    expect(same(drawn(projection, collection), drawn(projection, some))).toBe(true)
    const all = {type: 'GeometryCollection' as const, geometries: [point, inside]}
    expect(inView(all)).toBe(all)
    expect(inView({type: 'GeometryCollection' as const, geometries: [away, {type: 'GeometryCollection' as const, geometries: [away]}]})).toBeNull()
  })

  test('a projection that tells nothing of its view gets everything', () => {
    const away = lineOf([[120, -30], [121, -31], [122, -30]])
    // Without resampling d3 joins the points it projects by straight lines on the map, which run elsewhere than the arcs.
    // Turned on the canvas by a hair, so that its formula is not known.
    const equalEarth = () => geoEqualEarth().rotate([-45, 0]).angle(1e-4).center([0, 10]).scale(20000).translate([400, 250]).clipExtent([[0, 0], [800, 500]])
    const straight = equalEarth().precision(0)
    expect(drawn(straight, away)).toEqual([])
    expect(viewGeometry(straight)(away)).toBe(away)
    expect(viewGeometry(equalEarth())(away)).toBeNull()
    // Resampled too coarsely for the size of the clip rectangle, no clip rectangle, a turn of the sphere that rotate() does not tell.
    expect(viewGeometry(equalEarth().precision(20))(away)).toBe(away)
    // A Mercator map is known by its formula, and a line that it puts beyond one side of the rectangle is drawn at no precision.
    for (const precision of [0, 20]) {
      expect(drawn(mercator(45, 10, 7).precision(precision), away)).toEqual([])
      expect(viewGeometry(mercator(45, 10, 7).precision(precision))(away)).toBeNull()
    }
    expect(viewGeometry(geoMercator().rotate([-45, 0]).scale(5000))(away)).toBe(away)
    // Transverse Mercator, which turns the sphere a quarter turn more than rotate() says, is judged on that turn (0.15.5).
    const transverse = geoTransverseMercator().rotate([-45, 0]).scale(5000).translate([400, 250]).clipExtent([[0, 0], [800, 500]])
    expect(drawn(transverse, away)).toEqual([])
    expect(withoutReading(() => viewGeometry(transverse)(away))).toBeNull()
    // The same view at the precision d3 starts with.
    expect(viewGeometry(mercator(45, 10, 7))(away)).toBeNull()
    expect(viewGeometry(geoEqualEarth().rotate([-45, 0]).center([0, 10]).scale(5000).translate([400, 250]).clipExtent([[0, 0], [800, 500]]))(away)).toBeNull()
  })

  test('reads the projection when it is made, and changes nothing in what it is given', () => {
    const projection = mercator(45, 10, 7), geometry = frozen(lineOf(parallel()))
    const inView = viewGeometry(projection), first = inView(geometry)
    projection.rotate([100, 0])
    const again = inView(geometry)
    expect(again!.coordinates.length).toBe(first!.coordinates.length)
    expect(again!.coordinates[0]).toBe(first!.coordinates[0])
    expect(viewGeometry(projection)(geometry)).toBeNull()
  })

  test('on seeded views of six projections the path is the one d3 draws of the whole', () => {
    const random = rng(20261209)
    const makers = [
      (eye: number[], scale: number) => geoMercator().rotate([-eye[0], 0]).center([0, eye[1]]).scale(scale),
      (eye: number[], scale: number) => geoEqualEarth().rotate([-eye[0], 0]).center([0, eye[1]]).scale(scale),
      (eye: number[], scale: number) => geoOrthographic().rotate([-eye[0], -eye[1], random() < 0.3 ? random() * 360 : 0]).scale(scale),
      (eye: number[], scale: number) => geoStereographic().rotate([-eye[0], -eye[1]]).scale(scale),
      (eye: number[], scale: number) => geoAzimuthalEquidistant().rotate([-eye[0], -eye[1]]).scale(scale),
      (eye: number[], scale: number) => geoGnomonic().clipAngle(60).rotate([-eye[0], -eye[1]]).scale(scale),
    ]
    const wander = (start: number[], step: number, count: number, turn: number) => {
      const line = [start]
      let bearing = random() * 360, at = start
      for (let i = 1; i < count; i++) {
        bearing += (random() - 0.5) * turn
        line.push(at = offset(at, bearing, step * (0.3 + 1.4 * random())))
      }
      return line
    }
    let views = 0, cut = 0, gone = 0, before = 0, after = 0, visible = 0
    for (let round = 0; round < 240; round++) {
      const eye = [random() * 360 - 180, (random() - 0.5) * 140], zoom = 1 + random() * 9
      const width = 300 + Math.round(random() * 900), height = 200 + Math.round(random() * 700)
      const which = round % makers.length
      const projection = makers[which](eye, 256 * 2 ** zoom / (2 * Math.PI)).translate([width / 2, height / 2]).clipExtent([[0, 0], [width, height]])
      const reach = Math.min(60, 360 / 2 ** zoom * Math.max(width, height) / 256)
      const circle = projection.clipAngle() || 90
      const shapes = [
        lineOf(wander(offset(eye, random() * 360, random() * reach * 2), reach / 40, 900, 60)),
        lineOf(wander(offset(eye, random() * 360, random() * reach), reach / 8, 300, 20)),
        lineOf(Array.from({length: 720}, (_, i) => offset(eye, 33, i * 0.5))),
        geoGraticule().step([5, 5]).precision(1)(),
        // Across the clip circle and back, with points a hair off it.
        lineOf([offset(eye, 80, Math.min(179, circle + 20)), offset(eye, 82, circle + 3e-4), offset(eye, 100, reach * 0.4), offset(eye, 200, reach * 0.3), offset(eye, 205, circle - 3e-4), offset(eye, 207, Math.min(179, circle + 15))]),
        {type: 'Polygon' as const, coordinates: [ring(eye[0] + reach * 0.6, Math.max(-70, Math.min(70, eye[1])), Math.min(15, reach * 0.8), 400)]},
      ]
      const inView = viewGeometry(projection)
      views++
      for (const shape of shapes) {
        const left = inView(shape)
        if (left === shape) continue
        const whole = drawn(projection, shape)
        if (!same(whole, drawn(projection, left))) throw new Error(`round ${round}: what is left of a ${shape.type} draws another path`)
        if (left) cut++; else gone++
        if (whole.length) visible++
        before += JSON.stringify(shape).length
        after += left ? JSON.stringify(left).length : 0
      }
    }
    expect(views).toBe(240)
    expect(cut).toBeGreaterThan(400)
    expect(gone).toBeGreaterThan(40)
    expect(visible).toBeGreaterThan(200)
    expect(after).toBeLessThan(before / 3)
  })
})

describe('under a plane frame', () => {
  const frame = (scale = 1, x = 0, y = 500) => geoIdentity().reflectY(true).scale(scale).translate([x, y])
  const clipped = (scale: number | undefined, x: number | undefined, y?: number) => frame(scale, x, y).clipExtent([[0, 0], [800, 500]])
  /** A line across the frame from x 0 to x 4000 that swings 1500 either way round y 250. */
  const swing = () => {
    const line = []
    for (let i = 0; i <= 2000; i++) line.push([i * 2, 250 + 1500 * Math.sin(i / 25)])
    return line
  }

  test('a clip rectangle: what it cuts away goes, whole lines and polygons and the runs of a long line', () => {
    const projection = clipped(1, 0, 500), inView = viewGeometry((projection as import('d3-geo').GeoProjection))
    const line = swing(), geometry = frozen(lineOf(line))
    const left = inView(geometry)
    expect(left!.type).toBe('MultiLineString')
    if (left?.type !== 'MultiLineString') throw Error('Expected a split line')
    expect(pointsIn(left)).toBeLessThan(line.length / 3)
    // Runs of 32 edges: a part starts and ends where one does, or at the end of the line.
    for (const [first, last] of spans(line, left)) {
      expect(first % 32).toBe(0)
      expect(last % 32 === 0 || last === line.length - 1).toBe(true)
    }
    const whole = drawn((projection as import('d3-geo').GeoProjection), geometry)
    expect(whole.length).toBeGreaterThan(30)
    expect(same(whole, drawn((projection as import('d3-geo').GeoProjection), left))).toBe(true)
    // A line of no more than 64 edges is judged whole.
    const brief = lineOf(line.slice(0, 65)), outside = lineOf([[2000, 900], [2100, 950], [2200, 900]])
    expect(inView(brief)).toBe(brief)
    expect(inView(outside)).toBeNull()
    expect(drawn((projection as import('d3-geo').GeoProjection), outside)).toEqual([])
    const square = (x: number, y: number, size: number) => [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]]
    const here = {type: 'Polygon' as const, coordinates: square(100, 100, 50)}, there = {type: 'Polygon' as const, coordinates: square(1000, 100, 50)}
    // Across the edge of the rectangle: d3 cuts it, and is given all of it.
    const across = {type: 'Polygon' as const, coordinates: square(780, 100, 500)}
    expect(inView(here)).toBe(here)
    expect(inView(across)).toBe(across)
    expect(inView(there)).toBeNull()
    const several = frozen({type: 'MultiPolygon' as const, coordinates: [here.coordinates, there.coordinates, across.coordinates, square(-900, -900, 10)]})
    const kept = inView(several)
    expect(kept!.coordinates.length).toBe(2)
    expect(kept!.coordinates[0]).toBe(here.coordinates)
    expect(kept!.coordinates[1]).toBe(across.coordinates)
    expect(same(drawn((projection as import('d3-geo').GeoProjection), several), drawn((projection as import('d3-geo').GeoProjection), kept))).toBe(true)
    // Many short lines, as the lanes of a map are.
    const random = rng(7), lanes = []
    for (let i = 0; i < 300; i++) {
      const x = random() * 6000 - 2600, y = random() * 4000 - 1750
      lanes.push([[x, y], [x + random() * 300 - 150, y + random() * 300 - 150]])
    }
    const web = frozen({type: 'MultiLineString' as const, coordinates: lanes}), shown = inView(web)
    expect(shown!.coordinates.length).toBeLessThan(40)
    expect(shown!.coordinates.length).toBeGreaterThan(2)
    for (const lane of shown!.coordinates) expect(lanes.includes(lane)).toBe(true)
    expect(same(drawn((projection as import('d3-geo').GeoProjection), web), drawn((projection as import('d3-geo').GeoProjection), shown))).toBe(true)
    // Enlarged and moved: the same holds of what the frame then shows.
    const close = clipped(4, -5000, 2400), nearer = viewGeometry((close as import('d3-geo').GeoProjection))(geometry)
    expect(pointsIn(nearer)).toBeLessThan(pointsIn(left))
    expect(same(drawn((close as import('d3-geo').GeoProjection), geometry), drawn((close as import('d3-geo').GeoProjection), nearer))).toBe(true)
    // With the end of the line in view, and with its start.
    for (const [x, y] of [[-3300, 500], [100, 500], [-3600, -1000]]) {
      const moved = clipped(1, x, y), there = viewGeometry((moved as import('d3-geo').GeoProjection))(geometry), all = drawn((moved as import('d3-geo').GeoProjection), geometry)
      expect(all.length).toBeGreaterThan(5)
      expect(pointsIn(there)).toBeLessThan(line.length / 2)
      expect(same(all, drawn((moved as import('d3-geo').GeoProjection), there))).toBe(true)
      // The start of the line is out of view in two of them: no part is left of it that holds less than a run, and
      // the last run of the line has 16 edges.
      if (x < 0) expect(spans(line, there)[0][0]).toBeGreaterThan(0)
      for (const part of partsOf(there)) expect(part.length).toBeGreaterThan(16)
    }
    // A line that stands upright, and one of two equal points, have a box without width.
    for (const narrow of [lineOf([[2000, 100], [2000, 200]]), lineOf([[2000, 100], [2000, 100]])]) {
      expect(viewGeometry((clipped(1, 0, 500) as import('d3-geo').GeoProjection))(narrow)).toBeNull()
      expect(drawn((projection as import('d3-geo').GeoProjection), narrow)).toEqual([])
    }
  })

  test('without a clip rectangle nothing is left out unless the view is told', () => {
    const projection = frame(), outside = lineOf([[2000, 900], [2100, 950], [2200, 900]])
    expect(viewGeometry((projection as import('d3-geo').GeoProjection))(outside)).toBe(outside)
    expect(drawn((projection as import('d3-geo').GeoProjection), outside).length).toBe(9)
    // Told the view: whole lines and polygons that lie more than 64 clear of it go.
    const inView = viewGeometry((projection as import('d3-geo').GeoProjection), {view: [0, 0, 800, 500]})
    expect(inView(outside)).toBeNull()
    // 50 beyond the right edge: a wide stroke could still show.
    const beside = lineOf([[850, 100], [900, 200]]), beyond = lineOf([[865, 100], [900, 200]])
    expect(inView(beside)).toBe(beside)
    expect(inView(beyond)).toBeNull()
    expect(viewGeometry((projection as import('d3-geo').GeoProjection), {view: [0, 0, 800, 500] as [number, number, number, number], room: 0})(beside)).toBeNull()
    expect(viewGeometry((projection as import('d3-geo').GeoProjection), {view: [0, 0, 800, 500] as [number, number, number, number], room: 200})(beyond)).toBe(beyond)
    // No room below zero, and none that is no number: 64 then.
    for (const room of [-5, NaN]) {
      const judged = viewGeometry((projection as import('d3-geo').GeoProjection), {view: [0, 0, 800, 500], room})
      expect(judged(beside)).toBe(beside)
      expect(judged(beyond)).toBeNull()
    }
    // Room without end: nothing lies clear of the view.
    expect(viewGeometry((projection as import('d3-geo').GeoProjection), {view: [0, 0, 800, 500] as [number, number, number, number], room: Infinity})(outside)).toBe(outside)
    const square = (x: number, y: number, size: number) => [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]]
    const several = {type: 'MultiPolygon' as const, coordinates: [square(100, 100, 50), square(1000, 100, 50), square(820, 100, 50)]}
    expect(inView(several)!.coordinates).toEqual([several.coordinates[0], several.coordinates[2]])
    // A long line that is partly in view is given whole: its dashes would start elsewhere on a part of it.
    const line = swing(), geometry = lineOf(line)
    expect(inView(geometry)).toBe(geometry)
    // A view without width, or with a corner that is no number, is no view.
    for (const view of [[0, 0, 0, 500], [0, 0, 800, 0], [800, 0, 0, 500], [0, NaN, 800, 500], [0, 0, Infinity, 500]] as [number, number, number, number][]) expect(viewGeometry((projection as import('d3-geo').GeoProjection), {view})(outside)).toBe(outside)
  })

  test('told that lines may be cut, a long line comes without its runs clear of the view', () => {
    const projection = frame(), line = swing(), geometry = frozen(lineOf(line))
    const inView = viewGeometry((projection as import('d3-geo').GeoProjection), {view: [0, 0, 800, 500], cut: true})
    const left = inView(geometry)
    expect(left!.type).toBe('MultiLineString')
    if (left?.type !== 'MultiLineString') throw Error('Expected a split line')
    expect(pointsIn(left)).toBeLessThan(line.length / 3)
    // Every edge that comes within 64 of the view is in one of the parts, with both its ends.
    const where = spans(line, left)
    let near = 0
    for (let i = 0; i + 1 < line.length; i++) {
      const [ax, ay] = projection(line[i] as [number, number])!, [bx, by] = projection(line[i + 1] as [number, number])!
      if (Math.max(ax, bx) < -64 || Math.min(ax, bx) > 864 || Math.max(ay, by) < -64 || Math.min(ay, by) > 564) continue
      near++
      expect(where.some(([first, last]) => first <= i && i + 1 <= last)).toBe(true)
    }
    expect(near).toBeGreaterThan(40)
    for (const [first, last] of where) {
      expect(first % 32).toBe(0)
      expect(last % 32 === 0 || last === line.length - 1).toBe(true)
    }
    // More room keeps more of it; a short line is still judged whole.
    expect(pointsIn(viewGeometry((projection as import('d3-geo').GeoProjection), {view: [0, 0, 800, 500], cut: true, room: 600})(geometry))).toBeGreaterThan(pointsIn(left))
    const brief = lineOf(line.slice(0, 65))
    expect(inView(brief)).toBe(brief)
    // Without a view there is nothing to cut by.
    expect(viewGeometry((projection as import('d3-geo').GeoProjection), {cut: true})(geometry)).toBe(geometry)
    // Under a clip rectangle and a view both: what either leaves out.
    const both = viewGeometry((clipped(1, 0, 500) as import('d3-geo').GeoProjection), {view: [0, 0, 400, 500], room: 0})
    const right = lineOf([[500, 100], [600, 200]])
    expect(viewGeometry((clipped(1, 0, 500) as import('d3-geo').GeoProjection))(right)).toBe(right)
    expect(both(right)).toBeNull()
    // Of a long line the view takes nothing while lines may not be cut: only what the rectangle cuts away goes.
    expect(spans(line, both(geometry))).toEqual(spans(line, viewGeometry((clipped(1, 0, 500) as import('d3-geo').GeoProjection))(geometry)))
    const parted = viewGeometry((clipped(1, 0, 500) as import('d3-geo').GeoProjection), {view: [0, 0, 400, 500], room: 0, cut: true})(geometry)
    expect(pointsIn(parted)).toBeLessThan(pointsIn(both(geometry)))
  })

  test('a run of a long line holds the point it shares with the next run', () => {
    // A level line of 200 edges, ten apart. Point 32 is the first inside the rectangle, 5 from its edge, and with it
    // the first run ends: the edge that comes in from point 31 is drawn from the edge of the rectangle.
    const level = [], back = []
    for (let i = 0; i <= 200; i++) {
      level.push([i * 10, 100])
      back.push([2000 - i * 10, 100])
    }
    for (const [line, x] of [[level, -315], [back, -885]] as const) {
      const projection = clipped(1, x!, 500), geometry = lineOf(line), left = viewGeometry((projection as import('d3-geo').GeoProjection))(geometry)
      expect(projection(line[32] as [number, number])![0] === 5 || projection(line[32] as [number, number])![0] === 795).toBe(true)
      expect(projection(line[31] as [number, number])![0] === -5 || projection(line[31] as [number, number])![0] === 805).toBe(true)
      expect(spans(line, left)).toEqual([[0, 128]])
      const whole = drawn((projection as import('d3-geo').GeoProjection), geometry)
      expect(whole.slice(0, 3)).toEqual(['M', x === -315 ? 0 : 800, 400])
      expect(same(whole, drawn((projection as import('d3-geo').GeoProjection), left))).toBe(true)
      // The same where only a view tells, without room round it.
      const bare = frame(1, x!, 500), viewed = viewGeometry((bare as import('d3-geo').GeoProjection), {view: [0, 0, 800, 500] as [number, number, number, number], room: 0, cut: true})(geometry)
      expect(spans(line, viewed)).toEqual([[0, 128]])
    }
  })

  test('a frame without a clip rectangle that is told of no view is not asked anything', () => {
    let asked = 0
    const inner = frame(1, 0, 500)
    const counting = Object.assign((point: [number, number]) => {asked++; return inner(point)}, {stream: (stream: import('d3-geo').GeoStream) => inner.stream(stream)})
    const geometry = lineOf(swing()), outside = lineOf([[2000, 900], [2100, 950], [2200, 900]])
    const idle = viewGeometry(counting as import('d3-geo').GeoProjection), cutting = viewGeometry(counting as import('d3-geo').GeoProjection, {cut: true})
    expect(idle(geometry)).toBe(geometry)
    expect(idle(outside)).toBe(outside)
    expect(cutting(geometry)).toBe(geometry)
    expect(asked).toBe(0)
    // Told of a view it is asked, once for all that the box it then knows holds.
    const inView = viewGeometry(counting as import('d3-geo').GeoProjection, {view: [0, 0, 800, 500]})
    expect(inView(outside)).toBeNull()
    const once = asked
    expect(once).toBeGreaterThan(0)
    expect(once).toBeLessThan(40)
    expect(inView(lineOf([[2050, 920], [2150, 940]]))).toBeNull()
    expect(inView(outside)).toBeNull()
    expect(asked).toBe(once)
    // What lies outside that box has it asked again.
    const near = lineOf([[100, 100], [200, 200]])
    expect(inView(near)).toBe(near)
    expect(asked).toBeGreaterThan(once)
  })

  test('says nothing of what is no plane, of a clipping of its own, or of a position that is no number', () => {
    const outside = lineOf([[2000, 900], [2100, 950], [2200, 900]])
    // A stream alone cannot be read off as a matrix.
    const stream = geoTransform({point(x, y) {this.stream.point(x, 500 - y)}})
    expect(viewGeometry(stream as import('d3-geo').GeoProjection, {view: [0, 0, 800, 500]})(outside)).toBe(outside)
    // A map that bends: asked at a few positions, it does not answer like a plane.
    const bent = Object.assign((point: [number, number]) => [point[0] * point[0] / 1000, 500 - point[1]], {stream: geoTransform({point(x, y) {this.stream.point(x * x / 1000, 500 - y)}}).stream})
    expect(viewGeometry(bent as import('d3-geo').GeoProjection, {view: [0, 0, 800, 500]})(outside)).toBe(outside)
    // A plane as far as the first geometry reaches, and not beyond: what comes later is asked about anew.
    const folded = Object.assign((point: [number, number]) => [point[0] < 1000 ? point[0] : point[0] - 1500, 500 - point[1]], {stream: geoTransform({point(x, y) {this.stream.point(x < 1000 ? x : x - 1500, 500 - y)}}).stream})
    const partly = viewGeometry(folded as import('d3-geo').GeoProjection, {view: [0, 0, 800, 500]}), low = lineOf([[100, -900], [300, -800]]), high = lineOf([[2100, 100], [2200, 200]])
    expect(partly(low)).toBeNull()
    expect(folded(high.coordinates[0] as [number, number])[0]).toBe(600)
    expect(partly(high)).toBe(high)
    expect(partly(low)).toBe(low)
    // A clipping of its own.
    const own = geoIdentity().reflectY(true).translate([0, 500])
    own.postclip(geoClipRectangle(0, 0, 400, 250))
    expect(own.clipExtent()).toBeNull()
    expect(viewGeometry((own as import('d3-geo').GeoProjection), {view: [0, 0, 800, 500]})(outside)).toBe(outside)
    // Handed on as it is, a stream is not clipped.
    const plain = geoIdentity().reflectY(true).translate([0, 500])
    plain.postclip(stream => stream)
    expect(viewGeometry((plain as import('d3-geo').GeoProjection), {view: [0, 0, 800, 500]})(outside)).toBeNull()
    const projection = geoIdentity().reflectY(true).translate([0, 500]).clipExtent([[0, 0], [800, 500]]), inView = viewGeometry((projection as import('d3-geo').GeoProjection))
    expect(inView(outside)).toBeNull()
    // A position that is no number: nothing is concluded of that line, and the others are judged without it.
    const broken = [[2000, 900], [NaN, 950], [2200, 900]]
    expect(inView(lineOf(broken))).toEqual(lineOf(broken))
    const mixed = {type: 'MultiLineString' as const, coordinates: [broken, outside.coordinates, [[10, 10], [20, 20]]]}
    expect(inView(mixed)!.coordinates).toEqual([broken, mixed.coordinates[2]])
    const empty = lineOf([])
    expect(inView(empty)).toBe(empty)
    const point = {type: 'Point' as const, coordinates: [2000, 900]}
    expect(inView(point)).toBe(point)
    const feature = {type: 'Feature' as const, properties: {name: 'lane'}, geometry: outside}
    expect(inView(feature)).toBeNull()
    expect(inView({type: 'FeatureCollection' as const, features: [feature, {type: 'Feature' as const, properties: null, geometry: lineOf([[10, 10], [20, 20]])}]})!.features.length).toBe(1)
  })
})

describe('planeGeometry', () => {
  test('gives of a plane frame what viewGeometry gives, and loads nothing of the sphere', async () => {
    const {planeGeometry} = await import('../../src/overlays/planeGeometry.ts')
    const {readFileSync} = await import('node:fs')
    const source = (name: string) => readFileSync(new URL(`../../src/overlays/${name}.ts`, import.meta.url), 'utf8')
    // The module and the one it rests on name no other module of the library.
    expect([...source('planeGeometry').matchAll(/from '(\.[^']+)'/g)].map(found => found[1])).toEqual(['./plane'])
    expect([...source('plane').matchAll(/from '(\.[^']+)'/g)].map(found => found[1])).toEqual([])
    let s = 77
    const random = () => {s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296}
    const wander = (count: number, step: number) => {
      const out = [[random() * 4000 - 1000, random() * 3000 - 1000]]
      for (let i = 1; i < count; i++) out.push([out[i - 1][0] + (random() - 0.5) * step, out[i - 1][1] + (random() - 0.5) * step])
      return out
    }
    const ring = () => {const x = random() * 4000 - 1000, y = random() * 3000 - 1000, r = 5 + random() * 300; return [[x, y], [x, y + r], [x + r, y + r], [x + r, y], [x, y]]}
    let left = 0, parted = 0, asked = 0
    for (let k = 0; k < 400; k++) {
      const frame = geoIdentity().reflectY(true).scale(0.5 + random() * 3).translate([random() * 400 - 200, 500 + random() * 400 - 200])
      if (k % 2) frame.clipExtent([[0, 0], [800, 500]])
      const options = k % 4 < 2 ? {} : {view: [0, 0, 800, 500] as [number, number, number, number], room: k % 3 ? undefined : 8, cut: k % 8 >= 4}
      const whole = viewGeometry((frame as import('d3-geo').GeoProjection), options), plane = planeGeometry((frame as import('d3-geo').GeoProjection), options)
      const geometries = [
        {type: 'LineString' as const, coordinates: wander(300, 60)},
        {type: 'MultiLineString' as const, coordinates: [wander(12, 40), wander(200, 80), wander(3, 20)]},
        {type: 'Polygon' as const, coordinates: [ring()]},
        {type: 'MultiPolygon' as const, coordinates: [[ring()], [ring()], [ring()]]},
        {type: 'Point' as const, coordinates: [1, 2]},
      ]
      for (const geometry of geometries) {
        const a = whole(geometry), b = plane(geometry)
        asked++
        expect(JSON.stringify(b)).toBe(JSON.stringify(a))
        expect(b === geometry).toBe(a === geometry)
        if (b === null) left++
        else if (b !== geometry) parted++
      }
      const collection = {type: 'FeatureCollection' as const, features: geometries.map(geometry => ({type: 'Feature' as const, properties: {}, geometry}))}
      expect(JSON.stringify(plane(collection))).toBe(JSON.stringify(whole(collection)))
    }
    // Enough of both answers to tell the two apart: geometries left out, and geometries given in part.
    expect([asked, left, parted]).toEqual([2000, 1110, 67])
    // A projection of a sphere is not its to judge.
    const far = lineOf([[170, -60], [171, -61], [172, -62]])
    expect(planeGeometry(mercator(0, 50, 6))(far)).toBe(far)
    expect(viewGeometry(mercator(0, 50, 6))(far)).toBe(null)
  })
})

describe('a clip rectangle on a map whose formula is known', () => {
  const equirectangular = (lon: number, lat: number, scale: number, width = 800, height = 500) =>
    geoEquirectangular().rotate([-lon, 0]).center([0, lat]).scale(scale).translate([width / 2, height / 2]).clipExtent([[0, 0], [width, height]])
  const points = (geometry: GeoJSON.LineString | GeoJSON.MultiLineString | null) => !geometry ? 0 : geometry.type === 'LineString' ? geometry.coordinates.length : geometry.coordinates.reduce((sum, line) => sum + line.length, 0)
  // A line round the world that wanders about the equator.
  const round = lineOf(Array.from({length: 12001}, (_, i) => [i / 12000 * 360 - 180, 20 * Math.sin(i / 12000 * 2 * Math.PI * 7)]))

  test('the three maps are known by what they do, and no other', () => {
    expect(sphereView(mercator(45, 10, 7))!.frame!.cylindrical).toBe(true)
    expect(sphereView(equirectangular(45, 10, 5000))!.frame!.cylindrical).toBe(true)
    expect(sphereView(globe(45, 10, 3000))!.frame!.cylindrical).toBe(false)
    // Turned on the sphere any way: the formula is that of the turned sphere.
    expect(sphereView(mercator(45, 10, 7).rotate([-45, 20, 30]))!.frame).not.toBeNull()
    expect(sphereView(globe(45, 10, 3000).rotate([10, 20, 30]))!.frame).not.toBeNull()
    // Turned on the canvas, mirrored, another map, no clip rectangle, a globe without its clip circle.
    expect(sphereView(mercator(45, 10, 7).angle(1e-3))!.frame).toBeNull()
    expect(sphereView(mercator(45, 10, 7).reflectX(true))!.frame).toBeNull()
    expect(sphereView(globe(45, 10, 3000).reflectY(true))!.frame).toBeNull()
    expect(sphereView(geoEqualEarth().rotate([-45, 0]).angle(1e-4).scale(3000).translate([400, 250]).clipExtent([[0, 0], [800, 500]]))!.frame).toBeNull()
    expect(withoutReading(() => sphereView(geoTransverseMercator().rotate([-45, 0]).scale(3000).translate([400, 250]).clipExtent([[0, 0], [800, 500]]))?.frame ?? null)).toBeNull()
    expect(sphereView(globe(45, 10, 3000).clipExtent(null))!.frame).toBeNull()
    expect(sphereView(globe(45, 10, 3000).clipAngle(null))?.frame ?? null).toBeNull()
    // The sides of the rectangle on the turned sphere: a globe of 3000 pixels a radian shows 400 of them either way.
    const frame = sphereView(globe(45, 10, 3000))!.frame
    expect(frame!.right).toBeCloseTo(400 / 3000, 6)
    expect(frame!.left).toBeCloseTo(-400 / 3000, 6)
    expect(frame!.top).toBeCloseTo(250 / 3000, 6)
    expect(frame!.bottom).toBeCloseTo(-250 / 3000, 6)
    // A Mercator map of 256 * 128 pixels round: 400 pixels are 4.39 degrees of longitude, and 250 pixels reach from 10 to 12.7 degrees north.
    const flat = sphereView(mercator(45, 10, 7))!.frame
    expect(flat!.right / RAD).toBeCloseTo(400 * 360 / (256 * 128), 3)
    expect(Math.atan(Math.sinh(flat!.top)) / RAD).toBeCloseTo(12.70, 1)
    expect(Math.atan(Math.sinh(flat!.bottom)) / RAD).toBeCloseTo(7.28, 1)
  })

  test('without resampling a line goes without its stretches beyond one side of the rectangle', () => {
    for (const [make, most] of [[() => mercator(10, 5, 4, 390, 700), 1242], [() => equirectangular(10, 5, 600, 390, 700), 1335], [() => globe(10, 5, 494, 390, 700), 1675], [() => globe(10, 5, 3000, 390, 700), 0]] as const) {
      for (const precision of [0, Math.SQRT1_2, 3, 20]) {
        const projection = make().precision(precision), left = viewGeometry(projection)(round)
        expect(same(drawn(projection, round), drawn(projection, left))).toBe(true)
        expect(points(left)).toBeLessThanOrEqual(most)
      }
    }
    // A long edge whose arc keeps clear of the view and whose straight line crosses it stays; the edge before it, which
    // the map puts west of the view from end to end, goes.
    const across = lineOf([[-50, 0], [30, -20], [-170, -60]])
    const south = geoMercator().rotate([-100, 0]).center([0, -40]).scale(3000).translate([400, 250]).clipExtent([[0, 0], [800, 500]]).precision(0)
    expect(drawn(south, across).length).toBe(6)
    expect(viewGeometry(south)(across)!.coordinates).toEqual([[30, -20], [-170, -60]])
    expect(same(drawn(south, across), drawn(south, viewGeometry(south)(across)))).toBe(true)
  })

  test('a globe whose edge crosses the canvas gives the stretches beyond the sides of the canvas too', () => {
    // A globe of 326 pixels a radian on a canvas of 390 by 700: no cap holds what the rectangle shows.
    const projection = globe(10, 5, 326, 390, 700), view = sphereView(projection)
    expect([view!.shown, view!.sides]).toEqual([null, null])
    const left = viewGeometry(projection)(round), far = points(viewGeometry(globe(10, 5, 326, 390, 700).clipExtent([[-2000, -2000], [2000, 2000]]))(round))
    expect(same(drawn(projection, round), drawn(projection, left))).toBe(true)
    // Half the line lies on the far side; of the near half the canvas shows the middle.
    expect(far).toBeGreaterThan(5900)
    expect(far).toBeLessThan(6200)
    expect(points(left)).toBeLessThan(2600)
    let seen = 0
    for (const point of round.coordinates) {const at = projection(point as [number, number]); if (at![0] >= 0 && at![0] <= 390 && at![1] >= 0 && at![1] <= 700 && Math.cos((point[0] - 10) * RAD) * Math.cos(point[1] * RAD) > 0) seen++}
    expect(points(left)).toBeGreaterThanOrEqual(seen)
  })

  test('what d3 does of its own under a clip circle on these maps stays its own', () => {
    // An edge that ends at a pole with another longitude, wholly outside a clip circle of 75 degrees: d3 draws a chord of the circle for it.
    const polar = geoEquirectangular().rotate([-137.34582572244108, 0]).center([0, 61.48995678615757]).scale(476.5650386361501).translate([751.8687253659591, 129]).clipExtent([[4, 4], [819, 254]]).clipAngle(75.51704179029912).precision(2)
    const pole = lineOf([[89.14327040633975, 73.49042097985874], [90.37934566836225, 90], [88.78491236400066, 90]])
    expect(drawn(polar, pole).length).toBe(9)
    expect(viewGeometry(polar)(pole)).toBe(pole)
    // Under a clip circle wider than a quarter turn d3 no longer cuts a Mercator map at its edge: an edge across the cut is a line right across the map.
    const wide = mercator(45, 10, 7).clipAngle(170)
    const cut = lineOf([[-134.9, 10], [-135.1, 10]])
    expect(drawn(wide, cut).length).toBeGreaterThan(0)
    expect(viewGeometry(wide)(cut)).toBe(cut)
    expect(viewGeometry(mercator(45, 10, 7))(cut)).toBeNull()
  })

  test('d3 draws the same of what is left, on every such map', () => {
    let s = 9
    const random = () => {s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296}
    const wrap = (lon: number) => ((lon + 180) % 360 + 360) % 360 - 180, bound = (lat: number) => Math.max(-90, Math.min(90, lat))
    const line = (near: number[]) => {
      const count = 2 + Math.floor(random() * (random() < 0.2 ? 400 : 80)), step = 10 ** (random() * 3.5 - 2.5), out = []
      let lon = random() < 0.6 ? near[0] + (random() - 0.5) * 60 * random() : random() * 360 - 180, lat = random() < 0.6 ? near[1] + (random() - 0.5) * 40 * random() : random() * 180 - 90
      if (random() < 0.08) lat = (random() < 0.5 ? -1 : 1) * (90 - random() * 0.01)
      for (let i = 0; i < count; i++) {
        out.push([wrap(lon), bound(lat)])
        const jump = random() < 0.01 ? 60 : 1
        lon += (random() - 0.5) * step * jump * 2; lat += (random() - 0.5) * step * jump * 2
        if (random() < 0.002) lat = random() < 0.5 ? 90 : -90
      }
      return out
    }
    const ring = (near: number[]) => {
      const lon = random() < 0.7 ? near[0] + (random() - 0.5) * 80 * random() : random() * 360 - 180, lat = random() < 0.7 ? near[1] + (random() - 0.5) * 50 * random() : random() * 170 - 85
      const r = 10 ** (random() * 2.7 - 1.5), count = 4 + Math.floor(random() * 90), out = [], turn = random() < 0.9 ? -1 : 1
      for (let i = 0; i < count; i++) {
        const a = turn * i / count * 2 * Math.PI, reach = r * (0.6 + 0.4 * random())
        out.push([wrap(lon + reach * Math.cos(a) / Math.max(0.2, Math.cos(lat * RAD))), bound(lat + reach * Math.sin(a))])
      }
      out.push(out[0])
      return out
    }
    let lines = 0, gone = 0, parted = 0, polygons = 0, left = 0, wrong = 0, given = 0, all = 0
    for (let v = 0; v < 900; v++) {
      const kind = v % 3, w = 200 + Math.floor(random() * 1200), h = 200 + Math.floor(random() * 900)
      const lon = random() * 360 - 180, lat = kind === 1 ? random() * 180 - 90 : random() * 170 - 85
      const precision = [0, 0, Math.SQRT1_2, 2, 4, 20, 0.1][Math.floor(random() * 7)]
      const projection = kind === 0 ? geoMercator().rotate([-lon, random() < 0.2 ? random() * 60 - 30 : 0, random() < 0.1 ? random() * 40 : 0]).center([0, random() < 0.5 ? lat : 0]).scale(40 * 2 ** (random() * 14))
        : kind === 1 ? geoOrthographic().rotate([-lon, -lat, random() < 0.2 ? random() * 360 : 0]).scale(Math.min(w, h) * 2 ** (random() * 10 - 2))
          : geoEquirectangular().rotate([-lon, random() < 0.2 ? random() * 60 - 30 : 0]).center([0, random() < 0.5 ? lat * 0.9 : 0]).scale(40 * 2 ** (random() * 14))
      projection.translate([w / 2 + (random() < 0.3 ? (random() - 0.5) * w : 0), h / 2 + (random() < 0.3 ? (random() - 0.5) * h : 0)])
      const inset = random() < 0.3 ? Math.floor(random() * 60) : 0
      projection.clipExtent([[inset, inset], [w - inset, h - inset]]).precision(precision)
      if (random() < (kind === 1 ? 0.15 : 0.08)) projection.clipAngle(30 + random() * 130)
      const inView = viewGeometry(projection), centre = projection.invert!([w / 2, h / 2])
      const near = centre && Number.isFinite(centre[0]) && Number.isFinite(centre[1]) ? centre : [lon, lat]
      for (let k = 0; k < 12; k++) {
        const several = random() < 0.3, polygon = k % 3 === 2
        const geometry = polygon ? several ? {type: 'MultiPolygon' as const, coordinates: [[ring(near)], [ring(near)], [ring(near)]]} : {type: 'Polygon' as const, coordinates: [ring(near)]}
          : several ? {type: 'MultiLineString' as const, coordinates: [line(near), line(near), line(near)]} : lineOf(line(near))
        let whole
        // d3 itself fails on a few lines under a wide clip circle.
        try {whole = drawn(projection, geometry)} catch {continue}
        const viewed = inView(geometry)
        if (!same(whole, drawn(projection, viewed))) wrong++
        if (polygon) {polygons++; if (viewed === null) left++}
        else {lines++; all += points(geometry as GeoJSON.LineString | GeoJSON.MultiLineString); given += points(viewed as GeoJSON.LineString | GeoJSON.MultiLineString | null); if (viewed === null) gone++; else if (viewed !== geometry) parted++}
      }
    }
    expect(wrong).toBe(0)
    expect([lines, polygons]).toEqual([7199, 3600])
    // Half the lines go altogether and a quarter in part, with two thirds of the points; half the polygons go.
    expect(gone).toBeGreaterThan(3300)
    expect(parted).toBeGreaterThan(2000)
    expect(given / all).toBeLessThan(0.34)
    expect(left).toBeGreaterThan(1700)
  })
})
