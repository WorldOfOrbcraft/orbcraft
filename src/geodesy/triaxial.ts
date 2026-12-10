import type {LonLat} from '../core/types'

// Geodesics on a triaxial ellipsoid x²/a² + y²/b² + z²/c² = 1, the body of `triaxialEllipsoid` (from /guides), in its
// coordinates: positions are planetocentric or planetographic as the body says, azimuths are degrees clockwise from
// north (the direction in which latitude grows along the meridian) in the tangent plane, distances metres.
//
// The direct problem integrates the geodesic equation in body-fixed Cartesian coordinates: a curve on the surface
// F(x) = xᵀDx − 1 = 0 (D = diag(1/a², 1/b², 1/c²)) travelled at unit speed is a geodesic when its acceleration is
// normal to the surface, ẍ = −(ẋᵀDẋ / xᵀD²x) Dx. Classical fourth-order Runge-Kutta in steps of at most 1/1024 of
// the least radius (1/64 for the intermediate guides of the inverse problem), each step put back on the surface
// (the point along its ray, the velocity in the tangent plane).
//
// The inverse problem shoots: Newton's method on the azimuth and the length, carried from a to b through guides on
// the great ellipse of the two points, from both ends, the shorter taken. It finds a geodesic that joins them; on a
// triaxial body that is not proved here to be the shortest (docs/writers-triaxial-0155.md gives what was checked and
// the bounds measured), and points at or near the antipode, where many geodesics meet, may give null.
// Karney, "Geodesics on a triaxial ellipsoid and their projections" (2024) solves the inverse problem in full; this
// is not that algorithm.

type Vec = [number, number, number]
/**
 * What these functions use of a body: the shape of `triaxialEllipsoid` from /guides, which is the one to pass.
 * Stated here so that /geodesy depends on nothing but d3-geo and the core types.
 */
export interface TriaxialBody {
  readonly a: number
  readonly b: number
  readonly c: number
  surfacePoint(at: LonLat): Vec
  normal(at: LonLat): Vec
  position(point: Vec): LonLat
  tangents(at: LonLat): {east: Vec; north: Vec}
}
const rad = Math.PI / 180
const dot = (u: Vec, v: Vec) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2]
const cross = (u: Vec, v: Vec): Vec => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
const sub = (u: Vec, v: Vec): Vec => [u[0] - v[0], u[1] - v[1], u[2] - v[2]]
const scaled = (u: Vec, k: number): Vec => [u[0] * k, u[1] * k, u[2] * k]
const unitOf = (u: Vec): Vec => scaled(u, 1 / Math.sqrt(dot(u, u)))

/** The end of a geodesic. */
export interface TriaxialGeodesicDirect {
  /** Where it ends, in the body's coordinates. */
  position: LonLat
  /** Its azimuth there, in degrees clockwise from north. */
  finalAzimuth: number
}
/** A geodesic between two positions. */
export interface TriaxialGeodesicInverse {
  /** Its length in metres. */
  distance: number
  /** Azimuths at the start and at the end, in degrees clockwise from north. */
  initialAzimuth: number
  finalAzimuth: number
}

/** North and east unit vectors of the tangent plane at a position (east = north × up). */
function frameAt(body: TriaxialBody, at: LonLat): {north: Vec; east: Vec} {
  const north = unitOf(body.tangents(at).north)
  return {north, east: unitOf(cross(north, body.normal(at)))}
}
function check(body: TriaxialBody, at: LonLat, where: string) {
  if (!body || typeof body.surfacePoint !== 'function') throw new TypeError('A triaxial ellipsoid (triaxialEllipsoid from /guides) is required')
  const [lon, lat] = at
  if (!Number.isFinite(lon) || !(Math.abs(lat) < 90)) throw new RangeError(`${where}: a position with a finite longitude and a latitude strictly between the poles`)
}

/** Integrate from a surface point along a unit tangent velocity for a length; returns the end point and velocity. */
function integrate(body: TriaxialBody, x0: Vec, v0: Vec, length: number, fineness = 1024): {x: Vec; v: Vec} {
  const D: Vec = [1 / (body.a * body.a), 1 / (body.b * body.b), 1 / (body.c * body.c)]
  const accel = (x: Vec, v: Vec): Vec => {
    const g: Vec = [D[0] * x[0], D[1] * x[1], D[2] * x[2]]
    return scaled(g, -(D[0] * v[0] * v[0] + D[1] * v[1] * v[1] + D[2] * v[2] * v[2]) / dot(g, g))
  }
  const most = Math.min(body.a, body.b, body.c) / fineness, n = Math.max(1, Math.ceil(Math.abs(length) / most)), h = length / n
  let x = x0, v = v0
  const add = (u: Vec, w: Vec, k: number): Vec => [u[0] + w[0] * k, u[1] + w[1] * k, u[2] + w[2] * k]
  for (let i = 0; i < n; i++) {
    const a1 = accel(x, v)
    const x2 = add(x, v, h / 2), v2 = add(v, a1, h / 2), a2 = accel(x2, v2)
    const x3 = add(x, v2, h / 2), v3 = add(v, a2, h / 2), a3 = accel(x3, v3)
    const x4 = add(x, v3, h), v4 = add(v, a3, h), a4 = accel(x4, v4)
    x = [0, 1, 2].map(k => x[k] + h / 6 * (v[k] + 2 * v2[k] + 2 * v3[k] + v4[k])) as Vec
    v = [0, 1, 2].map(k => v[k] + h / 6 * (a1[k] + 2 * a2[k] + 2 * a3[k] + a4[k])) as Vec
    // Back on the surface: the point along its ray, the velocity in the tangent plane at unit speed.
    x = scaled(x, 1 / Math.sqrt(D[0] * x[0] * x[0] + D[1] * x[1] * x[1] + D[2] * x[2] * x[2]))
    const nrm = unitOf([D[0] * x[0], D[1] * x[1], D[2] * x[2]])
    v = unitOf(add(v, nrm, -dot(v, nrm)))
  }
  return {x, v}
}
const azimuthOf = (body: TriaxialBody, at: LonLat, v: Vec) => {
  const {north, east} = frameAt(body, at)
  return Math.atan2(dot(v, east), dot(v, north)) / rad
}

/**
 * The end of the geodesic that leaves a position at an azimuth (degrees clockwise from north) and runs for a
 * distance in metres (negative runs backwards), on a triaxial ellipsoid from `triaxialEllipsoid`. The start must not
 * be a pole, where north is not defined.
 */
export function triaxialGeodesicDirect(body: TriaxialBody, start: LonLat, azimuth: number, distance: number): TriaxialGeodesicDirect {
  check(body, start, 'start')
  if (!Number.isFinite(azimuth) || !Number.isFinite(distance)) throw new RangeError('The azimuth and the distance must be finite numbers')
  const {north, east} = frameAt(body, start), z = azimuth * rad
  const v0: Vec = [0, 1, 2].map(k => north[k] * Math.cos(z) + east[k] * Math.sin(z)) as Vec
  const {x, v} = integrate(body, body.surfacePoint(start), v0, distance)
  const position = body.position(x)
  return {position, finalAzimuth: azimuthOf(body, position, v)}
}

/** An azimuth in degrees in (-180, 180]. */
const wrap = (azimuth: number) => {const z = ((azimuth % 360) + 540) % 360 - 180; return z === -180 ? 180 : z}
/**
 * Shooting from a towards b: Newton's method (least squares on the 3-D miss) on the azimuth and the length, carried
 * from a to b through targets spaced at most 10° apart on the great ellipse (the section through the centre, a and
 * b), each solution the guess for the next. Null where it does not converge.
 */
function shootTo(body: TriaxialBody, a: LonLat, b: LonLat): {distance: number; z: number; v: Vec} | null {
  const D: Vec = [1 / (body.a * body.a), 1 / (body.b * body.b), 1 / (body.c * body.c)]
  const pa = body.surfacePoint(a), pb = body.surfacePoint(b), fa = frameAt(body, a)
  const ua = unitOf(pa), ub = unitOf(pb), angle = Math.atan2(Math.sqrt(dot(cross(ua, ub), cross(ua, ub))), dot(ua, ub))
  // The unit vector at right angles to ua in the plane of ua and ub: the great ellipse is cos t ua + sin t w.
  const w = unitOf([ub[0] - ua[0] * dot(ua, ub), ub[1] - ua[1] * dot(ua, ub), ub[2] - ua[2] * dot(ua, ub)])
  if (!w.every(Number.isFinite)) return null
  const onRay = (u: Vec): Vec => scaled(u, 1 / Math.sqrt(D[0] * u[0] * u[0] + D[1] * u[1] * u[1] + D[2] * u[2] * u[2]))
  const shoot = (zz: number, ss: number, fineness: number) => integrate(body, pa, [0, 1, 2].map(k => fa.north[k] * Math.cos(zz) + fa.east[k] * Math.sin(zz)) as Vec, ss, fineness)
  const steps = Math.max(1, Math.ceil(angle / (10 * rad)))
  let z = Math.atan2(dot(w, fa.east), dot(w, fa.north)), s = 0, end = {x: pa, v: [0, 0, 0] as Vec}
  for (let step = 1; step <= steps; step++) {
    const t = angle * step / steps, target = step === steps ? pb : onRay([0, 1, 2].map(k => Math.cos(t) * ua[k] + Math.sin(t) * w[k]) as Vec)
    if (step === 1) {const d: Vec = [target[0] - pa[0], target[1] - pa[1], target[2] - pa[2]]; s = Math.sqrt(dot(d, d))}
    // The targets on the way are guides only: steps of 1/64 of the least radius and a miss of 1e-4 of the chord to them.
    const last = step === steps, fineness = last ? 1024 : 64, tol = last ? 1e-6 : 1e-4 * Math.sqrt(dot(sub(target, pa), sub(target, pa)))
    let done = false
    for (let iteration = 0; iteration < 30 && !done; iteration++) {
      end = shoot(z, s, fineness)
      const r: Vec = [end.x[0] - target[0], end.x[1] - target[1], end.x[2] - target[2]]
      if (Math.sqrt(dot(r, r)) < tol) {done = true; break}
      // d end / d length is the velocity; d end / d azimuth by a difference. Least squares on the 3-D miss.
      const dz = 1e-7, side = shoot(z + dz, s, fineness), xz: Vec = [(side.x[0] - end.x[0]) / dz, (side.x[1] - end.x[1]) / dz, (side.x[2] - end.x[2]) / dz]
      const g11 = dot(xz, xz), g12 = dot(xz, end.v), g22 = dot(end.v, end.v), r1 = dot(xz, r), r2 = dot(end.v, r)
      const det = g11 * g22 - g12 * g12
      if (!Number.isFinite(det) || det <= 1e-24 * g11 * g22) return null
      let ddz = (g22 * r1 - g12 * r2) / det, dds = (g11 * r2 - g12 * r1) / det
      // Damped: no more than a tenth of a turn, or a tenth of the length and the step's chord, at once.
      const k = Math.min(1, 0.6 / Math.max(Math.abs(ddz), 1e-300), (0.1 * s + Math.sqrt(dot(r, r))) / Math.max(Math.abs(dds), 1e-300))
      z -= ddz * k; s -= dds * k
    }
    if (!done || !(s > 0)) return null
  }
  return {distance: s, z, v: end.v}
}

/**
 * A geodesic from a to b on a triaxial ellipsoid from `triaxialEllipsoid`: its length in metres and its azimuths at
 * both ends (degrees in (-180, 180]), its end within a micrometre of b. Found by shooting from a towards b and from
 * b towards a, each carried along the great ellipse through the two points (see `shootTo`), and the shorter of the
 * two taken. On an ellipsoid of revolution it is the shortest (checked against Karney's inverse). On a triaxial body
 * it is a geodesic that is not proved here to be the shortest: docs/writers-triaxial-0155.md gives what was checked.
 * Null where neither shooting converges, as for points at or near the antipode. Neither point may be a pole.
 */
export function triaxialGeodesicInverse(body: TriaxialBody, a: LonLat, b: LonLat): TriaxialGeodesicInverse | null {
  check(body, a, 'a'); check(body, b, 'b')
  const pa = body.surfacePoint(a), pb = body.surfacePoint(b)
  if (pa[0] === pb[0] && pa[1] === pb[1] && pa[2] === pb[2]) return {distance: 0, initialAzimuth: 0, finalAzimuth: 0}
  const forth = shootTo(body, a, b), back = shootTo(body, b, a)
  if (forth && (!back || forth.distance <= back.distance)) return {distance: forth.distance, initialAzimuth: wrap(forth.z / rad), finalAzimuth: wrap(azimuthOf(body, b, forth.v))}
  if (!back) return null
  // The way back, reversed: it leaves a opposite to how it arrives there.
  return {distance: back.distance, initialAzimuth: wrap(azimuthOf(body, a, back.v) + 180), finalAzimuth: wrap(back.z / rad + 180)}
}
