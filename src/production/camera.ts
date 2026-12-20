import {RAD} from '../core/angles'
import type {Shot} from './recipe'

/**
 * Camera rigs: a start shot followed by timed segments. A shot is the view centre (east-positive longitude and
 * north-positive latitude in degrees) and the disc fill. Every value is a pure function of clip time in seconds,
 * so worker threads, GPU paths and repeated runs evaluate identical shots without shared state.
 */
export type Easing = 'linear' | 'smooth' | 'smoother' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'sine'
export const easings: readonly Easing[] = ['linear', 'smooth', 'smoother', 'ease-in', 'ease-out', 'ease-in-out', 'sine']

/** Ground track of a circular orbit, as seen in the body-fixed frame of a planet that rotates east. */
export interface FollowOrbit {
  inclinationDeg: number
  periodS: number
  /** Argument of latitude at segment start, degrees from the ascending node. Default 0. */
  phaseDeg?: number
  /** Longitude of the ascending node at segment start, degrees east. Default 0. */
  nodeDeg?: number
  /** Sidereal rotation period of the planet. Omitted means no rotation (an inertial ground track). */
  rotationPeriodS?: number
}
/** A sampled body track: [seconds from segment start, longitude, latitude], times strictly increasing. */
export type FollowTrack = readonly (readonly [number, number, number])[]
export type FollowBody = {track: FollowTrack} | {orbit: FollowOrbit}

export type RigSegment =
  | {kind: 'hold'; seconds: number}
  | {kind: 'orbit'; seconds: number; degrees?: number; latitude?: number; fill?: number; easing?: Easing}
  | {kind: 'fly-to'; seconds: number; longitude: number; latitude: number; fill?: number; easing?: Easing; arc?: number}
  | {kind: 'follow'; seconds: number; body: FollowBody; fill?: number; lagS?: number; blendS?: number; easing?: Easing}

export interface CameraRig {
  start: Shot
  segments: readonly RigSegment[]
}

const MAX_SEGMENTS = 256, MAX_TRACK = 4096, MAX_SECONDS = 300

export function ease(kind: Easing | undefined, u: number): number {
  const t = u <= 0 ? 0 : u >= 1 ? 1 : u
  switch (kind ?? 'smooth') {
    case 'linear': return t
    case 'smooth': return t*t*(3-2*t)
    case 'smoother': return t*t*t*(t*(6*t-15)+10)
    case 'ease-in': return t*t*t
    case 'ease-out': { const s = 1-t; return 1-s*s*s }
    case 'ease-in-out': return t < .5 ? 4*t*t*t : 1-(-2*t+2)**3/2
    case 'sine': return .5-.5*Math.cos(Math.PI*t)
  }
}

function finite(value: unknown, min: number, max: number, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw RangeError('Invalid rig ' + field)
  return value
}
function optional(value: unknown, min: number, max: number, field: string) {
  return value === undefined ? undefined : finite(value, min, max, field)
}
function easing(value: unknown, field: string): Easing | undefined {
  if (value === undefined) return undefined
  if (!easings.includes(value as Easing)) throw RangeError('Invalid rig ' + field + ': use ' + easings.join(', '))
  return value as Easing
}
function only(value: object, names: readonly string[], field: string) {
  for (const key of Object.keys(value)) if (!names.includes(key)) throw RangeError('Unknown rig field ' + field + '.' + key)
}
function shot(value: unknown, field: string): Shot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw RangeError('Invalid rig ' + field)
  only(value, ['longitude', 'latitude', 'fill'], field)
  const s = value as Shot
  return {longitude: finite(s.longitude, -36000, 36000, field + '.longitude'), latitude: finite(s.latitude, -90, 90, field + '.latitude'),
    fill: finite(s.fill, .05, 1, field + '.fill')}
}

/** Validate and copy a rig. Throws RangeError naming the first bad field. */
export function validateRig(input: unknown): CameraRig {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw RangeError('Invalid camera rig')
  only(input, ['start', 'segments'], 'rig')
  const rig = input as CameraRig
  if (!Array.isArray(rig.segments) || !rig.segments.length || rig.segments.length > MAX_SEGMENTS)
    throw RangeError('A camera rig needs 1 to ' + MAX_SEGMENTS + ' segments')
  let total = 0
  const segments = rig.segments.map((value: RigSegment, i): RigSegment => {
    const at = 'segments[' + i + ']'
    if (!value || typeof value !== 'object') throw RangeError('Invalid rig ' + at)
    const seconds = finite(value.seconds, 1e-3, MAX_SECONDS, at + '.seconds')
    total += seconds
    switch (value.kind) {
      case 'hold': only(value, ['kind', 'seconds'], at); return {kind: 'hold', seconds}
      case 'orbit': {
        only(value, ['kind', 'seconds', 'degrees', 'latitude', 'fill', 'easing'], at)
        const out: RigSegment = {kind: 'orbit', seconds, degrees: optional(value.degrees, -36000, 36000, at + '.degrees') ?? 360}
        const latitude = optional(value.latitude, -90, 90, at + '.latitude'), fill = optional(value.fill, .05, 1, at + '.fill')
        const e = easing(value.easing, at + '.easing')
        return {...out, ...latitude !== undefined && {latitude}, ...fill !== undefined && {fill}, ...e && {easing: e}}
      }
      case 'fly-to': {
        only(value, ['kind', 'seconds', 'longitude', 'latitude', 'fill', 'easing', 'arc'], at)
        const fill = optional(value.fill, .05, 1, at + '.fill'), arc = optional(value.arc, 0, .95, at + '.arc')
        const e = easing(value.easing, at + '.easing')
        return {kind: 'fly-to', seconds, longitude: finite(value.longitude, -36000, 36000, at + '.longitude'),
          latitude: finite(value.latitude, -90, 90, at + '.latitude'),
          ...fill !== undefined && {fill}, ...e && {easing: e}, ...arc !== undefined && {arc}}
      }
      case 'follow': {
        only(value, ['kind', 'seconds', 'body', 'fill', 'lagS', 'blendS', 'easing'], at)
        const fill = optional(value.fill, .05, 1, at + '.fill'), lagS = optional(value.lagS, -MAX_SECONDS, MAX_SECONDS, at + '.lagS')
        const blendS = optional(value.blendS, 0, seconds, at + '.blendS'), e = easing(value.easing, at + '.easing')
        return {kind: 'follow', seconds, body: body(value.body, at + '.body'),
          ...fill !== undefined && {fill}, ...lagS !== undefined && {lagS}, ...blendS !== undefined && {blendS}, ...e && {easing: e}}
      }
      default: throw RangeError('Invalid rig ' + at + '.kind: use hold, orbit, fly-to or follow')
    }
  })
  if (total > MAX_SECONDS + 1e-9) throw RangeError('A camera rig lasts at most ' + MAX_SECONDS + ' seconds')
  return {start: shot(rig.start, 'start'), segments}
}

function body(value: unknown, at: string): FollowBody {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw RangeError('Invalid rig ' + at)
  const b = value as Record<string, unknown>
  if ('track' in b) {
    only(b, ['track'], at)
    const track = b.track
    if (!Array.isArray(track) || !track.length || track.length > MAX_TRACK) throw RangeError('Invalid rig ' + at + '.track: 1 to ' + MAX_TRACK + ' samples')
    return {track: track.map((sample: unknown, i) => {
      if (!Array.isArray(sample) || sample.length !== 3) throw RangeError('Invalid rig ' + at + '.track[' + i + ']')
      const t = finite(sample[0], -MAX_SECONDS, 2*MAX_SECONDS, at + '.track[' + i + '] time')
      if (i && t <= (track[i-1] as number[])[0]) throw RangeError('Rig ' + at + '.track times must increase')
      return [t, finite(sample[1], -36000, 36000, at + '.track longitude'), finite(sample[2], -90, 90, at + '.track latitude')] as const
    })}
  }
  if ('orbit' in b) {
    only(b, ['orbit'], at)
    const o = b.orbit as FollowOrbit
    if (!o || typeof o !== 'object') throw RangeError('Invalid rig ' + at + '.orbit')
    only(o, ['inclinationDeg', 'periodS', 'phaseDeg', 'nodeDeg', 'rotationPeriodS'], at + '.orbit')
    const orbit: FollowOrbit = {inclinationDeg: finite(o.inclinationDeg, 0, 180, at + '.orbit.inclinationDeg'),
      periodS: finite(o.periodS, 1e-3, 1e12, at + '.orbit.periodS')}
    const phase = optional(o.phaseDeg, -36000, 36000, at + '.orbit.phaseDeg'), node = optional(o.nodeDeg, -36000, 36000, at + '.orbit.nodeDeg')
    const rotation = o.rotationPeriodS === undefined ? undefined : finite(Math.abs(o.rotationPeriodS), 1e-3, 1e12, at + '.orbit.rotationPeriodS') * Math.sign(o.rotationPeriodS)
    return {orbit: {...orbit, ...phase !== undefined && {phaseDeg: phase}, ...node !== undefined && {nodeDeg: node},
      ...rotation !== undefined && {rotationPeriodS: rotation}}}
  }
  throw RangeError('Invalid rig ' + at + ': use track or orbit')
}

export function rigSeconds(rig: CameraRig) {
  let total = 0
  for (const s of rig.segments) total += s.seconds
  return total
}

/**
 * Sub-body point of a circular orbit: latitude = asin(sin i sin u), longitude = Ω + atan2(cos i sin u, cos u) − ωt,
 * with u the argument of latitude. Standard spherical trigonometry of the ground track; see Vallado, *Fundamentals of
 * Astrodynamics and Applications* (4th ed., 2013), §11 on ground tracks. The longitude is unwrapped so it is continuous.
 */
export function groundTrack(orbit: FollowOrbit, seconds: number): [number, number] {
  const i = orbit.inclinationDeg*RAD
  const u = ((orbit.phaseDeg ?? 0) + 360*seconds/orbit.periodS)*RAD
  const ci = Math.cos(i), si = Math.sin(i)
  const lat = Math.asin(Math.max(-1, Math.min(1, si*Math.sin(u))))
  let lambda = Math.atan2(ci*Math.sin(u), Math.cos(u))
  // Unwrap against the argument of latitude: |s u − λ| stays below a quarter turn except exactly on polar orbits.
  const s = ci < 0 ? -1 : 1
  lambda += 2*Math.PI*Math.round((s*u - lambda)/(2*Math.PI))
  const spin = orbit.rotationPeriodS ? 360*seconds/orbit.rotationPeriodS : 0
  return [(orbit.nodeDeg ?? 0) + lambda/RAD - spin, lat/RAD]
}

const unit = (lon: number, lat: number) => {
  const c = Math.cos(lat*RAD)
  return [c*Math.sin(lon*RAD), Math.sin(lat*RAD), c*Math.cos(lon*RAD)] as const
}
/** Great-circle interpolation of view centres; the longitude stays continuous with `a`. */
export function slerpCentre(a: readonly [number, number], b: readonly [number, number], s: number): [number, number] {
  const p = unit(a[0], a[1]), q = unit(b[0], b[1])
  const dot = Math.max(-1, Math.min(1, p[0]*q[0]+p[1]*q[1]+p[2]*q[2]))
  const angle = Math.acos(dot)
  if (angle < 1e-12) return [a[0] + (b[0]-a[0])*s, a[1] + (b[1]-a[1])*s]
  // Antipodes have no unique arc: pass through a waypoint a quarter turn from `a`, a pole unless `a` is one.
  if (Math.PI - angle < 1e-9) {
    const mid: [number, number] = Math.abs(a[1]) > 89.999 ? [a[0], 0] : [a[0], b[1] >= 0 ? 90 : -90]
    return s <= .5 ? slerpCentre(a, mid, 2*s) : slerpCentre(mid, b, 2*s-1)
  }
  const sa = Math.sin((1-s)*angle)/Math.sin(angle), sb = Math.sin(s*angle)/Math.sin(angle)
  const x = sa*p[0]+sb*q[0], y = sa*p[1]+sb*q[1], z = sa*p[2]+sb*q[2]
  const lat = Math.atan2(y, Math.hypot(x, z))/RAD
  if (Math.hypot(x, z) < 1e-12) return [a[0], lat]
  const lon = Math.atan2(x, z)/RAD
  // Continuity with the start: the arc's longitude only jumps when it crosses a pole.
  const end = a[0] + ((((b[0]-a[0]) % 360) + 540) % 360 - 180)
  const nearest = (v: number, ref: number) => ref + ((((v-ref) % 360) + 540) % 360 - 180)
  return [s >= 1 ? end : nearest(lon, a[0] + (end - a[0])*s), lat]
}

function trackAt(track: FollowTrack, t: number): [number, number] {
  if (t <= track[0][0]) return [track[0][1], track[0][2]]
  const last = track[track.length-1]
  if (t >= last[0]) return [last[1], last[2]]
  let lo = 0, hi = track.length-1
  while (hi - lo > 1) { const mid = (lo+hi) >> 1; if (track[mid][0] <= t) lo = mid; else hi = mid }
  const a = track[lo], b = track[hi]
  return slerpCentre([a[1], a[2]], [b[1], b[2]], (t-a[0])/(b[0]-a[0]))
}

function bodyAt(body: FollowBody, t: number): [number, number] {
  return 'track' in body ? trackAt(body.track, t) : groundTrack(body.orbit, t)
}

interface Compiled {starts: Shot[]; ends: number[]; total: number}
const compiled = new WeakMap<CameraRig, Compiled>()

function compile(rig: CameraRig): Compiled {
  let c = compiled.get(rig)
  if (c) return c
  const starts: Shot[] = [], ends: number[] = []
  let current = rig.start, time = 0
  for (const segment of rig.segments) {
    starts.push(current)
    current = segmentShot(segment, current, segment.seconds)
    time += segment.seconds
    ends.push(time)
  }
  starts.push(current)
  c = {starts, ends, total: time}
  compiled.set(rig, c)
  return c
}

function segmentShot(segment: RigSegment, from: Shot, t: number): Shot {
  const u = t/segment.seconds
  switch (segment.kind) {
    case 'hold': return from
    case 'orbit': {
      const e = ease(segment.easing ?? 'linear', u)
      return {longitude: from.longitude + (segment.degrees ?? 360)*e,
        latitude: from.latitude + ((segment.latitude ?? from.latitude) - from.latitude)*e,
        fill: from.fill + ((segment.fill ?? from.fill) - from.fill)*e}
    }
    case 'fly-to': {
      const e = ease(segment.easing, u)
      const [longitude, latitude] = slerpCentre([from.longitude, from.latitude], [segment.longitude, segment.latitude], e)
      const p = unit(from.longitude, from.latitude), q = unit(segment.longitude, segment.latitude)
      const angle = Math.acos(Math.max(-1, Math.min(1, p[0]*q[0]+p[1]*q[1]+p[2]*q[2])))
      // Pull back mid-flight in proportion to the distance flown, a simple form of the zoom-out of van Wijk and
      // Nuij (2003), "Smooth and efficient zooming and panning". It is authored motion, not an optimal path.
      const dip = 1 - (segment.arc ?? 0)*Math.sin(Math.PI*e)*Math.min(1, angle/(Math.PI/2))
      const base = from.fill + ((segment.fill ?? from.fill) - from.fill)*e
      return {longitude, latitude, fill: Math.max(.05, base*dip)}
    }
    case 'follow': {
      const [lon, lat] = bodyAt(segment.body, t - (segment.lagS ?? 0))
      const target: Shot = {longitude: from.longitude + ((((lon-from.longitude) % 360) + 540) % 360 - 180), latitude: lat,
        fill: segment.fill ?? from.fill}
      const blend = segment.blendS ?? 0
      if (blend <= 0 || t >= blend) return target
      const e = ease(segment.easing, t/blend)
      const [longitude, latitude] = slerpCentre([from.longitude, from.latitude], [target.longitude, target.latitude], e)
      return {longitude, latitude, fill: from.fill + (target.fill - from.fill)*e}
    }
  }
}

/** Shot at `seconds` from the clip start. Past the last segment the rig holds its final shot. */
export function rigShot(rig: CameraRig, seconds: number): Shot {
  const {starts, ends, total} = compile(rig)
  if (!(seconds > 0)) return {...rig.start}
  if (seconds >= total) return {...starts[starts.length-1]}
  let lo = 0, hi = ends.length-1
  while (lo < hi) { const mid = (lo+hi) >> 1; if (ends[mid] > seconds) hi = mid; else lo = mid+1 }
  const begin = lo ? ends[lo-1] : 0
  return segmentShot(rig.segments[lo], starts[lo], seconds - begin)
}

/** Whether every shot has the same fill, so a renderer may cache the fill-dependent sky. */
export function rigConstantFill(rig: CameraRig) {
  const fill = rig.start.fill
  return rig.segments.every(s => s.kind === 'hold' ||
    (s.kind === 'orbit' || s.kind === 'follow') && (s.fill === undefined || s.fill === fill) ||
    s.kind === 'fly-to' && (s.fill === undefined || s.fill === fill) && !s.arc)
}
