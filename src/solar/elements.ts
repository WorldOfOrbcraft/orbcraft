// Osculating conic elements from a state vector and back (`@dajiaohuang/orbcraft/solar/elements`), 0.50.
//
// The relations are the two-body ones of NAIF OSCELT and CONICS (SPICE Toolkit, oscelt.f and conics.f): the same
// element set, the same order and the same conventions for the degenerate cases, so a site that kept its own OSCELT
// port (Solar's src/engine/ephemeris/osculating.ts) can switch without changing what it stores. Units are whatever
// the caller uses, as long as they are consistent: km, km/s and km³/s², or m, m/s and m³/s². Angles are radians.
// Pure arithmetic: no catalog, no data, no allocation beyond the result.
import {eccentricAnomaly} from '../simulation/kepler'

export type Vector3Tuple = readonly [number, number, number]

/** A position and velocity in one inertial frame, relative to the attracting body. */
export interface StateVector {
  readonly position: Vector3Tuple
  readonly velocity: Vector3Tuple
}

/**
 * Osculating elements, in OSCELT order. `periapsis`, `eccentricity`, `inclination`, `node`, `argument` and
 * `meanAnomaly` with `epoch` and `mu` define the conic; the rest are derived from them for convenience.
 */
export interface OsculatingElements {
  /** Periapsis distance q (length unit). */
  readonly periapsis: number
  readonly eccentricity: number
  /** Inclination to the frame's xy plane, 0..π. */
  readonly inclination: number
  /** Longitude of the ascending node, 0..2π; 0 when the orbit lies in the xy plane. */
  readonly node: number
  /** Argument of periapsis, 0..2π; for a circular orbit 0 (periapsis at the node, or on +x when equatorial). */
  readonly argument: number
  /** Mean anomaly at `epoch` (radians; 0..2π for an ellipse, unbounded for a parabola or hyperbola). */
  readonly meanAnomaly: number
  /** Epoch of the state, in the caller's time unit (seconds unless the caller scales `mu`). */
  readonly epoch: number
  /** Gravitational parameter used (length³ / time²). */
  readonly mu: number
  /** Semi-major axis: positive for an ellipse, negative for a hyperbola, Infinity for a parabola. */
  readonly semiMajorAxis: number
  /** True anomaly at `epoch`, -π..π. */
  readonly trueAnomaly: number
  /** Mean motion (radians per time unit); for a parabola √(μ / 2q³), the rate of D + D³/3. */
  readonly meanMotion: number
  /** Orbital period; Infinity unless the orbit is an ellipse. */
  readonly period: number
}

const TAU = 2 * Math.PI
/** Below this the eccentricity is taken as 0 and the orbit as circular (OSCELT keeps 0 exactly; rounding never does). */
const CIRCULAR = 1e-11
/** Below this sin i is taken as 0 and the orbit as lying in the xy plane. */
const PLANAR = 1e-11
/** |e − 1| below this is a parabola. */
const PARABOLIC = 1e-10

const dot = (a: Vector3Tuple, b: Vector3Tuple) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vector3Tuple, b: Vector3Tuple): Vector3Tuple => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: Vector3Tuple) => Math.hypot(a[0], a[1], a[2])
const wrap = (angle: number) => { const r = angle % TAU; return r < 0 ? r + TAU : r }

/**
 * Osculating elements of a two-body conic through `state` about a body of gravitational parameter `mu`.
 * Throws for a non-positive `mu`, a zero position or a rectilinear orbit (zero angular momentum).
 */
export function osculatingElements(state: StateVector, mu: number, epoch = 0): OsculatingElements {
  if (!(mu > 0) || !Number.isFinite(mu)) throw new RangeError('osculatingElements: mu must be a positive finite number')
  const r = state.position, v = state.velocity
  const rMag = norm(r)
  if (!(rMag > 0)) throw new RangeError('osculatingElements: position must be non-zero')
  const h = cross(r, v)
  const hMag = norm(h)
  if (!(hMag > 0)) throw new RangeError('osculatingElements: rectilinear orbit (zero angular momentum)')
  const v2 = dot(v, v)
  const rv = dot(r, v)
  // Eccentricity vector e = ((v² − μ/r) r − (r·v) v) / μ.
  const c1 = (v2 - mu / rMag) / mu, c2 = rv / mu
  const eVec: Vector3Tuple = [c1 * r[0] - c2 * v[0], c1 * r[1] - c2 * v[1], c1 * r[2] - c2 * v[2]]
  let e = norm(eVec)
  // q from h² / μ = q (1 + e): no cancellation, unlike a(1 − e) near a parabola.
  const p = hMag * hMag / mu
  const periapsis = p / (1 + e)
  const inclination = Math.atan2(Math.hypot(h[0], h[1]), h[2])
  // Node vector n = z × h.
  const n: Vector3Tuple = [-h[1], h[0], 0]
  const nMag = Math.hypot(n[0], n[1])
  const planar = nMag <= PLANAR * hMag
  const node = planar ? 0 : wrap(Math.atan2(n[1], n[0]))
  // Reference direction in the orbit plane: the ascending node, or +x for an orbit in the xy plane (OSCELT).
  const ref: Vector3Tuple = planar ? [1, 0, 0] : [n[0] / nMag, n[1] / nMag, 0]
  const hUnit: Vector3Tuple = [h[0] / hMag, h[1] / hMag, h[2] / hMag]
  const refPerp = cross(hUnit, ref) // 90° ahead of ref in the direction of motion
  const angleInPlane = (a: Vector3Tuple) => Math.atan2(dot(a, refPerp), dot(a, ref))
  let argument: number, trueAnomaly: number
  if (e <= CIRCULAR) {
    e = 0
    argument = 0
    trueAnomaly = angleInPlane(r)
  } else {
    argument = wrap(angleInPlane(eVec))
    // ν from e cos ν = p/r − 1 and e sin ν = (r·v) √(p/μ) / r: well conditioned at every anomaly.
    trueAnomaly = Math.atan2(rv * Math.sqrt(p / mu) / rMag, p / rMag - 1)
  }
  const shape = conicShape(periapsis, e, mu)
  const meanAnomaly = meanFromTrue(trueAnomaly, e)
  return {
    periapsis, eccentricity: e, inclination, node, argument,
    meanAnomaly: e < 1 - PARABOLIC ? wrap(meanAnomaly) : meanAnomaly,
    epoch, mu, trueAnomaly: Math.atan2(Math.sin(trueAnomaly), Math.cos(trueAnomaly)), ...shape,
  }
}

function conicShape(q: number, e: number, mu: number) {
  if (Math.abs(e - 1) <= PARABOLIC) return {semiMajorAxis: Infinity, meanMotion: Math.sqrt(mu / (2 * q * q * q)), period: Infinity}
  const a = q / (1 - e)
  const meanMotion = Math.sqrt(mu / Math.abs(a * a * a))
  return {semiMajorAxis: a, meanMotion, period: e < 1 ? TAU / meanMotion : Infinity}
}

/** Mean anomaly from true anomaly: Kepler's equation for an ellipse, its hyperbolic form, Barker's for a parabola. */
export function meanFromTrue(trueAnomaly: number, e: number): number {
  if (Math.abs(e - 1) <= PARABOLIC) {
    const d = Math.tan(trueAnomaly / 2)
    return d + d * d * d / 3
  }
  const s = Math.sin(trueAnomaly), c = Math.cos(trueAnomaly)
  if (e < 1) {
    const E = Math.atan2(Math.sqrt(1 - e * e) * s, e + c)
    return E - e * Math.sin(E)
  }
  const sinhH = Math.sqrt(e * e - 1) * s / (1 + e * c)
  const H = Math.asinh(sinhH)
  return e * sinhH - H
}

/** True anomaly from mean anomaly (inverse of `meanFromTrue`). */
export function trueFromMean(meanAnomaly: number, e: number): number {
  if (Math.abs(e - 1) <= PARABOLIC) {
    // D³/3 + D − M = 0, Cardano: one real root.
    const w = Math.cbrt(1.5 * meanAnomaly + Math.sqrt(1 + 2.25 * meanAnomaly * meanAnomaly))
    return 2 * Math.atan(w - 1 / w)
  }
  if (e < 1) {
    const turns = Math.round(meanAnomaly / TAU) * TAU
    const E = eccentricAnomaly(meanAnomaly - turns, e)
    return turns + 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2))
  }
  const H = hyperbolicAnomaly(meanAnomaly, e)
  return 2 * Math.atan(Math.sqrt((e + 1) / (e - 1)) * Math.tanh(H / 2))
}

/** e sinh H − H = M by Newton from an asinh start (monotone, converges from either side). */
function hyperbolicAnomaly(M: number, e: number): number {
  let H = Math.asinh(M / e)
  for (let i = 0; i < 100; i++) {
    const f = e * Math.sinh(H) - H - M
    const step = f / (e * Math.cosh(H) - 1)
    H -= step
    if (Math.abs(step) <= 1e-15 * Math.max(1, Math.abs(H))) break
  }
  return H
}

/**
 * The state on the conic of `elements` at time `t` (same time unit as `elements.epoch`): CONICS. With `t` omitted the
 * state at the elements' own epoch, which reproduces the state they came from to rounding.
 */
export function stateFromElements(elements: OsculatingElements, t = elements.epoch): StateVector {
  const {periapsis: q, eccentricity: e, inclination: i, node, argument, mu} = elements
  const motion = Math.abs(e - 1) <= PARABOLIC ? Math.sqrt(mu / (2 * q * q * q)) : Math.sqrt(mu / Math.abs(Math.pow(q / (1 - e), 3)))
  const M = elements.meanAnomaly + motion * (t - elements.epoch)
  const nu = t === elements.epoch ? elements.trueAnomaly : trueFromMean(M, e)
  return stateOnConic(q, e, i, node, argument, nu, mu)
}

/** Perifocal position and velocity at true anomaly `nu`, turned by node, inclination and argument. */
export function stateOnConic(q: number, e: number, inclination: number, node: number, argument: number, nu: number, mu: number): StateVector {
  const p = q * (1 + e)
  const cn = Math.cos(nu), sn = Math.sin(nu)
  const r = p / (1 + e * cn)
  const x = r * cn, y = r * sn
  const k = Math.sqrt(mu / p)
  const vx = -k * sn, vy = k * (e + cn)
  const cO = Math.cos(node), sO = Math.sin(node), cI = Math.cos(inclination), sI = Math.sin(inclination)
  const cw = Math.cos(argument), sw = Math.sin(argument)
  // Columns of R3(−Ω) R1(−i) R3(−ω): perifocal P and Q axes.
  const P: Vector3Tuple = [cO * cw - sO * sw * cI, sO * cw + cO * sw * cI, sw * sI]
  const Q: Vector3Tuple = [-cO * sw - sO * cw * cI, -sO * sw + cO * cw * cI, cw * sI]
  return {
    position: [x * P[0] + y * Q[0], x * P[1] + y * Q[1], x * P[2] + y * Q[2]],
    velocity: [vx * P[0] + vy * Q[0], vx * P[1] + vy * Q[1], vx * P[2] + vy * Q[2]],
  }
}

/** Two-body propagation of `state` by `dt`: elements, then the conic at the new time. */
export function propagateKepler(state: StateVector, mu: number, dt: number): StateVector {
  return dt === 0 ? state : stateFromElements(osculatingElements(state, mu, 0), dt)
}
