import {describe, expect, test} from 'bun:test'
import {geoContains, geoEquirectangular, geoMercator, geoOrthographic} from 'd3-geo'
import {nightHemisphere, scaleBar, solarAltitude, terminator, triaxialEllipsoid} from '../../src/guides/index.ts'

// Radii are inputs of these tests, not data of the library: Mimas 207.8 × 196.7 × 190.6 km (Thomas, Icarus 208,
// 2010, 395–401) and Miranda 240.4 × 234.2 × 232.9 km (Thomas, Icarus 73, 1988, 427–441).
const MIMAS = {a: 207800, b: 196700, c: 190600}, MIRANDA = {a: 240400, b: 234200, c: 232900}
const rad = Math.PI / 180
const unit = ([lon, lat]: [number, number]) => [Math.cos(lat * rad) * Math.cos(lon * rad), Math.cos(lat * rad) * Math.sin(lon * rad), Math.sin(lat * rad)]
const dot = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2]
const cross = (u: number[], v: number[]) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
const norm = (u: number[]) => {const l = Math.hypot(...u); return u.map((x: number) => x / l)}
function random(seed: number) {return () => {seed = seed * 1664525 + 1013904223 >>> 0; return seed / 2 ** 32}}

// Computed here independently of the library's construction (which goes from a normal to its surface point): from a
// position to its surface point by the ray or by solving for the normal, then the normal as the gradient
// (x/a², y/b², z/c²) of the ellipsoid's equation.
function surface({a, b, c}: {a: number; b: number; c: number}, kind: string, [lon, lat]: [number, number]) {
  const u = unit([lon, lat])
  if (kind === 'planetocentric') return u.map(x => x / Math.sqrt(u[0] ** 2 / a ** 2 + u[1] ** 2 / b ** 2 + u[2] ** 2 / c ** 2))
  // Planetographic: the point where the gradient is parallel to u is (a² u_x, b² u_y, c² u_z) scaled onto the surface.
  const p = [a * a * u[0], b * b * u[1], c * c * u[2]]
  const k = Math.sqrt(p[0] ** 2 / a ** 2 + p[1] ** 2 / b ** 2 + p[2] ** 2 / c ** 2)
  return p.map(x => x / k)
}
const gradient = ({a, b, c}: {a: number; b: number; c: number}, p: number[]) => norm([p[0] / a ** 2, p[1] / b ** 2, p[2] / c ** 2])
const altitude = (shape: { a: number; b: number; c: number; }, kind: string, subsolar: [number, number], at: [number, number]) => Math.asin(dot(gradient(shape, surface(shape, kind, at)), unit(subsolar))) / rad

describe('night on a triaxial ellipsoid', () => {
  test('a sphere given as an ellipsoid gives the spherical night, terminator and altitudes', () => {
    for (const latitude of ['planetocentric', 'planetographic'] as const) {
      const body = triaxialEllipsoid({a: 1e5, b: 1e5, c: 1e5, latitude})
      for (const [subsolar, depression] of [[[30, 10], 0], [[-120, -23.4], 6], [[180, 0], 18], [[0, 89], -0.8]] as [[number, number], number][]) {
        const sphere = nightHemisphere(subsolar, {depression}).coordinates[0], given = nightHemisphere(subsolar, {depression, body}).coordinates[0]
        expect(given.length).toBe(sphere.length)
        given.forEach((p, k) => {expect(p[0]).toBeCloseTo(sphere[k][0], 9); expect(p[1]).toBeCloseTo(sphere[k][1], 9)})
        expect(solarAltitude(subsolar, [10, 20], body)).toBeCloseTo(solarAltitude(subsolar, [10, 20]), 9)
      }
    }
  })

  test('planetographic coordinates: the night is the spherical cap exactly, for the normals are those positions', () => {
    const body = triaxialEllipsoid({...MIMAS, latitude: 'planetographic'})
    for (const depression of [0, 6, 12, 18]) expect(nightHemisphere([40, 15], {depression, body})).toEqual(nightHemisphere([40, 15], {depression}))
  })

  test('planetocentric terminator: every vertex lies on the plane conjugate to the star, x s_x/a² + y s_y/b² + z s_z/c² = 0', () => {
    // Analytic: with parallel light the shadow boundary of an ellipsoid is where the gradient is normal to s, a plane
    // through the centre; seen from the centre it is a great circle, though not the one 90° from the subsolar point.
    for (const shape of [MIMAS, MIRANDA]) for (const subsolar of [[0, 0], [30, 0], [-75, 26.7], [150, -12], [10, 80]]) {
      const body = triaxialEllipsoid({...shape, latitude: 'planetocentric'})
      const ring = terminator(subsolar as [number, number], {body, precision: 1}).coordinates
      const s = unit(subsolar as [number, number]), m = norm([s[0] / shape.a ** 2, s[1] / shape.b ** 2, s[2] / shape.c ** 2])
      for (const p of ring) expect(Math.abs(dot(unit(p as [number, number]), m))).toBeLessThan(1e-12)
      expect(ring[0]).toEqual(ring[ring.length - 1])
    }
  })

  test('planetocentric terminator crosses the equator where tan λ = −(b²/a²) cot λs, for a star on the equator at λs', () => {
    const shape = MIMAS, body = triaxialEllipsoid({...shape, latitude: 'planetocentric'}), ls = 30
    const ring = terminator([ls, 0], {body, precision: 0.05}).coordinates
    // From the plane x cos λs / a² + y sin λs / b² = 0 at z = 0: the crossings lie 180° apart.
    const expected = Math.atan(-(shape.b ** 2 / shape.a ** 2) / Math.tan(ls * rad)) / rad
    const crossings = []
    for (let k = 1; k < ring.length; k++) {
      const [p, q] = [ring[k - 1], ring[k]]
      if (p[1] === 0) crossings.push(p[0])
      else if (p[1] * q[1] < 0) crossings.push(p[0] + (q[0] - p[0]) * p[1] / (p[1] - q[1]))
    }
    const wrapped = crossings.map(x => ((x - expected) % 180 + 540) % 180)
    expect(crossings.length).toBe(2)
    for (const x of wrapped) expect(Math.min(x, 180 - x)).toBeLessThan(1e-6)
    // On a sphere the crossing would be at λs ± 90° = 120°/−60°; Mimas moves it by 2.9°.
    expect(Math.abs(expected - -60)).toBeGreaterThan(2)
  })

  test('every vertex sees the star at minus the depression, by the gradient of the surface (both kinds, both bodies)', () => {
    for (const shape of [MIMAS, MIRANDA]) for (const latitude of ['planetocentric', 'planetographic'] as const) {
      const body = triaxialEllipsoid({...shape, latitude})
      for (const depression of [0, 6, 12, 18, -0.833]) for (const subsolar of [[20, 5], [-140, 30], [95, -60]]) {
        for (const p of nightHemisphere(subsolar as [number, number], {depression, body}).coordinates[0]) {
          expect(Math.abs(altitude(shape, latitude, (subsolar as [number, number]), p as [number, number]) + depression)).toBeLessThan(1e-9)
          expect(Math.abs(body.altitude(subsolar as [number, number], p as [number, number]) + depression)).toBeLessThan(1e-9)
        }
      }
    }
  })

  test('the polygon holds the night: 4,000 random places, classified by the altitude away from the edge', () => {
    const rand = random(9)
    for (const latitude of ['planetocentric', 'planetographic'] as const) {
      const body = triaxialEllipsoid({...MIMAS, latitude})
      for (const depression of [0, 12]) {
        const subsolar = [57, -18], night = nightHemisphere(subsolar as [number, number], {depression, body})
        let checked = 0
        for (let k = 0; k < 2000; k++) {
          const at = [rand() * 360 - 180, Math.asin(rand() * 2 - 1) / rad], h = altitude(MIMAS, latitude, (subsolar as [number, number]), at as [number, number])
          if (Math.abs(h + depression) < 0.5) continue
          expect(geoContains(night, at as [number, number])).toBe(h < -depression)
          checked++
        }
        expect(checked).toBeGreaterThan(1900)
      }
    }
  })

  test('between vertices: how far the great-circle edges d3 draws stand off the true twilight line (the measured bound is documented)', () => {
    // For each edge, the true line at the middle of the edge in the cap of normals, and its distance from the great
    // circle through the two vertices. At depression 0 the planetocentric line is a great circle: no error.
    const worst: Record<string, number> = {}
    for (const [name, shape] of [['Mimas', MIMAS], ['Miranda', MIRANDA], ['sphere', {a: 2e5, b: 2e5, c: 2e5}]] as const) for (const depression of [0, 6, 12, 18]) for (const precision of [2, 0.5]) {
      const body = triaxialEllipsoid({...shape, latitude: 'planetocentric'})
      let most = 0
      for (const subsolar of [[0, 0], [45, 20], [90, -10], [10, 70]]) {
        const ring = nightHemisphere(subsolar as [number, number], {depression, precision, body}).coordinates[0]
        const half = nightHemisphere(subsolar as [number, number], {depression, precision: precision / 2, body}).coordinates[0]
        // geoCircle at half the precision puts a vertex at the middle of every edge (same start, twice the vertices).
        if (half.length !== 2 * ring.length - 1) throw new Error('unexpected ring')
        for (let k = 1; k < ring.length; k++) {
          const pole = norm(cross(unit(ring[k - 1] as [number, number]), unit(ring[k] as [number, number]))), middle = unit(half[2 * k - 1] as [number, number])
          most = Math.max(most, Math.abs(Math.asin(dot(middle, pole))) / rad)
        }
      }
      worst[`${name} ${depression}° ${precision}°`] = most
    }
    console.log('triaxial twilight, greatest offset of an edge from the line, degrees:', JSON.stringify(worst))
    // On Mimas and Miranda the edges stand off the line by no more than 1.2 times as far as the chords of the sphere's own small circle.
    for (const [key, value] of Object.entries(worst)) if (!key.startsWith('sphere') && !key.includes(' 0° ')) expect(value).toBeLessThan(1.2 * worst[key.replace(/^\w+/, 'sphere')])
    for (const [key, value] of Object.entries(worst)) {
      if (key.includes(' 0° ')) expect(value).toBeLessThan(1e-12)
      else expect(value).toBeLessThan(key.endsWith(' 2°') ? 0.01 : 0.001)
    }
  })

  test('radii and the kind of latitude are required', () => {
    expect(() => triaxialEllipsoid({a: 1, b: 0, c: 1, latitude: 'planetocentric'})).toThrow(RangeError)
    expect(() => triaxialEllipsoid({a: 1, b: 1, c: Infinity, latitude: 'planetocentric'})).toThrow(RangeError)
    expect(() => Reflect.apply(triaxialEllipsoid, undefined, [{a: 1, b: 1, c: 1}])).toThrow(/latitude/)
    expect(() => nightHemisphere([0, 0], {depression: 90, body: triaxialEllipsoid({...MIMAS, latitude: 'planetocentric'})})).toThrow(RangeError)
  })
})

describe('scale bars on a triaxial ellipsoid', () => {
  // A plate carrée of S pixels per radian: one radian of longitude or latitude is S pixels everywhere.
  const S = 400, plate = geoEquirectangular().scale(S).translate([0, 0])

  test('a sphere given as an ellipsoid gives the spherical bar', () => {
    const R = 252100, body = triaxialEllipsoid({a: R, b: R, c: R, latitude: 'planetographic'})
    for (const projection of [plate, geoMercator().scale(300), geoOrthographic().scale(500).rotate([-10, -20])]) for (const at of [[0, 0], [10, 20], [-40, 55]] as [number, number][]) for (const direction of ['east', 'north'] as const) {
      const sphere = scaleBar(projection, at as [number, number], R, {direction}), given = scaleBar(projection, at as [number, number], body, {direction})
      expect(given!.metres).toBe(sphere!.metres)
      expect(given!.metresPerPixel / sphere!.metresPerPixel).toBeCloseTo(1, 9)
      expect(given!.isotropic).toBe(sphere!.isotropic)
    }
  })

  test('at the ends of the a and b axes: radii of curvature b²/a, c²/a, a²/b, c²/b (planetographic) and a, b (planetocentric)', () => {
    // Closed forms at (0°, 0°), the end of the a axis: the surface point moves along y by b²/a per radian of the
    // normal's longitude and along z by c²/a per radian of its latitude (the principal radii of curvature there);
    // along the ray, by a and by a. At (90°, 0°), the end of the b axis: a²/b and c²/b; b and b.
    const {a, b, c} = MIMAS
    const graphic = triaxialEllipsoid({...MIMAS, latitude: 'planetographic'}), centric = triaxialEllipsoid({...MIMAS, latitude: 'planetocentric'})
    const cases: [typeof graphic, [number, number], number, number][] = [[graphic, [0, 0], b * b / a, c * c / a], [graphic, [90, 0], a * a / b, c * c / b], [centric, [0, 0], a, a], [centric, [90, 0], b, b]]
    for (const [body, at, east, north] of cases) {
      expect(scaleBar(plate, at, body)!.metresPerPixel / (east / S)).toBeCloseTo(1, 7)
      expect(scaleBar(plate, at, body, {direction: 'north'})!.metresPerPixel / (north / S)).toBeCloseTo(1, 7)
    }
  })

  test('an oblate spheroid in geodetic latitude: N cos φ along the parallel and M along the meridian', () => {
    // M = a(1 − e²)/(1 − e² sin² φ)^{3/2}, N = a/(1 − e² sin² φ)^{1/2}: the textbook radii of curvature.
    const a = 250000, c = 230000, e2 = 1 - c * c / (a * a), body = triaxialEllipsoid({a, b: a, c, latitude: 'planetographic'})
    for (const lat of [-70, -30, 0, 15, 45, 80]) {
      const w = 1 - e2 * Math.sin(lat * rad) ** 2, N = a / Math.sqrt(w), M = a * (1 - e2) / w ** 1.5
      expect(scaleBar(plate, [33, lat], body)!.metresPerPixel / (N * Math.cos(lat * rad) / S)).toBeCloseTo(1, 7)
      expect(scaleBar(plate, [33, lat], body, {direction: 'north'})!.metresPerPixel / (M / S)).toBeCloseTo(1, 7)
    }
  })

  test('an oblate spheroid in planetocentric latitude: ρ cos φ and √(ρ² + ρ′²), with ρ = (cos² φ/a² + sin² φ/c²)^{-1/2}', () => {
    const a = 250000, c = 230000, body = triaxialEllipsoid({a, b: a, c, latitude: 'planetocentric'})
    for (const lat of [-70, -30, 0, 15, 45, 80]) {
      const f = lat * rad, rho = 1 / Math.sqrt(Math.cos(f) ** 2 / a ** 2 + Math.sin(f) ** 2 / c ** 2)
      const drho = -(rho ** 3) * Math.sin(f) * Math.cos(f) * (1 / c ** 2 - 1 / a ** 2)
      expect(scaleBar(plate, [-120, lat], body)!.metresPerPixel / (rho * Math.cos(f) / S)).toBeCloseTo(1, 7)
      expect(scaleBar(plate, [-120, lat], body, {direction: 'north'})!.metresPerPixel / (Math.hypot(rho, drho) / S)).toBeCloseTo(1, 7)
    }
  })

  test('isotropic only where the map is a similarity of the ground: a spherical Mercator is not one of Mimas', () => {
    const graphic = triaxialEllipsoid({...MIMAS, latitude: 'planetographic'})
    const mercator = geoMercator().scale(300)
    expect(scaleBar(mercator, [0, 0], MIMAS.a)!.isotropic).toBe(true)
    // At (0°, 0°) the ground moves b²/a east and c²/a north per radian; Mercator draws both alike.
    expect(scaleBar(mercator, [0, 0], graphic)!.isotropic).toBe(false)
    const round = triaxialEllipsoid({a: 1e5, b: 1e5, c: 1e5, latitude: 'planetographic'})
    expect(scaleBar(mercator, [20, 40], round)!.isotropic).toBe(true)
  })
})
