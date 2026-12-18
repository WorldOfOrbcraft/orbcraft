// Formations of planar bodies: where to put N bodies and how fast to launch them (docs in this header).
//
// Units are the caller's: positions and radii in any length unit L (x to the right, y down, as in ./collisions), velocities
// in L/s, masses in any mass unit M, `gravity` in L^3/(M s^2). Headings and rotations are degrees from +x towards +y.
// The module knows nothing about planets, strokes, scenes, limits of a game or a DOM: a caller describes its members as
// radius and mass, receives positions and velocities by index, and decides what the members are.
//
// Layouts (PatternKind)
//   ring     evenly spaced on a circle of `radius`; with `orbit` each member gets the circular velocity of its radius.
//   ellipse  `radius` is the semi-major axis, `eccentricity` its shape; members are evenly spaced in mean anomaly (time),
//            so they are not evenly spaced in space; needs a primary. Speeds follow the vis-viva relation.
//   binary   pairs (members 0+1, 2+3, ...; an odd last member is alone) on exact two-body circular orbits about their
//            centre of mass, `gap` apart surface to surface; pairs sit on a ring of `radius` when there are several or
//            a primary, and the pair centres circle the primary when `orbit`.
//   column   two trains (`lanes` 2) of members spaced `gap` apart along the heading, their fronts `radius` apart, moving
//            towards each other at `speed`; `lateral` shifts the second train sideways; one lane is a convoy.
//   spiral   `arms` arms winding `turns` turns from near the centre to `radius`; circular orbits with a primary.
//   grid     square or `hex` lattice of cells `2 * largest radius + gap` apart, `columns` wide (0: square-ish), turned by
//            `angle`; cells inside the primary's keep-out are skipped; the whole lattice drifts together.
//   scatter  seeded dart throwing in the disc (annulus around a primary) avoiding earlier members and `obstacles`.
//
// Orbits are two-body approximations built on circularLaunch: a member's velocity is the circular velocity about the
// primary alone. The pull between members, other bodies and the departure of the force law from 1/r^2 (softening) are not
// included, so the orbits drift; `notes` says which approximation applies. A symmetric ring adds its own self-gravity
// (and, being symmetric, does not move its primary), and a ring without a primary (a ring held together by itself) uses
// only that. Other members count their own mass in the relative two-body orbit, as for a primary free to move. Nothing here integrates the motion: run
// ./collisions to see what the formation does.
//
// Contract
//   - Pure and deterministic: equal specs give equal results, inputs are never written, nothing is read but the spec.
//   - `chaos` (0..1) adds position jitter up to .35 * `gap` per axis and velocity noise; it is seeded by `seed` and the
//     member index, so adding members at the end does not move the earlier ones.
//   - Errors are RangeError for malformed specs (non-finite numbers, radius <= 0, mass < 0, unknown kind, more than
//     MAX_PATTERN_MEMBERS members). A layout that is geometrically impossible is not an error: it comes back with
//     `notes` (level 'error') and `patternConflicts` reports the overlaps.
//   - A primary the caller already owns (an anchor) is the velocity frame: orbits are relative to its velocity and its
//     velocity is added to the members; `drift` applies only to layouts that do not orbit it. A `carried` primary is a body
//     the caller creates together with the formation: give it `layout.frame` as its velocity.
import {RAD} from '../core/angles'
import {mulberry32} from '../core/random'
import {circularLaunch, type OrbitalBody} from './collisions'
import {eccentricAnomaly} from './kepler'

export type PatternKind = 'ring' | 'ellipse' | 'binary' | 'column' | 'spiral' | 'grid' | 'scatter'
export const PATTERN_KINDS: readonly PatternKind[] = ['ring', 'ellipse', 'binary', 'column', 'spiral', 'grid', 'scatter']
export const MAX_PATTERN_MEMBERS = 4096

export interface PatternMember {radius: number; mass: number}
export interface PatternPrimary {x: number; y: number; vx: number; vy: number; mass: number; radius: number}
export interface PatternObstacle {x: number; y: number; radius: number}
export interface PatternSpec {
  kind: PatternKind
  members: readonly PatternMember[]
  /** Centre of the formation (the primary's position when there is one). */
  origin: readonly [number, number]
  /** Body the formation is centred on and orbits. Without one the formation is free. */
  primary?: PatternPrimary
  /** The primary is created with the formation and moves with it: its own velocity is ignored, see `PatternLayout.frame`. */
  carried?: boolean
  /** Field of the orbits, as in CollisionOptions. Defaults 1 and 0. */
  gravity?: number
  softening?: number
  /** Ring radius, semi-major axis, pair-ring radius, front distance, outer radius, scatter radius. Default 300. */
  radius?: number
  /** Surface-to-surface spacing (pairs, trains, cells, scatter). Default 24. */
  gap?: number
  /** Launch or drift speed along `heading`, L/s. Default 0. */
  speed?: number
  heading?: number
  /** Rotation, periapsis direction or start angle, degrees. Default 0. */
  angle?: number
  /** Orbit the primary (ring: also without one). Ellipses always orbit. Default true. */
  orbit?: boolean
  /** Multiplies every orbital velocity relative to the primary: 1 circular (or the ellipse), below 1 falls inwards. Default 1. */
  orbitFactor?: number
  reverse?: boolean
  eccentricity?: number
  arms?: number
  turns?: number
  lanes?: 1 | 2
  lateral?: number
  columns?: number
  hex?: boolean
  chaos?: number
  seed?: number
  /** Bodies that scatter keeps clear of (the others are checked by `patternConflicts`). */
  obstacles?: readonly PatternObstacle[]
}
export interface PatternPlacement {x: number; y: number; vx: number; vy: number}
export interface PatternGuide {points: [number, number][]; closed: boolean}
export type PatternNoteCode = 'needs-centre' | 'no-gravity' | 'orbit-inside' | 'periapsis' | 'unbound' | 'heavy' | 'approx' | 'loose-ring' | 'unplaced'
export interface PatternNote {
  level: 'error' | 'warn' | 'info'
  code: PatternNoteCode
  /** periapsis, unplaced (missing slots), unbound (orbit factor), heavy (mass ratio). */
  value?: number
  /** periapsis: the smallest safe periapsis. */
  limit?: number
  /** approx: which approximation was used. */
  detail?: 'ring' | 'primary' | 'cluster'
}
export interface PatternLayout {
  /** One per member, same order. */
  placements: PatternPlacement[]
  /** Curves worth drawing (orbits, arms, axes). */
  guides: PatternGuide[]
  notes: PatternNote[]
  /** Velocity of the formation's frame: the primary's velocity, plus the drift where the layout does not orbit. */
  frame: [number, number]
  orbiting: boolean
}

type Vec = [number, number]
const TAU = 2 * Math.PI
const SPEC_DEFAULTS = {radius: 300, gap: 24, speed: 0, heading: 0, angle: 0, orbit: true, orbitFactor: 1, reverse: false, eccentricity: .4,
  arms: 2, turns: 1, lanes: 2 as 1 | 2, lateral: 0, columns: 0, hex: false, chaos: 0, seed: 0, gravity: 1, softening: 0}

/** A mulberry32 stream for (seed, a, b): equal arguments give the same stream, different `a` give independent ones. */
export function patternRandom(seed: number, a: number, b = 0): () => number {
  return mulberry32((Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(a + 1, 0x85ebca6b) ^ Math.imul(b + 7, 0xc2b2ae35)) >>> 0)
}
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const isNum = (...v: number[]) => v.every(Number.isFinite)

/** Whether the layout orbits a primary (a ring also orbits itself without one). */
export function patternOrbits(kind: PatternKind, orbit: boolean, hasPrimary: boolean): boolean {
  switch (kind) {
    case 'ring': return orbit
    case 'ellipse': return true
    case 'spiral': case 'scatter': case 'binary': return orbit && hasPrimary
    default: return false
  }
}

export type PatternParameter = 'radius' | 'gap' | 'speed' | 'heading' | 'angle' | 'orbit' | 'orbitFactor' | 'reverse' | 'eccentricity' | 'arms'
  | 'turns' | 'lanes' | 'lateral' | 'columns' | 'hex' | 'chaos' | 'seed'
/** The parameters a layout reads in this situation, for editors that show only those. */
export function patternParameters(kind: PatternKind, {orbit = true, hasPrimary = false, carried = false}: {orbit?: boolean; hasPrimary?: boolean; carried?: boolean} = {}): ReadonlySet<PatternParameter> {
  const f = new Set<PatternParameter>(['chaos', 'seed'])
  const add = (...keys: PatternParameter[]) => keys.forEach(k => f.add(k))
  switch (kind) {
    case 'ring': add('radius', 'angle', 'orbit', 'orbitFactor', 'reverse'); break
    case 'ellipse': add('radius', 'eccentricity', 'angle', 'orbitFactor', 'reverse'); break
    case 'binary': add('radius', 'gap', 'angle', 'orbit', 'orbitFactor', 'reverse'); break
    case 'column': add('radius', 'gap', 'lanes', 'lateral'); break
    case 'spiral': add('radius', 'arms', 'turns', 'angle', 'orbit', 'orbitFactor', 'reverse'); break
    case 'grid': add('gap', 'columns', 'hex', 'angle'); break
    case 'scatter': add('radius', 'gap', 'orbit', 'orbitFactor', 'reverse'); break
  }
  const orbiting = patternOrbits(kind, orbit, hasPrimary)
  if (!(hasPrimary && !carried && orbiting)) add('speed', 'heading')
  if (!orbiting && kind !== 'binary') { f.delete('orbitFactor'); f.delete('reverse') }
  return f
}

type Resolved = Pick<PatternSpec, 'kind' | 'members' | 'origin' | 'primary' | 'carried' | 'obstacles'> & typeof SPEC_DEFAULTS
/** The spec with every omitted (or undefined) parameter at its default. */
function resolve(spec: PatternSpec): Resolved {
  const out: Record<string, unknown> = {...SPEC_DEFAULTS}
  for (const [key, value] of Object.entries(spec)) if (value !== undefined) out[key] = value
  return out as unknown as Resolved
}

function validate(spec: PatternSpec): Resolved {
  if (!PATTERN_KINDS.includes(spec.kind)) throw new RangeError(`Unknown pattern kind "${String(spec.kind)}"`)
  if (!Array.isArray(spec.members) || !spec.members.length || spec.members.length > MAX_PATTERN_MEMBERS)
    throw new RangeError(`Expected 1..${MAX_PATTERN_MEMBERS} pattern members`)
  for (const m of spec.members) if (!m || !isNum(m.radius, m.mass) || m.radius <= 0 || m.mass < 0) throw new RangeError('Members need a finite radius > 0 and a finite mass >= 0')
  if (!Array.isArray(spec.origin) || spec.origin.length !== 2 || !isNum(...spec.origin)) throw new RangeError('The origin must be two finite numbers')
  const p = spec.primary
  if (p && (!isNum(p.x, p.y, p.vx, p.vy, p.mass, p.radius) || p.mass <= 0 || p.radius < 0)) throw new RangeError('The primary needs finite fields, mass > 0 and radius >= 0')
  const s = resolve(spec)
  if (!isNum(s.radius, s.gap, s.speed, s.heading, s.angle, s.orbitFactor, s.eccentricity, s.arms, s.turns, s.lateral, s.columns, s.chaos, s.seed, s.gravity, s.softening))
    throw new RangeError('Pattern parameters must be finite')
  if (s.radius <= 0 || s.gap < 0 || s.speed < 0 || s.orbitFactor < 0 || s.gravity < 0 || s.softening < 0 || s.turns <= 0) throw new RangeError('Pattern radius, turns must be > 0; gap, speed, orbitFactor, gravity, softening >= 0')
  if (s.eccentricity < 0 || s.eccentricity > .99) throw new RangeError('The eccentricity must be within 0..0.99')
  if (!Number.isInteger(s.arms) || s.arms < 1 || s.arms > 64 || !Number.isInteger(s.columns) || s.columns < 0 || (s.lanes !== 1 && s.lanes !== 2)) throw new RangeError('arms 1..64, columns >= 0 integers and lanes 1 or 2 expected')
  if (s.chaos < 0 || s.chaos > 1) throw new RangeError('chaos must be within 0..1')
  for (const o of spec.obstacles ?? []) if (!isNum(o.x, o.y, o.radius) || o.radius < 0) throw new RangeError('Obstacles need finite fields and radius >= 0')
  return s
}

export function layoutPattern(spec: PatternSpec): PatternLayout {
  const p = validate(spec)
  const {members, origin, kind} = p, n = members.length
  const primary = p.primary, carried = !!p.carried && !!primary, hasPrimary = !!primary
  const notes: PatternNote[] = []
  const seen = new Set<PatternNoteCode>()
  const note = (level: PatternNote['level'], code: PatternNoteCode, extra: Partial<PatternNote> = {}) => { notes.push({level, code, ...extra}) }
  const once = (level: PatternNote['level'], code: PatternNoteCode, extra: Partial<PatternNote> = {}) => { if (!seen.has(code)) { seen.add(code); note(level, code, extra) } }
  const O: Vec = [origin[0], origin[1]]
  const rad = p.heading * RAD, rot = p.angle * RAD, reverse = p.reverse, s = reverse ? -1 : 1
  const drift: Vec = [Math.cos(rad) * p.speed, Math.sin(rad) * p.speed]
  const orbiting = patternOrbits(kind, p.orbit, hasPrimary)
  const ref: Vec = primary && !carried ? [primary.vx, primary.vy] : [0, 0]
  const useDrift = kind !== 'column' && !(primary && !carried && orbiting)
  const bulk: Vec = [ref[0] + (useDrift ? drift[0] : 0), ref[1] + (useDrift ? drift[1] : 0)]
  const pv: Vec = carried ? bulk : primary ? [primary.vx, primary.vy] : bulk
  const keep = primary ? primary.radius : 0
  const gravity = p.gravity, softening = p.softening
  if (kind === 'ellipse' && !hasPrimary) note('error', 'needs-centre')
  if (orbiting && gravity <= 0) note('warn', 'no-gravity')

  /** Circular two-body velocity about the primary at (x, y); `boost` adds the self-gravity of a symmetric ring. */
  function circular(x: number, y: number, mass: number, radius: number, boost: number, back: boolean) {
    const dx = x - O[0], dy = y - O[1], r = Math.hypot(dx, dy) || 1
    const u: Vec = [dx / r, dy / r], t: Vec = [-u[1] * (back ? -1 : 1), u[0] * (back ? -1 : 1)]
    const none = {v: [pv[0], pv[1]] as Vec, t, u, vc: 0, mu: 0, r}
    const prim: OrbitalBody = primary ? {id: 0, x: O[0], y: O[1], vx: pv[0], vy: pv[1], mass: primary.mass + boost, radius: primary.radius}
      : {id: 0, x: O[0], y: O[1], vx: pv[0], vy: pv[1], mass: boost, radius: 0}
    if (prim.mass <= 1e-9) { once('warn', 'needs-centre'); return none }
    try {
      const [vx, vy] = circularLaunch(prim, primary ? {x, y, mass, radius} : {x, y, mass: 0, radius: 0}, {gravity, softening}, back)
      const vc = Math.hypot(vx - pv[0], vy - pv[1])
      return {v: [vx, vy] as Vec, t, u, vc, mu: vc * vc * r, r}
    } catch {
      once('error', 'orbit-inside')
      return none
    }
  }
  const wobble = (i: number, amount: number) => 1 + p.chaos * amount * (2 * patternRandom(p.seed, i, 3)() - 1)
  const jitter = (i: number): Vec => {
    const r = patternRandom(p.seed, i, 4), amount = p.chaos * Math.max(p.gap, 8) * .35
    return [(2 * r() - 1) * amount, (2 * r() - 1) * amount]
  }
  const circle = (c: Vec, r: number, start = 0, steps = 96): PatternGuide =>
    ({points: Array.from({length: steps}, (_, k) => [c[0] + r * Math.cos(start + TAU * k / steps), c[1] + r * Math.sin(start + TAU * k / steps)] as Vec), closed: true})
  const guides: PatternGuide[] = []
  const pos: Vec[] = Array.from({length: n}, () => [O[0], O[1]])
  const vel: Vec[] = Array.from({length: n}, () => [bulk[0], bulk[1]])
  const maxR = Math.max(...members.map(m => m.radius))
  const sumMass = members.reduce((sum, m) => sum + m.mass, 0)
  const heavy = () => { if (primary && sumMass / primary.mass > .3) note('warn', 'heavy', {value: sumMass / primary.mass}) }

  /** Circular launch of member i at pos[i], scaled by the orbit factor. */
  function orbitMember(i: number, boost: number, noise = .1) {
    // the reflex motion of a primary cancels in a symmetric ring, so a ring member adds no mass of its own to the pull
    const m = members[i], c = circular(pos[i][0], pos[i][1], kind === 'ring' ? 0 : m.mass, m.radius, boost, reverse), f = p.orbitFactor * wobble(i, noise)
    vel[i] = [pv[0] + (c.v[0] - pv[0]) * f, pv[1] + (c.v[1] - pv[1]) * f]
    return c
  }

  switch (kind) {
    case 'ring': {
      const R = p.radius
      for (let i = 0; i < n; i++) {
        const a = rot + TAU * i / n, j = jitter(i)
        pos[i] = [O[0] + R * Math.cos(a) + j[0], O[1] + R * Math.sin(a) + j[1]]
      }
      guides.push(circle(O, R))
      if (orbiting) {
        for (let i = 0; i < n; i++) {
          let boost = 0
          for (let j = 0; j < n; j++) if (j !== i) boost += members[j].mass / (4 * Math.sin(Math.PI * Math.abs(i - j) / n))
          orbitMember(i, boost)
        }
        if (p.orbitFactor >= Math.SQRT2) note('warn', 'unbound', {value: p.orbitFactor})
        if (hasPrimary) heavy()
        else if (n < 3) note('warn', 'loose-ring')
      }
      break
    }
    case 'ellipse': {
      const a = p.radius, e = p.eccentricity, rp = a * (1 - e)
      guides.push({points: Array.from({length: 128}, (_, k) => {
        const E = TAU * k / 128, ang = rot + s * 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2))
        const r = a * (1 - e * Math.cos(E))
        return [O[0] + r * Math.cos(ang), O[1] + r * Math.sin(ang)] as Vec
      }), closed: true})
      for (let i = 0; i < n; i++) {
        const E = eccentricAnomaly(TAU * i / n, e)
        const nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2))
        const r = a * (1 - e * Math.cos(E)), ang = rot + s * nu
        pos[i] = [O[0] + r * Math.cos(ang), O[1] + r * Math.sin(ang)]
        if (!hasPrimary) continue
        const m = members[i], c = circular(pos[i][0], pos[i][1], m.mass, m.radius, 0, reverse)
        if (c.mu <= 0) continue
        const h = Math.sqrt(c.mu * a * (1 - e * e)), vr = c.mu * e * Math.sin(nu) / h, vt = h / r, f = p.orbitFactor * wobble(i, .1)
        vel[i] = [pv[0] + f * (vr * c.u[0] + vt * c.t[0]), pv[1] + f * (vr * c.u[1] + vt * c.t[1])]
        if (f * f * (2 - r / a) >= 2) once('warn', 'unbound', {value: f})
      }
      if (hasPrimary) {
        if (rp < keep + maxR + 4) note('error', 'periapsis', {value: rp, limit: keep + maxR + 4})
        heavy()
      }
      break
    }
    case 'binary': {
      const units: number[][] = []
      for (let i = 0; i < n; i += 2) units.push(i + 1 < n ? [i, i + 1] : [i])
      const U = units.length, ringed = U > 1 || hasPrimary, R = p.radius
      if (ringed) guides.push(circle(O, R))
      units.forEach((u, k) => {
        const aU = rot + TAU * k / U, j = jitter(k)
        const B: Vec = ringed ? [O[0] + R * Math.cos(aU) + j[0], O[1] + R * Math.sin(aU) + j[1]] : [O[0], O[1]]
        const mass = u.reduce((sum, i) => sum + members[i].mass, 0)
        let centreV: Vec = [bulk[0], bulk[1]]
        if (orbiting) {
          const c = circular(B[0], B[1], mass, 0, 0, reverse)
          centreV = [pv[0] + (c.v[0] - pv[0]) * p.orbitFactor, pv[1] + (c.v[1] - pv[1]) * p.orbitFactor]
        }
        if (u.length === 1) { pos[u[0]] = B; vel[u[0]] = centreV; return }
        const [ia, ib] = u, A = members[ia], Bm = members[ib], d = A.radius + Bm.radius + p.gap
        const axisA = aU + Math.PI / 2 + p.chaos * (2 * patternRandom(p.seed, k, 5)() - 1) * Math.PI / 2
        const ax: Vec = [Math.cos(axisA), Math.sin(axisA)], M = A.mass + Bm.mass
        pos[ia] = [B[0] - ax[0] * d * Bm.mass / M, B[1] - ax[1] * d * Bm.mass / M]
        pos[ib] = [B[0] + ax[0] * d * A.mass / M, B[1] + ax[1] * d * A.mass / M]
        guides.push(circle(B, d / 2, axisA, 36))
        try {
          const [rx, ry] = circularLaunch({id: 0, x: pos[ia][0], y: pos[ia][1], vx: 0, vy: 0, mass: A.mass, radius: A.radius},
            {x: pos[ib][0], y: pos[ib][1], mass: Bm.mass, radius: Bm.radius}, {gravity, softening}, reverse)
          const f = p.orbitFactor * wobble(k, .1)
          vel[ia] = [centreV[0] - rx * f * Bm.mass / M, centreV[1] - ry * f * Bm.mass / M]
          vel[ib] = [centreV[0] + rx * f * A.mass / M, centreV[1] + ry * f * A.mass / M]
          if (f >= Math.SQRT2) once('warn', 'unbound', {value: f})
        } catch { once('error', 'orbit-inside'); vel[ia] = vel[ib] = centreV }
      })
      if (gravity <= 0) once('warn', 'no-gravity')
      if (U > 1 && !orbiting) once('info', 'approx', {detail: 'cluster'})
      break
    }
    case 'column': {
      const h: Vec = [Math.cos(rad), Math.sin(rad)], perp: Vec = [-h[1], h[0]]
      const L = p.lanes, n0 = L === 1 ? n : Math.ceil(n / 2)
      const lane = (from: number, to: number, side: number, lateral: number) => {
        let at = side * (L === 1 ? 0 : p.radius / 2) + side * members[from].radius
        const idx: number[] = []
        for (let i = from; i < to; i++) {
          if (i > from) at += side * (members[i - 1].radius + p.gap + members[i].radius)
          idx.push(i)
          const j = jitter(i)
          pos[i] = [O[0] + h[0] * at + perp[0] * (lateral + j[1]), O[1] + h[1] * at + perp[1] * (lateral + j[1])]
        }
        return idx
      }
      const first = lane(0, n0, -1, 0)
      if (L === 1) {
        const mid = first.reduce((sum, i) => sum + (pos[i][0] - O[0]) * h[0] + (pos[i][1] - O[1]) * h[1], 0) / first.length
        for (const i of first) pos[i] = [pos[i][0] - h[0] * mid, pos[i][1] - h[1] * mid]
      }
      const second = L === 2 ? lane(n0, n, 1, p.lateral) : []
      const launch = (i: number, turn: number) => {
        const f = wobble(i, .15), a = rad + turn + p.chaos * .2 * (2 * patternRandom(p.seed, i, 6)() - 1)
        vel[i] = [ref[0] + Math.cos(a) * p.speed * f, ref[1] + Math.sin(a) * p.speed * f]
      }
      for (const i of first) launch(i, 0)
      for (const i of second) launch(i, Math.PI)
      guides.push({points: [[O[0] - h[0] * p.radius * .9, O[1] - h[1] * p.radius * .9], [O[0] + h[0] * p.radius * .9, O[1] + h[1] * p.radius * .9]], closed: false})
      break
    }
    case 'spiral': {
      const A = p.arms, per = Math.ceil(n / A), R = p.radius, rIn = Math.max(.12 * R, keep + maxR * 1.2 + 6)
      for (let i = 0; i < n; i++) {
        const arm = i % A, k = Math.floor(i / A), t = (k + .5) / per
        const r = rIn + (R - rIn) * t, a = rot + TAU * arm / A + s * TAU * p.turns * t, j = jitter(i)
        pos[i] = [O[0] + r * Math.cos(a) + j[0], O[1] + r * Math.sin(a) + j[1]]
      }
      for (let arm = 0; arm < A; arm++) guides.push({points: Array.from({length: 48}, (_, k) => {
        const t = k / 47, r = rIn + (R - rIn) * t, a = rot + TAU * arm / A + s * TAU * p.turns * t
        return [O[0] + r * Math.cos(a), O[1] + r * Math.sin(a)] as Vec
      }), closed: false})
      if (orbiting) { for (let i = 0; i < n; i++) orbitMember(i, 0, .08); heavy() }
      break
    }
    case 'grid': {
      const pitch = 2 * maxR + p.gap, cols = p.columns || Math.ceil(Math.sqrt(n)), rowPitch = p.hex ? pitch * Math.sqrt(3) / 2 : pitch
      const clear = keep > 0 ? keep + maxR + p.gap : 0, ca = Math.cos(rot), sa = Math.sin(rot)
      let chosen: Vec[] = []
      for (let rows = Math.ceil(n / cols); rows <= n + 24; rows++) {
        const cells: Vec[] = []
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
          const lx = (c - (cols - 1) / 2 + (p.hex && r % 2 ? .5 : 0) - (p.hex ? .25 : 0)) * pitch, ly = (r - (rows - 1) / 2) * rowPitch
          if (Math.hypot(lx, ly) >= clear) cells.push([lx, ly])
        }
        if (cells.length >= n) { chosen = cells.slice(0, n); break }
      }
      if (chosen.length < n) note('error', 'unplaced', {value: n - chosen.length})
      for (let i = 0; i < chosen.length; i++) {
        const j = jitter(i), [lx, ly] = chosen[i]
        pos[i] = [O[0] + lx * ca - ly * sa + j[0], O[1] + lx * sa + ly * ca + j[1]]
      }
      for (let i = 0; i < n; i++) { const f = wobble(i, .15); vel[i] = [bulk[0] + (f - 1) * drift[0], bulk[1] + (f - 1) * drift[1]] }
      break
    }
    case 'scatter': {
      const R = p.radius, accepted: number[] = [], obstacles = p.obstacles ?? []
      for (let i = 0; i < n; i++) {
        const m = members[i], rnd = patternRandom(p.seed, i, 10), rin = keep > 0 ? keep + m.radius + Math.max(p.gap, 4) : 0
        const rout = Math.max(R, rin + m.radius * 2 + 1)
        let best: Vec | undefined, bestClear = -Infinity
        for (let tries = 0; tries < 300; tries++) {
          const d = Math.sqrt(rin * rin + rnd() * (rout * rout - rin * rin)), a = rnd() * TAU
          const c: Vec = [O[0] + d * Math.cos(a), O[1] + d * Math.sin(a)]
          let clear = Infinity
          for (const k of accepted) clear = Math.min(clear, Math.hypot(c[0] - pos[k][0], c[1] - pos[k][1]) - m.radius - members[k].radius)
          for (const b of obstacles) clear = Math.min(clear, Math.hypot(c[0] - b.x, c[1] - b.y) - m.radius - b.radius)
          if (clear > bestClear) { bestClear = clear; best = c }
          if (clear >= p.gap) break
        }
        pos[i] = best!
        accepted.push(i)
      }
      guides.push(circle(O, R))
      if (keep > 0) guides.push(circle(O, keep, 0, 48))
      if (orbiting) { for (let i = 0; i < n; i++) orbitMember(i, 0, .15); heavy() }
      else for (let i = 0; i < n; i++) {
        const r = patternRandom(p.seed, i, 6), f = wobble(i, .25), a = rad + p.chaos * .35 * (2 * r() - 1)
        vel[i] = [ref[0] + Math.cos(a) * p.speed * f, ref[1] + Math.sin(a) * p.speed * f]
      }
      break
    }
  }
  if (orbiting) once('info', 'approx', {detail: kind === 'binary' ? 'cluster' : hasPrimary ? 'primary' : 'ring'})
  const order = {error: 0, warn: 1, info: 2}
  notes.sort((a, b) => order[a.level] - order[b.level])
  return {placements: pos.map((q, i) => ({x: q[0], y: q[1], vx: vel[i][0], vy: vel[i][1]})), guides, notes, frame: bulk, orbiting}
}

export interface PatternConflicts {
  /** Index pairs of bodies whose surfaces are closer than `clearance` (or overlap). */
  overlaps: [number, number][]
  /** Bodies (not already overlapping) with a surface gap under `tight` to another. */
  tight: number[]
  /** Bodies that touch an obstacle: body index and obstacle index. */
  blocked: {index: number; obstacle: number}[]
}
/** Surface clearance between bodies and obstacles. Overlap is a surface gap under `clearance` (default 1), tight under `tight` (6). */
export function patternConflicts(bodies: readonly {x: number; y: number; radius: number}[], obstacles: readonly PatternObstacle[] = [],
  {clearance = 1, tight = 6}: {clearance?: number; tight?: number} = {}): PatternConflicts {
  if (!isNum(clearance, tight) || clearance < 0 || tight < clearance) throw new RangeError('Expected finite clearance <= tight, both non-negative')
  const out: PatternConflicts = {overlaps: [], tight: [], blocked: []}, close = new Set<number>()
  for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
    const a = bodies[i], b = bodies[j], gap = Math.hypot(a.x - b.x, a.y - b.y) - a.radius - b.radius
    if (gap < clearance) out.overlaps.push([i, j])
    else if (gap < tight) { close.add(i); close.add(j) }
  }
  out.tight = [...close].sort((a, b) => a - b)
  for (let i = 0; i < bodies.length; i++) for (let k = 0; k < obstacles.length; k++) {
    const b = bodies[i], o = obstacles[k]
    if (Math.hypot(b.x - o.x, b.y - o.y) - b.radius - o.radius < clearance) out.blocked.push({index: i, obstacle: k})
  }
  return out
}

export interface PatternCheck {layout: PatternLayout; conflicts: PatternConflicts}
/**
 * Lays the pattern out and checks it. Conflict indices count a `carried` primary first (index 0), then the members;
 * `obstacles` are the spec's. An existing (not carried) primary belongs in `obstacles` if it can be overlapped.
 */
export function checkPattern(spec: PatternSpec, options?: {clearance?: number; tight?: number}): PatternCheck {
  const layout = layoutPattern(spec)
  const bodies = [...(spec.carried && spec.primary ? [{x: spec.origin[0], y: spec.origin[1], radius: spec.primary.radius}] : []),
    ...layout.placements.map((q, i) => ({x: q.x, y: q.y, radius: spec.members[i].radius}))]
  return {layout, conflicts: patternConflicts(bodies, spec.obstacles ?? [], options)}
}

const GEOMETRY: readonly PatternNoteCode[] = ['orbit-inside', 'periapsis', 'unplaced']
const trouble = ({layout, conflicts}: PatternCheck) =>
  layout.notes.filter(n => n.level === 'error' && GEOMETRY.includes(n.code)).reduce((sum, n) => sum + (n.value ?? 1), 0) + conflicts.overlaps.length + conflicts.blocked.length
export interface PatternFit extends PatternCheck {spec: PatternSpec; resolved: boolean}
/**
 * Grows the layout's size parameter (`radius`; `gap` for a grid; both for trains and pairs) by 8 % steps until nothing
 * overlaps, no orbit starts inside its primary and the periapsis is safe. Returns the best spec found: `resolved` tells
 * whether it is free of those conflicts. `maxRadius` and `maxGap` bound the growth (defaults 1e5 and 1e4).
 */
export function fitPatternSize(spec: PatternSpec, {maxRadius = 1e5, maxGap = 1e4, steps = 60, clearance, tight}: {maxRadius?: number; maxGap?: number; steps?: number; clearance?: number; tight?: number} = {}): PatternFit {
  let current: PatternSpec = {...spec}
  let best = checkPattern(current, {clearance, tight}), bestSpec = current, bestTrouble = trouble(best)
  const keys: ('radius' | 'gap')[] = spec.kind === 'grid' ? ['gap'] : spec.kind === 'column' || spec.kind === 'binary' ? ['radius', 'gap'] : ['radius']
  const half = Math.max(1, Math.floor(steps / keys.length))
  for (let step = 0; step < steps && bestTrouble > 0; step++) {
    const key = keys[Math.min(keys.length - 1, Math.floor(step / half))], limit = key === 'radius' ? maxRadius : maxGap
    const now = current[key] ?? SPEC_DEFAULTS[key], next = Math.min(limit, Math.max(now * 1.08, now + Math.max(now * .01, 1)))
    if (next <= now) continue
    current = {...current, [key]: Math.round(next * 100) / 100}
    const check = checkPattern(current, {clearance, tight}), t = trouble(check)
    if (t < bestTrouble) { best = check; bestSpec = current; bestTrouble = t }
    if (t === 0) break
  }
  return {spec: bestSpec, ...best, resolved: bestTrouble === 0}
}
