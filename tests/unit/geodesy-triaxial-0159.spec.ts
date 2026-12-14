import {describe, expect, test} from 'bun:test'
import {readFileSync} from 'node:fs'
import {geoEquirectangular, geoOrthographic} from 'd3-geo'
import {triaxialDistortion, triaxialEllipsoid} from '../../src/guides/index.ts'
import {Ellipsoid, geodesicPolygonArea, rhumbBearing, rhumbDestination, rhumbDistance, sphereArea, sphereDistance, sphereLength} from '../../src/geodesy/index.ts'
import {
  triaxialGeodesicCircle, triaxialGeodesicCut, triaxialGeodesicDirect, triaxialGeodesicInverse, triaxialGeodesicLine, triaxialLength,
  triaxialPolygonArea, triaxialRhumbDestination, triaxialRhumbInverse, triaxialSurfaceArea,
} from '../../src/geodesy/triaxialEntry.ts'

// 0.15.9 (#44, #39, #45): lengths, areas, rhumb lines and circles on a triaxial ellipsoid, and their entry.
const rad = Math.PI / 180
function random(seed: number) {return () => {seed = seed * 1664525 + 1013904223 >>> 0; return seed / 2 ** 32}}
const polygon = (ring: number[][]) => ({type: 'Polygon' as const, coordinates: [[...ring, ring[0]]]})
/** A small random polygon round a centre, clockwise as seen from outside (d3's orientation): n vertices, radius in degrees. */
function randomRing(rand: () => number, n: number, size: number) {
  const c = [rand() * 360 - 180, rand() * 140 - 70], ring = []
  for (let i = 0; i < n; i++) {
    const t = 2 * Math.PI * i / n, r = size * (0.5 + rand() / 2)
    // Clockwise: north, east, south, west.
    ring.push([c[0] + r * Math.sin(t) / Math.cos(c[1] * rad), Math.max(-85, Math.min(85, c[1] + r * Math.cos(t)))])
  }
  return ring
}
// Carlson's symmetric integrals, for Legendre's closed form of the surface of an ellipsoid.
function RF(x: number, y: number, z: number) {for (let i = 0; i < 60; i++) {const l = Math.sqrt(x * y) + Math.sqrt(y * z) + Math.sqrt(z * x); x = (x + l) / 4; y = (y + l) / 4; z = (z + l) / 4} return 1 / Math.sqrt(x)}
function RD(x: number, y: number, z: number) {
  let s = 0, f = 1
  for (let i = 0; i < 60; i++) {const l = Math.sqrt(x * y) + Math.sqrt(y * z) + Math.sqrt(z * x); s += f / (Math.sqrt(z) * (z + l)); f /= 4; x = (x + l) / 4; y = (y + l) / 4; z = (z + l) / 4}
  return 3 * s + f * x ** -1.5
}
/** Legendre: S = 2πc² + 2πab/sin φ (E(φ, k) sin² φ + F(φ, k) cos² φ), cos φ = c/a, k² = a²(b² − c²)/(b²(a² − c²)), a ≥ b ≥ c. */
function legendre(a: number, b: number, c: number) {
  const phi = Math.acos(c / a), k2 = a * a * (b * b - c * c) / (b * b * (a * a - c * c)), s = Math.sin(phi), co = Math.cos(phi)
  const F = s * RF(co * co, 1 - k2 * s * s, 1), E = F - k2 * s ** 3 / 3 * RD(co * co, 1 - k2 * s * s, 1)
  return 2 * Math.PI * c * c + 2 * Math.PI * a * b / s * (E * s * s + F * co * co)
}
// Cayley's ellipsoid of Karney's test set, and Jacobi's ellipsoidal coordinates as it defines them.
const A = Math.SQRT2, B = 1, C = Math.SQRT1_2
function ellipsoidal(beta: number, omega: number) {
  const b = beta * rad, o = omega * rad, e = Math.sqrt(A * A - C * C)
  return [A * Math.cos(o) * Math.sqrt(A * A - B * B * Math.sin(b) ** 2 - C * C * Math.cos(b) ** 2) / e, B * Math.cos(b) * Math.sin(o),
    C * Math.sin(b) * Math.sqrt(A * A * Math.sin(o) ** 2 + B * B * Math.cos(o) ** 2 - C * C) / e]
}
const KARNEY = readFileSync(new URL('../fixtures/geodesy/geod3test-sample.dat', import.meta.url), 'utf8')
  .split('\n').filter(line => line.trim() && !line.startsWith('#')).map(line => line.trim().split(/\s+/).map(Number))
const BODIES: [string, {a: number; b: number; c: number}][] = [
  ['3:2:1', {a: 3, b: 2, c: 1}],
  ['Cayley', {a: A, b: B, c: C}],
  // pck00011 BODY601_RADII and BODY705_RADII, in metres.
  ['Mimas', {a: 207.8e3, b: 196.7e3, c: 190.6e3}],
  ['Miranda', {a: 240.4e3, b: 234.2e3, c: 232.9e3}],
]
const WGS = new Ellipsoid(6378137, 1 / 298.257223563)

describe('areas of geodesic polygons', () => {
  test('a sphere, both kinds of latitude: d3\'s spherical area to 1e-9 relative (60 polygons, some across the antimeridian)', () => {
    const rand = random(5)
    for (const latitude of ['planetocentric', 'planetographic'] as const) {
      const body = triaxialEllipsoid({a: 1, b: 1, c: 1, latitude})
      let worst = 0
      for (let i = 0; i < 30; i++) {
        const p = polygon(randomRing(rand, 3 + i % 5, 2 + 40 * rand())), t = triaxialPolygonArea(body, p)
        worst = Math.max(worst, Math.abs(t!.value / sphereArea(p, 1) - 1))
        expect(t!.shortest).toBe(true)
      }
      // Measured 1.2e-14.
      expect(worst).toBeLessThan(1e-9)
    }
  }, 60000)

  test('ellipsoids of revolution in planetographic (geodetic) latitude: Karney\'s geodesicPolygonArea to 1e-9 relative', () => {
    const rand = random(9)
    let worst = 0
    for (const [a, f] of [[6378137, 1 / 298.257223563], [200e3, 1 / 50]]) {
      const ellipsoid = new Ellipsoid(a, f), body = triaxialEllipsoid({a, b: a, c: a * (1 - f), latitude: 'planetographic'})
      for (let i = 0; i < 20; i++) {
        const p = polygon(randomRing(rand, 3 + i % 4, 1 + 50 * rand()))
        worst = Math.max(worst, Math.abs(triaxialPolygonArea(body, p)!.value / geodesicPolygonArea(ellipsoid, p) - 1))
      }
      // A hole, a ring round the pole, a MultiPolygon, and the complement of a ring (anticlockwise).
      const hole = {type: 'Polygon' as const, coordinates: [[[0, 0], [0, 30], [30, 30], [30, 0], [0, 0]], [[10, 10], [20, 10], [20, 20], [10, 20], [10, 10]]]}
      const cap = polygon([[0, 70], [120, 70], [-120, 70]]), rest = polygon([[0, 70], [-120, 70], [120, 70]])
      const multi = {type: 'MultiPolygon' as const, coordinates: [hole.coordinates, cap.coordinates]}
      for (const p of [hole, cap, rest, multi]) worst = Math.max(worst, Math.abs(triaxialPolygonArea(body, p)!.value / geodesicPolygonArea(ellipsoid, p) - 1))
      expect(Math.abs(triaxialSurfaceArea(body) / (4 * Math.PI * ellipsoid.c2) - 1)).toBeLessThan(1e-14)
    }
    // Measured 3e-14.
    expect(worst).toBeLessThan(1e-9)
  }, 60000)

  test.each(BODIES)('%s: the whole surface is Legendre\'s; the principal sections halve it; areas add; a ring and its reverse make the whole', (_, radii) => {
    for (const latitude of ['planetocentric', 'planetographic'] as const) {
      const body = triaxialEllipsoid({...radii, latitude}), total = triaxialSurfaceArea(body)
      expect(Math.abs(total / legendre(radii.a, radii.b, radii.c) - 1)).toBeLessThan(1e-13)
      // Each principal section is a geodesic; with vertices close enough, every edge is an arc of it. Each is measured
      // in a different gauge (the ring passes through the poles of the other two axes).
      const equator = Array.from({length: 12}, (_, i) => [-30 * i, 0])
      const xz = [[0, 0], [0, 60], [180, 60], [180, 0], [180, -60], [0, -60]], yz = [[90, 0], [90, 60], [-90, 60], [-90, 0], [-90, -60], [90, -60]]
      for (const ring of [equator, xz, yz]) {
        const half = triaxialPolygonArea(body, polygon(ring))
        expect(half!.shortest).toBe(true)
        expect(Math.abs(half!.value / (total / 2) - 1)).toBeLessThan(1e-11)
      }
      const [p, q, r, s] = [[10, 10], [60, 15], [70, 50], [20, 45]]
      const whole = triaxialPolygonArea(body, polygon([p, s, r, q]))!.value
      const parts = triaxialPolygonArea(body, polygon([p, s, r]))!.value + triaxialPolygonArea(body, polygon([p, r, q]))!.value
      expect(Math.abs(parts / whole - 1)).toBeLessThan(1e-11)
      expect(Math.abs((triaxialPolygonArea(body, polygon([p, q, r, s]))!.value + whole) / total - 1)).toBeLessThan(1e-12)
    }
  }, 60000)

  test('rings near the poles of an axis: another gauge, and near the poles of all three, adaptive steps and the gaps at the vertices', () => {
    const body = triaxialEllipsoid({a: 3, b: 2, c: 1, latitude: 'planetocentric'}), total = triaxialSurfaceArea(body)
    // A small ring round the north pole (westward: clockwise as seen from outside) and its two halves along the xz plane.
    const cap = triaxialPolygonArea(body, polygon([[0, 80], [-90, 80], [180, 80], [90, 80]]))!.value
    const east = triaxialPolygonArea(body, polygon([[0, 80], [0, 89.999], [180, 89.999], [180, 80], [90, 80]]))!.value
    const west = triaxialPolygonArea(body, polygon([[180, 80], [180, 89.999], [0, 89.999], [0, 80], [-90, 80]]))!.value
    expect(cap / total).toBeLessThan(0.01)
    expect(Math.abs((east + west) / cap - 1)).toBeLessThan(1e-11)
    // A triangle with a vertex d degrees from each of +x, +y and +z, on a sphere: d3's area. Measured 3e-13 at 1e-5°.
    const sphere = triaxialEllipsoid({a: 1, b: 1, c: 1, latitude: 'planetocentric'})
    for (const d of [1, 0.01, 1e-3, 1e-5]) {
      const p = polygon([[d, d], [45, 90 - d], [90 - d, d]])
      expect(Math.abs(triaxialPolygonArea(sphere, p)!.value / sphereArea(p, 1) - 1)).toBeLessThan(1e-11)
    }
  }, 60000)
})

describe('lengths', () => {
  test('Karney\'s test set: the length of 40 of his geodesics as one MultiLineString is the sum of his s12', () => {
    const body = triaxialEllipsoid({a: A, b: B, c: C, latitude: 'planetocentric'}), lines = KARNEY.slice(0, 40)
    const object = {type: 'MultiLineString' as const, coordinates: lines.map(([b1, o1, , b2, o2]) => [body.position((ellipsoidal(b1, o1) as [number, number, number])), body.position((ellipsoidal(b2, o2) as [number, number, number]))])}
    const sum = lines.reduce((s, line) => s + line[6], 0), t = triaxialLength(body, object)
    expect(Math.abs(t!.value - sum)).toBeLessThan(40 * 1e-11)
  }, 60000)

  test('a sphere and WGS84: sphereLength and the sums of Karney\'s inverse', () => {
    const rand = random(17), R = 6371000, sphere = triaxialEllipsoid({a: R, b: R, c: R, latitude: 'planetocentric'})
    const wgs = triaxialEllipsoid({a: WGS.a, b: WGS.a, c: WGS.b, latitude: 'planetographic'})
    for (let i = 0; i < 10; i++) {
      const line = Array.from({length: 4}, () => [rand() * 360 - 180, rand() * 160 - 80]), object = {type: 'Feature' as const, properties: {}, geometry: {type: 'LineString' as const, coordinates: line}}
      expect(Math.abs(triaxialLength(sphere, object)!.value - sphereLength(object, R))).toBeLessThan(1e-5)
      const karney = line.slice(1).reduce((s, q, j) => s + WGS.inverse(line[j] as [number, number], (q as [number, number])).distance, 0)
      expect(Math.abs(triaxialLength(wgs, object)!.value - karney)).toBeLessThan(1e-4)
    }
    // Polygons count their rings; points nothing.
    const square = polygon([[0, 0], [0, 10], [10, 10], [10, 0]])
    expect(Math.abs(triaxialLength(sphere, {type: 'GeometryCollection', geometries: [square, {type: 'Point', coordinates: [5, 5]}]})!.value - sphereLength(square, R))).toBeLessThan(1e-5)
  }, 60000)

  test('sphereLength counts the closing edge of every ring (d3\'s geoLength leaves it out): a polygon measures as its closed line', () => {
    const R = 1000, outer = [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]], inner = [[2, 2], [4, 2], [4, 4], [2, 4], [2, 2]]
    const line = (ring: GeoJSON.Position[]) => sphereLength({type: 'LineString', coordinates: ring}, R)
    expect(sphereLength({type: 'Polygon', coordinates: [outer]}, R)).toBeCloseTo(line(outer), 9)
    expect(sphereLength({type: 'MultiPolygon', coordinates: [[outer, inner], [inner]]}, R)).toBeCloseTo(line(outer) + 2 * line(inner), 9)
    expect(sphereLength({type: 'FeatureCollection', features: [{type: 'Feature', properties: {}, geometry: {type: 'Polygon', coordinates: [outer]}}]}, R)).toBeCloseTo(line(outer), 9)
  })

  test('triaxialGeodesicLine: positions equally spaced along the inverse geodesic, from a to b', () => {
    const body = triaxialEllipsoid({a: 3, b: 2, c: 1, latitude: 'planetographic'}), a = [10, 20], b = [120, -30]
    const {line, distance, shortest} = triaxialGeodesicLine(body, a as [number, number], (b as [number, number]), {steps: 8})!, inverse = triaxialGeodesicInverse(body, a as [number, number], (b as [number, number]))
    expect(line.coordinates.length).toBe(9)
    expect(line.coordinates[0]).toEqual(a)
    expect(line.coordinates[8]).toEqual(b)
    expect(distance).toBe(inverse!.distance)
    expect(shortest).toBe(inverse!.shortest)
    for (let i = 1; i < 8; i++) {
      const p = triaxialGeodesicDirect(body, a as [number, number], inverse!.initialAzimuth, distance * i / 8).position
      expect(Math.hypot(...[0, 1, 2].map(k => body.surfacePoint(p)[k] - body.surfacePoint(line.coordinates[i] as [number,number])[k]))).toBeLessThan(1e-10)
    }
  })
})

describe('geodesic circles', () => {
  test('a sphere: every vertex at the radius, clockwise (the small cap), the area of d3\'s polygon of the same vertices', () => {
    const R = 6371000, body = triaxialEllipsoid({a: R, b: R, c: R, latitude: 'planetocentric'})
    for (const r of [1e3, 5e5, 9e6, 1.9e7]) {
      const circle = triaxialGeodesicCircle(body, [30, 40], r, {steps: 36})
      expect(circle!.coordinates.length).toBe(1)
      for (const p of circle!.coordinates[0]) expect(Math.abs(sphereDistance([30, 40], p as [number, number], R) - r)).toBeLessThan(1e-6)
      expect(sphereArea(circle!, R)).toBeLessThan(2 * Math.PI * R * R * (1 - Math.cos(r / R)) * 1.001)
    }
    expect(triaxialGeodesicCircle(body, [30, 40], 2.1e7)).toBeNull()
  }, 60000)

  test('3:2:1 beyond the cut locus: every vertex is at the radius by the shortest path, where a ring of plain geodesic ends falls short', () => {
    const body = triaxialEllipsoid({a: 3, b: 2, c: 1, latitude: 'planetocentric'}), center = [20, 30]
    const cuts = Array.from({length: 36}, (_, i) => triaxialGeodesicCut(body, center as [number, number], i * 10).distance)
    const lo = Math.min(...cuts), hi = Math.max(...cuts)
    for (const r of [lo * 0.999, (lo + hi) / 2, hi * 0.995]) {
      const circle = triaxialGeodesicCircle(body, center as [number, number], r, {steps: 48})
      expect(circle!.coordinates.length).toBe(1)
      let worst = 0
      for (const p of circle!.coordinates[0]) {
        const back = triaxialGeodesicInverse(body, center as [number, number], p as [number, number])
        expect(back!.shortest).toBe(true)
        worst = Math.max(worst, Math.abs(back!.distance - r))
      }
      // Measured 1e-8 at the points on the cut locus (found by bisection on the azimuth), 1e-12 elsewhere.
      expect(worst).toBeLessThan(1e-7)
    }
    let shortfall = 0
    for (let i = 0; i < 48; i++) {
      const r = (lo + hi) / 2, p = triaxialGeodesicDirect(body, center as [number, number], i * 7.5, r).position
      shortfall = Math.max(shortfall, r - triaxialGeodesicInverse(body, center as [number, number], p)!.distance)
    }
    expect(shortfall).toBeGreaterThan(0.1)
  }, 120000)

  test('indicatrices of a map of a triaxial body, composed: geodesic circles round centres and triaxialDistortion there', () => {
    // The recipe of docs/geodesy-0159.md (no function: /guides does not depend on the triaxial geodesy).
    const body = triaxialEllipsoid({a: 207.8e3, b: 196.7e3, c: 190.6e3, latitude: 'planetographic'}), R = 198e3
    const projection = geoEquirectangular().scale(100)
    for (const center of [[0, 0], [60, 40], [-120, -60]]) {
      const circle = triaxialGeodesicCircle(body, center as [number, number], R * 2.5 * rad, {steps: 24}), d = triaxialDistortion(projection, center as [number, number], body, R)
      expect(circle!.coordinates[0].length).toBe(25)
      // On an equirectangular map of the body the drawn circle's extent along the parallel follows the scale k.
      const xs = circle!.coordinates[0].map(p => projection(p as [number, number])![0]), width = Math.max(...xs) - Math.min(...xs)
      expect(Math.abs(width / (2 * 2.5 * rad * projection.scale() * d!.k) - 1)).toBeLessThan(0.02)
    }
    expect(triaxialDistortion(geoOrthographic().rotate([0, 0]), [150, 0], body, R)).toBeNull()
  }, 60000)
})

describe('rhumb lines', () => {
  test('a sphere: rhumbDistance, rhumbBearing and rhumbDestination', () => {
    const R = 6371000, body = triaxialEllipsoid({a: R, b: R, c: R, latitude: 'planetocentric'}), rand = random(23)
    let worst = {distance: 0, azimuth: 0, end: 0}
    for (let i = 0; i < 20; i++) {
      const a = [rand() * 360 - 180, rand() * 160 - 80], b = [rand() * 360 - 180, rand() * 160 - 80], r = triaxialRhumbInverse(body, a as [number, number], (b as [number, number]))
      worst.distance = Math.max(worst.distance, Math.abs(r!.distance - rhumbDistance(a as [number, number], (b as [number, number]), R)) / r!.distance)
      worst.azimuth = Math.max(worst.azimuth, Math.abs(((r!.azimuth - rhumbBearing(a as [number, number], (b as [number, number])) + 540) % 360) - 180))
      const end = triaxialRhumbDestination(body, a as [number, number], r!.azimuth, r!.distance), there = rhumbDestination(a as [number, number], r!.azimuth, r!.distance, R)
      worst.end = Math.max(worst.end, sphereDistance(end, there, R))
    }
    // Measured 4.3e-13, 5e-13°, 2.4e-6 m.
    expect(worst.distance).toBeLessThan(1e-9)
    expect(worst.azimuth).toBeLessThan(1e-7)
    expect(worst.end).toBeLessThan(1e-3)
    // Into the pole: it stops there.
    expect(triaxialRhumbDestination(body, [10, 80], 30, 5e6)).toEqual([10, 90])
  }, 60000)

  test('WGS84 in geodetic latitude: the ellipsoid\'s loxodrome, Δλ = tan α Δψ and s = ΔM / cos α', () => {
    const body = triaxialEllipsoid({a: WGS.a, b: WGS.a, c: WGS.b, latitude: 'planetographic'}), e = Math.sqrt(WGS.f * (2 - WGS.f))
    const psi = (lat: number) => {const s = Math.sin(lat * rad); return Math.atanh(s) - e * Math.atanh(e * s)}
    const meridian = (p1: number, p2: number) => Math.sign(p2 - p1) * WGS.inverse([0, p1], [0, p2]).distance
    for (const [a, b] of [[[0, 0], [40, 30]], [[170, -20], [-150, 50]], [[10, 70], [100, 75]], [[5, -60], [5, 40]], [[-30, -45], [20, 10]]]) {
      const dl = ((b[0] - a[0] + 540) % 360) - 180, az = Math.atan2(dl * rad, psi(b[1]) - psi(a[1]))
      const r = triaxialRhumbInverse(body, a as [number, number], (b as [number, number]))
      // Measured 1.2e-6 m, 1e-11°.
      expect(Math.abs(r!.distance - meridian(a[1], b[1]) / Math.cos(az))).toBeLessThan(1e-5)
      expect(Math.abs(((r!.azimuth - az / rad + 540) % 360) - 180)).toBeLessThan(1e-9)
    }
  }, 60000)

  test.each([['3:2:1', {a: 3, b: 2, c: 1}], ['Mimas', {a: 207.8e3, b: 196.7e3, c: 190.6e3}]])('%s: an independent integration in latitude of dλ/dφ = |T_φ| sin α / (α_λ cos α − β_λ sin α)', (_, radii) => {
    for (const latitude of ['planetocentric', 'planetographic'] as const) {
      const body = triaxialEllipsoid({...radii, latitude})
      for (const [start, alpha, lat2] of [[[10, -20], 35, 40], [[-100, 10], 140, -50], [[60, 0], -20, 70]] as const) {
        // dp = T_λ dλ + T_φ dφ; with N along T_φ, T_λ = α_λ E + β_λ N, the azimuth α fixes dλ/dφ; ds = |dp|.
        const slope = ([lon, lat]: [number, number]) => {
          const {east, north} = body.tangents([lon, lat]), n = Math.hypot(...north)
          const beta = (east[0] * north[0] + east[1] * north[1] + east[2] * north[2]) / n, alph = Math.sqrt(Math.hypot(...east) ** 2 - beta * beta)
          const dl = n * Math.sin(alpha * rad) / (alph * Math.cos(alpha * rad) - beta * Math.sin(alpha * rad))
          return [dl, Math.hypot(alph * dl, beta * dl + n)]
        }
        // RK4 in latitude (radians), λ in radians, s in metres.
        let lon = start[0] * rad, s = 0
        const p0 = start[1] * rad, p1 = lat2 * rad, N = 4000, h = (p1 - p0) / N
        const f = (l: number, p: number) => slope([l / rad, p / rad])
        for (let i = 0; i < N; i++) {
          const p = p0 + i * h, k1 = f(lon, p), k2 = f(lon + h / 2 * k1[0], p + h / 2), k3 = f(lon + h / 2 * k2[0], p + h / 2), k4 = f(lon + h * k3[0], p + h)
          lon += h / 6 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]); s += Math.abs(h) / 6 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1])
        }
        const end = triaxialRhumbDestination(body, start as [number,number], alpha, s), there = [((lon / rad + 540) % 360) - 180, lat2]
        const miss = Math.hypot(...[0, 1, 2].map(k => body.surfacePoint(end)[k] - body.surfacePoint(there as [number, number])[k]))
        expect(miss / radii.a).toBeLessThan(1e-9)
        // And the inverse finds the same line back.
        const back = triaxialRhumbInverse(body, start as [number,number], there as [number,number])
        expect(Math.abs(back!.distance - s) / s).toBeLessThan(1e-9)
        expect(Math.abs(((back!.azimuth - alpha + 540) % 360) - 180)).toBeLessThan(1e-7)
      }
    }
  }, 120000)
})

// The entry `./geodesy/triaxial`: what is new in 0.15.9 is there only, and a named import carries what it names.
describe('bundles (dist)', () => {
  const root = new URL('../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
  async function bundle(code: string) {
    const {mkdtempSync, rmSync, writeFileSync} = await import('node:fs'), {tmpdir} = await import('node:os'), {join} = await import('node:path')
    const work = mkdtempSync(join(tmpdir(), 'orbcraft-triaxial-0159-')), probe = join(work, 'probe.mjs')
    try {
      writeFileSync(probe, code.replaceAll('DIST/', join(root, 'dist').replaceAll('\\', '/') + '/'))
      const result = await Bun.build({entrypoints: [probe], minify: true, target: 'browser', format: 'esm', external: ['d3-geo', 'd3-geo-projection']})
      if (!result.success) throw Error(result.logs.join('\n'))
      return (await Promise.all(result.outputs.map(output => output.text()))).join('')
    } finally {rmSync(work, {recursive: true, force: true})}
  }
  const AREA = 'edge integral', CIRCLE = 'radius of the circle must be'
  test('all of /geodesy and all of /guides carry none of the new code', async () => {
    for (const file of ['geodesy.js', 'guides.js']) {
      const text = await bundle(`export * from 'DIST/${file}'\n`)
      for (const mark of [AREA, CIRCLE]) expect(text).not.toContain(mark)
    }
  })
  test.each([
    [['triaxialGeodesicDirect'], [AREA, CIRCLE, 'cbrt']],
    [['triaxialGeodesicInverse'], [AREA, CIRCLE, 'cbrt']],
    [['triaxialRhumbDestination', 'triaxialRhumbInverse'], [AREA, CIRCLE]],
    [['triaxialPolygonArea'], [CIRCLE, 'cbrt']],
    [['triaxialGeodesicCircle'], [AREA, 'cbrt']],
  ])('/geodesy/triaxial %p carries none of %p', async (symbols, absent) => {
    const text = await bundle(`export {${symbols.join(', ')}} from 'DIST/geodesy-triaxial.js'\n`)
    for (const mark of absent) expect(text).not.toContain(mark)
  })
  test('the entry holds what it names; its geodesics are the very functions of /geodesy, its new functions only there', async () => {
    const {pathToFileURL} = await import('node:url'), {join} = await import('node:path')
    const entry = await import(pathToFileURL(join(root, 'dist/geodesy-triaxial.js')).href)
    const geodesy = await import(pathToFileURL(join(root, 'dist/geodesy.js')).href)
    for (const name of ['triaxialGeodesicCut', 'triaxialGeodesicDirect', 'triaxialGeodesicInverse']) expect(entry[name]).toBe(geodesy[name])
    const added = ['triaxialGeodesicCircle', 'triaxialGeodesicLine', 'triaxialLength', 'triaxialPolygonArea', 'triaxialRhumbDestination', 'triaxialRhumbInverse', 'triaxialSurfaceArea']
    expect(Object.keys(entry).sort()).toEqual([...added, 'triaxialGeodesicCut', 'triaxialGeodesicDirect', 'triaxialGeodesicInverse'].sort())
    for (const name of added) expect(geodesy[name]).toBeUndefined()
  })
})
