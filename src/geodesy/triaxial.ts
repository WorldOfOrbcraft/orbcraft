import type {LonLat} from '../core/types'

// Geodesics on a triaxial ellipsoid x²/a² + y²/b² + z²/c² = 1, the body of `triaxialEllipsoid` (from /guides), in its
// coordinates: positions are planetocentric or planetographic as the body says, azimuths are degrees clockwise from
// north (the direction in which latitude grows along the meridian) in the tangent plane, distances metres.
//
// The direct problem integrates the geodesic equation in body-fixed Cartesian coordinates: a curve on the surface
// F(x) = xᵀDx − 1 = 0 (D = diag(1/a², 1/b², 1/c²)) travelled at unit speed is a geodesic when its acceleration is
// normal to the surface, ẍ = −(ẋᵀDẋ / xᵀD²x) Dx. Classical fourth-order Runge-Kutta in steps of at most 1/1024 of
// the least radius (1/64 for the intermediate guides and the search of the inverse problem), each step put back on
// the surface (the point along its ray, the velocity in the tangent plane).
//
// The cut point (0.15.8). A geodesic from A is the shortest path to each of its points up to its cut point and to
// none beyond. Itoh and Kiyohara (2004) proved Jacobi's statement that on a triaxial ellipsoid the cut locus of a
// point A that is not an umbilic is an arc of the line of curvature β = −β₁ through the point opposite A (β the
// ellipsoidal latitude of Jacobi's coordinates, axes sorted a ≥ b ≥ c; the arc's ends are conjugate points of A).
// Jacobi's solution separates β and ω, so the geodesic leaving A at an azimuth and the one leaving at its mirror
// (the component across the lines of constant β reversed) run through the same β-integral and the same length to
// the point where both reach β = −β₁ after one turn of β (a turning latitude, or the crossing of the umbilic segment
// where β is ±90°): they meet there, and that meeting is the cut point (Karney 2024, "Jacobi's solution for
// geodesics on a triaxial ellipsoid", uses this to find the shortest geodesic). `cutWatch` follows sin β along a
// geodesic and stops at that meeting, or at the first conjugate point (the reduced length m of the Jacobi equation
// m″ + K m = 0 changes sign), whichever comes first: the second also covers the geodesics that are their own
// mirror (along a line of constant β) and a sphere (a = c), where β is undefined. The code checks the condition
// along the computed geodesic; it does not prove the theorem, and its errors lean towards stopping early (a
// geodesic is then left uncertified, never certified wrongly, up to the integration error).
//
// The inverse problem shoots: Newton's method on the azimuth and the length, carried from a to b through guides on
// the great ellipse of the two points. The answer is certified shortest when b comes no later than its cut point.
// The shooting from a is tried first, then from b; if neither is certified, a search: 72 geodesics from a, each to
// its cut point, the ones that pass nearest b refined by Newton's method and certified. Every point that is not a
// cut point of a is reached by exactly one geodesic that ends before its cut point, so the search finds it unless
// its fan is too coarse. Karney's algorithm (elliptic integrals in Jacobi's coordinates) is not implemented here.

/** @internal */
export type Vec = [number, number, number]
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
/** @internal */
export const gap = (u: Vec, v: Vec) => Math.sqrt(dot(sub(u, v), sub(u, v)))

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
  /**
   * True when the geodesic is certified the shortest: its end comes no later than the cut point of its start (see
   * `triaxialGeodesicCut`). False for a geodesic that joins the points but was not shown to be the shortest.
   */
  shortest: boolean
}
/** The cut point of a geodesic: the end of its shortest part. */
export interface TriaxialGeodesicCut {
  /** Metres from the start to the cut point. */
  distance: number
  /** The cut point, in the body's coordinates. */
  position: LonLat
  /**
   * `meeting`: the geodesic leaving at the mirror azimuth meets it there with the same length; `conjugate`: the
   * first conjugate point (geodesics along a line of constant β, and a sphere).
   */
  kind: 'meeting' | 'conjugate'
}

/** North and east unit vectors of the tangent plane at a position (east = north × up). */
export function frameAt(body: TriaxialBody, at: LonLat): {north: Vec; east: Vec} {
  const north = unitOf(body.tangents(at).north)
  return {north, east: unitOf(cross(north, body.normal(at)))}
}
/** @internal */
export const along = (f: {north: Vec; east: Vec}, z: number): Vec => [0, 1, 2].map(k => f.north[k] * Math.cos(z) + f.east[k] * Math.sin(z)) as Vec
/** @internal */
export function check(body: TriaxialBody, at: LonLat, where: string) {
  if (!body || typeof body.surfacePoint !== 'function') throw new TypeError('A triaxial ellipsoid (triaxialEllipsoid from /guides) is required')
  const [lon, lat] = at
  if (!Number.isFinite(lon) || !(Math.abs(lat) < 90)) throw new RangeError(`${where}: a position with a finite longitude and a latitude strictly between the poles`)
}

/** Called after every step with the point, the velocity, the reduced length m and the distance run; true stops. */
export type Watch = (x: Vec, v: Vec, m: number, t: number) => boolean
/**
 * Integrate from a surface point along a unit tangent velocity for a length; returns the end point and velocity.
 * With a watch, the Jacobi equation m″ = −K m (K the Gaussian curvature, m(0) = 0, m′(0) = 1) is integrated
 * alongside, and the run stops after the first step the watch accepts (`t` says where).
 */
export function integrate(body: TriaxialBody, x0: Vec, v0: Vec, length: number, fineness = 1024, watch?: Watch): {x: Vec; v: Vec; t: number} {
  const D: Vec = [1 / (body.a * body.a), 1 / (body.b * body.b), 1 / (body.c * body.c)], abc2 = (body.a * body.b * body.c) ** 2
  // The acceleration, and the curvature K = 1 / (a²b²c² |Dx|⁴) in its fourth place.
  const accel = (x: Vec, v: Vec): number[] => {
    const g: Vec = [D[0] * x[0], D[1] * x[1], D[2] * x[2]], gg = dot(g, g), k = -(D[0] * v[0] * v[0] + D[1] * v[1] * v[1] + D[2] * v[2] * v[2]) / gg
    return [g[0] * k, g[1] * k, g[2] * k, 1 / (abc2 * gg * gg)]
  }
  const most = Math.min(body.a, body.b, body.c) / fineness, n = Math.max(1, Math.ceil(Math.abs(length) / most)), h = length / n
  let x = x0, v = v0, m = 0, mp = 1
  const add = (u: Vec, w: ArrayLike<number>, k: number): Vec => [u[0] + w[0] * k, u[1] + w[1] * k, u[2] + w[2] * k]
  for (let i = 0; i < n; i++) {
    const a1 = accel(x, v)
    const x2 = add(x, v, h / 2), v2 = add(v, a1, h / 2), a2 = accel(x2, v2)
    const x3 = add(x, v2, h / 2), v3 = add(v, a2, h / 2), a3 = accel(x3, v3)
    const x4 = add(x, v3, h), v4 = add(v, a3, h), a4 = accel(x4, v4)
    if (watch) {
      // m′ = mp, mp′ = −K m, with the K of each stage.
      const q1 = -a1[3] * m, m2 = m + mp * h / 2, p2 = mp + q1 * h / 2, q2 = -a2[3] * m2
      const m3 = m + p2 * h / 2, p3 = mp + q2 * h / 2, q3 = -a3[3] * m3, m4 = m + p3 * h, p4 = mp + q3 * h, q4 = -a4[3] * m4
      m += h / 6 * (mp + 2 * p2 + 2 * p3 + p4)
      mp += h / 6 * (q1 + 2 * q2 + 2 * q3 + q4)
    }
    x = [0, 1, 2].map(k => x[k] + h / 6 * (v[k] + 2 * v2[k] + 2 * v3[k] + v4[k])) as Vec
    v = [0, 1, 2].map(k => v[k] + h / 6 * (a1[k] + 2 * a2[k] + 2 * a3[k] + a4[k])) as Vec
    // Back on the surface: the point along its ray, the velocity in the tangent plane at unit speed.
    x = scaled(x, 1 / Math.sqrt(D[0] * x[0] * x[0] + D[1] * x[1] * x[1] + D[2] * x[2] * x[2]))
    const nrm = unitOf([D[0] * x[0], D[1] * x[1], D[2] * x[2]])
    v = unitOf(add(v, nrm, -dot(v, nrm)))
    if (watch && watch(x, v, m, h * (i + 1))) return {x, v, t: h * (i + 1)}
  }
  return {x, v, t: length}
}
const azimuthOf = (body: TriaxialBody, at: LonLat, v: Vec) => {
  const {north, east} = frameAt(body, at)
  return Math.atan2(dot(v, east), dot(v, north)) / rad
}

/**
 * sin β of Jacobi's ellipsoidal latitude at a surface point, axes sorted a ≥ b ≥ c (X along the longest, Z the
 * shortest): X = a cos ω √(k′² + k² cos² β), Y = b cos β sin ω, Z = c sin β √(k² + k′² sin² ω), k² = (b² − c²)/(a² − c²),
 * k′² = 1 − k². sin² β = w is the root in [0, 1] of k² w² − (k² (1 − Y²/b²) + 1 − X²/a²) w + Z²/c² = 0, taken in the
 * form without cancellation, so that sin β keeps its relative precision near β = 0. Null on a sphere.
 */
function sinBeta(body: TriaxialBody): ((p: Vec) => number) | null {
  const order = [0, 1, 2].sort((i, j) => [body.a, body.b, body.c][j] - [body.a, body.b, body.c][i]), r = order.map(i => [body.a, body.b, body.c][i])
  if (r[0] - r[2] <= 1e-12 * r[0]) return null
  const k2 = (r[1] - r[2]) * (r[1] + r[2]) / ((r[0] - r[2]) * (r[0] + r[2]))
  return p => {
    const x2 = (p[order[0]] / r[0]) ** 2, y2 = (p[order[1]] / r[1]) ** 2, z = p[order[2]] / r[2]
    if (z === 0) return 0
    const B = k2 * (1 - y2) + 1 - x2, w = 2 * z * z / (B + Math.sqrt(Math.max(0, B * B - 4 * k2 * z * z)))
    return Math.sign(z) * Math.sqrt(Math.min(1, w))
  }
}

/**
 * A watch that stops a geodesic from x0 at its cut point (see the head of this file): when sin β, after its first
 * turn, reaches −sin β₁, or when the reduced length m is no longer positive. Its `cut` says whether it stopped, and
 * `kind` why; `strict` whether the last value went past the condition rather than onto it.
 */
export function cutWatch(body: TriaxialBody, x0: Vec, scale: number) {
  const sin = sinBeta(body), s1 = sin ? sin(x0) : 0
  // A start on the umbilic segment (|β₁| = 90°) has turned already: every geodesic leaves it towards −s1.
  // g = sin β + sin β₁ at the last two points: the side of β = −β₁ from which the arrival after the turn is awaited
  // is taken two points before the turn is seen, so that an arrival inside the turn's own steps is not missed.
  let prev = s1, direction = 0, turned = Math.abs(s1) > 1 - 1e-12, side = 0, g1 = 2 * s1, g2 = 2 * s1
  const state = {cut: false, kind: 'meeting' as 'meeting' | 'conjugate', strict: false}
  const watch: Watch = (x, _v, m) => {
    // The meeting is looked for first: where both come within one step, it is the earlier (the cut point comes no
    // later than the first conjugate point).
    const conjugate = () => !(m > 1e-12 * scale) && Object.assign(state, {cut: true, kind: 'conjugate', strict: m < -1e-12 * scale}).cut
    if (!sin) return conjugate()
    const s = sin(x), d = s - prev, g = s + s1, before = g2
    prev = s; g2 = g1; g1 = g
    if (Math.abs(d) > 1e-14) {
      if (!direction) direction = Math.sign(d)
      else if (d * direction < 0) {
        direction = -direction
        if (!turned) {turned = true; side = Math.sign(before)}
      }
    }
    if (!turned) return conjugate()
    if (Math.abs(g) < 1e-9) return Object.assign(state, {cut: true, kind: 'meeting', strict: false}).cut
    if (side && Math.sign(g) !== side) return Object.assign(state, {cut: true, kind: 'meeting', strict: true}).cut
    side = Math.sign(g)
    return conjugate()
  }
  return {watch, state}
}
/** The longest any shortest path can be: half the perimeter of the plane section through the two points and the centre, at most π times the longest radius. */
const longest = (body: TriaxialBody) => Math.PI * Math.max(body.a, body.b, body.c) * 1.01

/** Whether the geodesic from x0 along v0 is still the shortest after `length` (its end at or before the cut point). */
function certified(body: TriaxialBody, x0: Vec, v0: Vec, length: number): boolean {
  const {watch, state} = cutWatch(body, x0, Math.max(body.a, body.b, body.c))
  const {t} = integrate(body, x0, v0, length, 1024, watch)
  // Stopped before the end: the cut point comes first. At the end: shortest unless it went past the condition.
  return !state.cut || (t >= length && !state.strict)
}

/**
 * The cut point of the geodesic that leaves a position at an azimuth (degrees clockwise from north) on a triaxial
 * ellipsoid from `triaxialEllipsoid`: how far the geodesic stays the shortest path to its points. It is the
 * criterion `triaxialGeodesicInverse` certifies its answers with: a geodesic from the start is the shortest to b
 * exactly when b comes no later than this distance. Found in steps of 1/1024 of the least radius, then located
 * inside the step by regula falsi; errors lean early (on WGS84: never more than 0.2 µm late, up to 9 cm early for
 * geodesics along a parallel). The start must not be a pole.
 */
export function triaxialGeodesicCut(body: TriaxialBody, start: LonLat, azimuth: number): TriaxialGeodesicCut {
  check(body, start, 'start')
  if (!Number.isFinite(azimuth)) throw new RangeError('The azimuth must be a finite number')
  const x0 = body.surfacePoint(start), v0 = along(frameAt(body, start), azimuth * rad), scale = Math.max(body.a, body.b, body.c)
  const {watch, state} = cutWatch(body, x0, scale), sin = sinBeta(body), s1 = sin ? sin(x0) : 0
  // The value that crosses zero at the cut: m, or sin β + sin β₁; remembered over the last two steps.
  let before = NaN, last = NaN, tBefore = 0, tLast = 0
  const {t} = integrate(body, x0, v0, longest(body), 1024, (x, v, m, tt) => {
    before = last; tBefore = tLast; tLast = tt
    const stop = watch(x, v, m, tt)
    last = state.kind === 'conjugate' && stop ? m : sin ? sin(x) + s1 : m
    return stop
  })
  let distance = t
  if (state.cut && before * last < 0) {
    // Regula falsi (Illinois) inside the last step, each value from a run to that distance.
    const value = (tt: number) => {
      let mm = 0
      const e = integrate(body, x0, v0, tt, 1024, (_x, _v, m) => {mm = m; return false})
      return state.kind === 'conjugate' || !sin ? mm : sin(e.x) + s1
    }
    let lo = tBefore, hi = tLast, flo = before, fhi = last, keep = 0
    for (let i = 0; i < 40 && hi - lo > 1e-14 * scale; i++) {
      const tt = lo + (hi - lo) * flo / (flo - fhi), f = value(tt)
      if (f * flo > 0) {lo = tt; flo = f; if (keep === -1) fhi /= 2; keep = -1} else {hi = tt; fhi = f; if (keep === 1) flo /= 2; keep = 1}
      distance = tt
      if (f === 0) break
    }
  } else if (state.cut && Number.isFinite(before) && before !== last) distance = tBefore + (tLast - tBefore) * Math.max(0, Math.min(1, before / (before - last)))
  const end = integrate(body, x0, v0, distance)
  return {distance, position: body.position(end.x), kind: state.kind}
}

/**
 * The end of the geodesic that leaves a position at an azimuth (degrees clockwise from north) and runs for a
 * distance in metres (negative runs backwards), on a triaxial ellipsoid from `triaxialEllipsoid`. The start must not
 * be a pole, where north is not defined.
 */
export function triaxialGeodesicDirect(body: TriaxialBody, start: LonLat, azimuth: number, distance: number): TriaxialGeodesicDirect {
  check(body, start, 'start')
  if (!Number.isFinite(azimuth) || !Number.isFinite(distance)) throw new RangeError('The azimuth and the distance must be finite numbers')
  const {x, v} = integrate(body, body.surfacePoint(start), along(frameAt(body, start), azimuth * rad), distance)
  const position = body.position(x)
  return {position, finalAzimuth: azimuthOf(body, position, v)}
}

/** How near b the end of an answer must come: a micrometre, or 1e-12 of the longest radius on a smaller body. */
export const hit = (body: TriaxialBody) => Math.min(1e-6, 1e-12 * Math.max(body.a, body.b, body.c))
/** An azimuth in degrees in (-180, 180]. */
const wrap = (azimuth: number) => {const z = ((azimuth % 360) + 540) % 360 - 180; return z === -180 ? 180 : z}
/** @internal */
export interface Shot {distance: number; z: number; v: Vec}
/**
 * Newton's method (least squares on the 3-D miss) on the azimuth z and the length s of a curve from a fixed start,
 * traced by `shoot`, until it ends within tol of the target. Null where it does not converge. @internal
 */
export function aim(shoot: (z: number, s: number) => {x: Vec; v: Vec}, target: Vec, z: number, s: number, tol: number): Shot | null {
  for (let iteration = 0; iteration < 30; iteration++) {
    const end = shoot(z, s), r = sub(end.x, target)
    if (Math.sqrt(dot(r, r)) < tol) return s > 0 ? {distance: s, z, v: end.v} : null
    // d end / d length is the velocity; d end / d azimuth by a difference. Least squares on the 3-D miss.
    const dz = 1e-7, xz = scaled(sub(shoot(z + dz, s).x, end.x), 1 / dz)
    const g11 = dot(xz, xz), g12 = dot(xz, end.v), g22 = dot(end.v, end.v), r1 = dot(xz, r), r2 = dot(end.v, r)
    const det = g11 * g22 - g12 * g12
    if (!Number.isFinite(det) || det <= 1e-24 * g11 * g22) return null
    const ddz = (g22 * r1 - g12 * r2) / det, dds = (g11 * r2 - g12 * r1) / det
    // Damped: no more than a tenth of a turn, or a tenth of the length and the miss, at once.
    const k = Math.min(1, 0.6 / Math.max(Math.abs(ddz), 1e-300), (0.1 * s + Math.sqrt(dot(r, r))) / Math.max(Math.abs(dds), 1e-300))
    z -= ddz * k; s -= dds * k
  }
  return null
}
/** A shooter for `aim`: the geodesic from pa (frame fa) at azimuth z for a length s. */
const geodesicShot = (body: TriaxialBody, pa: Vec, fa: {north: Vec; east: Vec}, fineness: number) => (z: number, s: number) => integrate(body, pa, along(fa, z), s, fineness)
/**
 * Shooting from a towards b, carried from a to b through targets spaced at most 10° apart on the great ellipse (the
 * section through the centre, a and b), each solution the guess for the next. Null where it does not converge.
 */
function shootTo(body: TriaxialBody, a: LonLat, b: LonLat): Shot | null {
  const D: Vec = [1 / (body.a * body.a), 1 / (body.b * body.b), 1 / (body.c * body.c)]
  const pa = body.surfacePoint(a), pb = body.surfacePoint(b), fa = frameAt(body, a)
  const ua = unitOf(pa), ub = unitOf(pb), angle = Math.atan2(Math.sqrt(dot(cross(ua, ub), cross(ua, ub))), dot(ua, ub))
  // The unit vector at right angles to ua in the plane of ua and ub: the great ellipse is cos t ua + sin t w.
  const w = unitOf([ub[0] - ua[0] * dot(ua, ub), ub[1] - ua[1] * dot(ua, ub), ub[2] - ua[2] * dot(ua, ub)])
  if (!w.every(Number.isFinite)) return null
  const onRay = (u: Vec): Vec => scaled(u, 1 / Math.sqrt(D[0] * u[0] * u[0] + D[1] * u[1] * u[1] + D[2] * u[2] * u[2]))
  const steps = Math.max(1, Math.ceil(angle / (10 * rad)))
  let shot: Shot | null = {distance: 0, z: Math.atan2(dot(w, fa.east), dot(w, fa.north)), v: [0, 0, 0]}
  for (let step = 1; step <= steps && shot; step++) {
    const t = angle * step / steps, last = step === steps, target = last ? pb : onRay([0, 1, 2].map(k => Math.cos(t) * ua[k] + Math.sin(t) * w[k]) as Vec)
    // The targets on the way are guides only: steps of 1/64 of the least radius and a miss of 1e-4 of the chord to them.
    shot = aim(geodesicShot(body, pa, fa, last ? 1024 : 64), target, shot.z, step === 1 ? gap(target, pa) : shot.distance, last ? hit(body) : 1e-4 * gap(target, pa))
  }
  return shot
}
/**
 * The search when shooting gives no certified geodesic: 72 geodesics from a, each followed (coarsely) to its cut
 * point; the azimuths whose geodesics pass nearest b (local minima round the circle) are refined by `aim` and
 * certified. The shortest certified one, or null.
 */
function search(body: TriaxialBody, a: LonLat, pb: Vec): Shot | null {
  const pa = body.surfacePoint(a), fa = frameAt(body, a), scale = Math.max(body.a, body.b, body.c), N = 72
  const near = Array.from({length: N}, (_, i) => {
    const z = 2 * Math.PI * i / N, {watch, state} = cutWatch(body, pa, scale)
    let best = Infinity, at = 0
    integrate(body, pa, along(fa, z), longest(body), 64, (x, v, m, t) => {
      const stop = watch(x, v, m, t)
      if (!state.cut || !state.strict) {const d = gap(x, pb); if (d < best) {best = d; at = t}}
      return stop
    })
    return {z, best, at}
  })
  const minima = near.filter((n, i) => n.best <= near[(i + N - 1) % N].best && n.best <= near[(i + 1) % N].best).sort((p, q) => p.best - q.best).slice(0, 6)
  let found: Shot | null = null
  for (const n of minima) {
    const shot = aim(geodesicShot(body, pa, fa, 1024), pb, n.z, Math.max(n.at, 1e-9 * scale), hit(body))
    if (shot && (!found || shot.distance < found.distance) && certified(body, pa, along(fa, shot.z), shot.distance)) found = shot
  }
  return found
}

/**
 * A geodesic from a to b on a triaxial ellipsoid from `triaxialEllipsoid`: its length in metres, its azimuths at
 * both ends (degrees in (-180, 180]), its end within a micrometre of b, and whether it is certified the shortest
 * (`shortest`, by the cut-point criterion of `triaxialGeodesicCut`). Found by shooting from a towards b, then from b
 * towards a, each carried along the great ellipse through the two points, and, when neither is certified, by a
 * search from a (see the head of this file). When nothing is certified the shorter geodesic found is returned with
 * `shortest: false`; null where nothing converges. Neither point may be a pole.
 */
export function triaxialGeodesicInverse(body: TriaxialBody, a: LonLat, b: LonLat): TriaxialGeodesicInverse | null {
  check(body, a, 'a'); check(body, b, 'b')
  const pa = body.surfacePoint(a), pb = body.surfacePoint(b)
  if (pa[0] === pb[0] && pa[1] === pb[1] && pa[2] === pb[2]) return {distance: 0, initialAzimuth: 0, finalAzimuth: 0, shortest: true}
  const fromA = (shot: Shot, shortest: boolean): TriaxialGeodesicInverse =>
    ({distance: shot.distance, initialAzimuth: wrap(shot.z / rad), finalAzimuth: wrap(azimuthOf(body, b, shot.v)), shortest})
  // The way back, reversed: it leaves a opposite to how it arrives there.
  const fromB = (shot: Shot, shortest: boolean): TriaxialGeodesicInverse =>
    ({distance: shot.distance, initialAzimuth: wrap(azimuthOf(body, a, shot.v) + 180), finalAzimuth: wrap(shot.z / rad + 180), shortest})
  const forth = shootTo(body, a, b)
  if (forth && certified(body, pa, along(frameAt(body, a), forth.z), forth.distance)) return fromA(forth, true)
  const back = shootTo(body, b, a)
  if (back && certified(body, pb, along(frameAt(body, b), back.z), back.distance)) return fromB(back, true)
  const found = search(body, a, pb)
  if (found) return fromA(found, true)
  if (forth && (!back || forth.distance <= back.distance)) return fromA(forth, false)
  return back ? fromB(back, false) : null
}
