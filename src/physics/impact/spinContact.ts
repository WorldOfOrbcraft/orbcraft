/**
 * Full 3D contacts between spinning spheres.
 *
 * Unlike `debrisContacts` (spheroids with a single spin about the depth axis) every body here carries a free 3-axis
 * angular velocity, so the spin of one piece can be about any axis and a contact exchanges all three components.
 * Pure illustrative game physics: restitution and friction coefficients are model choices, not measured values.
 *
 * Units are the caller's (length, time, mass); only the mass/length/time consistency matters. Nothing is read from or
 * written to anything but the bodies passed in, and no function here mutates its inputs: each returns new bodies.
 *
 * Model
 * - A body is a solid sphere (inertia I = k·m·r², k = `inertiaFactor`, default 2/5). With isotropic inertia and no external
 *   torque the angular velocity is constant in the world frame, so free motion is exact: x(t) = x0 + v·t, and the optional
 *   orientation quaternion advances by the rotation exp(t·ω).
 * - Swept contact: the first time two linearly moving spheres touch is the smaller root of |d + u·t| = r1 + r2 (closed
 *   form, no tunnelling at any speed).
 * - Contact point velocity is v + ω × r, so spin changes the slip speed at the contact.
 * - Normal impulse: restitution rising smoothly from 0 at `restSpeed` to `restitution`, so slow contacts are inelastic.
 * - Tangential impulse: Coulomb friction with the true 3D effective mass (lever arms perpendicular to the normal), static
 *   stick if the stopping impulse fits in the cone μs·jn, otherwise slip with μk·jn opposite to the slip direction.
 * - Rolling and twisting: an equal and opposite torque pair opposes the relative spin (tangential component = rolling,
 *   normal component = twisting), capped by μ·jn·r_eff and never overshooting zero relative spin.
 * - All impulses are equal and opposite, so linear momentum and angular momentum about any origin (m·r×v plus I·ω, all
 *   three axes) are conserved by a contact, and the energy lost splits into normal, friction and rolling parts.
 *
 * Limits: contacts are impulsive and sequential. There is no resting or sustained contact, no support or gravity, no
 * simultaneous multi-contact solve (events at the same instant are resolved one by one in id order), and the lever arms
 * use the sphere radii. Pinned bodies are stationary and non-rotating: they never move and are never written.
 */

export type SpinVec3 = [number, number, number]
/** Unit quaternion `[x, y, z, w]`, body to world. */
export type SpinQuat = [number, number, number, number]

export interface SpinBody {
  /** Integer identity. Event order, ties and the coincident-centre direction follow ids, never array order. */
  id: number
  x: number
  y: number
  /** Absent means 0; written back only when it exists or a contact changed it. Same for every optional field below. */
  z?: number
  vx: number
  vy: number
  vz?: number
  /** Angular velocity about the world axes, rad per time unit. */
  wx?: number
  wy?: number
  wz?: number
  mass: number
  radius: number
  /** I = inertiaFactor·m·r². Default 0.4 (solid sphere); valid range (0, 2/3] (2/3 is a thin shell). */
  inertiaFactor?: number
  /** Orientation, tracked only when given. */
  q?: SpinQuat
  /** Stationary, non-rotating, never written. */
  pinned?: boolean
}

export interface SpinContactOptions {
  /** Largest normal restitution, 0..1. Default 0.5. */
  restitution?: number
  /** Closing speed up to which a contact is perfectly inelastic. Default 1e-3·(r1+r2) per time unit. */
  restSpeed?: number
  /** Static friction coefficient (stick cone). Default 0.6. */
  staticFriction?: number
  /** Kinetic friction coefficient, clamped to at most the static one. Default 0.4. */
  kineticFriction?: number
  /** Rolling-resistance coefficient: torque cap = coefficient·jn·r_eff. Default 0.02. */
  rollingResistance?: number
  /** Twisting (spin about the normal) resistance coefficient. Default 0.02. */
  twistingResistance?: number
  /** Cap on contact events per step, counting events that turned out to change nothing. Default 4096. */
  maxEvents?: number
  /** Separate initial overlaps (centre of mass kept, orbital angular momentum returned to spin) before stepping. Default true. */
  separate?: boolean
}

export const SPIN_SOLID_SPHERE = 0.4
export const SPIN_RESTITUTION = 0.5
export const SPIN_STATIC_FRICTION = 0.6
export const SPIN_KINETIC_FRICTION = 0.4
export const SPIN_ROLLING_RESISTANCE = 0.02
export const SPIN_TWISTING_RESISTANCE = 0.02
export const SPIN_MAX_BODIES = 256
export const SPIN_MAX_EVENTS = 4096
const REST = 1e-3
const SEPARATE_PASSES = 8
/** Approach speed below this fraction of the relative speed is a graze or rest, not a contact. */
const CLOSE_EPS = 1e-9
/** Relative gap within which `resolveSpinPair` accepts a pair as touching. */
const CONTACT_TOL = 1e-9

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

// ---------------------------------------------------------------------------------------------------------------------
// vectors and quaternions

const add = (a: SpinVec3, b: SpinVec3): SpinVec3 => [a[0]+b[0], a[1]+b[1], a[2]+b[2]]
const sub = (a: SpinVec3, b: SpinVec3): SpinVec3 => [a[0]-b[0], a[1]-b[1], a[2]-b[2]]
const scale = (a: SpinVec3, s: number): SpinVec3 => [a[0]*s, a[1]*s, a[2]*s]
const addScaled = (a: SpinVec3, b: SpinVec3, s: number): SpinVec3 => [a[0]+b[0]*s, a[1]+b[1]*s, a[2]+b[2]*s]
const dot = (a: SpinVec3, b: SpinVec3) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const cross = (a: SpinVec3, b: SpinVec3): SpinVec3 => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]
const norm = (a: SpinVec3) => Math.hypot(a[0], a[1], a[2])

const qMul = (a: SpinQuat, b: SpinQuat): SpinQuat => [
  a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],
  a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],
  a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],
  a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]]

function qNormalize(q: SpinQuat): SpinQuat | null {
  const l = Math.hypot(q[0], q[1], q[2], q[3])
  return l > 0 && Number.isFinite(l) ? [q[0]/l, q[1]/l, q[2]/l, q[3]/l] : null
}

/** Orientation after spinning at world angular velocity `w` for `dt`: the exact rotation exp(dt·ω), renormalised. */
export function integrateSpinOrientation(q: SpinQuat, w: SpinVec3, dt: number): SpinQuat {
  const n = qNormalize(q) ?? [0, 0, 0, 1]
  const wl = norm(w), th = wl*dt
  if (!(wl > 0) || !Number.isFinite(th) || th === 0) return n
  const s = Math.sin(th/2)/wl
  return qNormalize(qMul([w[0]*s, w[1]*s, w[2]*s, Math.cos(th/2)], n)) ?? n
}

/** Rotate `v` by the body-to-world quaternion `q`. */
export function rotateBySpinOrientation(q: SpinQuat, v: SpinVec3): SpinVec3 {
  const u: SpinVec3 = [q[0], q[1], q[2]]
  const t = scale(cross(u, v), 2)
  return add(add(v, scale(t, q[3])), cross(u, t))
}

/** Direction used to separate two coincident centres, from the id pair only, so it never depends on array order. */
export function spinCoincidentDirection(a: number, b: number): SpinVec3 {
  const lo = Math.min(a, b), hi = Math.max(a, b)
  let h = Math.imul(lo|0, 0x9e3779b1) ^ Math.imul(hi|0, 0x85ebca6b)
  h = Math.imul(h ^ (h>>>15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h>>>12), 0x297a2d39)
  h ^= h>>>15
  const u = (h>>>0)/4294967296
  let g = Math.imul(h, 0x27d4eb2f)
  g ^= g>>>13
  const z = 2*((g>>>0)/4294967296)-1, s = Math.sqrt(Math.max(0, 1-z*z)), phi = u*2*Math.PI
  return [s*Math.cos(phi), s*Math.sin(phi), z]
}

// ---------------------------------------------------------------------------------------------------------------------
// internal state

interface Sim {
  src: SpinBody
  id: number
  fixed: boolean
  m: number
  invM: number
  r: number
  I: number
  invI: number
  p: SpinVec3
  v: SpinVec3
  w: SpinVec3
  q: SpinQuat | null
  orig: {p: SpinVec3; v: SpinVec3; w: SpinVec3}
}

/** Moment of inertia k·m·r², or null when the body cannot be used (non-finite, non-positive, factor out of range). */
export function spinInertia(b: SpinBody): number | null {
  const k = b.inertiaFactor ?? SPIN_SOLID_SPHERE
  if (!(finite(b.mass) && b.mass > 0 && finite(b.radius) && b.radius > 0 && finite(k) && k > 0 && k <= 2/3+1e-12)) return null
  return k*b.mass*b.radius*b.radius
}

function simOf(b: SpinBody): Sim | null {
  const I = spinInertia(b)
  if (I === null || !Number.isInteger(b.id)) return null
  const p: SpinVec3 = [b.x, b.y, b.z ?? 0], v: SpinVec3 = [b.vx, b.vy, b.vz ?? 0], w: SpinVec3 = [b.wx ?? 0, b.wy ?? 0, b.wz ?? 0]
  if (![...p, ...v, ...w].every(finite)) return null
  let q: SpinQuat | null = null
  if (b.q !== undefined) {
    if (!Array.isArray(b.q) || b.q.length !== 4 || !b.q.every(finite)) return null
    q = qNormalize(b.q)
    if (!q) return null
  }
  const fixed = !!b.pinned
  const s: Sim = {src: b, id: b.id, fixed, m: b.mass, invM: fixed ? 0 : 1/b.mass, r: b.radius, I, invI: fixed ? 0 : 1/I,
    p, v: fixed ? [0, 0, 0] : v, w: fixed ? [0, 0, 0] : w, q, orig: {p: [...p], v: [...v], w: [...w]}}
  return s
}

/** Eligible, uniquely identified sims in id order, capped at SPIN_MAX_BODIES (lowest ids). */
function liveSims(bodies: readonly SpinBody[]): Sim[] {
  const eligible: Sim[] = []
  const uses = new Map<number, number>()
  for (const b of bodies) {
    const s = simOf(b)
    if (s) { eligible.push(s); uses.set(s.id, (uses.get(s.id) ?? 0)+1) }
  }
  const sims = eligible.filter(s => uses.get(s.id) === 1)
  sims.sort((a, b) => a.id-b.id)
  return sims.length > SPIN_MAX_BODIES ? sims.slice(0, SPIN_MAX_BODIES) : sims
}

function writeBack(bodies: readonly SpinBody[], sims: readonly Sim[]): SpinBody[] {
  const by = new Map<SpinBody, Sim>()
  for (const s of sims) by.set(s.src, s)
  return bodies.map(b => {
    const s = by.get(b)
    const out: SpinBody = {...b}
    if (!s) return out
    if (b.q) out.q = [...b.q]
    if (s.fixed) return out
    out.x = s.p[0]; out.y = s.p[1]; out.vx = s.v[0]; out.vy = s.v[1]
    const set = (key: 'z' | 'vz' | 'wx' | 'wy' | 'wz', value: number, orig: number) => { if (b[key] !== undefined || value !== orig) out[key] = value }
    set('z', s.p[2], s.orig.p[2]); set('vz', s.v[2], s.orig.v[2])
    set('wx', s.w[0], s.orig.w[0]); set('wy', s.w[1], s.orig.w[1]); set('wz', s.w[2], s.orig.w[2])
    if (b.q && s.q) out.q = [...s.q]
    return out
  })
}

const simEnergy = (s: Sim) => s.m*dot(s.v, s.v)/2+s.I*dot(s.w, s.w)/2

interface Resolved {
  restitution: number
  restSpeed: number | undefined
  mus: number
  muk: number
  roll: number
  twist: number
  maxEvents: number
  separate: boolean
}

const pick = (v: number | undefined, d: number, lo: number, hi: number) => finite(v) ? Math.min(Math.max(v, lo), hi) : d

function resolveOptions(o: SpinContactOptions = {}): Resolved {
  const mus = pick(o.staticFriction, SPIN_STATIC_FRICTION, 0, Infinity)
  return {
    restitution: pick(o.restitution, SPIN_RESTITUTION, 0, 1),
    restSpeed: finite(o.restSpeed) && o.restSpeed >= 0 ? o.restSpeed : undefined,
    mus, muk: Math.min(pick(o.kineticFriction, SPIN_KINETIC_FRICTION, 0, Infinity), mus),
    roll: pick(o.rollingResistance, SPIN_ROLLING_RESISTANCE, 0, Infinity),
    twist: pick(o.twistingResistance, SPIN_TWISTING_RESISTANCE, 0, Infinity),
    maxEvents: finite(o.maxEvents) ? Math.max(0, Math.min(Math.floor(o.maxEvents), 1e6)) : SPIN_MAX_EVENTS,
    separate: o.separate !== false,
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// swept contact time

export interface SpinTOI {
  /** Time in [0, dt] at which the surfaces first touch; 0 when they already overlap while closing. */
  time: number
  /** Unit contact normal from `a` towards `b` at that time. */
  normal: SpinVec3
  /** Contact point at that time, midway through the overlap. */
  point: SpinVec3
  /** Approach speed along the normal at that time. */
  closingSpeed: number
  /** True when the spheres already overlapped at the start. */
  overlapping: boolean
}

interface Hit { t: number; n: SpinVec3; closing: number; overlapping: boolean }

function hitOf(a: Sim, b: Sim, dt: number): Hit | null {
  if (a.fixed && b.fixed) return null
  const d = sub(b.p, a.p), u = sub(b.v, a.v), R = a.r+b.r
  const uu = dot(u, u)
  if (!(uu > 0)) return null
  const speed = Math.sqrt(uu), dist = norm(d), bq = dot(d, u)
  const c = (dist-R)*(dist+R)
  if (c <= 0) {
    const n: SpinVec3 = dist > 1e-12*R ? scale(d, 1/dist) : spinCoincidentDirection(a.id, b.id)
    const closing = -dot(u, n)
    return closing > CLOSE_EPS*speed ? {t: 0, n, closing, overlapping: true} : null
  }
  if (!(bq < 0)) return null
  const disc = bq*bq-uu*c
  if (!(disc >= 0)) return null
  const root = Math.sqrt(disc)
  const t = c/(-bq+root)
  if (!(t >= 0 && t <= dt)) return null
  const closing = root/R
  if (!(closing > CLOSE_EPS*speed)) return null
  const at = addScaled(d, u, t), l = norm(at)
  if (!(l > 0)) return null
  return {t, n: scale(at, 1/l), closing, overlapping: false}
}

/**
 * First contact of two linearly moving spheres within `[0, dt]` (spin does not change the centre path), or null when
 * they do not touch, only graze, separate, or either body is ineligible. Reads only.
 */
export function sweptSphereTOI(a: SpinBody, b: SpinBody, dt: number): SpinTOI | null {
  const i = simOf(a), j = simOf(b)
  if (!i || !j || !(finite(dt) && dt >= 0)) return null
  const h = hitOf(i, j, dt)
  if (!h) return null
  const pa = addScaled(i.p, i.v, h.t), pb = addScaled(j.p, j.v, h.t)
  const overlap = i.r+j.r-norm(sub(pb, pa))
  return {time: h.t, normal: h.n, point: addScaled(pa, h.n, i.r-overlap/2), closingSpeed: h.closing, overlapping: h.overlapping}
}

// ---------------------------------------------------------------------------------------------------------------------
// contact velocities

/** Velocity of the material point at world position `point` of a spinning body: v + ω × (point − x). */
export function contactPointVelocity(b: SpinBody, point: SpinVec3): SpinVec3 {
  const p: SpinVec3 = [b.x, b.y, b.z ?? 0], v: SpinVec3 = [b.vx, b.vy, b.vz ?? 0], w: SpinVec3 = [b.wx ?? 0, b.wy ?? 0, b.wz ?? 0]
  return add(v, cross(w, sub(point, p)))
}

export interface SpinContactVelocities {
  normal: SpinVec3
  point: SpinVec3
  /** Velocity of b's surface point relative to a's at the contact point. */
  relative: SpinVec3
  /** Component along the normal; negative while closing. */
  normalSpeed: number
  /** Tangential (slip) velocity at the contact point. */
  slip: SpinVec3
  slipSpeed: number
}

/** Contact-point velocities of two bodies, using the lever arms ±r·n. Null when either is ineligible. Reads only. */
export function contactVelocities(a: SpinBody, b: SpinBody): SpinContactVelocities | null {
  const i = simOf(a), j = simOf(b)
  if (!i || !j) return null
  const d = sub(j.p, i.p), dist = norm(d)
  const n: SpinVec3 = dist > 1e-12*(i.r+j.r) ? scale(d, 1/dist) : spinCoincidentDirection(i.id, j.id)
  const rel = relativeVelocity(i, j, scale(n, i.r), scale(n, -j.r))
  const vn = dot(rel, n), slip = sub(rel, scale(n, vn))
  return {normal: n, point: addScaled(i.p, n, i.r-(i.r+j.r-dist)/2), relative: rel, normalSpeed: vn, slip, slipSpeed: norm(slip)}
}

const relativeVelocity = (a: Sim, b: Sim, ra: SpinVec3, rb: SpinVec3): SpinVec3 =>
  sub(add(b.v, cross(b.w, rb)), add(a.v, cross(a.w, ra)))

// ---------------------------------------------------------------------------------------------------------------------
// the contact solve

/**
 * Normal restitution as a function of closing speed: 0 up to `restSpeed`, then e·(1 − (restSpeed/speed)²), continuous at
 * the lower bound and tending to `e` for fast contacts.
 */
export function spinRestitution(speed: number, e: number, restSpeed: number): number {
  const rest = finite(restSpeed) && restSpeed > 0 ? restSpeed : 0
  if (!(speed > rest)) return 0
  const x = rest/speed
  return Math.min(Math.max(e, 0), 1)*(1-x*x)
}

export interface SpinFriction {
  /** `none` when there was no slip or no normal impulse. */
  mode: 'none' | 'stick' | 'slip'
  /** Magnitude of the tangential impulse. */
  impulse: number
  /** Slip speed at the contact point before friction. */
  slipSpeed: number
  /** Unit slip direction (the friction impulse on b is opposite). */
  direction: SpinVec3
}

export interface SpinEnergyLoss {
  normal: number
  friction: number
  rolling: number
  total: number
}

export interface SpinContactReport {
  normal: SpinVec3
  point: SpinVec3
  closingSpeed: number
  restitution: number
  normalImpulse: number
  friction: SpinFriction
  /** Magnitude of the rolling (tangential relative spin) angular impulse. */
  rollingImpulse: number
  /** Magnitude of the twisting (relative spin about the normal) angular impulse. */
  twistingImpulse: number
  loss: SpinEnergyLoss
}

const pairEnergy = (a: Sim, b: Sim) => simEnergy(a)+simEnergy(b)

/** Solve one touching pair along unit normal `n` (a towards b). Null when they are not closing. Mutates the sims. */
function solveContact(a: Sim, b: Sim, n: SpinVec3, o: Resolved): SpinContactReport | null {
  const winv = a.invM+b.invM
  if (!(winv > 0)) return null
  const ra = scale(n, a.r), rb = scale(n, -b.r)
  const vn = dot(relativeVelocity(a, b, ra, rb), n)
  if (!(vn < 0)) return null
  const speed = -vn
  const dist = norm(sub(b.p, a.p))
  const point = addScaled(a.p, n, a.r-(a.r+b.r-dist)/2)
  const e = spinRestitution(speed, o.restitution, o.restSpeed ?? REST*(a.r+b.r))
  const E0 = pairEnergy(a, b)
  const jn = (1+e)*speed/winv
  a.v = addScaled(a.v, n, -jn*a.invM); b.v = addScaled(b.v, n, jn*b.invM)
  const E1 = pairEnergy(a, b)

  // Coulomb friction at the contact point, true 3D effective mass (lever arms are perpendicular to any tangent).
  const rel = relativeVelocity(a, b, ra, rb)
  const vt = sub(rel, scale(n, dot(rel, n))), slipSpeed = norm(vt)
  const friction: SpinFriction = {mode: 'none', impulse: 0, slipSpeed, direction: [0, 0, 0]}
  if (slipSpeed > 0 && jn > 0) {
    const t = scale(vt, 1/slipSpeed)
    const kt = winv+a.invI*a.r*a.r+b.invI*b.r*b.r
    const stick = slipSpeed/kt
    const mode = stick <= o.mus*jn ? 'stick' : 'slip'
    const jt = mode === 'stick' ? stick : o.muk*jn
    if (jt > 0) {
      const pb = scale(t, -jt)
      b.v = addScaled(b.v, pb, b.invM); a.v = addScaled(a.v, pb, -a.invM)
      b.w = addScaled(b.w, cross(rb, pb), b.invI); a.w = addScaled(a.w, cross(ra, scale(pb, -1)), a.invI)
    }
    friction.mode = mode; friction.impulse = jt; friction.direction = t
  }
  const E2 = pairEnergy(a, b)

  // Rolling and twisting resistance: equal and opposite torques on the relative spin, never past zero.
  const isum = a.invI+b.invI
  const reff = a.r*b.r/(a.r+b.r)
  let rollingImpulse = 0, twistingImpulse = 0
  if (isum > 0) {
    const dw = sub(b.w, a.w), wn = dot(dw, n), wroll = sub(dw, scale(n, wn)), rl = norm(wroll)
    if (rl > 0 && o.roll > 0) {
      rollingImpulse = Math.min(rl/isum, o.roll*jn*reff)
      const torque = scale(wroll, -rollingImpulse/rl)
      b.w = addScaled(b.w, torque, b.invI); a.w = addScaled(a.w, torque, -a.invI)
    }
    if (wn !== 0 && o.twist > 0) {
      twistingImpulse = Math.min(Math.abs(wn)/isum, o.twist*jn*reff)
      const torque = scale(n, -Math.sign(wn)*twistingImpulse)
      b.w = addScaled(b.w, torque, b.invI); a.w = addScaled(a.w, torque, -a.invI)
    }
  }
  const E3 = pairEnergy(a, b)
  return {normal: n, point, closingSpeed: speed, restitution: e, normalImpulse: jn, friction, rollingImpulse, twistingImpulse,
    loss: {normal: E0-E1, friction: E1-E2, rolling: E2-E3, total: E0-E3}}
}

export interface SpinPairResult {
  a: SpinBody
  b: SpinBody
  report: SpinContactReport
}

/**
 * Resolve the contact of two bodies that touch (within a 1e-9 relative gap) or overlap and are closing. Returns the two
 * new bodies and the report, or null when either is ineligible, they are apart, or they are not approaching. Inputs are
 * never written.
 */
export function resolveSpinPair(a: SpinBody, b: SpinBody, options?: SpinContactOptions): SpinPairResult | null {
  const i = simOf(a), j = simOf(b)
  if (!i || !j || i.id === j.id) return null
  const d = sub(j.p, i.p), dist = norm(d), R = i.r+j.r
  if (dist > R*(1+CONTACT_TOL)) return null
  const n: SpinVec3 = dist > 1e-12*R ? scale(d, 1/dist) : spinCoincidentDirection(i.id, j.id)
  const report = solveContact(i, j, n, resolveOptions(options))
  if (!report) return null
  const out = writeBack([a, b], [i, j])
  return {a: out[0], b: out[1], report}
}

// ---------------------------------------------------------------------------------------------------------------------
// diagnostics

export interface SpinEnergy {
  translational: number
  rotational: number
  total: number
}

/** Kinetic energy split into translation and spin of every eligible body (pinned bodies are stationary: zero). */
export function spinEnergy(bodies: readonly SpinBody[]): SpinEnergy {
  let t = 0, r = 0
  for (const b of bodies) {
    const s = simOf(b)
    if (s) { t += s.m*dot(s.v, s.v)/2; r += s.I*dot(s.w, s.w)/2 }
  }
  return {translational: t, rotational: r, total: t+r}
}

/** Total linear momentum of the eligible bodies. */
export function spinLinearMomentum(bodies: readonly SpinBody[]): SpinVec3 {
  let sum: SpinVec3 = [0, 0, 0]
  for (const b of bodies) {
    const s = simOf(b)
    if (s) sum = addScaled(sum, s.v, s.m)
  }
  return sum
}

/** Total angular momentum about `origin` (default 0): orbital m·(x−o)×v plus spin I·ω, all three axes. */
export function spinAngularMomentum(bodies: readonly SpinBody[], origin: SpinVec3 = [0, 0, 0]): SpinVec3 {
  let sum: SpinVec3 = [0, 0, 0]
  for (const b of bodies) {
    const s = simOf(b)
    if (!s) continue
    sum = add(sum, scale(cross(sub(s.p, origin), s.v), s.m))
    sum = addScaled(sum, s.w, s.I)
  }
  return sum
}

// ---------------------------------------------------------------------------------------------------------------------
// overlap separation

/** Separate overlapping pairs about their centre of mass; returns the (signed) change in kinetic energy it caused. */
function separateSims(sims: Sim[]): number {
  const e0 = sims.reduce((s, x) => s+simEnergy(x), 0)
  for (let pass = 0; pass < SEPARATE_PASSES; pass++) {
    let moved = false
    for (let i = 0; i < sims.length; i++) for (let j = i+1; j < sims.length; j++) {
      const a = sims[i], b = sims[j]
      if (a.fixed && b.fixed) continue
      const d = sub(b.p, a.p), dist = norm(d), R = a.r+b.r
      const overlap = R-dist
      if (!(overlap > 1e-12*R)) continue
      const n: SpinVec3 = dist > 1e-12*R ? scale(d, 1/dist) : spinCoincidentDirection(a.id, b.id)
      const ws = a.invM+b.invM
      const da = scale(n, -overlap*a.invM/ws), db = scale(n, overlap*b.invM/ws)
      a.p = add(a.p, da); b.p = add(b.p, db)
      moved = true
      if (!a.fixed && !b.fixed) {
        // The shift changes the orbital angular momentum about the origin; hand it back to both spins equally.
        const dl = add(scale(cross(da, a.v), a.m), scale(cross(db, b.v), b.m))
        const dw = scale(dl, -1/(a.I+b.I))
        if (dw.every(finite)) { a.w = add(a.w, dw); b.w = add(b.w, dw) }
      }
    }
    if (!moved) break
  }
  return sims.reduce((s, x) => s+simEnergy(x), 0)-e0
}

/**
 * Resolve initial overlaps without touching velocities: pairs are pushed apart along the centre line about their centre
 * of mass (a pinned body does not move), and the orbital angular momentum the shift changes is returned to the two spins
 * equally. Returns new bodies and the signed kinetic-energy change of that return. Inputs are never written.
 */
export function separateSpinOverlaps(bodies: readonly SpinBody[]): {bodies: SpinBody[]; energyChange: number} {
  const sims = liveSims(bodies)
  const energyChange = separateSims(sims)
  return {bodies: writeBack(bodies, sims), energyChange}
}

// ---------------------------------------------------------------------------------------------------------------------
// continuous stepping

export interface SpinEvent extends SpinContactReport {
  /** Time since the start of the step. */
  time: number
  /** Ids of the pair, `a` < `b`. */
  a: number
  b: number
}

export interface SpinStepResult {
  /** New bodies in the input order; inputs are never written. */
  bodies: SpinBody[]
  events: SpinEvent[]
  /** True when the event cap was hit, so the remaining time was advanced without further contacts. */
  truncated: boolean
  /** Ids that took no part (ineligible, duplicated or beyond SPIN_MAX_BODIES). */
  skipped: number[]
  budget: {
    before: SpinEnergy
    after: SpinEnergy
    /** Sum of the energy lost in the events. */
    loss: SpinEnergyLoss
    /** Signed energy change of the initial overlap separation. */
    separation: number
  }
}

/** Energy of the sims; `original` reads the state they were created from. */
function energyOf(sims: readonly Sim[], original: boolean): SpinEnergy {
  let t = 0, r = 0
  for (const s of sims) {
    const v = original && !s.fixed ? s.orig.v : s.v, w = original && !s.fixed ? s.orig.w : s.w
    t += s.m*dot(v, v)/2; r += s.I*dot(w, w)/2
  }
  return {translational: t, rotational: r, total: t+r}
}

function advance(sims: Sim[], t: number): void {
  if (!(t > 0)) return
  for (const s of sims) {
    if (s.fixed) continue
    s.p = addScaled(s.p, s.v, t)
    if (s.q) s.q = integrateSpinOrientation(s.q, s.w, t)
  }
}

/**
 * Advance the bodies by `dt` with swept contacts: find the earliest touching pair, move everything to that instant
 * (centres linearly, orientations by the exact spin rotation), resolve the contact, and repeat until the step is used up.
 * Ties go to the lower id pair. Deterministic and independent of array order. At most SPIN_MAX_BODIES bodies (lowest
 * ids) take part and each event scan is O(n²).
 */
export function stepSpinContacts(bodies: readonly SpinBody[], dt: number, options?: SpinContactOptions): SpinStepResult {
  const o = resolveOptions(options)
  const sims = liveSims(bodies)
  const live = new Set(sims.map(s => s.src))
  const skipped = bodies.filter(b => !live.has(b)).map(b => b.id).filter(finite)
  const before = energyOf(sims, true)
  const loss: SpinEnergyLoss = {normal: 0, friction: 0, rolling: 0, total: 0}
  const events: SpinEvent[] = []
  let separation = 0, truncated = false
  if (finite(dt) && dt > 0 && sims.length > 0) {
    if (o.separate) separation = separateSims(sims)
    let remaining = dt, clock = 0, attempts = 0
    while (remaining > 0) {
      let best: {t: number; n: SpinVec3; a: Sim; b: Sim} | null = null
      for (let i = 0; i < sims.length; i++) for (let j = i+1; j < sims.length; j++) {
        const h = hitOf(sims[i], sims[j], remaining)
        if (h && (!best || h.t < best.t)) best = {t: h.t, n: h.n, a: sims[i], b: sims[j]}
      }
      if (!best) { advance(sims, remaining); break }
      if (attempts++ >= o.maxEvents) { truncated = true; advance(sims, remaining); break }
      advance(sims, best.t)
      clock += best.t; remaining -= best.t
      const report = solveContact(best.a, best.b, best.n, o)
      if (!report) continue
      events.push({...report, time: clock, a: best.a.id, b: best.b.id})
      loss.normal += report.loss.normal; loss.friction += report.loss.friction; loss.rolling += report.loss.rolling; loss.total += report.loss.total
    }
  }
  const out = writeBack(bodies, sims)
  return {bodies: out, events, truncated, skipped, budget: {before, after: energyOf(sims, false), loss, separation}}
}
