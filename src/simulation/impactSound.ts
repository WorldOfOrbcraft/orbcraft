// Procedural collision sound for the Web Audio API (docs/impact-sound.md). No samples, no network.
//
// One impact is a short plan of layers that is first computed as plain data (`planImpact`, deterministic for equal
// inputs, no audio objects) and then scheduled on any BaseAudioContext, realtime or offline (`createImpactSound`):
// a transient click, a directional band-swept fracture, grains of debris, a low body thump, a sub drop, a resonant
// ping for hard materials, a scrape for glancing hits, and a muffled rumble that starts after the crack.
// Strength, distance, obliqueness, kind and the two materials only change the plan, never the code path.
//
// The output chain is voices -> bus -> compressor -> tanh soft clip -> volume -> destination, so any overlap of hits
// stays below `ceiling`. Closely spaced hits duck the earlier low end, and a density budget removes secondary
// layers (then all but the essential ones) before voices run out. The module touches no DOM and no document state.
import {mulberry32} from '../core/random'

/** `tear` is a tidal disruption (slow low-frequency tearing, no transient); `fall` is debris falling back (a short
 * muffled thud). Both are 0.29 additions (docs/sim-0290.md, section 6); the first three plans are unchanged. */
export type ImpactKind = 'bounce' | 'merge' | 'shatter' | 'tear' | 'fall'
/** Known surface classes. Any other string is treated as `rock`. */
export type ImpactMaterial = 'ocean' | 'rock' | 'gas' | 'ice' | 'lava' | 'star'

export interface ImpactSoundInput {
  /** Impact strength 0..1 (loudness, depth and length). Non-finite values are 0. */
  strength: number
  /** Stereo position -1 (left) .. 1 (right). */
  pan: number
  kind: ImpactKind
  /** 0 head-on, 1 grazing. A grazing hit trades low-end weight for a stereo scrape. */
  obliqueness: number
  materialA: ImpactMaterial | (string & {})
  materialB: ImpactMaterial | (string & {})
  /** Seed of grains, pitch jitter, sweep direction and noise offsets. Equal seeds give equal sound. */
  seed: number
  /** Optional listener distance 0 (near) .. 1 (far): quieter, darker, tail starts later. Default 0. */
  distance?: number
}

export type ImpactLayerType = 'click' | 'thump' | 'sub' | 'crack' | 'grain' | 'ping' | 'scrape' | 'sag' | 'tail'

export interface ImpactLayer {
  type: ImpactLayerType
  source: 'white' | 'brown' | 'sine'
  /** Start in s after the impact. */
  at: number
  /** Length in s. */
  duration: number
  /** Linear attack in s. */
  attack: number
  /** Peak gain before the density gain. */
  level: number
  filter: 'highpass' | 'bandpass' | 'lowpass' | 'none'
  /** Oscillator Hz for sines, filter Hz for noise. Both glide exponentially to `freqEnd` over the layer. */
  freq: number
  freqEnd: number
  q: number
  pan: number
  panEnd: number
  /** Start offset into the looped noise buffer, s. */
  offset: number
  /** Kept at every density tier but the last. */
  essential: boolean
  /** Fraction of the peak the envelope decays to before a 50 ms release; 0 decays to silence at the end. */
  floor?: number
}

export interface ImpactPlan {
  layers: ImpactLayer[]
  /** Time until the last layer ends, s. */
  duration: number
  /** Density gain applied to every layer, 1 for an isolated hit. */
  gain: number
  /** 0 full, 1 fewer grains, 2 essential layers only, 3 click and thump only. */
  tier: 0 | 1 | 2 | 3
  /** Weight this hit adds to the density estimate. */
  weight: number
  /** Delay of the rumble after the impact, s. */
  tailDelay: number
}

export interface ImpactPlanState {
  /** Decayed weight of recent impacts. Default 0. */
  load?: number
  /** Voices still sounding. Default 0. */
  voices?: number
  /** Voice budget. Default 128. */
  maxVoices?: number
}

interface Profile {
  /** Fracture band centre, Hz. */ crack: number
  q: number
  /** Transient sharpness 0..1. */ hard: number
  /** Body pitch scale. */ body: number
  /** Resonant ring amount 0..1. */ ring: number
  ringHz: number
  /** Low-end weight. */ mass: number
  /** Debris density 0..1. */ grain: number
  /** Slow, soft onset 0..1 (liquids, gas). */ soft: number
}

const PROFILES: Record<ImpactMaterial, Profile> = {
  rock: {crack: 2400, q: 1.1, hard: .85, body: 1, ring: .25, ringHz: 620, mass: 1, grain: .9, soft: 0},
  ice: {crack: 6200, q: 2.2, hard: 1, body: .8, ring: 1, ringHz: 2400, mass: .5, grain: 1, soft: 0},
  ocean: {crack: 900, q: .6, hard: .25, body: .85, ring: 0, ringHz: 300, mass: .9, grain: .6, soft: .7},
  gas: {crack: 450, q: .5, hard: .1, body: .6, ring: 0, ringHz: 200, mass: .8, grain: .2, soft: 1},
  lava: {crack: 1500, q: .9, hard: .55, body: 1.1, ring: .1, ringHz: 300, mass: 1.2, grain: .8, soft: .3},
  star: {crack: 4800, q: .7, hard: .8, body: 1.3, ring: .4, ringHz: 180, mass: 1.5, grain: .5, soft: .1},
}

interface KindWeights {
  click: number, thump: number, sub: number, crack: number, grains: number, ring: number, scrape: number, tail: number, tailLength: number, sag: number, debris: number
  /** Scale of the fracture band and of its length (1 for the contact kinds, so their plans are unchanged). */
  crackHz?: number, crackLength?: number
  /** A scrape layer whatever the obliqueness, at this obliqueness. */
  tearing?: number
}
const KINDS: Record<ImpactKind, KindWeights> = {
  bounce: {click: 1, thump: .8, sub: .5, crack: .8, grains: 6, ring: 1.2, scrape: .8, tail: .6, tailLength: .7, sag: 0, debris: 0},
  merge: {click: .3, thump: 1.05, sub: .9, crack: .35, grains: 3, ring: .15, scrape: .35, tail: .95, tailLength: 1.15, sag: 1, debris: 0},
  shatter: {click: 1, thump: 1.1, sub: 1, crack: 1.1, grains: 20, ring: .6, scrape: .9, tail: 1, tailLength: 1.3, sag: 0, debris: 1},
  // Tidal disruption: no contact transient; a slow tearing band an octave and more below the material's crack, a
  // stereo tearing scrape, a long sub and rumble, and a light late scatter.
  tear: {click: 0, thump: .35, sub: 1.25, crack: .9, grains: 8, ring: 0, scrape: 1.1, tail: 1.2, tailLength: 2.4, sag: .7, debris: .6, crackHz: .2, crackLength: 6, tearing: .7},
  // Debris falling back: a short muffled thud with a dull, short crack and almost no rumble.
  fall: {click: .15, thump: 1, sub: .45, crack: .3, grains: 2, ring: 0, scrape: 0, tail: .3, tailLength: .35, sag: 0, debris: 0, crackHz: .35, crackLength: .6},
}

const clamp01 = (n: number) => Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0
const clampPan = (n: number) => Number.isFinite(n) ? Math.min(1, Math.max(-1, n)) : 0
const profile = (material: string): Profile => (PROFILES as Record<string, Profile | undefined>)[material] ?? PROFILES.rock
const DEFAULT_VOICES = 128
/** Seconds between a call and its first sample, so the first transient is never clipped by scheduling. */
const LEAD = 0.004
/** Output scale of one impact before the limiter; a full-strength single hit peaks near 0.75. */
const LOUDNESS = 1.75

/** The layers of one impact as data. Pure and deterministic; reads nothing but its arguments. */
export function planImpact(input: ImpactSoundInput, state: ImpactPlanState = {}): ImpactPlan {
  const s = clamp01(input.strength), o = clamp01(input.obliqueness), d = clamp01(input.distance ?? 0), head = 1 - o
  const kind = KINDS[input.kind] ?? KINDS.bounce
  const pan = clampPan(input.pan)
  const A = profile(input.materialA), B = profile(input.materialB)
  const mix: Profile = {
    crack: Math.sqrt(A.crack * B.crack), q: (A.q + B.q) / 2, hard: (A.hard + B.hard) / 2, body: (A.body + B.body) / 2,
    ring: Math.max(A.ring, B.ring), ringHz: A.ring >= B.ring ? A.ringHz : B.ringHz, mass: (A.mass + B.mass) / 2,
    grain: (A.grain + B.grain) / 2, soft: (A.soft + B.soft) / 2,
  }
  const rng = mulberry32(Number.isFinite(input.seed) ? input.seed ^ 0x9e3779b9 : 0x9e3779b9)
  const dir = rng() < .5 ? -1 : 1
  const level = (.06 + .94 * Math.pow(s, 1.35)) * (1 - .55 * d) * LOUDNESS
  const air = 1 - .75 * d
  const tailDelay = .09 + .2 * s + .3 * d
  const weight = .35 + .65 * level / LOUDNESS
  const load = Math.max(0, state.load ?? 0), maxVoices = Math.max(4, state.maxVoices ?? DEFAULT_VOICES)
  const voices = Math.max(0, state.voices ?? 0), crowd = voices / maxVoices
  const tier = (crowd >= .92 || load >= 5 ? 3 : crowd >= .8 || load >= 3.2 ? 2 : crowd >= .6 || load >= 2 ? 1 : 0) as 0 | 1 | 2 | 3
  const gain = 1 / (1 + .35 * load)
  const layers: ImpactLayer[] = []
  const add = (layer: Partial<ImpactLayer> & Pick<ImpactLayer, 'type' | 'source' | 'duration' | 'level'>) => {
    const full: ImpactLayer = {at: 0, attack: .002, filter: 'none', freq: 0, freqEnd: 0, q: 1, pan, panEnd: pan, offset: rng() * 1.5, essential: false, ...layer}
    // A filter keeps only a slice of white noise; scale up so equal levels sound equally loud across bands.
    if (full.source === 'white' && full.filter !== 'none') {
      const bw = full.filter === 'bandpass' ? Math.max(200, Math.sqrt(full.freq * full.freqEnd) / full.q) : Math.max(500, 11025 - full.freq)
      full.level *= Math.min(5, Math.sqrt(11025 / bw))
    }
    layers.push(full)
  }

  if (kind.click > 0) add({type: 'click', source: 'white', duration: .004 + .012 * (1 - mix.hard), attack: .0004, level: .55 * kind.click * (.35 + .65 * mix.hard) * level,
    filter: 'highpass', freq: (1200 + 2600 * mix.hard) * air, freqEnd: (1200 + 2600 * mix.hard) * air, q: .7, essential: true})
  const bodyHz = (88 + 70 * s) * mix.body * (1 - .2 * o) * (1 - .15 * d)
  add({type: 'thump', source: 'sine', duration: Math.min(.7, .2 + .35 * s * mix.mass * kind.thump), level: .95 * kind.thump * (.4 + .6 * head) * level * (.55 + .45 * Math.min(1.2, mix.mass)),
    freq: bodyHz, freqEnd: bodyHz * .3, essential: true})
  if (s > .08) {
    const subHz = (46 + 14 * s) * (1 + .06 * (rng() - .5))
    add({type: 'sub', source: 'sine', duration: .45 + 1.1 * s * mix.mass, attack: .006, level: .6 * kind.sub * mix.mass * (.35 + .65 * head) * level,
      freq: subHz, freqEnd: subHz * .62, essential: true})
  }
  // Directional fracture: one swept band per material. Head-on hits open left and right of the pan, glancing hits
  // travel across the field in the direction chosen by the seed.
  const span = 1.7 * o
  const crackHz = kind.crackHz ?? 1, crackLength = kind.crackLength ?? 1
  ;[A, B].forEach((m, i) => {
    const side = (i ? .3 : -.3) * head
    add({type: 'crack', source: 'white', duration: (.05 + .2 * s) * (1 + 1.6 * m.soft) * crackLength, attack: (.001 + .03 * m.soft) * crackLength, at: .001,
      level: .5 * kind.crack * (.5 + .5 * m.hard) * level * (.7 + .3 * head),
      filter: 'bandpass', freq: m.crack * (1.5 + .6 * s) * air * crackHz, freqEnd: m.crack * .35 * air * crackHz, q: m.q,
      pan: clampPan(pan - dir * span / 2 + side), panEnd: clampPan(pan + dir * span / 2 + side), essential: i === 0})
  })
  if (mix.ring > .05) {
    const ring = mix.ring, hz = mix.ringHz * (.92 + .16 * rng())
    for (const ratio of [1, 2.76]) add({type: 'ping', source: 'sine', at: .002, duration: (.12 + .5 * ring * kind.ring) / ratio ** .5,
      level: .16 * ring * kind.ring * level * (.5 + .5 * head) / ratio, freq: hz * ratio * air, freqEnd: hz * ratio * .98 * air})
  }
  if (kind.tearing !== undefined) {
    const g = Math.max(o, kind.tearing)
    add({type: 'scrape', source: 'white', at: .02, duration: (.18 + .55 * g * (.4 + .6 * s)) * crackLength * .5, attack: .08,
      level: .4 * (g - .1) * kind.scrape * level, filter: 'bandpass', freq: mix.crack * .6 * air * crackHz, freqEnd: mix.crack * .3 * air * crackHz, q: 1.2, floor: .25,
      pan: clampPan(pan - dir * .85), panEnd: clampPan(pan + dir * .85)})
  } else if (o > .25) add({type: 'scrape', source: 'white', at: .005, duration: .18 + .55 * o * (.4 + .6 * s), attack: .01,
    level: .4 * (o - .1) * kind.scrape * level, filter: 'bandpass', freq: mix.crack * .6 * air, freqEnd: mix.crack * .3 * air, q: 1.2, floor: .1,
    pan: clampPan(pan - dir * .85), panEnd: clampPan(pan + dir * .85)})
  if (kind.sag > 0) {
    const hz = 150 * mix.body
    add({type: 'sag', source: 'sine', duration: .7, attack: .04, level: .5 * kind.sag * level * mix.mass, freq: hz * .7, freqEnd: hz * .25})
  }
  const grains = Math.round(kind.grains * mix.grain * (.35 + .65 * s))
  for (let i = 0; i < grains; i++) {
    const u = rng(), t = .01 + Math.pow(u, kind.debris ? 1.8 : 1.5) * (kind.debris ? .12 + .55 * s : .1 + .2 * s)
    const hz = mix.crack * (.5 + 1.8 * rng()) * air
    add({type: 'grain', source: 'white', at: t, duration: .008 + .03 * rng(), attack: .0008, level: .22 * (1 - Math.min(.9, t / .8)) * level * (.4 + .6 * rng()),
      filter: 'bandpass', freq: hz, freqEnd: hz * (.5 + .3 * rng()), q: 1.5 + 3 * rng(), pan: clampPan(pan + (rng() - .5) * (.5 + .7 * head))})
  }
  if (kind.debris > 0) {
    const scatter = Math.round(8 * mix.grain * s)
    for (let i = 0; i < scatter; i++) {
      const t = .2 + rng() * .9 * s, hz = mix.crack * (.2 + .3 * rng()) * air
      add({type: 'grain', source: 'white', at: t, duration: .02 + .05 * rng(), attack: .004, level: .1 * level * (1 - t / 1.4) * (.4 + .6 * rng()),
        filter: 'bandpass', freq: hz, freqEnd: hz * .6, q: 1 + 2 * rng(), pan: clampPan(pan + (rng() - .5) * 1.2)})
    }
  }
  add({type: 'tail', source: 'brown', at: tailDelay, duration: (.9 + 2.4 * s * mix.mass) * kind.tailLength, attack: .1 + .1 * s,
    level: .42 * kind.tail * (.5 + .5 * mix.mass) * (.35 + .65 * s) * level, filter: 'lowpass',
    freq: 520 * (1 - .5 * d) * (1 + .5 * s), freqEnd: 70, q: .7, pan: pan * .4, panEnd: pan * .4, essential: true})

  let kept = layers
  if (tier === 3) {
    kept = layers.filter(l => l.type === 'click' || l.type === 'thump')
  } else if (tier === 2) {
    kept = layers.filter(l => l.essential).map(l => l.type === 'tail' ? {...l, duration: l.duration * .5} : l)
  } else if (tier === 1) {
    let grainsLeft = Math.ceil(grains * .4)
    kept = layers.filter(l => l.type === 'grain' ? (l.at < .2 && grainsLeft-- > 0) : l.type !== 'sag' && l.type !== 'scrape' || l.type === 'scrape' && o > .5)
  }
  // Hard cap: drop the latest non-essential layers first, then essential ones, never exceeding the voice budget.
  const room = Math.max(0, maxVoices - voices)
  if (kept.length > room) {
    const keep = kept.filter(l => l.essential), rest = kept.filter(l => !l.essential)
    kept = [...keep, ...rest].slice(0, room)
  }
  const duration = kept.reduce((end, l) => Math.max(end, l.at + l.duration), 0)
  return {layers: kept, duration, gain, tier, weight, tailDelay}
}

export interface ImpactSoundOptions {
  /** Where the output goes. Default `context.destination`. */
  destination?: AudioNode
  /** Linear peak the output never reaches. Default 0.89. */
  ceiling?: number
  /** Output volume 0..1. Default 1. */
  volume?: number
  /** Voice budget (oscillators and noise sources alive at once). Default 128. */
  maxVoices?: number
}

export interface ImpactResult {
  played: boolean
  reason?: 'disposed' | 'muted' | 'closed' | 'budget' | 'late'
  tier?: 0 | 1 | 2 | 3
  /** Layers scheduled. */
  layers: number
  /** Seconds until the last layer ends. */
  duration: number
  /** Context time of the first sample, when scheduled with an ImpactSchedule. */
  at?: number
  /** Seconds the start lies after the requested `when` (0 when on time), when scheduled with an ImpactSchedule. */
  late?: number
}

/** Exact scheduling of one impact (0.29). Unlike a bare `when`, no 4 ms lead is added to a time in the future. */
export interface ImpactSchedule {
  /** Context time of the first sample. A time already past (or closer than 4 ms) starts as soon as possible. */
  when: number
  /** Drop the impact (reason 'late') when it would start more than this many seconds after `when`. Default Infinity. */
  maxLate?: number
}

/** A pair of clocks: the sample scheduled at context time `contextTime` is heard at `performanceTime` (ms, the clock
 * of `performance.now()` and of requestAnimationFrame timestamps). */
export interface AudioClockStamp {contextTime: number, performanceTime: number}

/** Read the clock pair of a context. AudioContext.getOutputTimestamp already includes the output latency; without it
 * (OfflineAudioContext, old engines) the stamp is currentTime minus outputLatency (or baseLatency) against
 * performance.now(), and an offline context counts as heard immediately. */
export function audioClockStamp(context: BaseAudioContext, now = typeof performance === 'object' ? performance.now() : 0): AudioClockStamp {
  const c = context as BaseAudioContext & {getOutputTimestamp?: () => {contextTime?: number, performanceTime?: number}, outputLatency?: number, baseLatency?: number}
  try {
    const stamp = c.getOutputTimestamp?.()
    if (stamp && Number.isFinite(stamp.contextTime) && Number.isFinite(stamp.performanceTime) && stamp.performanceTime! > 0)
      return {contextTime: stamp.contextTime!, performanceTime: stamp.performanceTime!}
  } catch { /* fall back below */ }
  const latency = Number.isFinite(c.outputLatency) && c.outputLatency! > 0 ? c.outputLatency! : Number.isFinite(c.baseLatency) && c.baseLatency! > 0 ? c.baseLatency! : 0
  return {contextTime: context.currentTime - latency, performanceTime: now}
}

export interface SimulationMoment {
  /** Simulation time of the contact (impact.time plus the step start), simulation seconds. */
  contact: number
  /** Simulation time shown by the frame presented at `frameAt`. */
  frameTime: number
  /** Presentation time of that frame, ms on the performance clock (a requestAnimationFrame timestamp). */
  frameAt: number
  /** Simulation seconds per wall-clock second. Default 1. A paused clock (0) maps nothing (NaN). */
  rate?: number
}

/** Context time at which a sound must start so that it is heard when the display reaches the contact. The display
 * reaches simulation time `contact` at frameAt + (contact - frameTime) / rate seconds; the clock stamp turns that
 * performance time into the context time whose sample is heard then. */
export function impactAudioTime(stamp: AudioClockStamp, moment: SimulationMoment): number {
  const rate = moment.rate ?? 1
  if (!(rate > 0 && Number.isFinite(rate))) return NaN
  const wall = moment.frameAt + (moment.contact - moment.frameTime) / rate * 1000
  return stamp.contextTime + (wall - stamp.performanceTime) / 1000
}

export interface ImpactSoundEngine {
  /** Schedule one impact now, at `when` (context seconds, plus a 4 ms lead) or exactly at `schedule.when`. Never throws. */
  impact(input: ImpactSoundInput, when?: number | ImpactSchedule): ImpactResult
  /** Schedule one impact so it is heard when the display reaches the simulation contact (impactAudioTime with the
   * context's own clock stamp). `maxLate` as in ImpactSchedule. Never throws. */
  impactAt(input: ImpactSoundInput, moment: SimulationMoment, maxLate?: number): ImpactResult
  setVolume(volume: number): void
  /** Muting fades the output in 25 ms, stops scheduled voices and refuses new impacts until unmuted. */
  setMuted(muted: boolean): void
  /** Stop every voice with a ~25 ms fade. Impacts in the next 0.1 s are inaudible; later ones play. */
  silence(): void
  /** Voices sounding or scheduled, density weight, impacts played and refused. */
  stats(): {voices: number, load: number, played: number, dropped: number}
  /** Stop and disconnect everything this engine created. The engine is inert afterwards. */
  dispose(): void
}

/** Whether `context` offers every node the engine needs. Minimal fakes and old engines may lack some. */
export function impactSoundSupported(context: BaseAudioContext): boolean {
  const c = context as Partial<BaseAudioContext>
  return typeof c.createGain === 'function' && typeof c.createOscillator === 'function' && typeof c.createBufferSource === 'function'
    && typeof c.createBiquadFilter === 'function' && typeof c.createBuffer === 'function' && typeof c.createWaveShaper === 'function'
    && typeof c.createDynamicsCompressor === 'function'
}

interface NoiseBuffers {white: AudioBuffer, brown: AudioBuffer}
const noiseCache = new WeakMap<BaseAudioContext, NoiseBuffers>()

function noiseFor(context: BaseAudioContext): NoiseBuffers {
  const cached = noiseCache.get(context)
  if (cached) return cached
  const rate = context.sampleRate, rng = mulberry32(0xb1a5)
  const white = context.createBuffer(1, Math.round(2 * rate), rate), w = white.getChannelData(0)
  for (let i = 0; i < w.length; i++) w[i] = rng() * 2 - 1
  // Brown noise is a leaky integral of white noise. The loop seam is cross-faded so the rumble never ticks.
  const n = Math.round(4 * rate), m = 2048, base = new Float32Array(n + m)
  let x = 0, peak = 0
  for (let i = 0; i < base.length; i++) { x = (x + .02 * (rng() * 2 - 1)) / 1.02; base[i] = x; peak = Math.max(peak, Math.abs(x)) }
  const brown = context.createBuffer(1, n, rate), b = brown.getChannelData(0)
  for (let i = 0; i < n; i++) {
    const fade = i < m ? i / m : 1
    b[i] = (i < m ? base[i] * fade + base[n + i] * (1 - fade) : base[i]) / (peak || 1)
  }
  const buffers = {white, brown}
  noiseCache.set(context, buffers)
  return buffers
}

/** Soft ceiling curve over input u in [-3, 3] (the shaper input is pre-scaled by 1/3): ceiling * tanh(u / ceiling). */
function ceilingCurve(ceiling: number): Float32Array<ArrayBuffer> {
  const size = 2049, curve = new Float32Array(size)
  for (let i = 0; i < size; i++) curve[i] = ceiling * Math.tanh(((i / (size - 1)) * 2 - 1) * 3 / ceiling)
  return curve
}

interface Voice {end: number, stop: (when: number) => void, release: () => void}

/** An impact synthesizer on `context`. Cheap to create; buffers and the output chain are built on first use. */
export function createImpactSound(context: BaseAudioContext, options: ImpactSoundOptions = {}): ImpactSoundEngine {
  const ceiling = Math.min(.99, Math.max(.2, options.ceiling ?? .89)), maxVoices = Math.max(4, Math.floor(options.maxVoices ?? DEFAULT_VOICES))
  let volume = clamp01(options.volume ?? 1), muted = false, disposed = false
  let load = 0, loadTime = -Infinity, played = 0, dropped = 0
  let bus: GainNode | undefined, low: GainNode | undefined, out: GainNode | undefined
  const chain: AudioNode[] = []
  const voices = new Set<Voice>()
  const sounding = (time: number) => { let n = 0; for (const v of voices) if (v.end > time) n++; return n }

  function build() {
    if (bus) return
    const gate = context.createGain(), lowBus = context.createGain(), compressor = context.createDynamicsCompressor()
    const shaper = context.createWaveShaper(), pre = context.createGain(), master = context.createGain()
    compressor.threshold.value = -9; compressor.knee.value = 10; compressor.ratio.value = 10
    compressor.attack.value = .004; compressor.release.value = .14
    pre.gain.value = 1 / 3; shaper.curve = ceilingCurve(ceiling); shaper.oversample = '2x'
    master.gain.value = volume
    lowBus.connect(gate); gate.connect(compressor); compressor.connect(pre); pre.connect(shaper); shaper.connect(master)
    master.connect(options.destination ?? context.destination)
    bus = gate; low = lowBus; out = master
    chain.push(gate, lowBus, compressor, pre, shaper, master)
  }

  function start(layer: ImpactLayer, t0: number, gain: number): Voice | undefined {
    const t = t0 + layer.at, end = t + layer.duration, parts: AudioNode[] = []
    let source: AudioScheduledSourceNode, tail: AudioNode
    if (layer.source === 'sine') {
      const osc = context.createOscillator()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(Math.max(1, layer.freq), t)
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, layer.freqEnd), end)
      source = osc; tail = osc
    } else {
      const noise = context.createBufferSource(), buffers = noiseFor(context)
      noise.buffer = layer.source === 'brown' ? buffers.brown : buffers.white
      noise.loop = true
      source = noise; tail = noise
      if (layer.filter !== 'none') {
        const filter = context.createBiquadFilter()
        filter.type = layer.filter
        filter.frequency.setValueAtTime(Math.min(context.sampleRate * .45, Math.max(20, layer.freq)), t)
        if (layer.freqEnd !== layer.freq) filter.frequency.exponentialRampToValueAtTime(Math.min(context.sampleRate * .45, Math.max(20, layer.freqEnd)), end)
        filter.Q.value = layer.q
        noise.connect(filter); parts.push(filter); tail = filter
      }
    }
    const amp = context.createGain(), peak = Math.max(1e-5, layer.level * gain)
    amp.gain.setValueAtTime(0, t)
    amp.gain.linearRampToValueAtTime(peak, t + Math.min(layer.attack, layer.duration * .5))
    if (layer.floor) {
      const release = Math.min(.05, layer.duration * .3)
      amp.gain.exponentialRampToValueAtTime(Math.max(1e-4, peak * layer.floor), end - release)
    }
    amp.gain.exponentialRampToValueAtTime(1e-4, end)
    tail.connect(amp); parts.push(amp)
    let last: AudioNode = amp
    if (typeof context.createStereoPanner === 'function') {
      const panner = context.createStereoPanner()
      panner.pan.setValueAtTime(layer.pan, t)
      if (layer.panEnd !== layer.pan) panner.pan.linearRampToValueAtTime(layer.panEnd, end)
      amp.connect(panner); parts.push(panner); last = panner
    }
    last.connect(layer.type === 'sub' || layer.type === 'tail' || layer.type === 'sag' ? low! : bus!)
    const voice: Voice = {end: end + .03, stop(when) { try { source.stop(when) } catch { /* not started or already stopped */ } }, release() {
      voices.delete(voice)
      source.onended = null
      try { source.disconnect() } catch { /* already disconnected */ }
      for (const part of parts) { try { part.disconnect() } catch { /* already disconnected */ } }
    }}
    source.onended = voice.release
    voices.add(voice)
    if (layer.source === 'sine') source.start(t)
    else (source as AudioBufferSourceNode).start(t, layer.offset)
    source.stop(end + .03)
    return voice
  }

  function impact(input: ImpactSoundInput, when?: number | ImpactSchedule): ImpactResult {
    const none = (reason: ImpactResult['reason']): ImpactResult => ({played: false, reason, layers: 0, duration: 0})
    if (disposed) return none('disposed')
    if (muted || volume === 0) return none('muted')
    if (context.state === 'closed') return none('closed')
    const exact = typeof when === 'object' && when !== null
    let target = 0, late = 0
    if (exact) {
      target = when.when
      if (!Number.isFinite(target)) return none('late')
      late = Math.max(0, context.currentTime + LEAD - target)
      if (late > (when.maxLate ?? Infinity)) { dropped++; return {...none('late'), late} }
    }
    try {
      build()
      const t0 = exact ? target + late : Math.max(context.currentTime, (when as number | undefined) ?? 0) + LEAD
      if (t0 > loadTime) { load *= Math.exp(-(t0 - loadTime) / .7); loadTime = t0 } else if (loadTime === -Infinity) loadTime = t0
      const plan = planImpact(input, {load, voices: sounding(t0), maxVoices})
      if (plan.layers.length === 0) { dropped++; return none('budget') }
      // Earlier low end makes room: the rumble and sub of a previous hit duck for the new transient.
      const duck = 1 - .45 * clamp01(input.strength)
      low!.gain.cancelScheduledValues(t0)
      low!.gain.setTargetAtTime(duck, t0, .015)
      low!.gain.setTargetAtTime(1, t0 + .12, .35)
      for (const layer of plan.layers) start(layer, t0, plan.gain)
      load += plan.weight
      played++
      const done: ImpactResult = {played: true, tier: plan.tier, layers: plan.layers.length, duration: plan.duration}
      if (exact) {done.at = t0; done.late = late}
      return done
    } catch {
      dropped++
      return none('budget')
    }
  }

  function silence() {
    const now = context.currentTime
    // Fade the gate in ~25 ms, stop the voices once it is silent, then reopen it for new impacts.
    try {
      low?.gain.cancelScheduledValues(now); low?.gain.setValueAtTime(1, now)
      bus?.gain.cancelScheduledValues(now); bus?.gain.setTargetAtTime(0, now, .008); bus?.gain.setValueAtTime(1, now + .1)
    } catch { /* inert context */ }
    for (const voice of [...voices]) voice.stop(now + .08)
    load = 0
  }

  return {
    impact,
    impactAt(input, moment, maxLate) {
      return impact(input, {when: impactAudioTime(audioClockStamp(context), moment), maxLate})
    },
    setVolume(next) {
      volume = clamp01(next)
      if (out && !muted) out.gain.setTargetAtTime(volume, context.currentTime, .015)
    },
    setMuted(next) {
      if (disposed || muted === next) return
      muted = next
      if (next) { out?.gain.setTargetAtTime(0, context.currentTime, .008); silence() }
      else out?.gain.setTargetAtTime(volume, context.currentTime, .015)
    },
    silence,
    stats: () => ({voices: voices.size, load, played, dropped}),
    dispose() {
      if (disposed) return
      disposed = true
      for (const voice of [...voices]) { voice.stop(0); voice.release() }
      voices.clear()
      for (const node of chain) { try { node.disconnect() } catch { /* already disconnected */ } }
      chain.length = 0; bus = low = out = undefined
    },
  }
}

export interface ImpactRenderOptions {
  sampleRate?: number
  /** Rendered length in s. Default 6. */
  duration?: number
  channels?: number
  engine?: ImpactSoundOptions
}

/** Render timed impacts with an OfflineAudioContext. Needs a browser or a Web Audio shim; used by tests and export. */
export async function renderImpactSound(events: readonly (ImpactSoundInput & {at?: number})[], options: ImpactRenderOptions = {}): Promise<Float32Array[]> {
  const rate = options.sampleRate ?? 44100, channels = options.channels ?? 2
  const context = new OfflineAudioContext(channels, Math.ceil((options.duration ?? 6) * rate), rate)
  const engine = createImpactSound(context, options.engine)
  for (const event of events) engine.impact(event, event.at ?? 0)
  const buffer = await context.startRendering()
  engine.dispose()
  return Array.from({length: channels}, (_, i) => buffer.getChannelData(i).slice())
}

export interface ImpactMeasure {
  /** Largest absolute sample over all channels. */
  peak: number
  /** Root mean square over the whole signal, all channels. */
  rms: number
  /** Time of the peak, s. */
  peakTime: number
  /** Samples at or above 0.999 or non-finite. */
  clipped: number
  /** Mean sample value, a DC offset estimate. */
  dc: number
  /** Largest sample-to-sample step. Pops show as steps close to the peak. */
  maxStep: number
  /** RMS per `window` seconds window, linear. */
  envelope: number[]
  /** Seconds after the peak until the envelope stays below `peak * 10^(dB/20)`, for -20, -40 and -60 dB. */
  decay: {db20: number, db40: number, db60: number}
}

/** Peak, RMS, envelope and decay of rendered channels. */
export function measureImpactSignal(channels: readonly Float32Array[], sampleRate: number, window = .05): ImpactMeasure {
  const n = channels[0]?.length ?? 0, win = Math.max(1, Math.round(window * sampleRate))
  let peak = 0, peakAt = 0, sum = 0, square = 0, clipped = 0, maxStep = 0
  const envelope: number[] = []
  for (let start = 0; start < n; start += win) {
    let acc = 0, count = 0
    for (const data of channels) for (let i = start; i < Math.min(n, start + win); i++) { acc += data[i] * data[i]; count++ }
    envelope.push(Math.sqrt(acc / Math.max(1, count)))
  }
  for (const data of channels) for (let i = 0; i < n; i++) {
    const v = data[i], a = Math.abs(v)
    if (!Number.isFinite(v) || a >= .999) clipped++
    if (a > peak) { peak = a; peakAt = i }
    sum += v; square += v * v
    if (i) maxStep = Math.max(maxStep, Math.abs(v - data[i - 1]))
  }
  const total = Math.max(1, n * channels.length), top = Math.max(...envelope, 0), peakWindow = envelope.indexOf(top)
  const decayTo = (db: number) => {
    const floor = top * Math.pow(10, db / 20)
    for (let i = envelope.length - 1; i > peakWindow; i--) if (envelope[i] > floor) return (i + 1 - peakWindow) * window
    return 0
  }
  return {peak, rms: Math.sqrt(square / total), peakTime: peakAt / sampleRate, clipped, dc: sum / total, maxStep, envelope,
    decay: {db20: decayTo(-20), db40: decayTo(-40), db60: decayTo(-60)}}
}
