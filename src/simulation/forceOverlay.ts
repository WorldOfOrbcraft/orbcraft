// A Canvas 2D overlay for body-fixed force events: a meteor with a tail, impact rings and ejecta, vents and lava flows,
// cyclone spirals, wave crests, rifts, quake rings, uplift contours, erosion streaks, frost and heat pulses. It draws
// light and motion over whatever the host already painted and carries no labels, no score and no planet data; every
// shape is illustrative, never a result of the force being applied. The surface response (waves, wind, relief) is the
// host's. Importing this module touches no DOM; only `draw` needs a 2D context.
//
// Geometry: the particle paths come from createForceTrails (analytic in elapsed seconds, so the same age always gives
// the same picture), the surface circles and arcs from destinationByAngle on a unit sphere (distances in radians).
// Only the illustrated meteor has a flight time. Physics hosts apply their input immediately.
//
// Visibility: lines are cut into segments and every segment is dropped when an end is hidden, so no line is ever
// drawn across the back of a globe, over the horizon, across the antimeridian or to an unprojectable point. When the
// projection switches between a globe and a flat map, the layer fades in again over a few frames instead of
// connecting the two layouts. Draw cost: particles go in per-style batches (one path per style and alpha level), line
// shapes in one path per width and visibility level, and the particle count thins when many effects overlap.
// Memory is bounded by `capacity`: the buffers grow to the largest frame seen and are then reused.
import {RAD} from '../core/angles'
import {destinationByAngle} from '../core/sphereMath'
import type {ForceGestureEvent} from './forceGesture'
import {createForceTrails, impactDelay, type TrailStyle} from './forceTrails'
export {createForceTrails, impactDelay, type TrailStyle} from './forceTrails'

/** The part of a projection the overlay reads; a d3-geo projection satisfies it as is. */
export interface ForceOverlayProjection {
  (point: [number, number]): [number, number] | null
  scale(): number
  /** The horizon half-angle in degrees of a globe, null for a flat map. */
  clipAngle(): number | null
  rotate(): number[]
  invert?(point: [number, number]): [number, number] | null
}

/** The 2D context members the overlay uses; CanvasRenderingContext2D and OffscreenCanvasRenderingContext2D fit. */
export type ForceOverlayContext = Pick<CanvasRenderingContext2D,
  'save' | 'restore' | 'beginPath' | 'moveTo' | 'lineTo' | 'arc' | 'closePath' | 'stroke' | 'fill' |
  'globalAlpha' | 'globalCompositeOperation' | 'strokeStyle' | 'fillStyle' | 'lineWidth' | 'lineCap' | 'lineJoin'> &
  Partial<Pick<CanvasRenderingContext2D, 'setLineDash'>>

export interface ForceOverlayOptions {
  /** Most effects running at once, 1 to 64 (default 16). A new one beyond it drops the oldest. */
  capacity?: number
  /** Fewer particles and no flicker, pulsing or spinning; shapes keep their growth and fade (default false). */
  reducedMotion?: boolean
  /**
   * 'full' (default): halo, soft body and bright core on lines, a halo under each particle, a taper behind the meteor.
   * 'basic': one stroke per line and one fill per particle, for slow canvases.
   */
  look?: 'full' | 'basic'
  /** Longest animation step in seconds a single step() advances, 0.01 to 1 (default 0.25). */
  maxStep?: number
}

export interface ForceOverlay {
  /** Starts an effect now. Events the library cannot animate (unknown kind, non-finite or non-positive fields) are ignored. */
  add(event: ForceGestureEvent): void
  /** Advances every effect by `dt` animation seconds; non-finite or non-positive input does nothing. */
  step(dt: number): void
  /** Draws over the current canvas content; width and height are the CSS pixel size, the DPR transform is already set. */
  draw(context: ForceOverlayContext, projection: ForceOverlayProjection, width: number, height: number): void
  /** Forgets every running effect. */
  /** Withdraw just this input by identity while other effects keep their original ages and seeds. */
  remove(event: ForceGestureEvent): void
  clear(): void
  /** Changes options while running (a reduced-motion preference changing, a slow frame); omitted fields keep their value. */
  configure(options: ForceOverlayOptions): void
  /** True while any effect is still running. */
  readonly active: boolean
  /** Effects running now. */
  readonly count: number
}

const TAU = Math.PI * 2
const DEFAULT_CAPACITY = 16
const MAX_CAPACITY = 64
const DEFAULT_STEP = .25
const clamp = (v: number, lo: number, hi: number) => v < lo ? lo : v > hi ? hi : v
const smooth = (t: number) => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t)
const easeOut = (t: number) => 1 - (1 - clamp(t, 0, 1)) ** 3

/** A repeatable number in [0, 1) for a seed and an index. */
function hash(seed: number, i: number): number {
  let h = Math.imul(seed ^ Math.imul(i + 1, 0x9e3779b1), 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

interface Look {core: string; halo: string; add: boolean; glow: number; alpha: number}
// Painted bottom to top: dark smoke and dust first, then light spray, then the additive glows.
const ORDER: readonly TrailStyle[] = ['ash', 'dust', 'cloud', 'spray', 'ice', 'lava', 'fire', 'spark', 'lightning', 'meteor']
const LOOK: Readonly<Record<TrailStyle, Look>> = {
  ash: {core: '#2d2825', halo: '#756a62', add: false, glow: 1.7, alpha: .5},
  dust: {core: '#c9a77d', halo: '#6e5037', add: false, glow: 1.8, alpha: .48},
  cloud: {core: '#f5f9ff', halo: '#b9d2ee', add: false, glow: 1.8, alpha: .5},
  spray: {core: '#f0fbff', halo: '#79d0ff', add: true, glow: 2, alpha: .7},
  ice: {core: '#e6f8ff', halo: '#8bd4ff', add: true, glow: 2.2, alpha: .8},
  lava: {core: '#ffd25a', halo: '#ff4c12', add: true, glow: 2.5, alpha: .95},
  fire: {core: '#ffd987', halo: '#ff5a1d', add: true, glow: 2.7, alpha: .9},
  spark: {core: '#fffbea', halo: '#ffb347', add: true, glow: 2.3, alpha: 1},
  lightning: {core: '#ffffff', halo: '#9db9ff', add: true, glow: 3.2, alpha: 1},
  meteor: {core: '#fff6dc', halo: '#ff9b3d', add: true, glow: 3.4, alpha: 1},
}
const BUCKETS = [.25, .5, .75, 1] as const
const LEVELS = [1 / 3, 2 / 3, 1] as const
const TAIL = ['#8a210c', '#c2410c', '#ff6a1a', '#ffa63a', '#ffd37a', '#fff4d0'] as const

interface Batch {n: number; x: Float32Array; y: Float32Array; r: Float32Array; k: Uint8Array}
const makeBatch = (): Batch => ({n: 0, x: new Float32Array(256), y: new Float32Array(256), r: new Float32Array(256), k: new Uint8Array(256)})

function growFloat(a: Float32Array, cap: number): Float32Array<ArrayBuffer> { const next = new Float32Array(cap); next.set(a); return next }
function growByte(a: Uint8Array, cap: number): Uint8Array<ArrayBuffer> { const next = new Uint8Array(cap); next.set(a); return next }

function grow(b: Batch) {
  const cap = b.x.length * 2
  b.x = growFloat(b.x, cap); b.y = growFloat(b.y, cap); b.r = growFloat(b.r, cap); b.k = growByte(b.k, cap)
}

interface Live {
  source: ForceGestureEvent
  kind: string; lon: number; lat: number; radius: number; power: number; bearing: number; rotation: number
  age: number; life: number; seed: number
  trail: ReturnType<typeof createForceTrails>
}

interface Frame {
  p: ForceOverlayProjection; w: number; h: number; round: boolean; cx: number; cy: number; scale: number
  vx: number; vy: number; vz: number; cosClip: number; jump: number; unit: number
}

/** A new overlay. It owns its buffers and effects; several overlays do not share state. */
export function createForceOverlay(options: ForceOverlayOptions = {}): ForceOverlay {
  let live: Live[] = []
  let serial = 0, clock = 0
  let capacity = DEFAULT_CAPACITY, maxStep = DEFAULT_STEP, reduced = false, basic = false
  // Projection family switch: a globe and a flat map share no layout, so the layer fades in again.
  let family: boolean | undefined, switchedAt = 0, framesSince = 99

  function configure(next: ForceOverlayOptions) {
    if (next.capacity !== undefined && Number.isFinite(next.capacity)) capacity = clamp(Math.floor(next.capacity), 1, MAX_CAPACITY)
    if (next.maxStep !== undefined && Number.isFinite(next.maxStep)) maxStep = clamp(next.maxStep, .01, 1)
    if (next.reducedMotion !== undefined) reduced = !!next.reducedMotion
    if (next.look !== undefined) basic = next.look === 'basic'
    if (live.length > capacity) live = live.slice(live.length - capacity)
  }
  configure(options)

  const batches = new Map<TrailStyle, Batch>(ORDER.map(s => [s, makeBatch()]))
  let tailX = new Float32Array(64), tailY = new Float32Array(64), tailV = new Float32Array(64), tailN = 0

  // ---- projection -------------------------------------------------------------------------------------
  let f: Frame
  let X = 0, Y = 0, V = 0 // the last placed point: screen position and visibility 0..1

  function setup(p: ForceOverlayProjection, w: number, h: number): Frame | undefined {
    const scale = p.scale(), clip = p.clipAngle()
    if (!(scale > 0) || !Number.isFinite(scale)) return undefined
    const unit = clamp(Math.min(w, h) / 640, .7, 1.6)
    if (clip != null && clip > 0) {
      const a = p([0, 0]), b = p([180, 0])
      if (!a || !b) return undefined
      const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2
      if (!Number.isFinite(cx + cy)) return undefined
      const at = p.invert?.([cx, cy])
      const rot = p.rotate()
      const lon = (at ? at[0] : -rot[0]) * RAD, lat = (at ? at[1] : -rot[1]) * RAD
      if (!Number.isFinite(lon + lat)) return undefined
      return {p, w, h, round: true, cx, cy, scale, vx: Math.cos(lat) * Math.cos(lon), vy: Math.cos(lat) * Math.sin(lon),
        vz: Math.sin(lat), cosClip: Math.cos(clip * RAD), jump: Math.max(scale * 1.1, 40), unit}
    }
    const left = p([-180, 0]), right = p([180, 0])
    let world = left && right ? Math.abs(right[0] - left[0]) : 0
    if (!(world > 1) || !Number.isFinite(world)) world = Math.max(w, h)
    return {p, w, h, round: false, cx: 0, cy: 0, scale, vx: 0, vy: 0, vz: 0, cosClip: 0, jump: world * .4, unit}
  }

  /** Places a surface point lifted `alt` body radii; sets X, Y and V (0 hidden .. 1 fully visible). */
  function place(lon: number, lat: number, alt: number): boolean {
    const pt = f.p([lon, lat])
    V = 0
    if (!pt || !(Math.abs(pt[0]) < 1e6 && Math.abs(pt[1]) < 1e6)) return false
    if (f.round) {
      const cl = Math.cos(lat * RAD), lo = lon * RAD
      const d = cl * Math.cos(lo) * f.vx + cl * Math.sin(lo) * f.vy + Math.sin(lat * RAD) * f.vz
      const lift = 1 + (alt > 0 ? alt : 0)
      X = f.cx + (pt[0] - f.cx) * lift
      Y = f.cy + (pt[1] - f.cy) * lift
      const above = d - f.cosClip
      if (above >= 0) V = alt > .002 ? 1 : smooth(above / .06)
      else if (alt > .002) V = smooth((lift * Math.sqrt(Math.max(0, 1 - d * d)) - 1) / .04)
    } else {
      X = pt[0]
      Y = pt[1] - (alt > 0 ? alt : 0) * f.scale
      V = 1
    }
    return V > 0
  }

  // ---- line sets: segments with a visibility level and a tag, painted in several widths ----------------
  let sx1 = new Float32Array(512), sy1 = new Float32Array(512), sx2 = new Float32Array(512), sy2 = new Float32Array(512)
  let slv = new Uint8Array(512), stag = new Uint8Array(512), sn = 0
  let pX = 0, pY = 0, pV = 0, pOk = false, tag = 0

  function begin() { sn = 0; pOk = false; tag = 0 }
  const breakLine = () => { pOk = false }
  function point(lon: number, lat: number, alt = 0) {
    const ok = place(lon, lat, alt)
    if (ok && pOk && Math.hypot(X - pX, Y - pY) < f.jump) {
      const minX = Math.min(X, pX), maxX = Math.max(X, pX), minY = Math.min(Y, pY), maxY = Math.max(Y, pY)
      const m = 64
      if (maxX >= -m && minX <= f.w + m && maxY >= -m && minY <= f.h + m) {
        if (sn === slv.length) {
          const cap = sn * 2
          sx1 = growFloat(sx1, cap); sy1 = growFloat(sy1, cap); sx2 = growFloat(sx2, cap); sy2 = growFloat(sy2, cap)
          slv = growByte(slv, cap); stag = growByte(stag, cap)
        }
        sx1[sn] = pX; sy1[sn] = pY; sx2[sn] = X; sy2[sn] = Y
        slv[sn] = Math.min(V, pV) > .66 ? 3 : Math.min(V, pV) > .33 ? 2 : 1
        stag[sn] = tag
        sn++
      }
    }
    pOk = ok; pX = X; pY = Y; pV = V
  }

  let c: ForceOverlayContext
  let additive = false, ramp = 1
  const mode = (add: boolean) => {
    if (add !== additive) { c.globalCompositeOperation = add ? 'lighter' : 'source-over'; additive = add }
  }

  /** Strokes the recorded segments (all, or one tag) at one width; fades with the visibility level. */
  function stroke(color: string, width: number, alpha: number, add: boolean, only = -1) {
    if (!(alpha > .01) || sn === 0) return
    mode(add)
    c.strokeStyle = color
    c.lineWidth = width
    for (let level = 1; level <= 3; level++) {
      let any = false
      c.beginPath()
      for (let i = 0; i < sn; i++) {
        if (slv[i] !== level || (only >= 0 && stag[i] !== only)) continue
        c.moveTo(sx1[i], sy1[i]); c.lineTo(sx2[i], sy2[i]); any = true
      }
      if (any) { c.globalAlpha = clamp(alpha * LEVELS[level - 1] * ramp, 0, 1); c.stroke() }
    }
  }

  /** The pale halo, soft body and bright core of one line shape (the core alone in the basic look). */
  function glowLine(e: Live, halo: string, core: string, width: number, alpha: number, add = true, only = -1) {
    const a = alpha * (.35 + .65 * e.power), u = f.unit
    if (!basic) {
      stroke(halo, width * 3.2 * u, a * .16, add, only)
      stroke(halo, width * 1.7 * u, a * .4, add, only)
    }
    stroke(core, width * u, a, add, only)
  }

  /** Surface point at a distance (degrees) and compass bearing from the event centre. */
  const from = (e: Live, bearing: number, degrees: number, lon = e.lon, lat = e.lat) =>
    destinationByAngle([lon, lat], bearing, degrees * RAD)

  function circle(e: Live, degrees: number, alt = 0, jitter = 0, seed = 0) {
    const steps = clamp(Math.round(degrees * RAD * f.scale * TAU / 9), 16, 72)
    breakLine()
    for (let i = 0; i <= steps; i++) {
      const wobble = jitter ? 1 + jitter * (hash(seed, i % steps) - .5) : 1
      const [lon, lat] = from(e, i / steps * 360, degrees * wobble)
      point(lon, lat, alt)
    }
  }

  /** Fills a surface disc when all of it is visible; a disc cut by the horizon is skipped, never closed across it. */
  function disc(e: Live, degrees: number, color: string, alpha: number, add = true) {
    if (!(alpha > .01)) return
    const steps = clamp(Math.round(degrees * RAD * f.scale * TAU / 14), 12, 40)
    mode(add)
    c.fillStyle = color
    c.beginPath()
    let least = 1, sx0 = 0, sy0 = 0
    for (let i = 0; i < steps; i++) {
      const [lon, lat] = from(e, i / steps * 360, degrees)
      if (!place(lon, lat, 0)) return
      // A disc that wraps the antimeridian or a pole of a flat map would close across the whole map.
      if (i > 0 && Math.hypot(X - pX, Y - pY) > f.jump) return
      pX = X; pY = Y
      if (i === 0) { sx0 = X; sy0 = Y }
      least = Math.min(least, V)
      if (i === 0) c.moveTo(X, Y); else c.lineTo(X, Y)
    }
    if (Math.hypot(X - sx0, Y - sy0) > f.jump) return
    c.closePath()
    c.globalAlpha = clamp(alpha * (.35 + .65 * e.power) * least * ramp, 0, 1)
    c.fill()
  }

  // ---- per-kind surface shapes -----------------------------------------------------------------------
  const out = (e: Live, fade = .6) => clamp((e.life - e.age) / fade, 0, 1)

  function impact(e: Live) {
    const a = e.age - impactDelay, r = e.radius
    if (a < 0) {
      // Where it will land: a faint closing ring.
      begin()
      circle(e, r * (1.25 - .85 * (e.age / impactDelay)))
      stroke('#ffe9c4', 1.2 * f.unit, .35 * (e.age / impactDelay), true)
      return
    }
    const env = out(e)
    const ember = clamp(1 - a / (e.life - impactDelay), 0, 1)
    disc(e, r * (.22 + .12 * easeOut(a / .8)), '#ff7a1c', .34 * ember ** 1.6 * env)
    disc(e, r * .09, '#fff0c4', .55 * clamp(1 - a / .9, 0, 1))
    // Ejecta rays.
    begin()
    const reach = easeOut(a / 1.1)
    for (let i = 0; i < 14; i++) {
      const bearing = i * (360 / 14) + hash(e.seed, i) * 14, from0 = r * (.12 + .1 * hash(e.seed, i + 40))
      const to = r * (.35 + .6 * hash(e.seed, i + 80)) * reach
      breakLine()
      for (let s = 0; s <= 3; s++) { const [lon, lat] = from(e, bearing, from0 + (to - from0) * s / 3); point(lon, lat, .004 * Math.sin(s / 3 * Math.PI)) }
    }
    glowLine(e, '#ff7a1a', '#ffe7ae', 1.1, clamp(1 - a / 1.5, 0, 1) * env)
    // Bright shock ring, then a darker ejecta rim behind it.
    if (a < 2.3) {
      begin(); circle(e, r * (.08 + 1.15 * easeOut(a / 2.3)))
      glowLine(e, '#ff7a1a', '#fff2cc', 1.5, (1 - a / 2.3) ** 1.3 * env)
    }
    const b = a - .22
    if (b > 0 && b < 2.1) {
      begin(); circle(e, r * (.05 + .88 * easeOut(b / 2.1)), 0, .08, e.seed)
      stroke('#3a2416', 4.2 * f.unit, .5 * (1 - b / 2.1) * env, false)
      stroke('#d9a56a', 1.3 * f.unit, .55 * (1 - b / 2.1) * env, false)
    }
  }

  function volcano(e: Live) {
    const t = e.age, env = out(e, .9), heat = clamp(1 - t / e.life, 0, 1)
    // The vent beats about once a second; with reduced motion it holds the middle of the beat.
    const phase = reduced ? .5 : (t >= .7 ? (t - .7) % .96 : t) / .96
    disc(e, e.radius * (.1 + .05 * Math.sin(phase * Math.PI)), '#ff5a14', (.5 + .4 * Math.sin(phase * Math.PI)) * env)
    disc(e, e.radius * .045, '#ffe08a', .8 * env)
    begin()
    circle(e, e.radius * (.08 + .3 * phase))
    stroke('#ff4a14', 2 * f.unit, .35 * (1 - phase) * env, true)
    // Lava runs out in streams: bright near the vent, orange, then a dark crust at the front.
    begin()
    const grow = easeOut(t / 2.8)
    for (let i = 0; i < 6; i++) {
      const bearing = i * 60 + (hash(e.seed, i) - .5) * 40
      const length = e.radius * (.3 + .5 * hash(e.seed, i + 10)) * grow
      breakLine()
      for (let s = 0; s <= 9; s++) {
        tag = s < 3 ? 0 : s < 6 ? 1 : 2
        const wobble = Math.sin(s * 1.3 + i * 2.1) * 9
        const [lon, lat] = from(e, bearing + wobble, length * s / 9)
        point(lon, lat, 0)
      }
    }
    const lifeAlpha = (.5 + .5 * heat) * env
    glowLine(e, '#ff4a14', '#ffe08a', 1.8, lifeAlpha, true, 0)
    glowLine(e, '#e8300f', '#ff8a2a', 1.6, lifeAlpha, true, 1)
    stroke('#2c120c', 2.6 * f.unit, .65 * env, false, 2)
    stroke('#ff4a14', 1.1 * f.unit, .5 * heat * env, true, 2)
    tag = 0
  }

  function storm(e: Live) {
    const t = e.age, env = (.3 + .7 * Math.min(t * 2, 1)) * Math.sqrt(clamp(1 - t / e.life, 0, 1))
    // The arms turn with time; with reduced motion they hold the heading they would have had at the start.
    const turn = reduced ? 0 : 84 * t
    disc(e, e.radius * .1, '#10202f', .22 * env, false)
    for (const [offset, halo, core, width, strength] of [[.035, '#27415c', '#27415c', 2.6, .3], [0, '#cfe3f7', '#f5f9ff', 2.2, .75]] as const) {
      begin()
      for (let arm = 0; arm < 3; arm++) {
        breakLine()
        for (let s = 0; s <= 22; s++) {
          const along = s / 22
          const heading = e.bearing + arm * 120 + e.rotation * (235 * (along + offset) + turn)
          const [lon, lat] = from(e, heading, e.radius * (.11 + 1.24 * along))
          point(lon, lat, .004)
        }
      }
      stroke(halo, width * 4 * f.unit, .08 * env * strength * (.35 + .65 * e.power), false)
      stroke(core, width * f.unit, .32 * env * strength * (.35 + .65 * e.power), false)
    }
    begin(); circle(e, e.radius * .12, .004)
    glowLine(e, '#bcd8f5', '#ffffff', 1.1, .55 * env, false)
  }

  function tsunami(e: Live) {
    const t = e.age, fade = clamp(1 - t / e.life, 0, 1)
    begin(); circle(e, e.radius * (.06 + .5 * easeOut(t / .9)))
    stroke('#bfefff', 1.3 * f.unit, .55 * clamp(1 - t / .9, 0, 1), true)
    for (let k = 0; k < 3; k++) {
      const phase = (t - k * .21) / (e.life - k * .21)
      if (phase < 0) continue
      const strength = Math.sqrt(fade) * (.85 - k * .2) * Math.min(phase * 9 + .2, 1)
      const crest = (behind: number) => {
        begin(); breakLine()
        for (let s = 0; s <= 26; s++) {
          const [lon, lat] = from(e, e.bearing + (s / 26 - .5) * 138, e.radius * (.07 + 1.8 * phase - behind))
          point(lon, lat, 0)
        }
      }
      crest(.07 * e.radius)
      stroke('#06324f', 4.6 * f.unit, .3 * strength, false)
      crest(0)
      glowLine(e, '#7fdcff', '#eaffff', 1.5, strength, true)
      if (k === 0 && !basic) {
        c.setLineDash?.([1.4 * f.unit, 6 * f.unit])
        stroke('#ffffff', 3 * f.unit, .8 * strength, true)
        c.setLineDash?.([])
      }
    }
  }

  function rift(e: Live) {
    const t = e.age, grow = easeOut(t / .9), env = out(e, .7), heat = clamp(1 - (t - .4) / 1.6, 0, 1)
    begin()
    for (const side of [0, 180]) {
      breakLine()
      for (let s = 0; s <= 14; s++) {
        const wobble = (Math.sin(s * 1.7 + e.seed % 7) * .6 + Math.sin(s * 3.9 + side) * .4) * 7
        const [lon, lat] = from(e, e.bearing + side + wobble, e.radius * grow * s / 14)
        point(lon, lat, 0)
      }
      for (const at of [.45, .75]) for (const turn of [-38, 38]) {
        const [lon, lat] = from(e, e.bearing + side, e.radius * grow * at)
        breakLine()
        point(lon, lat, 0)
        const [bx, by] = from(e, e.bearing + side + turn, e.radius * grow * (at + .28) * .6, lon, lat)
        point(bx, by, 0)
      }
    }
    stroke('#120a06', 4.4 * f.unit, .72 * env, false)
    glowLine(e, '#ff4a14', '#ffcf70', 1.4, heat * env, true)
  }

  function quake(e: Live) {
    const t = e.age
    // The rings shiver 30 times a second; with reduced motion they are smooth.
    const step = reduced ? 0 : Math.floor(t * 30), shiver = reduced ? 0 : .1
    for (let k = 0; k < 3; k++) {
      const ph = (t - k * .22) / 1.6
      if (ph <= 0 || ph >= 1) continue
      begin(); circle(e, e.radius * (.1 + .95 * easeOut(ph)), 0, shiver * (1 - ph), step * 7 + k)
      const a = (1 - ph) ** 1.2 * out(e, .4)
      stroke('#2b1c12', 3.6 * f.unit, .32 * a, false)
      stroke('#f7e2bd', 1.3 * f.unit, .8 * a, false)
    }
  }

  function uplift(e: Live) {
    const t = e.age, pulse = Math.sin(clamp(t / e.life, 0, 1) * Math.PI), rise = easeOut(t / 1.1)
    for (let k = 0; k < 4; k++) {
      const radius = e.radius * (.25 + .25 * k) * (.8 + .2 * rise), lift = .014 * pulse * (1 - k / 4)
      begin(); circle(e, radius * 1.05, lift * .5)
      stroke('#35241a', 3.2 * f.unit, .3 * pulse, false)
      begin(); circle(e, radius, lift)
      stroke('#f6dcae', 1.3 * f.unit, .75 * pulse * (1 - k * .15), false)
    }
  }

  function erode(e: Live) {
    const t = e.age
    begin()
    let peak = 0
    for (let i = 0; i < 9; i++) {
      const lateral = (i - 4) / 4 * e.radius * .7, ph = ((t / 2.2 + hash(e.seed, i)) % 1)
      const [alon, alat] = from(e, e.bearing + 90, lateral)
      const start = -.55 * e.radius + 1.5 * e.radius * ph
      breakLine()
      for (let s = 0; s <= 4; s++) { const [lon, lat] = from(e, e.bearing, start + e.radius * .3 * s / 4, alon, alat); point(lon, lat, .003) }
      peak = Math.max(peak, Math.sin(ph * Math.PI))
    }
    const a = peak * out(e)
    stroke('#8a6a46', 2.6 * f.unit, .5 * a, false)
    stroke('#fff0d0', 1 * f.unit, .5 * a, false)
  }

  function cool(e: Live) {
    const t = e.age, grow = easeOut(t / 1.2), env = out(e)
    begin(); circle(e, e.radius * (.2 + .8 * easeOut(t / 2)))
    stroke('#cfefff', 1.4 * f.unit, .4 * env, true)
    begin()
    for (let i = 0; i < 6; i++) {
      const bearing = i * 60 + (reduced ? 0 : t * 12), length = e.radius * .7 * grow
      breakLine()
      const [ex, ey] = from(e, bearing, length)
      point(e.lon, e.lat, .002); point(ex, ey, .002)
      for (const at of [.5, .8]) for (const turn of [-60, 60]) {
        const [lon, lat] = from(e, bearing, length * at)
        breakLine()
        point(lon, lat, .002)
        const [bx, by] = from(e, bearing + turn, length * .22, lon, lat)
        point(bx, by, .002)
      }
    }
    glowLine(e, '#8fd6ff', '#ffffff', 1.2, env, true)
  }

  function heat(e: Live) {
    const t = e.age, env = out(e)
    disc(e, e.radius * .3, '#ff6a1a', (.16 + (reduced ? 0 : .1 * Math.sin(t * 6))) * env)
    for (let k = 0; k < 3; k++) {
      const ph = (t / 1.2 + k / 3) % 1
      begin(); circle(e, e.radius * (.15 + .9 * ph))
      glowLine(e, '#ff4a14', '#ffb040', 1.5, Math.sin(ph * Math.PI) * .75 * env, true)
    }
  }

  const SHAPES: Record<string, (e: Live) => void> = {impact, volcano, storm, tsunami, rift, quake, uplift, erode, cool, heat}

  // ---- particles ---------------------------------------------------------------------------------------
  let lod = 1, counter = 0, approach = false

  function push(style: TrailStyle, x: number, y: number, radius: number, alpha: number) {
    const look = LOOK[style], b = batches.get(style)!
    if (radius < .15 || !(alpha > .02)) return
    if (b.n === b.x.length) grow(b)
    b.x[b.n] = x; b.y[b.n] = y; b.r[b.n] = radius
    b.k[b.n] = clamp(Math.ceil(alpha * look.alpha * 4) - 1, 0, 3)
    b.n++
  }

  function emit(lon: number, lat: number, altitude: number, size: number, opacity: number, style: TrailStyle) {
    if (!place(lon, lat, altitude)) return
    const alpha = opacity * V
    if (approach && (style === 'meteor' || style === 'fire' || style === 'spark')) {
      // The inbound path is emitted tail first: keep it in order for the ribbon.
      if (tailN === tailV.length) {
        const cap = tailV.length * 2
        tailX = growFloat(tailX, cap); tailY = growFloat(tailY, cap); tailV = growFloat(tailV, cap)
      }
      tailX[tailN] = X; tailY[tailN] = Y; tailV[tailN] = alpha; tailN++
      if (style === 'meteor') push(style, X, Y, size * f.unit * .8, alpha)
      else if (counter++ % lod === 0) push(style, X, Y, size * f.unit * .5, alpha)
      return
    }
    // Thin dense particles while many effects overlap; lightning and the head are never dropped.
    if (lod > 1 && style !== 'lightning' && counter++ % lod) return
    push(style, X, Y, size * f.unit * .5, alpha)
  }

  function paintTail(e: Live) {
    if (tailN < 2) { tailN = 0; return }
    mode(true)
    c.lineCap = 'round'
    const groups = TAIL.length
    for (let g = 0; g < groups; g++) {
      const from0 = Math.floor(g * (tailN - 1) / groups), to = Math.floor((g + 1) * (tailN - 1) / groups)
      const width = (1 + g * 1.15) * f.unit * (.6 + .4 * e.power)
      for (const [scale, alpha] of basic ? [[1, .85]] as const : [[3, .16], [1, .85]] as const) {
        let any = false
        c.beginPath()
        for (let i = from0; i < to; i++) {
          if (!(tailV[i] > .03 && tailV[i + 1] > .03) || Math.hypot(tailX[i + 1] - tailX[i], tailY[i + 1] - tailY[i]) > f.jump) continue
          c.moveTo(tailX[i], tailY[i]); c.lineTo(tailX[i + 1], tailY[i + 1]); any = true
        }
        if (!any) continue
        c.strokeStyle = TAIL[g]
        c.lineWidth = width * scale
        c.globalAlpha = clamp(alpha * Math.min(1, tailV[to] + .2) * ramp, 0, 1)
        c.stroke()
      }
    }
    // The trail's tail is short; a faint taper behind it, along the same screen direction, makes it a streak.
    const hx = tailX[tailN - 1], hy = tailY[tailN - 1], dx = tailX[0] - hx, dy = tailY[0] - hy, len = Math.hypot(dx, dy)
    if (!basic && len > 2 && len < f.jump && tailV[tailN - 1] > .3) {
      for (let k = 0; k < 4; k++) {
        const a = 1 + k * .55, b = 1 + (k + 1) * .55
        c.beginPath()
        c.moveTo(hx + dx * a, hy + dy * a); c.lineTo(hx + dx * b, hy + dy * b)
        c.strokeStyle = TAIL[Math.max(0, 1 - Math.floor(k / 2))]
        c.lineWidth = f.unit * (1.6 - k * .3)
        c.globalAlpha = clamp(.6 * (1 - k / 4) * Math.min(1, tailV[tailN - 1]) * ramp, 0, 1)
        c.stroke()
      }
    }
    tailN = 0
  }

  function paintParticles() {
    for (const style of ORDER) {
      const b = batches.get(style)!, look = LOOK[style]
      if (b.n === 0) continue
      mode(look.add)
      for (let pass = basic ? 1 : 0; pass < 2; pass++) {
        c.fillStyle = pass ? look.core : look.halo
        const scale = pass ? 1 : look.glow
        for (let k = 0; k < 4; k++) {
          let any = false
          c.beginPath()
          for (let i = 0; i < b.n; i++) {
            if (b.k[i] !== k) continue
            const r = b.r[i] * scale
            c.moveTo(b.x[i] + r, b.y[i]); c.arc(b.x[i], b.y[i], r, 0, TAU); any = true
          }
          if (any) { c.globalAlpha = BUCKETS[k] * look.alpha * (pass ? 1 : .26) * ramp; c.fill() }
        }
      }
      b.n = 0
    }
  }

  // ---- public ------------------------------------------------------------------------------------------
  function add(event: ForceGestureEvent) {
    if (!event || typeof event !== 'object') return
    const seed = (Math.imul(++serial, 2654435761) ^ Math.imul(Math.round(event.lon * 1000) | 0, 40503) ^
      Math.imul(Math.round(event.lat * 1000) | 0, 69069)) >>> 0
    const trail = createForceTrails(event, seed)
    if (!(trail.life > 0)) return
    const spin = event.spin ?? (event.lat < 0 ? -1 : 1)
    live.push({
      source: event, kind: event.kind, lon: event.lon, lat: event.lat, radius: clamp(event.radiusDeg, .03, 55),
      power: clamp(event.strength, 0, 1), bearing: Number.isFinite(event.bearingDeg) ? event.bearingDeg! : 245,
      // The same sense of rotation as the particle spiral.
      rotation: spin < 0 ? 1 : -1, age: 0, life: trail.life, seed, trail,
    })
    if (live.length > capacity) live = live.slice(live.length - capacity)
  }

  function step(dt: number) {
    if (!Number.isFinite(dt) || !(dt > 0)) return
    const d = Math.min(dt, maxStep)
    clock += d
    for (const e of live) e.age += d
    live = live.filter(e => e.age < e.life)
  }

  function draw(context: ForceOverlayContext, projection: ForceOverlayProjection, width: number, height: number) {
    if (live.length === 0 || !(width > 0 && height > 0) || !Number.isFinite(width + height)) return
    const frame = setup(projection, width, height)
    if (!frame) return
    f = frame
    if (family !== undefined && family !== f.round) { switchedAt = clock; framesSince = 0 }
    family = f.round
    ramp = clamp(Math.max((clock - switchedAt) / .2, framesSince / 10), 0, 1)
    framesSince++

    c = context
    c.save()
    try {
      additive = false
      c.globalCompositeOperation = 'source-over'
      c.lineCap = 'round'
      c.lineJoin = 'round'
      lod = Math.max(live.length <= 4 ? 1 : live.length <= 8 ? 2 : 3, reduced ? 3 : 1)
      counter = 0
      for (const e of live) {
        tailN = 0
        approach = e.kind === 'impact' && e.age <= impactDelay
        if (ramp > 0) {
          SHAPES[e.kind]?.(e)
          e.trail.sample(e.age, emit)
          if (approach) paintTail(e)
          tailN = 0
        }
      }
      if (ramp > 0) paintParticles()
    } finally {
      for (const b of batches.values()) b.n = 0
      tailN = 0
      c.restore()
    }
  }

  function remove(event: ForceGestureEvent) {
    for (let i = live.length - 1; i >= 0; i--) if (live[i].source === event) live.splice(i, 1)
  }

  function clear() { live = [] }

  return {add, step, draw, remove, clear, configure, get active() { return live.length > 0 }, get count() { return live.length }}
}
