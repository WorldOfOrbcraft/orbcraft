import {describe, expect, test} from 'bun:test'
import {readFileSync} from 'node:fs'
import {triaxialEllipsoid} from '../../src/guides/index.ts'
import {Ellipsoid, triaxialGeodesicCut, triaxialGeodesicDirect, triaxialGeodesicInverse} from '../../src/geodesy/index.ts'

// 0.15.8 (#44): the inverse geodesic on a triaxial body certified shortest by the cut point, checked against
// Karney's high-precision test set of shortest triaxial geodesics (tests/fixtures/geodesy/geod3test-sample.dat).
const rad = Math.PI / 180
const dot = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2]
const cross = (u: number[], v: number[]) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
const norm = (u: number[]) => {const l = Math.hypot(...u); return u.map((x: number) => x / l)}
const gap = (u: number[], v: number[]) => Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2])
function random(seed: number) {return () => {seed = seed * 1664525 + 1013904223 >>> 0; return seed / 2 ** 32}}

// Cayley's ellipsoid of the test set, and Jacobi's ellipsoidal coordinates as the test set defines them.
const A = Math.SQRT2, B = 1, C = Math.SQRT1_2
const CAYLEY = triaxialEllipsoid({a: A, b: B, c: C, latitude: 'planetocentric'})
function ellipsoidal(beta: number, omega: number) {
  const b = beta * rad, o = omega * rad, e = Math.sqrt(A * A - C * C)
  return [A * Math.cos(o) * Math.sqrt(A * A - B * B * Math.sin(b) ** 2 - C * C * Math.cos(b) ** 2) / e, B * Math.cos(b) * Math.sin(o),
    C * Math.sin(b) * Math.sqrt(A * A * Math.sin(o) ** 2 + B * B * Math.cos(o) ** 2 - C * C) / e]
}
/** Fourth-order central differences of a function of degrees. */
const diff = (f: (x: number) => readonly number[], h = 1e-3) => {const p1 = f(h), m1 = f(-h), p2 = f(2 * h), m2 = f(-2 * h); return p1.map((_, k: number) => 8 * (p1[k] - m1[k]) - (p2[k] - m2[k]))}
/** The test set's ellipsoidal azimuth at (β, ω) as the body's azimuth (clockwise from its own north). */
function bodyAzimuth(beta: number, omega: number, alpha: number) {
  const p = CAYLEY.position((ellipsoidal(beta, omega) as [number, number, number])), up = CAYLEY.normal(p), north = norm(CAYLEY.tangents(p).north), east = norm(cross(north, up))
  const tb = norm(diff(t => ellipsoidal(beta + t, omega))), to = norm(diff(t => ellipsoidal(beta, omega + t)))
  const v = [0, 1, 2].map(k => tb[k] * Math.cos(alpha * rad) + to[k] * Math.sin(alpha * rad))
  return Math.atan2(dot(v, east), dot(v, north)) / rad
}
const LINES = readFileSync(new URL('../fixtures/geodesy/geod3test-sample.dat', import.meta.url), 'utf8')
  .split('\n').filter(line => line.trim() && !line.startsWith('#')).map(line => line.trim().split(/\s+/).map(Number))

describe('triaxial geodesics against Karney\'s test set (400 shortest geodesics on a = √2, b = 1, c = 1/√2)', () => {
  test('the inverse problem: every length equals Karney\'s shortest, and every answer off the cut locus is certified', () => {
    let worst = 0, uncertified = 0, onCut = 0
    for (const [b1, o1, , b2, o2, , s12] of LINES) {
      const r = triaxialGeodesicInverse(CAYLEY, CAYLEY.position((ellipsoidal(b1, o1) as [number, number, number])), CAYLEY.position((ellipsoidal(b2, o2) as [number, number, number])))
      expect(r).not.toBeNull()
      worst = Math.max(worst, Math.abs(r!.distance - s12))
      // β₁ + β₂ = 0: b may lie on the cut locus of a (two shortest geodesics), where certification may stop short.
      if (b1 + b2 === 0) onCut++
      if (!r!.shortest) {uncertified++; expect(b1 + b2).toBe(0)}
    }
    console.log(`Karney's test set: ${LINES.length} pairs, length within ${worst}, ${uncertified} not certified (${onCut} with β₁ + β₂ = 0)`)
    // Measured 9.6e-13 (the radii are about 1); the integration's steps are 1/1024 of c.
    expect(worst).toBeLessThan(1e-11)
    expect(uncertified).toBeLessThanOrEqual(2)
  }, 60000)

  test('the direct problem from Karney\'s azimuth ends at his second point; the cut point comes no sooner than his length', () => {
    let worstEnd = 0, worstCut = Infinity, checked = 0
    for (const [b1, o1, a1, b2, o2, , s12] of LINES) {
      // Ellipsoidal azimuths are undefined on the umbilic segment (|β| = 90°) and at the umbilics.
      if (Math.abs(b1) === 90) continue
      const p = CAYLEY.position((ellipsoidal(b1, o1) as [number, number, number])), z = bodyAzimuth(b1, o1, a1)
      worstEnd = Math.max(worstEnd, gap(CAYLEY.surfacePoint(triaxialGeodesicDirect(CAYLEY, p, z, s12).position), ellipsoidal(b2, o2)))
      // A shortest geodesic ends at or before the cut point of its start.
      worstCut = Math.min(worstCut, triaxialGeodesicCut(CAYLEY, p, z).distance - s12)
      checked++
    }
    console.log(`direct from Karney's azimuths: ${checked} geodesics, ends within ${worstEnd}; cut distance − s12 at least ${worstCut}`)
    // Measured 1.4e-10: the finite differences that turn the ellipsoidal azimuth into the body's.
    expect(worstEnd).toBeLessThan(1e-9)
    expect(worstCut).toBeGreaterThan(-1e-9)
    expect(checked).toBeGreaterThan(300)
  }, 60000)
})

describe('the cut point', () => {
  test('a sphere: half the circumference, a conjugate point', () => {
    const R = 1e6, sphere = triaxialEllipsoid({a: R, b: R, c: R, latitude: 'planetocentric'})
    for (const azimuth of [0, 33, 90, -150]) {
      const cut = triaxialGeodesicCut(sphere, [10, 20], azimuth)
      expect(cut.kind).toBe('conjugate')
      expect(Math.abs(cut.distance - Math.PI * R)).toBeLessThan(1e-6)
    }
  })

  test('WGS84: the distance at which Karney\'s inverse first finds a shorter path, from 40° N at 13 azimuths', () => {
    const {a, f} = {a: 6378137, f: 1 / 298.257223563}, E = new Ellipsoid(a, f)
    const body = triaxialEllipsoid({a, b: a, c: a * (1 - f), latitude: 'planetographic'})
    let late = -Infinity, early = 0
    for (const azimuth of [0, 15, 30, 45, 60, 80, 88, 89.5, 90, 100, 135, 170, 179]) {
      // The true cut by bisection: the first distance at which Karney's geodesic is no longer his shortest.
      let lo = 1.99e7, hi = 2.0004e7
      for (let i = 0; i < 60; i++) {
        const t = (lo + hi) / 2, q = E.direct([0, 40], azimuth, t).position
        if (E.inverse([0, 40], q).distance < t - 1e-7) hi = t; else lo = t
      }
      const cut = triaxialGeodesicCut(body, [0, 40], azimuth)
      late = Math.max(late, cut.distance - lo); early = Math.max(early, lo - cut.distance)
    }
    console.log(`WGS84 cut points: at most ${late} m late, ${early} m early`)
    // Measured: never late beyond a micrometre; up to 9 cm early where the geodesic runs along the parallel (its
    // cut point a conjugate point, which the bisection above also locates only roughly).
    expect(late).toBeLessThan(1e-5)
    expect(early).toBeLessThan(0.5)
  })

  test('past the cut point a shorter geodesic exists, short of it the geodesic is the one found (3:2:1 and Mimas)', () => {
    const rand = random(29)
    let checked = 0
    for (const shape of [{a: 3e5, b: 2e5, c: 1e5}, {a: 207800, b: 196700, c: 190600}]) for (const latitude of ['planetocentric', 'planetographic'] as const) {
      const body = triaxialEllipsoid({...shape, latitude})
      for (let i = 0; i < 8; i++) {
        const p = [rand() * 360 - 180, rand() * 140 - 70], azimuth = rand() * 360 - 180, cut = triaxialGeodesicCut(body, p as [number, number], azimuth)
        const near = triaxialGeodesicDirect(body, p as [number, number], azimuth, 0.97 * cut.distance).position, far = triaxialGeodesicDirect(body, p as [number, number], azimuth, 1.03 * cut.distance).position
        if (Math.abs(near[1]) > 89 || Math.abs(far[1]) > 89) continue
        const before = triaxialGeodesicInverse(body, p as [number, number], near), after = triaxialGeodesicInverse(body, p as [number, number], far)
        expect(before!.shortest && after!.shortest).toBe(true)
        expect(Math.abs(before!.distance - 0.97 * cut.distance)).toBeLessThan(1e-5)
        expect(after!.distance).toBeLessThan(1.03 * cut.distance - 1e-3)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(25)
  }, 60000)

  test('arguments are checked', () => {
    expect(() => triaxialGeodesicCut(CAYLEY, [0, 90], 0)).toThrow(RangeError)
    expect(() => triaxialGeodesicCut(CAYLEY, [0, 0], NaN)).toThrow(RangeError)
    expect(() => triaxialGeodesicCut(undefined!, [0, 0], 0)).toThrow(TypeError)
  })
})
