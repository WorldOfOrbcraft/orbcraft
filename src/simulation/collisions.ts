// Deterministic planar many-body gravity with continuous collision detection (docs/collisions.md).
//
// Units are the caller's: positions in any length unit L, velocities in L/s, masses in any mass unit M, time in s.
// Pair acceleration on a from b is gravity * m_b * d / (|d|^2 + softening^2)^(3/2), so `gravity` carries the units
// L^3 / (M s^2). The integrator is the velocity Verlet scheme of advanceGravity (./gravity) restricted to the plane:
// half kick, drift, force, half kick. Drifts are straight lines, so collisions inside a drift are solved exactly in
// time (swept circles, earliest first) and no speed can carry one body through another.
//
// Contacts at a relative speed above `splitSpeed` shatter both bodies into fragments returned with the impact; slower
// contacts bounce with `restitution`, or merge when `merge` is set. Free-body outcomes conserve momentum and mass.
// Fixed bodies exchange momentum with their anchors and remain intact.
// Inputs are never written. Fragments use the seeded mulberry32 of core/random, so equal inputs give equal outputs.
//
// When any input body carries `z` or `vz`, the same scheme runs in three dimensions (docs/spatial-orbits.md): spheres,
// swept-sphere contacts and fragments spread over a sphere. The planar path is untouched and gives the same values.
// `passiveIds` (both modes) keep full gravity but take part in no contact, e.g. fragments that must not shatter again.
import {mulberry32} from '../core/random'
import {orbitalFieldVelocity, validOrbitalField, type OrbitalField} from './orbitalTools'
import {debrisShares, disruptionOutcome, type DisruptionOptions, type DisruptionOutcome} from './disruption'
export {debrisShares, disruptionOutcome, type DisruptionOptions, type DisruptionOutcome, type DisruptionRegime} from './disruption'

export interface OrbitalBody {
  id:number, x:number, y:number, vx:number, vy:number, mass:number, radius:number
  /** Third coordinate, L. Any body with `z` or `vz` switches the call to three dimensions; missing values are 0. */
  z?:number
  /** Third velocity component, L/s. */
  vz?:number
}

export interface CollisionOptions {
  /** Gravitational constant in caller units, L^3/(M s^2). Default 1. Zero turns gravity off. */
  gravity?: number
  /** Plummer softening length L added to every pair distance in the force law. Default 0. */
  softening?: number
  /** Coefficient of restitution of bounces, 0 (sticky) to 1 (elastic). Default 0.5. */
  restitution?: number
  /** Relative contact speed (L/s) above which both bodies shatter. Default 75. Infinity never shatters. */
  splitSpeed?: number
  /** Most fragments of one shatter, integer 1..256. Default 12; the least is min(5, maxFragments). */
  maxFragments?: number
  /** Seed of the fragment pattern. Default 0. */
  seed?: number
  /** Below `splitSpeed`, merge the pair into one body (heavier id survives, ties to the lower id) instead of bouncing. */
  merge?: boolean
  /** Share of the impact energy carried by the fragments' motion about their centre of mass, 0..1. Default 0.5. */
  ejecta?: number
  /** Id of the first fragment of this call. Default one more than the largest input id. */
  firstFragmentId?: number
  /** Immovable, intact anchors. They exert normal gravity and deflect moving bodies. */
  fixedIds?: readonly number[]
  /** Local velocity fields sampled on both sides of the collision drift. In 3D they act in XY at the body's (x, y). */
  fields?: readonly OrbitalField[]
  /** Bodies that keep their gravity and inertia but take part in no contact (no bounce, merge, shatter or push-apart). */
  passiveIds?: readonly number[]
  /** Capture both centres and incoming velocities at swept contact. Off by default, also in predictions. */
  captureContact?: boolean
  /**
   * Decide each free contact with the scaling laws of gravity-dominated bodies (disruption.ts, Leinhardt and Stewart
   * 2012) instead of `splitSpeed` and `merge`: merge below the mutual escape speed, hit-and-run for grazing contacts
   * under the disruption threshold, otherwise a largest remnant of the predicted mass plus power-law debris. `true`
   * uses the defaults. Needs `gravity` > 0; without it the speed rules apply. Off by default.
   */
  disruption?: boolean | DisruptionOptions
}

export type OrbitalImpactKind = 'bounce' | 'merge' | 'shatter'

export interface OrbitalImpact {
  /** Source ids; `a` is the earlier of the two in the input order. */
  a: number
  b: number
  /** Contact point, on the line of centres at the surface of `a`. */
  x: number
  y: number
  /** Third coordinate of the contact point; present only in a three-dimensional call. */
  z?: number
  /** Magnitude of the relative velocity at contact, L/s. */
  speed: number
  /** Kinetic energy of the relative motion at contact, 1/2 * reduced mass * speed^2. */
  energy: number
  /** Shatter fragments (not in the returned bodies); empty for a bounce or merge. */
  fragments: OrbitalBody[]
  /** Independent snapshots, before restitution, merging or fragmentation. */
  incoming?: readonly [OrbitalBody, OrbitalBody]
  kind: OrbitalImpactKind
  /** Approach speed along the line of centres at contact, L/s (>= 0). */
  normalSpeed: number
  /** Seconds into the step at which the contact happened, 0..dt. */
  time: number
  /** Surviving id of a merge. */
  merged?: number
  /** Scaling-law outcome, present when `disruption` decided the contact. */
  disruption?: DisruptionOutcome
}

export interface CollisionStep {
  bodies: OrbitalBody[]
  impacts: OrbitalImpact[]
  /** One more than the largest id used, fragments included: pass it as `firstFragmentId` to keep ids unique. */
  nextId: number
}

interface Settings {
  gravity: number, soft2: number, restitution: number, splitSpeed: number, minFragments: number, maxFragments: number
  seed: number, merge: boolean, ejecta: number, captureContact: boolean
  fields: readonly OrbitalField[]
  disruption: DisruptionOptions | null
}

/** Structure-of-arrays world. Slots never move; merged and shattered bodies are marked dead. `solid` is alive and not
 * passive: the contact loops read it instead of `alive`. `z`, `vz` and `az` exist only in a three-dimensional world. */
interface World {
  n: number, id: number[], x: Float64Array, y: Float64Array, vx: Float64Array, vy: Float64Array
  m: Float64Array, r: Float64Array, ax: Float64Array, ay: Float64Array, t: Float64Array, ver: Uint32Array, alive: Uint8Array
  fixed: Uint8Array, solid: Uint8Array
  z: Float64Array | null, vz: Float64Array | null, az: Float64Array | null
  nextId: number
}

function settings(o: CollisionOptions = {}): Settings {
  const {gravity = 1, softening = 0, restitution = 0.5, splitSpeed = 75, maxFragments = 12, seed = 0, merge = false, ejecta = 0.5, fields = []} = o
  if (!(Number.isFinite(gravity) && gravity >= 0)) throw new RangeError('gravity must be finite and non-negative')
  if (!(Number.isFinite(softening) && softening >= 0)) throw new RangeError('softening must be finite and non-negative')
  if (!(restitution >= 0 && restitution <= 1)) throw new RangeError('restitution must be in 0..1')
  if (!(splitSpeed >= 0)) throw new RangeError('splitSpeed must be non-negative')
  if (!(Number.isInteger(maxFragments) && maxFragments >= 1 && maxFragments <= 256)) throw new RangeError('maxFragments must be an integer in 1..256')
  if (!Number.isFinite(seed)) throw new RangeError('seed must be finite')
  if (!(ejecta >= 0 && ejecta <= 1)) throw new RangeError('ejecta must be in 0..1')
  fields.forEach(validOrbitalField)
  const disruption = o.disruption === true ? {} : o.disruption ? {...o.disruption} : null
  if (disruption) for (const key of ['cStar', 'muBar', 'density'] as const) {
    const v = disruption[key]
    if (v !== undefined && !(Number.isFinite(v) && v > 0)) throw new RangeError(`disruption.${key} must be positive`)
  }
  return {gravity, soft2: softening * softening, restitution, splitSpeed, minFragments: Math.min(5, maxFragments), maxFragments, seed, merge, ejecta, fields, captureContact: !!o.captureContact, disruption}
}

function load(bodies: readonly OrbitalBody[], options?: CollisionOptions): World {
  const n = bodies.length, f = () => new Float64Array(n)
  let three = false
  for (const b of bodies) if (b.z !== undefined || b.vz !== undefined) {three = true; break}
  const w: World = {n, id: new Array<number>(n), x: f(), y: f(), vx: f(), vy: f(), m: f(), r: f(), ax: f(), ay: f(), t: f(),
    ver: new Uint32Array(n), alive: new Uint8Array(n).fill(1), fixed: new Uint8Array(n), solid: new Uint8Array(n).fill(1),
    z: three ? f() : null, vz: three ? f() : null, az: three ? f() : null, nextId: 0}
  const fixed = new Set(options?.fixedIds), passive = new Set(options?.passiveIds)
  const seen = new Set<number>()
  let top = -Infinity
  bodies.forEach((b, i) => {
    if (!Number.isSafeInteger(b.id) || seen.has(b.id)) throw new RangeError(`Body ${i}: id must be a unique safe integer`)
    if (![b.x, b.y, b.vx, b.vy].every(Number.isFinite)) throw new RangeError(`Body ${b.id}: position and velocity must be finite`)
    if (!(Number.isFinite(b.mass) && b.mass > 0 && Number.isFinite(b.radius) && b.radius > 0)) throw new RangeError(`Body ${b.id}: mass and radius must be positive`)
    seen.add(b.id); top = Math.max(top, b.id)
    w.fixed[i] = Number(fixed.has(b.id))
    w.id[i] = b.id; w.x[i] = b.x; w.y[i] = b.y; w.vx[i] = w.fixed[i] ? 0 : b.vx; w.vy[i] = w.fixed[i] ? 0 : b.vy
    w.m[i] = b.mass; w.r[i] = b.radius
    if (passive.has(b.id)) w.solid[i] = 0
    if (three) {
      const z = b.z ?? 0, vz = b.vz ?? 0
      if (!(Number.isFinite(z) && Number.isFinite(vz))) throw new RangeError(`Body ${b.id}: position and velocity must be finite`)
      w.z![i] = z; w.vz![i] = w.fixed[i] ? 0 : vz
    }
  })
  const first = options?.firstFragmentId
  if (first !== undefined && !Number.isSafeInteger(first)) throw new RangeError('firstFragmentId must be a safe integer')
  w.nextId = first ?? (n ? top + 1 : 0)
  return w
}

/** Acceleration of a small probe in the same softened field as the collision step. */
export function orbitalField(bodies: readonly OrbitalBody[], x: number, y: number,
  {gravity=1,softening=0}: Pick<CollisionOptions,'gravity'|'softening'> = {}): [number,number] {
  if (![gravity,softening,x,y].every(Number.isFinite) || gravity<0 || softening<0)
    throw new RangeError('Expected finite field coordinates, non-negative gravity and softening')
  let ax=0, ay=0
  for (const b of bodies) {
    const dx=b.x-x, dy=b.y-y, d2=Math.max(dx*dx+dy*dy,b.radius*b.radius)+softening*softening
    const k=gravity*b.mass/(d2*Math.sqrt(d2))
    ax+=dx*k
    ay+=dy*k
  }
  return [ax,ay]
}

/** orbitalField in three dimensions; a body without `z` sits at z = 0. */
export function orbitalField3(bodies: readonly OrbitalBody[], x: number, y: number, z: number,
  {gravity=1,softening=0}: Pick<CollisionOptions,'gravity'|'softening'> = {}): [number,number,number] {
  if (![gravity,softening,x,y,z].every(Number.isFinite) || gravity<0 || softening<0)
    throw new RangeError('Expected finite field coordinates, non-negative gravity and softening')
  let ax=0, ay=0, az=0
  for (const b of bodies) {
    const dx=b.x-x, dy=b.y-y, dz=(b.z ?? 0)-z, d2=Math.max(dx*dx+dy*dy+dz*dz,b.radius*b.radius)+softening*softening
    const k=gravity*b.mass/(d2*Math.sqrt(d2))
    ax+=dx*k; ay+=dy*k; az+=dz*k
  }
  return [ax,ay,az]
}

/** Instantaneous two-body circular velocity for a satellite at (x,y). Other attractors are not included.
 * In a y-down orbital plane the positive tangent at the rightmost point points down. */
export function circularLaunch(primary: OrbitalBody, satellite: Pick<OrbitalBody, 'x'|'y'|'mass'|'radius'>,
  {gravity=1,softening=0}: Pick<CollisionOptions,'gravity'|'softening'> = {}, reverse=false): [number,number] {
  const dx=satellite.x-primary.x, dy=satellite.y-primary.y, d2=dx*dx+dy*dy
  if (![d2,primary.vx,primary.vy,primary.mass,satellite.mass,primary.radius,satellite.radius,gravity,softening].every(Number.isFinite)
      || Math.sqrt(d2)<=primary.radius+satellite.radius || primary.mass<=0 || satellite.mass<0 ||
      primary.radius<0 || satellite.radius<0 || !(d2>0) || gravity<0 || softening<0)
    throw new RangeError('A circular launch requires finite, separated bodies and non-negative gravity and softening')
  const softened=d2+softening*softening
  const omega=(reverse?-1:1)*Math.sqrt(gravity*(primary.mass+satellite.mass)/(softened*Math.sqrt(softened)))
  return [primary.vx-dy*omega,primary.vy+dx*omega]
}

/** Pairwise accelerations. Overlapping pairs pull as if touching, so the force stays bounded without softening. */
function forces(w: World, s: Settings) {
  if (w.z) return forces3(w, s)
  const {n, x, y, m, r, ax, ay, alive} = w
  ax.fill(0); ay.fill(0)
  if (!s.gravity) return
  for (let i = 0; i < n; i++) if (alive[i]) for (let j = i + 1; j < n; j++) if (alive[j]) {
    const dx = x[j] - x[i], dy = y[j] - y[i], touch = r[i] + r[j]
    const d2 = Math.max(dx * dx + dy * dy, touch * touch) + s.soft2
    const k = s.gravity / (d2 * Math.sqrt(d2))
    ax[i] += k * m[j] * dx; ay[i] += k * m[j] * dy
    ax[j] -= k * m[i] * dx; ay[j] -= k * m[i] * dy
  }
}

function forces3(w: World, s: Settings) {
  const {n, x, y, m, r, ax, ay, alive} = w, z = w.z!, az = w.az!
  ax.fill(0); ay.fill(0); az.fill(0)
  if (!s.gravity) return
  for (let i = 0; i < n; i++) if (alive[i]) {
    const xi = x[i], yi = y[i], zi = z[i], mi = m[i], ri = r[i]
    let sx = 0, sy = 0, sz = 0
    for (let j = i + 1; j < n; j++) if (alive[j]) {
      const dx = x[j] - xi, dy = y[j] - yi, dz = z[j] - zi, touch = ri + r[j]
      const d2 = Math.max(dx * dx + dy * dy + dz * dz, touch * touch) + s.soft2
      const k = s.gravity / (d2 * Math.sqrt(d2)), kj = k * m[j], ki = k * mi
      sx += kj * dx; sy += kj * dy; sz += kj * dz
      ax[j] -= ki * dx; ay[j] -= ki * dy; az[j] -= ki * dz
    }
    ax[i] += sx; ay[i] += sy; az[i] += sz
  }
}

// Binary heap of candidate contacts ordered by (time, i, j); entries carry the body versions they were computed for.
interface Contact {time: number, i: number, j: number, vi: number, vj: number}
const before = (a: Contact, b: Contact) => a.time < b.time || (a.time === b.time && (a.i < b.i || (a.i === b.i && a.j < b.j)))
function push(heap: Contact[], c: Contact) {
  let k = heap.push(c) - 1
  while (k) {
    const p = (k - 1) >> 1
    if (!before(c, heap[p])) break
    heap[k] = heap[p]; k = p
  }
  heap[k] = c
}
function pop(heap: Contact[]): Contact {
  const top = heap[0], last = heap.pop()!
  if (heap.length) {
    let k = 0
    for (;;) {
      let c = 2 * k + 1
      if (c >= heap.length) break
      if (c + 1 < heap.length && before(heap[c + 1], heap[c])) c++
      if (!before(heap[c], last)) break
      heap[k] = heap[c]; k = c
    }
    heap[k] = last
  }
  return top
}

/** Earliest time in [now, end] at which i and j touch while approaching, or -1. */
function contactTime(w: World, i: number, j: number, now: number, end: number) {
  if (w.fixed[i] && w.fixed[j]) return -1
  if (w.z) return contactTime3(w, i, j, now, end)
  const {x, y, vx, vy, r, t} = w
  const dx = x[j] + vx[j] * (now - t[j]) - x[i] - vx[i] * (now - t[i])
  const dy = y[j] + vy[j] * (now - t[j]) - y[i] - vy[i] * (now - t[i])
  const wx = vx[j] - vx[i], wy = vy[j] - vy[i], R = r[i] + r[j]
  const a = wx * wx + wy * wy, b = dx * wx + dy * wy, c = dx * dx + dy * dy - R * R
  // Approaching beyond rounding: a pair left exactly at rest relative to each other must not trigger again.
  if (!(b < -1e-12 * Math.sqrt(a * (dx * dx + dy * dy)))) return -1
  if (c <= 0) return now
  const disc = b * b - a * c
  if (disc < 0) return -1
  const s = c / (-b + Math.sqrt(disc))
  return now + s <= end ? now + s : -1
}

/** contactTime for swept spheres. */
function contactTime3(w: World, i: number, j: number, now: number, end: number) {
  const {x, y, vx, vy, r, t} = w, z = w.z!, vz = w.vz!, si = now - t[i], sj = now - t[j]
  const dx = x[j] + vx[j] * sj - x[i] - vx[i] * si
  const dy = y[j] + vy[j] * sj - y[i] - vy[i] * si
  const dz = z[j] + vz[j] * sj - z[i] - vz[i] * si
  const wx = vx[j] - vx[i], wy = vy[j] - vy[i], wz = vz[j] - vz[i], R = r[i] + r[j]
  const d2 = dx * dx + dy * dy + dz * dz
  const a = wx * wx + wy * wy + wz * wz, b = dx * wx + dy * wy + dz * wz, c = d2 - R * R
  if (!(b < -1e-12 * Math.sqrt(a * d2))) return -1
  if (c <= 0) return now
  const disc = b * b - a * c
  if (disc < 0) return -1
  const s = c / (-b + Math.sqrt(disc))
  return now + s <= end ? now + s : -1
}

function schedule(w: World, heap: Contact[], i: number, now: number, end: number) {
  for (let j = 0; j < w.n; j++) if (j !== i && w.solid[j]) {
    const a = Math.min(i, j), b = Math.max(i, j), time = contactTime(w, a, b, now, end)
    if (time >= 0) push(heap, {time, i: a, j: b, vi: w.ver[a], vj: w.ver[b]})
  }
}

function moveTo(w: World, i: number, time: number) {
  if (w.z) w.z[i] += w.vz![i] * (time - w.t[i])
  w.x[i] += w.vx[i] * (time - w.t[i]); w.y[i] += w.vy[i] * (time - w.t[i]); w.t[i] = time
}

const bits = new Float64Array(3), words = new Uint32Array(bits.buffer)
function mix(h: number, v: number) {
  h = Math.imul(h ^ v, 0x9e3779b1)
  return (h ^ (h >>> 15)) >>> 0
}
/** Seed of one shatter: the option seed, both ids and the exact contact point. */
function impactSeed(seed: number, a: number, b: number, px: number, py: number, pz?: number) {
  bits[0] = px; bits[1] = py
  let h = mix(seed >>> 0, Math.floor(seed / 4294967296) >>> 0)
  for (const v of [a >>> 0, Math.floor(a / 4294967296) >>> 0, b >>> 0, Math.floor(b / 4294967296) >>> 0, words[0], words[1], words[2], words[3]]) h = mix(h, v)
  if (pz !== undefined) {bits[2] = pz; h = mix(mix(h, words[4]), words[5])}
  return h
}

/** `plan`: mass shares of a scaling-law outcome (count = its length); `internal`: kinetic energy of the fragments about
 * their centre of mass (default `ejecta * energy`). The seeded draws are the same with or without a plan. */
function shatter(w: World, s: Settings, i: number, j: number, px: number, py: number, energy: number, plan?: number[], internal = s.ejecta * energy): OrbitalBody[] {
  const {m, r} = w, M = m[i] + m[j]
  const cx = (m[i] * w.x[i] + m[j] * w.x[j]) / M, cy = (m[i] * w.y[i] + m[j] * w.y[j]) / M
  const cvx = (m[i] * w.vx[i] + m[j] * w.vx[j]) / M, cvy = (m[i] * w.vy[i] + m[j] * w.vy[j]) / M
  const volume = r[i] ** 3 + r[j] ** 3
  const random = mulberry32(impactSeed(s.seed, w.id[i], w.id[j], px, py))
  const drawn = s.minFragments + Math.floor(random() * (s.maxFragments - s.minFragments + 1)), count = plan ? plan.length : drawn
  const share: number[] = [], angle: number[] = [], speed: number[] = [], swirl: number[] = []
  let total = 0
  for (let k = 0; k < count; k++) {
    const q = 0.4 + random()
    share.push(plan ? plan[k] : q); total += share[k]
    angle.push(2 * Math.PI * (k + 0.2 * (random() - 0.5)) / count)
    speed.push(0.75 + 0.5 * random()); swirl.push(0.2 * (random() - 0.5))
  }
  const turn = 2 * Math.PI * random()
  const radius = share.map(q => Math.cbrt(volume * q / total)), largest = Math.max(...radius)
  // Neighbours are at least 0.8 * 2pi/count apart in angle, so this ring keeps every fragment clear of the others.
  const ring = count > 1 ? 1.01 * largest / Math.sin(0.8 * Math.PI / count) : 0
  const ox: number[] = [], oy: number[] = [], ux: number[] = [], uy: number[] = []
  let mox = 0, moy = 0, mux = 0, muy = 0
  for (let k = 0; k < count; k++) {
    const mk = M * share[k] / total, c = Math.cos(angle[k] + turn), sn = Math.sin(angle[k] + turn)
    ox.push(ring * c); oy.push(ring * sn)
    ux.push(speed[k] * c - swirl[k] * sn); uy.push(speed[k] * sn + swirl[k] * c)
    mox += mk * ox[k]; moy += mk * oy[k]; mux += mk * ux[k]; muy += mk * uy[k]
  }
  // Remove the mass-weighted means: the fragments keep the pair's centre of mass and momentum exactly.
  let spread = 0
  for (let k = 0; k < count; k++) {
    const mk = M * share[k] / total
    ox[k] -= mox / M; oy[k] -= moy / M; ux[k] -= mux / M; uy[k] -= muy / M
    spread += mk * (ux[k] * ux[k] + uy[k] * uy[k])
  }
  const scale = spread > 0 ? Math.sqrt(2 * internal / spread) : 0
  const fragments: OrbitalBody[] = []
  for (let k = 0; k < count; k++) fragments.push({id: w.nextId++, x: cx + ox[k], y: cy + oy[k],
    vx: cvx + scale * ux[k], vy: cvy + scale * uy[k], mass: M * share[k] / total, radius: radius[k]})
  return fragments
}

/**
 * Three-dimensional shatter. Directions are a Fibonacci sphere with seeded jitter under a seeded random rotation; the
 * radius of the shell comes from the smallest chord between directions, so every fragment starts clear of the others.
 * Velocities are radial with a seeded swirl about the rotated pole. Mass, radius^3, centre of mass and momentum are kept
 * exactly as in the plane, and the internal kinetic energy equals `ejecta * energy`.
 */
function shatter3(w: World, s: Settings, i: number, j: number, px: number, py: number, pz: number, energy: number, plan?: number[], internal = s.ejecta * energy): OrbitalBody[] {
  const {m, r, x, y, vx, vy} = w, z = w.z!, vz = w.vz!, M = m[i] + m[j]
  const cx = (m[i] * x[i] + m[j] * x[j]) / M, cy = (m[i] * y[i] + m[j] * y[j]) / M, cz = (m[i] * z[i] + m[j] * z[j]) / M
  const cvx = (m[i] * vx[i] + m[j] * vx[j]) / M, cvy = (m[i] * vy[i] + m[j] * vy[j]) / M, cvz = (m[i] * vz[i] + m[j] * vz[j]) / M
  const volume = r[i] ** 3 + r[j] ** 3
  const random = mulberry32(impactSeed(s.seed, w.id[i], w.id[j], px, py, pz))
  const drawn = s.minFragments + Math.floor(random() * (s.maxFragments - s.minFragments + 1)), count = plan ? plan.length : drawn
  // Random rotation from a uniform unit quaternion (Shoemake).
  const u1 = random(), u2 = 2 * Math.PI * random(), u3 = 2 * Math.PI * random()
  const qa = Math.sqrt(1 - u1), qb = Math.sqrt(u1)
  const q0 = qa * Math.sin(u2), q1 = qa * Math.cos(u2), q2 = qb * Math.sin(u3), q3 = qb * Math.cos(u3)
  const R00 = 1 - 2 * (q2 * q2 + q3 * q3), R01 = 2 * (q1 * q2 - q0 * q3), R02 = 2 * (q1 * q3 + q0 * q2)
  const R10 = 2 * (q1 * q2 + q0 * q3), R11 = 1 - 2 * (q1 * q1 + q3 * q3), R12 = 2 * (q2 * q3 - q0 * q1)
  const R20 = 2 * (q1 * q3 - q0 * q2), R21 = 2 * (q2 * q3 + q0 * q1), R22 = 1 - 2 * (q1 * q1 + q2 * q2)
  const pole = [R02, R12, R22]
  const share = new Float64Array(count), dir = new Float64Array(3 * count), u = new Float64Array(3 * count)
  let total = 0
  const golden = Math.PI * (3 - Math.sqrt(5))
  for (let k = 0; k < count; k++) {
    const q = 0.4 + random()
    share[k] = plan ? plan[k] : q; total += share[k]
    const h = count > 1 ? 1 - (2 * k + 1) / count : 0, rho = Math.sqrt(1 - h * h), phi = golden * k + 0.3 * (random() - 0.5)
    const lx = rho * Math.cos(phi), ly = rho * Math.sin(phi), lz = h
    const dx = R00 * lx + R01 * ly + R02 * lz, dy = R10 * lx + R11 * ly + R12 * lz, dz = R20 * lx + R21 * ly + R22 * lz
    dir[3 * k] = dx; dir[3 * k + 1] = dy; dir[3 * k + 2] = dz
    const speed = 0.75 + 0.5 * random(), swirl = 0.2 * (random() - 0.5)
    // swirl * (pole x dir) turns the burst about the pole like the planar swirl turns it about z.
    u[3 * k] = speed * dx + swirl * (pole[1] * dz - pole[2] * dy)
    u[3 * k + 1] = speed * dy + swirl * (pole[2] * dx - pole[0] * dz)
    u[3 * k + 2] = speed * dz + swirl * (pole[0] * dy - pole[1] * dx)
  }
  let largest = 0
  const radius = new Float64Array(count)
  for (let k = 0; k < count; k++) {radius[k] = Math.cbrt(volume * share[k] / total); if (radius[k] > largest) largest = radius[k]}
  let chord = Infinity
  for (let a = 0; a < count; a++) for (let b = a + 1; b < count; b++)
    chord = Math.min(chord, Math.hypot(dir[3 * a] - dir[3 * b], dir[3 * a + 1] - dir[3 * b + 1], dir[3 * a + 2] - dir[3 * b + 2]))
  const shell = count > 1 ? 1.01 * 2 * largest / chord : 0
  let mox = 0, moy = 0, moz = 0, mux = 0, muy = 0, muz = 0
  for (let k = 0; k < count; k++) {
    const mk = M * share[k] / total
    mox += mk * shell * dir[3 * k]; moy += mk * shell * dir[3 * k + 1]; moz += mk * shell * dir[3 * k + 2]
    mux += mk * u[3 * k]; muy += mk * u[3 * k + 1]; muz += mk * u[3 * k + 2]
  }
  let spread = 0
  for (let k = 0; k < count; k++) {
    const mk = M * share[k] / total
    u[3 * k] -= mux / M; u[3 * k + 1] -= muy / M; u[3 * k + 2] -= muz / M
    spread += mk * (u[3 * k] ** 2 + u[3 * k + 1] ** 2 + u[3 * k + 2] ** 2)
  }
  const scale = spread > 0 ? Math.sqrt(2 * internal / spread) : 0
  const fragments: OrbitalBody[] = []
  for (let k = 0; k < count; k++) fragments.push({id: w.nextId++,
    x: cx + shell * dir[3 * k] - mox / M, y: cy + shell * dir[3 * k + 1] - moy / M,
    vx: cvx + scale * u[3 * k], vy: cvy + scale * u[3 * k + 1], mass: M * share[k] / total, radius: radius[k],
    z: cz + shell * dir[3 * k + 2] - moz / M, vz: cvz + scale * u[3 * k + 2]})
  return fragments
}

function kick(w: World, fields: readonly OrbitalField[], seconds: number) {
  const vz = w.vz
  if (vz) {
    const az = w.az!, {n, alive, fixed} = w
    for (let i = 0; i < n; i++) if (alive[i] && !fixed[i]) vz[i] += az[i] * seconds
  }
  const {n,x,y,vx,vy,ax,ay,alive,fixed} = w
  for (let i = 0; i < n; i++) {
    if (!alive[i] || fixed[i]) continue
    vx[i] += ax[i] * seconds
    vy[i] += ay[i] * seconds
    if (fields.length) [vx[i],vy[i]] = orbitalFieldVelocity(x[i],y[i],vx[i],vy[i],fields,seconds)
  }
}

/** Watched slots of a prediction: `cx/cy/cz` hold each watched centre at its first contact of the step, NaN until then. */
interface Watch {on: Uint8Array, cx: Float64Array, cy: Float64Array, cz: Float64Array}

/** One velocity Verlet step with exact contacts inside the drift. `w.ax/ay` must hold the forces at the start. */
function step(w: World, s: Settings, dt: number, impacts: OrbitalImpact[], watch?: Watch) {
  const {n, x, y, vx, vy, m, r, alive, solid, ver, fixed} = w, z = w.z, vz = w.vz, half = dt / 2
  kick(w, s.fields, half)
  w.t.fill(0)
  const heap: Contact[] = []
  for (let i = 0; i < n; i++) if (solid[i]) for (let j = i + 1; j < n; j++) if (solid[j]) {
    const time = contactTime(w, i, j, 0, dt)
    if (time >= 0) heap.push({time, i, j, vi: ver[i], vj: ver[j]})
  }
  heap.sort((a, b) => before(a, b) ? -1 : before(b, a) ? 1 : 0)
  // Each contact leaves its pair separating; the cap only bounds pathological chains of simultaneous contacts.
  let events = 16 * n + 64
  while (heap.length && events > 0) {
    const c = pop(heap), {i, j} = c
    if (!alive[i] || !alive[j] || ver[i] !== c.vi || ver[j] !== c.vj) continue
    events--
    moveTo(w, i, c.time); moveTo(w, j, c.time)
    let dx = x[j] - x[i], dy = y[j] - y[i], dz = 0, wz = 0, d: number
    if (z) {dz = z[j] - z[i]; wz = vz![j] - vz![i]; d = Math.hypot(dx, dy, dz)} else d = Math.hypot(dx, dy)
    if (d > 0) {dx /= d; dy /= d; dz /= d} else {dx = 1; dy = 0; dz = 0}
    const wx = vx[j] - vx[i], wy = vy[j] - vy[i], M = m[i] + m[j]
    const anchor = fixed[i] || fixed[j], mu = fixed[i] ? m[j] : fixed[j] ? m[i] : m[i] * m[j] / M
    const speed = z ? Math.hypot(wx, wy, wz) : Math.hypot(wx, wy)
    const normalSpeed = Math.max(0, -(z ? wx * dx + wy * dy + wz * dz : wx * dx + wy * dy)), energy = mu * speed * speed / 2
    const px = x[i] + dx * r[i], py = y[i] + dy * r[i]
    if (watch) {
      if (watch.on[i] && Number.isNaN(watch.cx[i])) {watch.cx[i] = x[i]; watch.cy[i] = y[i]; if (z) watch.cz[i] = z[i]}
      if (watch.on[j] && Number.isNaN(watch.cx[j])) {watch.cx[j] = x[j]; watch.cy[j] = y[j]; if (z) watch.cz[j] = z[j]}
    }
    const impact: OrbitalImpact = {a: w.id[i], b: w.id[j], x: px, y: py, speed, energy, fragments: [], kind: 'bounce', normalSpeed, time: c.time}
    if (z) impact.z = z[i] + dz * r[i]
    if (s.captureContact) impact.incoming = [readBody(w,i), readBody(w,j)]
    impacts.push(impact)
    ver[i]++; ver[j]++
    let action: 'shatter' | 'merge' | 'bounce' = anchor ? 'bounce' : speed > s.splitSpeed ? 'shatter' : s.merge ? 'merge' : 'bounce'
    let plan: number[] | undefined, internal = s.ejecta * energy
    if (!anchor && s.disruption && s.gravity > 0) {
      const out = disruptionOutcome(s.gravity, m[i], r[i], m[j], r[j], speed, normalSpeed, s.disruption)
      impact.disruption = out
      if (out.regime === 'hit-and-run') action = 'bounce'
      else if (out.regime === 'merge' || out.largestFraction >= 1 - 1e-9) action = 'merge'
      else {
        action = 'shatter'
        plan = debrisShares(out.largestFraction, s.maxFragments)
        // debris leaves at up to about twice the escape speed (Leinhardt and Stewart 2012); the rest of the impact
        // energy is dissipated as heat in the remnant
        internal = Math.min(internal, 2 * (1 - out.largestFraction) * M * out.escapeSpeed ** 2)
      }
    }
    if (action === 'shatter') {
      impact.kind = 'shatter'
      impact.fragments = z ? shatter3(w, s, i, j, px, py, impact.z!, energy, plan, internal) : shatter(w, s, i, j, px, py, energy, plan, internal)
      alive[i] = alive[j] = solid[i] = solid[j] = 0
      continue
    }
    if (action === 'merge') {
      const keep = m[i] > m[j] || (m[i] === m[j] && w.id[i] < w.id[j]) ? i : j, gone = keep === i ? j : i
      x[keep] = (m[i] * x[i] + m[j] * x[j]) / M; y[keep] = (m[i] * y[i] + m[j] * y[j]) / M
      vx[keep] = (m[i] * vx[i] + m[j] * vx[j]) / M; vy[keep] = (m[i] * vy[i] + m[j] * vy[j]) / M
      if (z) {z[keep] = (m[i] * z[i] + m[j] * z[j]) / M; vz![keep] = (m[i] * vz![i] + m[j] * vz![j]) / M}
      r[keep] = Math.cbrt(r[i] ** 3 + r[j] ** 3); m[keep] = M; alive[gone] = solid[gone] = 0
      impact.kind = 'merge'; impact.merged = w.id[keep]
      schedule(w, heap, keep, c.time, dt)
      continue
    }
    const impulse = (1 + s.restitution) * normalSpeed * mu
    if (!fixed[i]) {vx[i] -= impulse * dx / m[i]; vy[i] -= impulse * dy / m[i]; if (z) vz![i] -= impulse * dz / m[i]}
    if (!fixed[j]) {vx[j] += impulse * dx / m[j]; vy[j] += impulse * dy / m[j]; if (z) vz![j] += impulse * dz / m[j]}
    schedule(w, heap, i, c.time, dt); schedule(w, heap, j, c.time, dt)
  }
  for (let i = 0; i < n; i++) if (alive[i]) moveTo(w, i, dt)
  if (z) separate3(w); else separate(w)
  forces(w, s)
  kick(w, s.fields, half)
  for (let i = 0; i < n; i++) if (alive[i] && !(Number.isFinite(x[i] + y[i] + vx[i] + vy[i]))) throw new RangeError('Collision step overflow')
  if (z) for (let i = 0; i < n; i++) if (alive[i] && !(Number.isFinite(z[i] + vz![i]))) throw new RangeError('Collision step overflow')
}

/** Pushes overlapping pairs apart along their centre line, mass-weighted so the centre of mass stays put. */
function separate(w: World) {
  const {n, x, y, m, r, solid: alive, fixed} = w
  for (let pass = 0; pass < 4; pass++) {
    let moved = false
    for (let i = 0; i < n; i++) if (alive[i]) for (let j = i + 1; j < n; j++) if (alive[j]) {
      if (fixed[i] && fixed[j]) continue
      let dx = x[j] - x[i], dy = y[j] - y[i]
      const d = Math.hypot(dx, dy), R = r[i] + r[j], overlap = R - d
      if (!(overlap > 1e-9 * R)) continue
      if (d > 0) {dx /= d; dy /= d} else {dx = 1; dy = 0}
      const M = m[i] + m[j], push = overlap * (1 + 1e-9)
      if (fixed[i]) {x[j] += dx * push; y[j] += dy * push}
      else if (fixed[j]) {x[i] -= dx * push; y[i] -= dy * push}
      else {
        x[i] -= dx * push * m[j] / M; y[i] -= dy * push * m[j] / M
        x[j] += dx * push * m[i] / M; y[j] += dy * push * m[i] / M
      }
      moved = true
    }
    if (!moved) break
  }
}

/** separate for spheres. */
function separate3(w: World) {
  const {n, x, y, m, r, solid, fixed} = w, z = w.z!
  for (let pass = 0; pass < 4; pass++) {
    let moved = false
    for (let i = 0; i < n; i++) if (solid[i]) for (let j = i + 1; j < n; j++) if (solid[j]) {
      if (fixed[i] && fixed[j]) continue
      let dx = x[j] - x[i], dy = y[j] - y[i], dz = z[j] - z[i]
      const R = r[i] + r[j], d2 = dx * dx + dy * dy + dz * dz
      if (!(d2 < R * R)) continue
      const d = Math.sqrt(d2), overlap = R - d
      if (!(overlap > 1e-9 * R)) continue
      if (d > 0) {dx /= d; dy /= d; dz /= d} else {dx = 1; dy = 0; dz = 0}
      const M = m[i] + m[j], push = overlap * (1 + 1e-9)
      if (fixed[i]) {x[j] += dx * push; y[j] += dy * push; z[j] += dz * push}
      else if (fixed[j]) {x[i] -= dx * push; y[i] -= dy * push; z[i] -= dz * push}
      else {
        const pi = push * m[j] / M, pj = push * m[i] / M
        x[i] -= dx * pi; y[i] -= dy * pi; z[i] -= dz * pi
        x[j] += dx * pj; y[j] += dy * pj; z[j] += dz * pj
      }
      moved = true
    }
    if (!moved) break
  }
}

function readBody(w: World, i: number): OrbitalBody {
  const b: OrbitalBody = {id: w.id[i], x: w.x[i], y: w.y[i], vx: w.vx[i], vy: w.vy[i], mass: w.m[i], radius: w.r[i]}
  if (w.z) {b.z = w.z[i]; b.vz = w.vz![i]}
  return b
}

function result(w: World): OrbitalBody[] {
  const out: OrbitalBody[] = []
  for (let i = 0; i < w.n; i++) if (w.alive[i]) out.push(readBody(w, i))
  return out
}

function checkStep(dt: number) {
  if (!(Number.isFinite(dt) && dt >= 0)) throw new RangeError('dt must be finite and non-negative')
}

/**
 * Advances the bodies by one step of `dt` seconds. Returns the surviving bodies in input order (fresh objects) and the
 * contacts of the step in time order. Shattered bodies leave `bodies`; their fragments are only in the impact.
 */
export function advanceCollisions(bodies: readonly OrbitalBody[], dt: number, options?: CollisionOptions): CollisionStep {
  checkStep(dt)
  const s = settings(options), w = load(bodies, options), impacts: OrbitalImpact[] = []
  if (dt > 0 && w.n) {forces(w, s); step(w, s, dt, impacts)}
  return {bodies: result(w), impacts, nextId: w.nextId}
}

export interface TrajectoryPrediction {
  /** Centre of the body at the start and after each step; the last point is the centre at first contact, if any. */
  points: [number, number][]
  /** In a three-dimensional call, the z of each point, index for index; absent in the plane. */
  depths?: number[]
  /** First contact involving the body. */
  impact?: OrbitalImpact
}

/**
 * Runs the same kernel as advanceCollisions for up to `steps` steps and records the path of body `id`, stopping at its
 * first contact (bounce, merge or shatter). Other bodies collide, merge and shatter along the way as they would.
 */
export function predictTrajectory(bodies: readonly OrbitalBody[], id: number, dt: number, steps: number, options?: CollisionOptions): TrajectoryPrediction {
  return trace(bodies, [id], dt, steps, options, 1).get(id)!
}

/**
 * predictTrajectory for several bodies from one shared integration. Watching never changes the simulation, so each
 * entry equals predictTrajectory(bodies, id, dt, steps, options) thinned to every `stride`-th step: the start, each
 * step whose number is a multiple of `stride`, the last step if it is not, and the centre at first contact (with the
 * same impact and in-step `impact.time`). The run stops once every watched body has touched something or `steps` ran
 * out. Repeated ids share one entry; an unknown id throws like predictTrajectory. Keys follow the first occurrence.
 */
export function predictTrajectories(bodies: readonly OrbitalBody[], ids: readonly number[], dt: number, steps: number,
  options?: CollisionOptions, stride = 1): Map<number, TrajectoryPrediction> {
  return trace(bodies, ids, dt, steps, options, stride)
}

function trace(bodies: readonly OrbitalBody[], ids: readonly number[], dt: number, steps: number,
  options: CollisionOptions | undefined, stride: number): Map<number, TrajectoryPrediction> {
  checkStep(dt)
  if (!(Number.isSafeInteger(steps) && steps >= 0)) throw new RangeError('steps must be a non-negative safe integer')
  if (!(Number.isSafeInteger(stride) && stride >= 1)) throw new RangeError('stride must be a positive safe integer')
  const s = settings(options), w = load(bodies, options)
  const slotOf = new Map<number, number>()
  for (let i = 0; i < w.n; i++) slotOf.set(w.id[i], i)
  const out = new Map<number, TrajectoryPrediction>()
  // Active watched slots, compacted as bodies reach their first contact, and each slot's prediction.
  const active: number[] = [], track: TrajectoryPrediction[] = []
  for (const id of ids) {
    if (out.has(id)) continue
    const k = slotOf.get(id)
    if (k === undefined) throw new RangeError(`No body with id ${id}`)
    out.set(id, track[k] = w.z ? {points: [[w.x[k], w.y[k]]], depths: [w.z[k]]} : {points: [[w.x[k], w.y[k]]]})
    active.push(k)
  }
  if (!dt || !active.length || !steps) return out
  const watch: Watch = {on: new Uint8Array(w.n), cx: new Float64Array(w.n), cy: new Float64Array(w.n), cz: new Float64Array(w.z ? w.n : 0)}
  const z = w.z
  for (const k of active) watch.on[k] = 1
  forces(w, s)
  const impacts: OrbitalImpact[] = []
  for (let n = 1; n <= steps && active.length; n++) {
    impacts.length = 0
    for (const k of active) watch.cx[k] = NaN
    step(w, s, dt, impacts, watch)
    // Impacts are in time order, so the first one naming a watched body is its first contact.
    let live = active.length
    for (const e of impacts) for (const k of [slotOf.get(e.a)!, slotOf.get(e.b)!]) if (watch.on[k]) {
      watch.on[k] = 0; live--
      track[k].points.push([watch.cx[k], watch.cy[k]]); track[k].impact = e
      if (z) track[k].depths!.push(watch.cz[k])
    }
    if (live < active.length) {
      live = 0
      for (const k of active) if (watch.on[k]) active[live++] = k
      active.length = live
    }
    if (n % stride === 0 || n === steps) for (const k of active) {
      track[k].points.push([w.x[k], w.y[k]])
      if (z) track[k].depths!.push(z[k])
    }
  }
  return out
}
