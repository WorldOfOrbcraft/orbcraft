import {describe, expect, test} from 'bun:test'
import {readFileSync} from 'node:fs'
import {geoArea} from 'd3-geo'
import {
  Ellipsoid, WGS84, centralAngle, finalBearing, geodesicCircle, geodesicPolygonArea, greatCircleLatitudeAt,
  greatCircleLongitudesAt, initialBearing, interpolateGreatCircle, rhumbBearing, rhumbDestination, rhumbDistance,
  sphereArea, sphereBounds, sphereCentroid, sphereContains, sphereDestination, sphereDistance, sphereLength,
} from '../../src/geodesy/index.ts'

const R = 6371008.8, rad = Math.PI / 180
/** The same small generator the other tests use, so runs see the same cases. */
const rng = (seed: number) => () => {
  seed = (seed + 0x6D2B79F5) | 0
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed)
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
  return ((t ^ t >>> 14) >>> 0) / 4294967296
}
const randomPoint = (r: () => number) => [r() * 360 - 180, Math.asin(2 * r() - 1) / rad]
const angleGap = (a: number, b: number) => {const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d)}
const deepFreeze = <T>(x: T): T => {if (Array.isArray(x) || (x && typeof x === 'object')) {Object.values(x).forEach(deepFreeze); Object.freeze(x)} return x}

// The sphere as an ellipsoid of flattening 0: Karney's algorithm is an independent implementation to compare with.
const ball = new Ellipsoid(R, 0)

describe('great circles on a sphere', () => {
  test('distances: analytic cases, and 2,000 random pairs against Karney on a sphere, near points and near antipodes included', () => {
    expect(sphereDistance([0, 0], [90, 0], R)).toBeCloseTo(Math.PI / 2 * R, 6)
    expect(sphereDistance([10, 90], [-70, -90], R)).toBeCloseTo(Math.PI * R, 6)
    // A micrometre apart: the law of cosines gives 0 here.
    const tiny = 1e-12
    expect(Math.abs(sphereDistance([0, 0], [tiny, 0], R) / (tiny * rad * R) - 1)).toBeLessThan(1e-9)
    // A micrometre short of the antipode, where the haversine loses about half the digits: here to the spacing of doubles near π.
    expect(Math.abs(Math.PI - centralAngle([0, 0], [180 - tiny, 0]) - tiny * rad)).toBeLessThan(5e-16)
    const r = rng(1)
    for (let i = 0; i < 2000; i++) {
      const a = randomPoint(r), b = i % 4 === 0 ? [a[0] + (r() - 0.5) * 1e-6, a[1] + (r() - 0.5) * 1e-6]
        : i % 4 === 1 ? [a[0] + 180 + (r() - 0.5) * 1e-3, -a[1] + (r() - 0.5) * 1e-3] : randomPoint(r)
      const want = ball.inverse(a as [number, number], (b as [number, number])).distance
      expect(Math.abs(sphereDistance(a as [number, number], (b as [number, number]), R) - want)).toBeLessThan(1e-6)
    }
    expect(() => sphereDistance([0, 0], [1, 1], 0)).toThrow()
  })
  test('bearings and destinations agree with Karney on a sphere, and a destination lies at its distance and bearing', () => {
    expect(initialBearing([0, 0], [90, 0])).toBeCloseTo(90, 12)
    expect(initialBearing([0, 0], [0, 10])).toBeCloseTo(0, 12)
    expect(finalBearing([0, 0], [90, 0])).toBeCloseTo(90, 12)
    // The circle from (0, 0) through (90, 45) leaves at 45° and has its vertex at 90°E, where it runs due east.
    expect(initialBearing([0, 0], [90, 45])).toBeCloseTo(45, 9)
    expect(finalBearing([0, 0], [90, 45])).toBeCloseTo(90, 9)
    const r = rng(2)
    for (let i = 0; i < 2000; i++) {
      const a = randomPoint(r), b = randomPoint(r)
      if (Math.abs(a[1]) > 89.9 || Math.abs(b[1]) > 89.9 || centralAngle(a as [number, number], (b as [number, number])) > 3.1) continue
      const k = ball.inverse(a as [number, number], (b as [number, number]))
      expect(angleGap(initialBearing(a as [number, number], (b as [number, number])), k.initialBearing)).toBeLessThan(1e-8)
      expect(angleGap(finalBearing(a as [number, number], (b as [number, number])), k.finalBearing)).toBeLessThan(1e-8)
      const bearing = r() * 360, distance = r() * Math.PI * R
      const mine = sphereDestination(a as [number, number], bearing, distance, R), theirs = ball.direct(a as [number, number], bearing, distance).position
      expect(sphereDistance(mine, theirs, R)).toBeLessThan(1e-6)
    }
  })
  test('interpolation stays on the arc and divides it in proportion', () => {
    const r = rng(3)
    for (let i = 0; i < 500; i++) {
      const a = randomPoint(r), b = randomPoint(r), t = r()
      if (centralAngle(a as [number, number], (b as [number, number])) > 3.1) continue
      const p = interpolateGreatCircle(a as [number, number], (b as [number, number]), t), whole = sphereDistance(a as [number, number], (b as [number, number]), R)
      expect(Math.abs(sphereDistance(a as [number, number], p, R) - t * whole)).toBeLessThan(1e-6)
      expect(Math.abs(sphereDistance(p, b as [number, number], R) - (1 - t) * whole)).toBeLessThan(1e-6)
    }
    expect(interpolateGreatCircle([0, 0], [180, 0], 0.5).every(Number.isNaN)).toBe(true)
  })
  test('crossings with meridians and parallels match the closed form tan φ = tan φ2 · sin(λ − λ1) / sin(λ2 − λ1) for a circle through the equator', () => {
    const a = [10, 0], b = [70, 40]
    for (const lon of [-150, -30, 15, 40, 69, 100]) {
      const want = Math.atan(Math.tan(40 * rad) * Math.sin((lon - 10) * rad) / Math.sin(60 * rad)) / rad
      expect(greatCircleLatitudeAt(a as [number, number], (b as [number, number]), lon)).toBeCloseTo(want, 10)
      for (const found of greatCircleLongitudesAt(a as [number, number], (b as [number, number]), want)!) expect(greatCircleLatitudeAt(a as [number, number], (b as [number, number]), found)).toBeCloseTo(want, 9)
      expect(greatCircleLongitudesAt(a as [number, number], (b as [number, number]), want)!.some(found => angleGap(found, lon) < 1e-8)).toBe(true)
    }
    // The vertex: highest latitude 90 - |the pole of the circle's latitude|, touched once; beyond it, none.
    expect(greatCircleLongitudesAt(a as [number, number], (b as [number, number]), 80)).toEqual([])
    expect(greatCircleLatitudeAt([0, 0], [0, 10], 0)).toBeNull()
    expect(greatCircleLatitudeAt([5, 5], [5, 5], 0)).toBeNull()
  })
})

describe('rhumb lines', () => {
  test('along the equator and a meridian, and the closed form on bearing 45° (Δλ equals the isometric latitude reached)', () => {
    expect(rhumbDistance([0, 0], [30, 0], R)).toBeCloseTo(30 * rad * R, 6)
    expect(rhumbDistance([170, 0], [-170, 0], R)).toBeCloseTo(20 * rad * R, 6)
    expect(rhumbDistance([5, -10], [5, 50], R)).toBeCloseTo(60 * rad * R, 6)
    expect(rhumbBearing([0, 0], [0, 10])).toBeCloseTo(0, 12)
    expect(rhumbBearing([0, 0], [-10, 0])).toBeCloseTo(270, 12)
    const d = 3000e3, p = rhumbDestination([0, 0], 45, d, R), phi = d * Math.SQRT1_2 / R
    expect(p[1]).toBeCloseTo(phi / rad, 10)
    expect(p[0]).toBeCloseTo(Math.log(Math.tan(Math.PI / 4 + phi / 2)) / rad, 10)
  })
  test('destination, distance and bearing agree with one another on 1,000 random lines, across the antimeridian too', () => {
    const r = rng(4)
    for (let i = 0; i < 1000; i++) {
      // Short enough not to go more than half way round in longitude, which would make the other way the shorter.
      const a = [r() * 360 - 180, r() * 140 - 70], bearing = r() * 360, distance = r() * 3000e3
      const b = rhumbDestination(a as [number, number], bearing, distance, R)
      if (Math.abs(b[1]) === 90) {expect(Math.abs(a[1] * rad + distance / R * Math.cos(bearing * rad))).toBeGreaterThanOrEqual(Math.PI / 2); continue}
      expect(Math.abs(rhumbDistance(a as [number, number], b, R) - distance)).toBeLessThan(1e-4)
      expect(angleGap(rhumbBearing(a as [number, number], b), bearing)).toBeLessThan(1e-8)
    }
  })
})

describe('measures of GeoJSON on a sphere, in d3 orientation', () => {
  const octant = deepFreeze({type: 'Polygon' as const, coordinates: [[[0, 0], [0, 90], [90, 0], [0, 0]]]})
  test('an octant (clockwise) is an eighth of the sphere, and the same ring the other way is the rest', () => {
    expect(sphereArea(octant, R) / (4 * Math.PI * R * R)).toBeCloseTo(1 / 8, 12)
    const reversed = {type: 'Polygon' as const, coordinates: [[[0, 0], [90, 0], [0, 90], [0, 0]]]}
    expect(sphereArea(reversed, R) / (4 * Math.PI * R * R)).toBeCloseTo(7 / 8, 12)
  })
  test('areas of 300 random polygons, some round a pole and across the antimeridian, agree with Karney on a sphere', () => {
    const r = rng(5)
    for (let i = 0; i < 300; i++) {
      const center = i % 3 === 0 ? [180, (r() < 0.5 ? -1 : 1) * (60 + r() * 30)] : randomPoint(r)
      const n = 3 + Math.floor(r() * 12), size = 5 + r() * 40, ring = []
      for (let k = 0; k < n; k++) ring.push(sphereDestination(center as [number, number], k / n * 360, size * rad * R * (0.5 + 0.5 * r()), R))
      ring.push(ring[0])
      const polygon = {type: 'Polygon' as const, coordinates: [ring]}
      const want = ball.ringArea(ring)
      expect(Math.abs(sphereArea(polygon, R) - want) / want).toBeLessThan(1e-9)
      expect(sphereContains(polygon, center as [number, number])).toBe(true)
    }
  })
  test('lengths, bounds across the antimeridian, centroids, and circles', () => {
    expect(sphereLength({type: 'LineString' as const, coordinates: [[0, 0], [90, 0], [180, 0], [-90, 0], [0, 0]]}, R)).toBeCloseTo(2 * Math.PI * R, 4)
    const bounds = sphereBounds({type: 'LineString' as const, coordinates: [[170, 10], [-170, 20]]})
    expect(bounds[0][0]).toBeCloseTo(170, 9); expect(bounds[1][0]).toBeCloseTo(-170, 9)
    const c = sphereCentroid({type: 'Polygon' as const, coordinates: [[[-10, -10], [-10, 10], [10, 10], [10, -10], [-10, -10]]]})
    expect(c[0]).toBeCloseTo(0, 9); expect(c[1]).toBeCloseTo(0, 9)
    const center = deepFreeze<[number,number]>([179, 75]), circle = geodesicCircle(center, 1000e3, R, {steps: 360})
    for (const vertex of circle.coordinates[0]) expect(Math.abs(sphereDistance(center, vertex as [number,number], R) - 1000e3)).toBeLessThan(1e-3)
    // The 360 edges cut a little off the cap 2πR²(1 − cos θ): about 1 − sin(2π/n)/(2π/n) ≈ (2π/360)²/6 = 5.1e-5 of it, as for a plane polygon.
    const cap = 2 * Math.PI * R * R * (1 - Math.cos(1000e3 / R))
    expect(Math.abs(sphereArea(circle, R) / cap - 1)).toBeLessThan(6e-5)
    expect(sphereContains(circle, center)).toBe(true)
    expect(sphereContains(circle, [0, 0])).toBe(false)
  })
})

describe('geodesics on an ellipsoid (Karney)', () => {
  const earth = new Ellipsoid(WGS84.a, WGS84.f)
  const cases = readFileSync(new URL('../fixtures/geodesy/geodtest-sample.dat', import.meta.url), 'utf8')
    .split('\n').filter(line => line && !line.startsWith('#')).map(line => line.trim().split(/\s+/).map(Number))
  test('1,000 lines of GeographicLib\'s GeodTest: direct to 1e-12° and 2 nm, inverse distance to 20 nm, round trips to 20 nm, edge areas to 2e-13 of |S12| + 1e10 m²', () => {
    expect(cases.length).toBe(1000)
    for (const [lat1, lon1, azi1, lat2, lon2, azi2, s12, a12, , S12] of cases) {
      const direct = earth.direct([lon1, lat1], azi1, s12)
      expect(Math.abs(direct.position[1] - lat2)).toBeLessThan(1e-12)
      expect(angleGap(direct.position[0], lon2) * Math.cos(lat2 * rad)).toBeLessThan(1e-12)
      expect(angleGap(direct.finalBearing, azi2)).toBeLessThan(1e-8)
      const inverse = earth.inverse([lon1, lat1], [lon2, lat2])
      expect(Math.abs(inverse.distance - s12)).toBeLessThan(2e-8)
      // Bearings near antipodes are ill-conditioned (and not unique at them): check them by where they lead.
      const back = earth.direct([lon1, lat1], inverse.initialBearing, inverse.distance)
      expect(earth.inverse(back.position, [lon2, lat2]).distance).toBeLessThan(2e-8)
      // S12 follows the bearing, so within a degree of antipodal it is as ill-conditioned as the bearing is.
      if (a12 <= 179) expect(Math.abs(earth.edgeArea([lon1, lat1], [lon2, lat2]) - S12)).toBeLessThan(2e-13 * (Math.abs(S12) + 1e10))
    }
  })
  test('the authalic radius c2 matches the area of the ellipsoid integrated numerically (Simpson, 20,000 strips)', () => {
    const {a, f} = earth, e2 = f * (2 - f), n = 20000
    // dA = 2π N cos φ · M dφ, with N = a / W and M = a (1 − e²) / W³, W = sqrt(1 − e² sin² φ).
    const g = (phi: number) => {const w = Math.sqrt(1 - e2 * Math.sin(phi) ** 2); return 2 * Math.PI * a * a * (1 - e2) * Math.cos(phi) / w ** 4}
    let s = 0
    for (let i = 0; i <= n; i++) {const phi = -Math.PI / 2 + Math.PI * i / n; s += g(phi) * (i === 0 || i === n ? 1 : i % 2 ? 4 : 2)}
    s *= Math.PI / n / 3
    expect(Math.abs(4 * Math.PI * earth.c2 / s - 1)).toBeLessThan(1e-12)
  })
  test('polygon areas: an octant is an eighth of the ellipsoid; reversed it is the rest; a hole is taken away', () => {
    const total = 4 * Math.PI * earth.c2
    const octant = deepFreeze({type: 'Polygon' as const, coordinates: [[[0, 0], [0, 90], [90, 0], [0, 0]]]})
    expect(geodesicPolygonArea(earth, octant) / total).toBeCloseTo(1 / 8, 13)
    expect(earth.ringArea([[0, 0], [90, 0], [0, 90]]) / total).toBeCloseTo(7 / 8, 13)
    const outer = [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]], hole: [number,number][] = [[2, 2], [8, 2], [8, 8], [2, 8], [2, 2]]
    const whole = geodesicPolygonArea(earth, {type: 'Polygon' as const, coordinates: [outer]})
    const holed = geodesicPolygonArea(earth, {type: 'Polygon' as const, coordinates: [outer, hole]})
    expect(holed).toBeCloseTo(whole - earth.ringArea([...hole].reverse()), 0)
  })
  test('on a sphere the ellipsoid areas agree with d3 for rings round a pole and across the antimeridian', () => {
    const r = rng(6)
    for (let i = 0; i < 200; i++) {
      const center = [180, 70 + r() * 20], n = 4 + Math.floor(r() * 10), ring = []
      for (let k = 0; k < n; k++) ring.push(sphereDestination(center as [number, number], k / n * 360, (15 + r() * 10) * rad * R, R))
      ring.push(ring[0])
      expect(Math.abs(ball.ringArea(ring) / (geoArea({type: 'Polygon' as const, coordinates: [ring]}) * R * R) - 1)).toBeLessThan(1e-9)
    }
  })
  test('the inputs are not changed and prolate or empty bodies are refused', () => {
    const p = deepFreeze<[number,number]>([10, 20]), q = deepFreeze<[number,number]>([-170, -30])
    expect(() => earth.inverse(p, q)).not.toThrow()
    expect(() => new Ellipsoid(1, -0.01)).toThrow()
    expect(() => new Ellipsoid(0, 0)).toThrow()
  })
})

// 0.23.0: and the two leaf modules of core with no imports, the angles and the unit-sphere arithmetic.
test('geodesy rests on d3-geo and the core types alone', async () => {
  const {readdirSync, readFileSync: read} = await import('node:fs')
  const importsOf = (dir: string) => {
    const base = new URL(`../../src/${dir}/`, import.meta.url), found = new Set()
    for (const name of readdirSync(base)) for (const [, path] of read(new URL(name, base), 'utf8').matchAll(/from '([^']+)'/g)) {
      if (!path.startsWith('./')) found.add(path)
    }
    return [...found].sort()
  }
  expect(importsOf('geodesy')).toEqual(['../core/angles', '../core/sphereMath', '../core/types', 'd3-geo'])
})
