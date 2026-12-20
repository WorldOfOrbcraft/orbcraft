import {describe, expect, test} from 'bun:test'
import {Ellipsoid, WGS84, geodesicPolygonPerimeter, geodesicRingMeasure, geodesicRingPerimeter, rhumbBearing, rhumbDestination, rhumbDistance} from '../../src/geodesy/index.ts'
import {auxiliary, conformalTan, geodeticTan, isometricInverse, isometricLatitude, meridianArc, meridianLatitude} from '../../src/geodesy/auxiliary.ts'
import {EllipsoidRhumb} from '../../src/geodesy/ellipsoidRhumb.ts'
import {TransverseMercator, fromUtm, toUtm, utmZone} from '../../src/geodesy/transverseMercator.ts'
import {geocentricToGeodetic, geodeticToGeocentric, helmert, helmertInverse, transformDatum, type HelmertParameters} from '../../src/geodesy/datum.ts'
import type {LonLat} from '../../src/core/types.ts'

// Published values: GeographicLib's documentation (C. F. F. Karney), IOGP Guidance Note 7-2 (EPSG), Snyder's
// "Map Projections: A Working Manual" (USGS PP 1395, 1987). Each is cited where it is used.
const wgs = new Ellipsoid(WGS84.a, WGS84.f)
const dms = (d: number, m: number, s: number) => Math.sign(d || 1) * (Math.abs(d) + m / 60 + s / 3600)

describe('auxiliary latitudes', () => {
  const aux = auxiliary(WGS84)
  test('the meridian arc is the length of Karney\'s geodesic along the meridian, to 1e-6 m', () => {
    let worst = 0
    for (let lat = -90; lat <= 90; lat += 2.5) {
      const geodesic = wgs.inverse([0, 0], [0, lat]).distance * Math.sign(lat)
      worst = Math.max(worst, Math.abs(meridianArc(aux, lat * Math.PI / 180) - geodesic))
    }
    expect(worst).toBeLessThan(1e-6)
    // The quarter meridian of WGS 84: 10001965.729 m (Karney, GeographicLib's Geodesic, Q = 10001965.7293 m).
    expect(Math.abs(meridianArc(aux, Math.PI / 2) - 10001965.7293)).toBeLessThan(1e-3)
  })
  test('inverses return their latitude', () => {
    let worst = 0
    for (let lat = -89.5; lat <= 89.5; lat += 0.5) {
      const phi = lat * Math.PI / 180
      worst = Math.max(worst,
        Math.abs(meridianLatitude(aux, meridianArc(aux, phi)) - phi),
        Math.abs(isometricInverse(aux, isometricLatitude(aux, phi)) - phi),
        Math.abs(Math.atan(geodeticTan(aux, conformalTan(aux, Math.tan(phi)))) - phi))
    }
    expect(worst).toBeLessThan(1e-14)
  })
})

describe('geodesic polygons', () => {
  // GeographicLib's Python documentation, "Examples": the polygon of Antarctica, (lat, lon) pairs.
  // (latitude, longitude) pairs there, [longitude, latitude] here.
  const antarctica: LonLat[] = [[-58, -63.1], [-74, -72.9], [-102, -71.9], [-102, -74.9], [-131, -74.3], [-163, -77.5], [163, -77.4], [172, -71.7], [140, -65.9], [113, -65.7], [88, -66.6], [59, -66.9], [25, -69.8], [-4, -70.0], [-14, -71.0], [-33, -77.3], [-46, -77.9], [-61, -74.7]]
  test('Antarctica: perimeter 16831067.893 m and area 13662703680020.1 m² as GeographicLib gives them', () => {
    const measure = geodesicRingMeasure(wgs, antarctica)
    expect(measure.vertices).toBe(18)
    expect(Math.abs(measure.perimeter - 16831067.893)).toBeLessThan(1e-3)
    expect(Math.abs(measure.area - 13662703680020.1)).toBeLessThan(1)
    expect(Math.abs(measure.signedArea)).toBe(measure.area)
    // The ring and its reverse: the same perimeter, the sign turned, and the right-hand areas adding to the whole.
    const reversed = geodesicRingMeasure(wgs, [...antarctica].reverse())
    expect(reversed.perimeter).toBeCloseTo(measure.perimeter, 6)
    expect(reversed.signedArea).toBeCloseTo(-measure.signedArea, 0)
    expect((reversed.rightArea + measure.rightArea) / measure.total).toBeCloseTo(1, 12)
    // A closing vertex changes nothing, and the input is left as it was.
    const closed = [...antarctica, antarctica[0]], copy = JSON.stringify(closed)
    expect(geodesicRingMeasure(wgs, closed).perimeter).toBe(measure.perimeter)
    expect(JSON.stringify(closed)).toBe(copy)
  })
  test('perimeter of a polygon with a hole is the sum of its rings', () => {
    const outer: LonLat[] = [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]], inner: LonLat[] = [[2, 2], [8, 2], [8, 8], [2, 8], [2, 2]]
    const total = geodesicPolygonPerimeter(wgs, {type: 'Polygon', coordinates: [outer, inner]})
    expect(total).toBeCloseTo(geodesicRingPerimeter(wgs, outer) + geodesicRingPerimeter(wgs, inner), 6)
    expect(geodesicPolygonPerimeter(wgs, {type: 'Feature', properties: null, geometry: {type: 'MultiPolygon', coordinates: [[outer, inner], [outer]]}}))
      .toBeCloseTo(total + geodesicRingPerimeter(wgs, outer), 6)
  })
})

describe('rhumb lines on the ellipsoid', () => {
  const rhumb = new EllipsoidRhumb(WGS84)
  // RhumbSolve(1) of GeographicLib, its example: JFK to Singapore Changi.
  const jfk: LonLat = [-dms(73, 46, 44), dms(40, 38, 23)], sin: LonLat = [dms(103, 59, 22), dms(1, 21, 33)]
  test('JFK to SIN: 103°34′58.2″ and 18523563 m as RhumbSolve gives them', () => {
    const {distance, bearing} = rhumb.inverse(jfk, sin)
    expect(Math.abs(distance - 18523563)).toBeLessThan(0.5)
    expect(Math.abs(bearing - dms(103, 34, 58.2))).toBeLessThan(0.05 / 3600)
    const there = rhumb.direct(jfk, bearing, distance)
    expect(Math.abs(there[0] - sin[0]) + Math.abs(there[1] - sin[1])).toBeLessThan(1e-9)
    // The man page's second example: 20000 km along 103°34′58.2″ from JFK reaches 01:46:36.0S 116:52:59.7E.
    const far = rhumb.direct(jfk, dms(103, 34, 58.2), 2e7)
    expect(Math.abs(far[0] - dms(116, 52, 59.7))).toBeLessThan(0.05 / 3600)
    expect(Math.abs(far[1] + dms(1, 46, 36))).toBeLessThan(0.05 / 3600)
  })
  test('the sphere (f = 0) gives the sphere\'s functions', () => {
    const radius = 6371008.8, sphere = new EllipsoidRhumb({a: radius, f: 0})
    const pairs: [LonLat, LonLat][] = [[[0, 0], [10, 10]], [[-170, 40], [170, 45]], [[20, -60], [-30, 70]], [[5, 30], [90, 30]], [[0, 10], [0, -20]]]
    for (const [a, b] of pairs) {
      expect(sphere.distance(a, b) / rhumbDistance(a, b, radius)).toBeCloseTo(1, 11)
      expect(sphere.bearing(a, b)).toBeCloseTo(rhumbBearing(a, b), 9)
      const there = sphere.direct(a, 37, 3e6), ref = rhumbDestination(a, 37, 3e6, radius)
      expect(there[0]).toBeCloseTo(ref[0], 9); expect(there[1]).toBeCloseTo(ref[1], 9)
    }
  })
  test('round trips, short lines, parallels and poles', () => {
    let worst = 0
    for (const bearing of [0, 1e-9, 30, 89.999999, 90, 135, 180, 270, 359]) for (const distance of [1, 1e3, 1e6, 5e6]) for (const lat of [-60, 0, 0.001, 45]) {
      const start: LonLat = [10, lat], end = rhumb.direct(start, bearing, distance)
      if (Math.abs(end[1]) === 90) continue
      const back = rhumb.inverse(start, end)
      worst = Math.max(worst, Math.abs(back.distance - distance))
    }
    // Nanometres at any length: the round-off of positions in degrees, not of the series.
    expect(worst).toBeLessThan(1e-8)
    // Along the equator the rhumb line is the equator: a·Δλ.
    expect(rhumb.distance([0, 0], [90, 0])).toBeCloseTo(WGS84.a * Math.PI / 2, 6)
    // To a pole: the meridian arc, bearing 0; a line that would pass the pole stops at it.
    expect(rhumb.inverse([30, 0], [30, 90])).toEqual({distance: rhumb.quarterMeridian, bearing: 0})
    expect(rhumb.direct([30, 80], 0, 5e6)).toEqual([30, 90])
    // The line itself: endpoints as given, the points between on the same bearing.
    const line = rhumb.line(jfk, sin, 10)
    expect(line.coordinates.length).toBe(11)
    expect(line.coordinates[0]).toEqual(jfk); expect(line.coordinates[10]).toEqual(sin)
    for (let i = 1; i < 10; i++) expect(rhumb.bearing(jfk, line.coordinates[i] as LonLat)).toBeCloseTo(rhumb.bearing(jfk, sin), 8)
  })
})

describe('transverse Mercator (Krüger, Karney 2011)', () => {
  test('Snyder\'s example (Clarke 1866, pp. 269-270): x = 127106.5 m, y = 4484124.4 m, k = 0.9997989', () => {
    const tm = new TransverseMercator({a: 6378206.4, f: 1 / 294.978698214}, {centralMeridian: -75, scale: 0.9996})
    const point = tm.forward([-73.5, 40.5])
    expect(Math.abs(point.easting - 127106.5)).toBeLessThan(0.1)
    expect(Math.abs(point.northing - 4484124.4)).toBeLessThan(0.1)
    expect(Math.abs(point.scale - 0.9997989)).toBeLessThan(1e-7)
  })
  test('on the central meridian the northing is k₀ times the meridian arc and the convergence is 0', () => {
    const tm = new TransverseMercator(WGS84, {centralMeridian: 9, scale: 0.9996}), aux = auxiliary(WGS84)
    for (const lat of [-80, -33, 0, 12.5, 60, 89]) {
      const point = tm.forward([9, lat])
      expect(point.easting).toBeCloseTo(0, 9)
      expect(Math.abs(point.northing - 0.9996 * meridianArc(aux, lat * Math.PI / 180))).toBeLessThan(1e-6)
      expect(point.convergence).toBeCloseTo(0, 12)
      expect(point.scale).toBeCloseTo(0.9996, 12)
    }
  })
  test('round trips to 1e-8 m within 3900 km of the central meridian; scale and convergence match differences', () => {
    const tm = new TransverseMercator(WGS84, {centralMeridian: 0}), aux = auxiliary(WGS84)
    let worst = 0, worstScale = 0, worstGamma = 0
    for (let lat = -84; lat <= 84; lat += 6) for (let lon = -35; lon <= 35; lon += 5) {
      const point = tm.forward([lon, lat])
      if (Math.abs(point.easting) > 3.9e6) continue
      const back = tm.inverse(point.easting, point.northing), again = tm.forward(back.position)
      worst = Math.max(worst, Math.hypot(again.easting - point.easting, again.northing - point.northing))
      // Scale: the ratio of a map step to the ground step east (N cos φ dλ), by a central difference.
      const d = 1e-5, east = tm.forward([lon + d, lat]), west = tm.forward([lon - d, lat])
      const phi = lat * Math.PI / 180, ground = 2 * d * Math.PI / 180 * WGS84.a * Math.cos(phi) / Math.sqrt(1 - aux.e2 * Math.sin(phi) ** 2)
      worstScale = Math.max(worstScale, Math.abs(Math.hypot(east.easting - west.easting, east.northing - west.northing) / ground / point.scale - 1))
      // Convergence: grid north to true north; the image of a parallel turns from grid east by the same angle.
      const turn = Math.atan2(east.northing - west.northing, east.easting - west.easting) * 180 / Math.PI
      worstGamma = Math.max(worstGamma, Math.abs(turn - point.convergence))
    }
    expect(worst).toBeLessThan(1e-8)
    expect(worstScale).toBeLessThan(1e-8)
    // The difference loses digits at 84°, where a step of 2·10⁻⁵ ° along the parallel is 0.23 m against a northing of 10⁷ m.
    expect(worstGamma).toBeLessThan(2e-6)
  })
  test('UTM zones, their exceptions, and coordinates that come back', () => {
    expect(utmZone([2.29, 48.86])).toEqual({zone: 31, hemisphere: 'N'})
    expect(utmZone([5.32, 60.39])).toEqual({zone: 32, hemisphere: 'N'}) // Bergen, the Norway exception
    expect(utmZone([15.6, 78.2])).toEqual({zone: 33, hemisphere: 'N'}) // Svalbard
    expect(utmZone([151.21, -33.87])).toEqual({zone: 56, hemisphere: 'S'})
    expect(utmZone([180, 0]).zone).toBe(1)
    expect(() => utmZone([0, 85])).toThrow(RangeError)
    const sydney = toUtm(WGS84, [151.21, -33.87])
    expect(sydney.zone).toBe(56)
    expect(sydney.northing).toBeGreaterThan(6e6); expect(sydney.northing).toBeLessThan(1e7)
    const back = fromUtm(WGS84, sydney).position
    expect(back[0]).toBeCloseTo(151.21, 11); expect(back[1]).toBeCloseTo(-33.87, 11)
    // On a central meridian and the equator: easting 500000 m, northing 0.
    const origin = toUtm(WGS84, [3, 0])
    expect(origin.easting).toBeCloseTo(500000, 9); expect(origin.northing).toBeCloseTo(0, 9)
  })
})

describe('datum transformations (IOGP Guidance Note 7-2)', () => {
  test('geographic to geocentric, EPSG 9602 example: 53°48′33.82″N 2°07′46.38″E 73 m on WGS 84', () => {
    const xyz = geodeticToGeocentric(WGS84, [dms(2, 7, 46.38), dms(53, 48, 33.82), 73])
    expect(Math.abs(xyz[0] - 3771793.968)).toBeLessThan(1e-3)
    expect(Math.abs(xyz[1] - 140253.342)).toBeLessThan(1e-3)
    expect(Math.abs(xyz[2] - 5124304.349)).toBeLessThan(1e-3)
    const back = geocentricToGeodetic(WGS84, xyz)
    expect(Math.abs(back[0] - dms(2, 7, 46.38))).toBeLessThan(1e-12)
    expect(Math.abs(back[1] - dms(53, 48, 33.82))).toBeLessThan(1e-12)
    expect(Math.abs(back[2] - 73)).toBeLessThan(1e-8)
  })
  test('geocentric round trips from the centre of the Earth to geostationary orbit', () => {
    let worst = 0
    for (let lat = -90; lat <= 90; lat += 7.5) for (const h of [-6e6, -1e4, 0, 1e3, 3.6e7]) for (const lon of [-180, -45, 0, 100]) {
      const back = geocentricToGeodetic(WGS84, geodeticToGeocentric(WGS84, [lon, lat, h]))
      const again = geodeticToGeocentric(WGS84, back), ref = geodeticToGeocentric(WGS84, [lon, lat, h])
      worst = Math.max(worst, Math.hypot(again[0] - ref[0], again[1] - ref[1], again[2] - ref[2]))
    }
    expect(worst).toBeLessThan(1e-6)
    // The sphere: the height is the distance from the centre less the radius.
    expect(geocentricToGeodetic({a: 1000, f: 0}, [0, 0, 1500])).toEqual([0, 90, 500])
  })
  // EPSG 9606 / 9607 example: WGS 72 to WGS 84, tz = +4.5 m, rz = +0.554″ (position vector) or −0.554″ (coordinate
  // frame), ds = +0.219 ppm.
  const source: [number, number, number] = [3657660.66, 255768.55, 5201382.11], target = [3657660.78, 255778.43, 5201387.75]
  const positionVector: HelmertParameters = {tx: 0, ty: 0, tz: 4.5, rx: 0, ry: 0, rz: 0.554, ds: 0.219, convention: 'position-vector'}
  const coordinateFrame: HelmertParameters = {...positionVector, rz: -0.554, convention: 'coordinate-frame'}
  test('Helmert 7-parameter, both conventions, and the exact inverse', () => {
    for (const parameters of [positionVector, coordinateFrame]) for (const exact of [false, true]) {
      const moved = helmert(parameters, source, {exact})
      for (let i = 0; i < 3; i++) expect(Math.abs(moved[i] - target[i])).toBeLessThan(0.006)
      const back = helmertInverse(parameters, moved, {exact})
      for (let i = 0; i < 3; i++) expect(Math.abs(back[i] - source[i])).toBeLessThan(1e-8)
    }
    // The orthogonal rotation and the small-angle matrix agree to millimetres for arc-seconds.
    const a = helmert(positionVector, source), b = helmert(positionVector, source, {exact: true})
    expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(1e-3)
    expect(() => helmert({...positionVector, tx: NaN}, source)).toThrow(RangeError)
  })
  test('transformDatum runs geodetic → geocentric → Helmert → geodetic and back', () => {
    const wgs72 = {a: 6378135, f: 1 / 298.26}, position: [number, number, number] = [4, 55, 120]
    const moved = transformDatum(wgs72, WGS84, positionVector, position)
    const xyz = helmert(positionVector, geodeticToGeocentric(wgs72, position)), expected = geocentricToGeodetic(WGS84, xyz)
    expect(moved).toEqual(expected)
    const back = transformDatum(wgs72, WGS84, positionVector, moved, {inverse: true})
    expect(Math.abs(back[0] - 4) + Math.abs(back[1] - 55)).toBeLessThan(1e-12)
    expect(Math.abs(back[2] - 120)).toBeLessThan(1e-6)
  })
})
