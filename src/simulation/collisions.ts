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
// 0.29 (docs/sim-0290.md): `passiveGravity: 'sources'` drops the passive-passive pairs from the force sum, and
// `passiveContact: 'merge'` lets a passive body fall into a solid one through the same swept contact test. Both default
// to the 0.28 behaviour. `createCollisionStepper` keeps the world between steps and reuses the step-end forces.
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
  /**
   * Gravity of passive bodies. `'full'` (default) keeps every pair. `'sources'` drops the pairs in which both bodies
   * are passive: a passive body is pulled by, and pulls back on, every non-passive body only, so the work is
   * O(N_solid x N) instead of O(N^2). Momentum and angular momentum stay exact; the conserved energy is the one whose
   * potential omits the passive-passive pairs (docs/sim-0290.md, section 2).
   */
  passiveGravity?: 'full' | 'sources'
  /**
   * Contacts of passive bodies. `'none'` (default) keeps them out of every contact. `'merge'` absorbs a passive body
   * into a non-passive one it touches inside the drift: the same swept-sphere test as solid contacts, so no speed
   * carries it through, and a passive body that starts the step inside a solid one is absorbed at once. Mass, centre
   * of mass and momentum are kept; the solid keeps its id and its radius grows with the added volume. A fixed solid
   * keeps its position and zero velocity. Passive bodies never touch each other. The impact has kind `'merge'`.
   */
  passiveContact?: 'none' | 'merge'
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
  /** passiveGravity 'sources' */
  sources: boolean
  /** passiveContact 'merge' */
  absorb: boolean
}

/** Structure-of-arrays world. Slots never move within a step; merged and shattered bodies are marked dead. `solid` is
 * alive and not passive: the contact loops read it instead of `alive`. `passive` marks passive slots whether alive or
 * not. `z`, `vz` and `az` exist only in a three-dimensional world. Arrays may be longer than `n` (stepper capacity). */
interface World {
  n: number, id: number[], x: Float64Array, y: Float64Array, vx: Float64Array, vy: Float64Array
  m: Float64Array, r: Float64Array, ax: Float64Array, ay: Float64Array, t: Float64Array, ver: Uint32Array, alive: Uint8Array
  fixed: Uint8Array, solid: Uint8Array, passive: Uint8Array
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
  const {passiveGravity = 'full', passiveContact = 'none'} = o
  if (passiveGravity !== 'full' && passiveGravity !== 'sources') throw new RangeError("passiveGravity must be 'full' or 'sources'")
  if (passiveContact !== 'none' && passiveContact !== 'merge') throw new RangeError("passiveContact must be 'none' or 'merge'")
  const disruption = o.disruption === true ? {} : o.disruption ? {...o.disruption} : null
  if (disruption) for (const key of ['cStar', 'muBar', 'density'] as const) {
    const v = disruption[key]
    if (v !== undefined && !(Number.isFinite(v) && v > 0)) throw new RangeError(`disruption.${key} must be positive`)
  }
  return {gravity, soft2: softening * softening, restitution, splitSpeed, minFragments: Math.min(5, maxFragments), maxFragments, seed, merge, ejecta, fields, captureContact: !!o.captureContact, disruption,
    sources: passiveGravity === 'sources', absorb: passiveContact === 'merge'}
}

function alloc(capacity: number, three: boolean): World {
  const f = () => new Float64Array(capacity)
  return {n: 0, id: [], x: f(), y: f(), vx: f(), vy: f(), m: f(), r: f(), ax: f(), ay: f(), t: f(),
    ver: new Uint32Array(capacity), alive: new Uint8Array(capacity), fixed: new Uint8Array(capacity), solid: new Uint8Array(capacity),
    passive: new Uint8Array(capacity), z: three ? f() : null, vz: three ? f() : null, az: three ? f() : null, nextId: 0}
}

/** Validates body b and writes it to slot i as a live body. The id must already be known to be unique. */
function put(w: World, i: number, b: OrbitalBody, fixed: boolean, passive: boolean) {
  if (![b.x, b.y, b.vx, b.vy].every(Number.isFinite)) throw new RangeError(`Body ${b.id}: position and velocity must be finite`)
  if (!(Number.isFinite(b.mass) && b.mass > 0 && Number.isFinite(b.radius) && b.radius > 0)) throw new RangeError(`Body ${b.id}: mass and radius must be positive`)
  w.fixed[i] = Number(fixed)
  w.id[i] = b.id; w.x[i] = b.x; w.y[i] = b.y; w.vx[i] = fixed ? 0 : b.vx; w.vy[i] = fixed ? 0 : b.vy
  w.m[i] = b.mass; w.r[i] = b.radius; w.ax[i] = w.ay[i] = w.t[i] = 0
  w.alive[i] = 1; w.solid[i] = passive ? 0 : 1; w.passive[i] = Number(passive)
  if (w.z) {
    const z = b.z ?? 0, vz = b.vz ?? 0
    if (!(Number.isFinite(z) && Number.isFinite(vz))) throw new RangeError(`Body ${b.id}: position and velocity must be finite`)
    w.z[i] = z; w.vz![i] = fixed ? 0 : vz; w.az![i] = 0
  }
}

function load(bodies: readonly OrbitalBody[], options?: CollisionOptions, spatial = false): World {
  const n = bodies.length
  let three = spatial
  if (!three) for (const b of bodies) if (b.z !== undefined || b.vz !== undefined) {three = true; break}
  const w = alloc(n, three)
  w.n = n
  const fixed = new Set(options?.fixedIds), passive = new Set(options?.passiveIds)
  const seen = new Set<number>()
  let top = -Infinity
  bodies.forEach((b, i) => {
    if (!Number.isSafeInteger(b.id) || seen.has(b.id)) throw new RangeError(`Body ${i}: id must be a unique safe integer`)
    put(w, i, b, fixed.has(b.id), passive.has(b.id))
    seen.add(b.id); top = Math.max(top, b.id)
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
  if (s.sources && s.gravity && forcesSources(w, s)) return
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

/** Forces of passiveGravity 'sources': solid-solid pairs in slot order, then each solid against every passive body.
 * Passive-passive pairs are skipped. Returns false, computing nothing, when no passive body is alive, so the full
 * path (and its exact summation order) runs instead. */
function forcesSources(w: World, s: Settings): boolean {
  const {n, x, y, m, r, ax, ay, alive, passive} = w, z = w.z, az = w.az
  const act: number[] = [], pas: number[] = []
  for (let i = 0; i < n; i++) if (alive[i]) (passive[i] ? pas : act).push(i)
  if (!pas.length) return false
  ax.fill(0); ay.fill(0); az?.fill(0)
  for (let a = 0; a < act.length; a++) {
    const i = act[a], xi = x[i], yi = y[i], zi = z ? z[i] : 0, mi = m[i], ri = r[i]
    let sx = 0, sy = 0, sz = 0
    for (let b = a + 1; b < act.length + pas.length; b++) {
      const j = b < act.length ? act[b] : pas[b - act.length]
      const dx = x[j] - xi, dy = y[j] - yi, dz = z ? z[j] - zi : 0, touch = ri + r[j]
      const d2 = Math.max(dx * dx + dy * dy + dz * dz, touch * touch) + s.soft2
      const k = s.gravity / (d2 * Math.sqrt(d2)), kj = k * m[j], ki = k * mi
      sx += kj * dx; sy += kj * dy; sz += kj * dz
      ax[j] -= ki * dx; ay[j] -= ki * dy
      if (az) az[j] -= ki * dz
    }
    ax[i] += sx; ay[i] += sy
    if (az) az[i] += sz
  }
  return true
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

/** Earliest time in [now, end] at which i and j touch while approaching, or -1. `sticky` (a passive body against a
 * solid one under passiveContact 'merge') also returns `now` for a pair that already overlaps, approaching or not. */
function contactTime(w: World, i: number, j: number, now: number, end: number, sticky = false) {
  if (w.fixed[i] && w.fixed[j]) return -1
  if (w.z) return contactTime3(w, i, j, now, end, sticky)
  const {x, y, vx, vy, r, t} = w
  const dx = x[j] + vx[j] * (now - t[j]) - x[i] - vx[i] * (now - t[i])
  const dy = y[j] + vy[j] * (now - t[j]) - y[i] - vy[i] * (now - t[i])
  const wx = vx[j] - vx[i], wy = vy[j] - vy[i], R = r[i] + r[j]
  const a = wx * wx + wy * wy, b = dx * wx + dy * wy, c = dx * dx + dy * dy - R * R
  if (sticky && c <= 0) return now
  // Approaching beyond rounding: a pair left exactly at rest relative to each other must not trigger again.
  if (!(b < -1e-12 * Math.sqrt(a * (dx * dx + dy * dy)))) return -1
  if (c <= 0) return now
  const disc = b * b - a * c
  if (disc < 0) return -1
  const s = c / (-b + Math.sqrt(disc))
  return now + s <= end ? now + s : -1
}

/** contactTime for swept spheres. */
function contactTime3(w: World, i: number, j: number, now: number, end: number, sticky: boolean) {
  const {x, y, vx, vy, r, t} = w, z = w.z!, vz = w.vz!, si = now - t[i], sj = now - t[j]
  const dx = x[j] + vx[j] * sj - x[i] - vx[i] * si
  const dy = y[j] + vy[j] * sj - y[i] - vy[i] * si
  const dz = z[j] + vz[j] * sj - z[i] - vz[i] * si
  const wx = vx[j] - vx[i], wy = vy[j] - vy[i], wz = vz[j] - vz[i], R = r[i] + r[j]
  const d2 = dx * dx + dy * dy + dz * dz
  const a = wx * wx + wy * wy + wz * wz, b = dx * wx + dy * wy + dz * wz, c = d2 - R * R
  if (sticky && c <= 0) return now
  if (!(b < -1e-12 * Math.sqrt(a * d2))) return -1
  if (c <= 0) return now
  const disc = b * b - a * c
  if (disc < 0) return -1
  const s = c / (-b + Math.sqrt(disc))
  return now + s <= end ? now + s : -1
}

/** Contacts of solid slot i after its velocity changed: other solids, and live passive bodies under 'merge'. */
function schedule(w: World, heap: Contact[], i: number, now: number, end: number, absorb = false) {
  for (let j = 0; j < w.n; j++) if (j !== i && w.solid[j]) {
    const a = Math.min(i, j), b = Math.max(i, j), time = contactTime(w, a, b, now, end)
    if (time >= 0) push(heap, {time, i: a, j: b, vi: w.ver[a], vj: w.ver[b]})
  }
  if (absorb) for (let j = 0; j < w.n; j++) if (w.passive[j] && w.alive[j]) {
    const a = Math.min(i, j), b = Math.max(i, j), time = contactTime(w, a, b, now, end, true)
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
  const absorb = s.absorb, passive = w.passive
  if (absorb) {
    const solids: number[] = []
    for (let j = 0; j < n; j++) if (solid[j]) solids.push(j)
    for (let i = 0; i < n; i++) if (passive[i] && alive[i]) for (const j of solids) {
      const a = Math.min(i, j), b = Math.max(i, j), time = contactTime(w, a, b, 0, dt, true)
      if (time >= 0) heap.push({time, i: a, j: b, vi: ver[a], vj: ver[b]})
    }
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
    if (passive[i] || passive[j]) {
      // passiveContact 'merge': the solid absorbs the passive body (mass, centre of mass and momentum kept).
      const keep = passive[i] ? j : i, gone = keep === i ? j : i
      if (fixed[keep]) m[keep] = M
      else {
        x[keep] = (m[i] * x[i] + m[j] * x[j]) / M; y[keep] = (m[i] * y[i] + m[j] * y[j]) / M
        vx[keep] = (m[i] * vx[i] + m[j] * vx[j]) / M; vy[keep] = (m[i] * vy[i] + m[j] * vy[j]) / M
        if (z) {z[keep] = (m[i] * z[i] + m[j] * z[j]) / M; vz![keep] = (m[i] * vz![i] + m[j] * vz![j]) / M}
        m[keep] = M
      }
      r[keep] = Math.cbrt(r[i] ** 3 + r[j] ** 3); alive[gone] = 0
      impact.kind = 'merge'; impact.merged = w.id[keep]
      schedule(w, heap, keep, c.time, dt, absorb)
      continue
    }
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
      schedule(w, heap, keep, c.time, dt, absorb)
      continue
    }
    const impulse = (1 + s.restitution) * normalSpeed * mu
    if (!fixed[i]) {vx[i] -= impulse * dx / m[i]; vy[i] -= impulse * dy / m[i]; if (z) vz![i] -= impulse * dz / m[i]}
    if (!fixed[j]) {vx[j] += impulse * dx / m[j]; vy[j] += impulse * dy / m[j]; if (z) vz![j] += impulse * dz / m[j]}
    schedule(w, heap, i, c.time, dt, absorb); schedule(w, heap, j, c.time, dt, absorb)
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

export interface CollisionStepperOptions extends CollisionOptions {
  /**
   * Shatter fragments: `'keep'` (default) adds them as ordinary bodies after the step, in impact order; `'passive'`
   * adds them as passive bodies; `'drop'` leaves them to the caller, as advanceCollisions does.
   */
  fragments?: 'keep' | 'passive' | 'drop'
  /** Run in three dimensions even when no initial body carries `z` or `vz`. */
  spatial?: boolean
}

export interface CollisionStepper {
  /** advance(dt), then the live bodies (fresh objects, slot order: survivors, then added bodies and kept fragments). */
  step(dt: number): CollisionStep
  /** One velocity Verlet step; returns its contacts in time order. Bodies are not copied out. */
  advance(dt: number): OrbitalImpact[]
  /** Live bodies as fresh objects. */
  bodies(): OrbitalBody[]
  /** One live body as a fresh object. */
  get(id: number): OrbitalBody | undefined
  /** Add bodies with ids unique among the live ones. A planar stepper refuses bodies with `z` or `vz`. */
  add(bodies: readonly OrbitalBody[], flags?: {passive?: boolean, fixed?: boolean}): void
  /** Remove live bodies by id; returns how many were removed. */
  remove(ids: readonly number[]): number
  /** Live bodies. */
  readonly size: number
  /** One more than the largest id used. */
  readonly nextId: number
  readonly spatial: boolean
  /** All-pairs force evaluations so far: one per step, plus one after every change of the body set. */
  readonly forceEvaluations: number
}

/**
 * A collision world that persists between steps (docs/sim-0290.md, section 1). The step-end acceleration of velocity
 * Verlet is the next step's start acceleration, so a step costs one all-pairs force evaluation instead of the two of
 * advanceCollisions (load, forces at the start, forces at the end). Adding or removing bodies, or keeping fragments,
 * marks the forces stale and the next step evaluates them again.
 *
 * Without changes to the body set, `step(dt)` returns the same bodies, bit for bit, as feeding each step's bodies back
 * into advanceCollisions with `firstFragmentId: nextId`. With `fragments: 'keep'` it equals feeding
 * `[...bodies, ...fragments in impact order]` back. Dead slots are compacted in order, which changes no sum.
 */
export function createCollisionStepper(initial: readonly OrbitalBody[], options: CollisionStepperOptions = {}): CollisionStepper {
  const s = settings(options), keep = options.fragments ?? 'keep'
  if (keep !== 'keep' && keep !== 'passive' && keep !== 'drop') throw new RangeError("fragments must be 'keep', 'passive' or 'drop'")
  let w = load(initial, options, !!options.spatial)
  let stale = true, evaluations = 0
  const evaluate = () => {forces(w, s); evaluations++; stale = false}
  function live() {let k = 0; for (let i = 0; i < w.n; i++) k += w.alive[i]; return k}
  function slot(id: number) {for (let i = 0; i < w.n; i++) if (w.alive[i] && w.id[i] === id) return i; return -1}
  function reserve(need: number) {
    const cap = w.x.length
    if (need <= cap) return
    const next = alloc(Math.max(need, 2 * cap, 16), !!w.z)
    for (const key of ['x', 'y', 'vx', 'vy', 'm', 'r', 'ax', 'ay', 't', 'ver', 'alive', 'fixed', 'solid', 'passive', 'z', 'vz', 'az'] as const) {
      const from = w[key], to = next[key]
      if (from && to) (to as Float64Array).set(from as Float64Array)
    }
    next.n = w.n; next.id = w.id; next.nextId = w.nextId
    w = next
  }
  /** Drops dead slots, keeping order: every force sum runs over live slots in slot order, so no value changes. */
  function compact() {
    let k = 0
    for (let i = 0; i < w.n; i++) if (w.alive[i]) {
      if (k !== i) {
        for (const key of ['x', 'y', 'vx', 'vy', 'm', 'r', 'ax', 'ay', 't', 'ver', 'alive', 'fixed', 'solid', 'passive', 'z', 'vz', 'az'] as const) {
          const a = w[key]
          if (a) a[k] = a[i]
        }
        w.id[k] = w.id[i]
      }
      k++
    }
    for (let i = k; i < w.n; i++) w.alive[i] = w.solid[i] = 0
    w.id.length = k; w.n = k
  }
  function append(bodies: readonly OrbitalBody[], fixed: boolean, passive: boolean) {
    const ids = new Set<number>()
    for (let i = 0; i < w.n; i++) if (w.alive[i]) ids.add(w.id[i])
    for (const [k, b] of bodies.entries()) {
      if (!Number.isSafeInteger(b.id) || ids.has(b.id)) throw new RangeError(`Body ${k}: id must be a unique safe integer`)
      if (!w.z && (b.z !== undefined || b.vz !== undefined)) throw new RangeError(`Body ${b.id}: a planar stepper takes no z or vz; create it with spatial: true`)
      ids.add(b.id)
    }
    reserve(w.n + bodies.length)
    for (const b of bodies) {
      put(w, w.n, b, fixed, passive)
      w.n++
      if (b.id >= w.nextId) w.nextId = b.id + 1
    }
    if (bodies.length) stale = true
  }
  function advance(dt: number): OrbitalImpact[] {
    checkStep(dt)
    const impacts: OrbitalImpact[] = []
    if (!(dt > 0) || !w.n) return impacts
    if (stale) evaluate()
    step(w, s, dt, impacts)
    evaluations++
    if (keep !== 'drop') {
      const made: OrbitalBody[] = []
      for (const e of impacts) for (const f of e.fragments) made.push(f)
      if (made.length) {
        const top = w.nextId
        append(made, false, keep === 'passive')
        w.nextId = top
      }
    }
    if (w.n > 64 && 2 * live() < w.n) compact()
    return impacts
  }
  return {
    advance,
    step(dt) {
      const impacts = advance(dt)
      return {bodies: result(w), impacts, nextId: w.nextId}
    },
    bodies: () => result(w),
    get(id) {const i = slot(id); return i < 0 ? undefined : readBody(w, i)},
    add(bodies, flags = {}) {append(bodies, !!flags.fixed, !!flags.passive)},
    remove(ids) {
      let k = 0
      for (const id of new Set(ids)) {
        const i = slot(id)
        if (i >= 0) {w.alive[i] = w.solid[i] = 0; k++}
      }
      if (k) stale = true
      return k
    },
    get size() {return live()},
    get nextId() {return w.nextId},
    get spatial() {return !!w.z},
    get forceEvaluations() {return evaluations},
  }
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
