// Impact audio mixing and event scheduling, independent of the synthesis in `impactSound.ts` (which plans and plays
// the layers of one collision). This module decides *whether, when and how loudly* a collision may be heard and
// builds the bus the engine plays into: name normalisation, simulation-clock placement, lateness policy, chatter
// refusal, music ducking, a soft output ceiling and a priority voice budget. Everything except `createImpactMixBus`
// is pure; that function only uses the context it is given. No browser global is read at import or call time.
// Migrated (generalised, game-neutral) from the Doomsday soundscape's mix helpers; the new parts are marked in
// docs/impact/mix.md.
import {impactAudioTime, type AudioClockStamp, type ImpactKind, type ImpactMaterial, type ImpactSoundInput, type SimulationMoment} from './impactSound'

const clamp = (n: number, low = 0, high = 1) => Number.isFinite(n) ? Math.max(low, Math.min(high, n)) : low

/** The five collision kinds the synthesis knows. */
export const IMPACT_KINDS: readonly ImpactKind[] = ['bounce', 'merge', 'shatter', 'tear', 'fall']
const MATERIALS: readonly ImpactMaterial[] = ['ocean', 'rock', 'gas', 'ice', 'lava', 'star']
/** Common surface names mapped to the six classes. Hosts may extend this with `canonicalMaterial(value, extra)`. */
export const MATERIAL_ALIASES: Readonly<Record<string, ImpactMaterial>> = {
  water: 'ocean', sea: 'ocean', liquid: 'ocean',
  stone: 'rock', rocky: 'rock', metal: 'rock', iron: 'rock', crystal: 'rock', forest: 'rock', desert: 'rock', terrestrial: 'rock',
  'gas giant': 'gas', jovian: 'gas', atmosphere: 'gas', cloud: 'gas',
  frost: 'ice', frozen: 'ice', 'ice giant': 'ice',
  magma: 'lava', molten: 'lava', volcanic: 'lava',
  sun: 'star', stellar: 'star', plasma: 'star',
}

/** 1. A surface name as one of the six classes. Case, spaces, `_` and `-` do not matter; an unknown name or a
 * non-string is `rock`, which is what the synthesis does with it, so one name never decides two sounds. `extra`
 * adds host names (keys already lower case with single spaces). */
export function canonicalMaterial(value: unknown, extra: Readonly<Record<string, ImpactMaterial>> = {}): ImpactMaterial {
  if (typeof value !== 'string') return 'rock'
  const name = value.trim().toLowerCase().replace(/[\s_-]+/g, ' ')
  if ((MATERIALS as readonly string[]).includes(name)) return name as ImpactMaterial
  return extra[name] ?? MATERIAL_ALIASES[name] ?? 'rock'
}

/** 2. Kind, seed and the whole input in canonical form: unknown kinds are `bounce`, seeds are finite integers (NaN
 * and Infinity would give an undefined sound), strength and distance are 0..1, pan -1..1. The input is not mutated. */
export function canonicalKind(value: unknown): ImpactKind {
  return (IMPACT_KINDS as readonly unknown[]).includes(value) ? value as ImpactKind : 'bounce'
}
export function canonicalSeed(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0
}
export function canonicalImpact(input: Omit<ImpactSoundInput, 'kind' | 'materialA' | 'materialB'> & {kind: unknown, materialA: unknown, materialB: unknown},
  extra?: Readonly<Record<string, ImpactMaterial>>): ImpactSoundInput {
  return {
    strength: clamp(input.strength), pan: clamp(input.pan, -1, 1), obliqueness: clamp(input.obliqueness),
    kind: canonicalKind(input.kind), seed: canonicalSeed(input.seed),
    materialA: canonicalMaterial(input.materialA, extra), materialB: canonicalMaterial(input.materialB, extra),
    ...(input.distance === undefined ? {} : {distance: clamp(input.distance)}),
  }
}

/** 3. The simulation moment the engine can place, or undefined: a missing or non-finite field, or a clock that is
 * paused or runs backwards, cannot say when the display reaches the contact, so such a sound starts now. */
export function usableMoment(moment: SimulationMoment | undefined): SimulationMoment | undefined {
  if (!moment || typeof moment !== 'object') return undefined
  const {contact, frameTime, frameAt, rate} = moment
  if (![contact, frameTime, frameAt].every(v => typeof v === 'number' && Number.isFinite(v))) return undefined
  if (rate !== undefined && !(typeof rate === 'number' && Number.isFinite(rate) && rate > 0)) return undefined
  return moment
}

/** 4. How late after its display moment a contact may still start, s: a faint one that is behind the picture by more
 * than a little is noise, a hard one is still worth hearing. 0.12 s at strength 0 up to 0.62 s at 1. */
export function maxLateFor(strength: number): number {
  return 0.12 + 0.5 * clamp(strength)
}

export interface ImpactEventPlan {
  play: boolean
  /** `chatter` when a weak bounce repeating at one pair was refused. */
  reason?: 'chatter'
  /** The canonical sound input (absent when refused). */
  sound?: ImpactSoundInput
  /** Context time at which the contact is heard (never before `now`). */
  heard: number
  /** Lateness bound to pass to `impactAt` / `ImpactSchedule.maxLate`. */
  maxLate: number
  /** The moment, when it could place the contact; undefined means "start now". */
  moment?: SimulationMoment
}
export interface ImpactEventClock {
  /** Context time now, s. */
  now: number
  /** Clock pair of the context (`audioClockStamp`); needed to place a moment. */
  stamp?: AudioClockStamp
}
/** 4 (continued). Decide one collision event on the clock: canonicalise it, place it on the simulation clock (or now),
 * bound its lateness and consult the chatter limiter. Pure apart from the limiter's own record. */
export function planImpactEvent(input: Parameters<typeof canonicalImpact>[0], clock: ImpactEventClock, moment?: SimulationMoment,
  limiter?: ChatterLimiter, extra?: Readonly<Record<string, ImpactMaterial>>): ImpactEventPlan {
  const sound = canonicalImpact(input, extra), placed = clock.stamp ? usableMoment(moment) : undefined
  let heard = clock.now
  if (placed && clock.stamp) {
    const time = impactAudioTime(clock.stamp, placed)
    if (Number.isFinite(time)) heard = Math.max(time, clock.now)
  }
  const maxLate = maxLateFor(sound.strength)
  if (limiter && !limiter.admit(sound.seed, sound.kind, sound.strength, heard)) return {play: false, reason: 'chatter', heard, maxLate, ...(placed ? {moment: placed} : {})}
  return {play: true, sound, heard, maxLate, ...(placed ? {moment: placed} : {})}
}

/** 5. Remembers when each (seed, kind) last sounded to refuse a bounce that only chatters: bodies at rest on each
 * other report a stream of weak bounces. A harder hit (1.5x + 0.1), another kind, another seed or enough time passes. */
export class ChatterLimiter {
  private last = new Map<string, {time: number, strength: number}>()
  constructor(private interval = 0.09, private cap = 256) {}
  admit(seed: number, kind: ImpactKind, strength: number, time: number): boolean {
    if (kind !== 'bounce' || !Number.isFinite(time)) return true
    const key = `${seed}|${kind}`, before = this.last.get(key)
    if (before && time - before.time >= 0 && time - before.time < this.interval && strength < before.strength * 1.5 + 0.1) return false
    this.last.set(key, {time, strength})
    if (this.last.size > this.cap) for (const [k, v] of this.last) if (time - v.time > 2 || this.last.size > this.cap) this.last.delete(k)
    return true
  }
  get size() { return this.last.size }
  clear() { this.last.clear() }
}

const DUCK_WEIGHT: Readonly<Record<ImpactKind, number>> = {shatter: 1, merge: 0.8, bounce: 0.6, tear: 0.5, fall: 0.3}
/** 6. How far a hit pulls the music down, 0..0.5 (at most -6 dB), by its kind and strength. */
export function duckDepth(kind: ImpactKind, strength: number): number {
  return 0.5 * (DUCK_WEIGHT[kind] ?? DUCK_WEIGHT.bounce) * clamp(strength)
}
export interface DuckInterval {start: number, end: number, depth: number}
export interface DuckEvent {time: number, target: number, timeConstant: number}
/** 6 (continued). Gain automation of the music bus for overlapping ducks: it dips as a hit lands, stays under the
 * deepest hit still sounding and recovers slowly after the last one. Pure; the caller replays it with setTargetAtTime. */
export function duckEvents(intervals: readonly DuckInterval[], now: number, attack = 0.006, release = 0.35): DuckEvent[] {
  const live = intervals.filter(d => d.depth > 0 && d.end > now)
  const times = [...new Set(live.flatMap(d => [Math.max(d.start, now), d.end]))].sort((a, b) => a - b)
  const out: DuckEvent[] = []
  let previous = 0
  for (const time of times) {
    const depth = live.reduce((m, d) => Math.max(m, Math.max(d.start, now) <= time && time < d.end ? d.depth : 0), 0)
    if (Math.abs(depth - previous) < 1e-9) continue
    out.push({time, target: 1 - depth, timeConstant: depth > previous ? attack : release})
    previous = depth
  }
  return out
}
/** 6 (continued, new). Keeps the live ducks of a bus (at most `cap`, oldest dropped) and returns the automation to
 * replay after each new hit. A hit lasts 0.1 + 0.3 * strength s from its heard time. */
export class DuckTracker {
  private ducks: DuckInterval[] = []
  constructor(private cap = 32) {}
  add(kind: ImpactKind, strength: number, start: number, now: number): DuckEvent[] {
    const depth = duckDepth(kind, strength)
    this.ducks = this.ducks.filter(d => d.end > now)
    if (depth > 0) {
      this.ducks.push({start, end: start + 0.1 + 0.3 * clamp(strength), depth})
      if (this.ducks.length > this.cap) this.ducks.splice(0, this.ducks.length - this.cap)
    }
    return duckEvents(this.ducks, now)
  }
  get size() { return this.ducks.length }
  clear() { this.ducks = [] }
}

/** 7. Transfer curve of the last safety stage: exactly linear up to `knee`, then a smooth tanh shoulder that never
 * reaches `knee + headroom` (0.98 by default). Hits already under the knee are not changed at all. */
export function softCeilingCurve(size = 2049, knee = 0.85, headroom = 0.13): Float32Array {
  const curve = new Float32Array(Math.max(3, Math.floor(size)))
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1, a = Math.abs(x)
    curve[i] = a <= knee ? x : Math.sign(x) * (knee + headroom * Math.tanh((a - knee) / headroom))
  }
  return curve
}

/** Voices of one priority never replace each other; a higher priority may take a lower one's slot. */
export const VOICE_PRIORITY = {cue: 1, release: 2, collision: 3} as const
export interface VoiceReservation {ok: boolean, /** Id of the voice the caller must fade out (about 40 ms) to make room. */ steal?: number}
/** 8. A priority voice budget: up to `limit` voices, and while a stolen voice fades out up to `headroom` more. When
 * full, the oldest voice of the lowest strictly lower priority is chosen to be stolen. The caller owns the nodes;
 * this only counts and chooses. `begin` returns the id to give back to `end` when the voice stops. */
export class VoiceBudget {
  private voices = new Map<number, {priority: number, order: number, stolen: boolean}>()
  private order = 0
  constructor(readonly limit = 20, readonly headroom = 4) {}
  get active() { return this.voices.size }
  reserve(priority: number): VoiceReservation {
    if (this.voices.size < this.limit) return {ok: true}
    if (this.voices.size >= this.limit + this.headroom) return {ok: false}
    let victim: [number, {priority: number, order: number, stolen: boolean}] | undefined
    for (const entry of this.voices) {
      const [, v] = entry
      if (v.stolen || v.priority >= priority) continue
      if (!victim || v.priority < victim[1].priority || (v.priority === victim[1].priority && v.order < victim[1].order)) victim = entry
    }
    if (!victim) return {ok: false}
    victim[1].stolen = true
    return {ok: true, steal: victim[0]}
  }
  begin(priority: number): number {
    const id = this.order++
    this.voices.set(id, {priority, order: id, stolen: false})
    return id
  }
  end(id: number) { this.voices.delete(id) }
  clear() { this.voices.clear() }
}

/** 9. Master/music/effects volumes after a change: a value that is not a number keeps the previous one (it used to
 * mute the bus), others are clamped to 0..1. `muted` is true when master or effects is 0 (the engine then refuses
 * impacts and held voices end). */
export type MixVolumes = readonly [master: number, music: number, effects: number]
export function resolveMixVolumes(previous: MixVolumes, next: readonly number[]): {volumes: MixVolumes, muted: boolean} {
  const volumes = previous.map((p, i) => Number.isFinite(next[i]) ? clamp(next[i]) : p) as unknown as MixVolumes
  return {volumes, muted: volumes[0] === 0 || volumes[2] === 0}
}

const setTarget = (param: AudioParam, value: number, time: number, timeConstant: number) => {
  if (typeof param.setTargetAtTime === 'function') param.setTargetAtTime(value, time, timeConstant)
  else param.value = value
}

export interface ImpactMixBus {
  context: BaseAudioContext
  /** Where voices (collision engine, cues) connect. */
  effects: AudioNode
  /** Where music or drones connect; it passes the ducking stage. */
  music: AudioNode
  master: AudioNode
  setVolumes(master: number, music: number, effects: number): {volumes: MixVolumes, muted: boolean}
  volumes(): MixVolumes
  /** Pull the music down for a hit heard at `heard` (context time); overlapping hits share one envelope. */
  duck(kind: ImpactKind, strength: number, heard: number): DuckEvent[]
  dispose(): void
}
export interface ImpactMixBusOptions {
  /** Initial volumes (master, music, effects). Default 0.7, 0.35, 0.7. */
  volumes?: readonly number[]
  /** Final destination node. Default `context.destination`. */
  destination?: AudioNode
  /** Soft ceiling curve parameters; `false` disables the shaper. */
  ceiling?: false | {size?: number, knee?: number, headroom?: number}
}
/** 10. Build the bus on a context the caller supplies: music -> duck -> master, effects -> master, master -> soft
 * ceiling -> destination. The user's music volume is not touched by ducking; volume changes glide over about 15 ms.
 * A context without a wave shaper skips the ceiling. The caller starts and stops the context; `dispose` disconnects
 * every node this function made. A half-built graph is torn down before the error is rethrown. */
export function createImpactMixBus(context: BaseAudioContext, options: ImpactMixBusOptions = {}): ImpactMixBus {
  const made: AudioNode[] = []
  const tracker = new DuckTracker()
  let volumes: MixVolumes = resolveMixVolumes([0.7, 0.35, 0.7], options.volumes ?? []).volumes
  let master: GainNode, music: GainNode, effects: GainNode, duck: GainNode, disposed = false
  try {
    const gain = () => { const node = context.createGain(); made.push(node); return node }
    master = gain(); music = gain(); effects = gain(); duck = gain()
    music.connect(duck); duck.connect(master); effects.connect(master)
    const destination = options.destination ?? context.destination
    if (options.ceiling !== false && typeof context.createWaveShaper === 'function') {
      const shaper = context.createWaveShaper(), c = options.ceiling ?? {}
      made.push(shaper)
      shaper.curve = softCeilingCurve(c.size, c.knee, c.headroom) as Float32Array<ArrayBuffer>
      master.connect(shaper); shaper.connect(destination)
    } else master.connect(destination)
    ;[master, music, effects].forEach((node, i) => { node.gain.value = volumes[i] })
  } catch (error) {
    for (const node of made) try { node.disconnect() } catch { /* already gone */ }
    throw error
  }
  return {
    context, effects, music, master,
    volumes: () => volumes,
    setVolumes(m, mu, fx) {
      const resolved = resolveMixVolumes(volumes, [m, mu, fx])
      volumes = resolved.volumes
      if (!disposed) [master, music, effects].forEach((node, i) => setTarget(node.gain, volumes[i], context.currentTime, 0.015))
      return resolved
    },
    duck(kind, strength, heard) {
      const now = context.currentTime, events = tracker.add(kind, strength, heard, now)
      if (disposed || typeof duck.gain.setTargetAtTime !== 'function') return events
      if (typeof duck.gain.cancelScheduledValues === 'function') duck.gain.cancelScheduledValues(now)
      for (const e of events) duck.gain.setTargetAtTime(e.target, e.time, e.timeConstant)
      return events
    },
    dispose() {
      if (disposed) return
      disposed = true; tracker.clear()
      for (const node of made) try { node.disconnect() } catch { /* already gone */ }
    },
  }
}
