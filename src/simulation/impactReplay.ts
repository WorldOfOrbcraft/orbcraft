// Generic impact recording and replay. Host-agnostic: the world, its snapshot and its step function are callbacks, so this
// module knows nothing of any game, renderer, store or clock. Time is plain seconds passed in by the host.
//
// Shape migrated from a game-side shot recorder: the live world is never rewound. A bounded set of overlapping pre-rolls
// (one snapshot plus every step request since) is kept; when a contact happens the oldest roll is frozen into a take, and a
// replay restores that snapshot into an isolated world and re-issues the same step requests, then runs a tail past contact.

/** One recorded step request: the simulated delta, the wall seconds it covered, and an opaque host payload. */
export interface ReplayStep<P = unknown> {
  readonly dt: number
  readonly wall: number
  readonly payload: P
}
export type ReplayPhase = 'lead' | 'tail' | 'seek'
/** What the host's step callback receives. `wall` is the real time to attribute to the step (0 for manual and seek steps). */
export interface ReplayStepRequest<P = unknown> {
  readonly dt: number
  readonly payload: P | undefined
  readonly wall: number
  readonly phase: ReplayPhase
  readonly index: number
}
export type ReplayClipChoice = 'latest' | 'next' | 'previous' | 'restart' | number

export interface ReplayOptions<S, W, P = unknown, M = unknown> {
  /** Snapshot of the live world. Return `undefined` to skip recording (for example when the world is too large). */
  capture(): S | undefined
  /** Build an isolated world from a snapshot. `extras` carries the tags that were live when the clip was cut. */
  restore(state: S, extras: ReadonlyMap<string, unknown>): W
  /** Advance a replay world. Must be deterministic in (world, request). */
  step(world: W, request: ReplayStepRequest<P>): void
  /** Weight of a snapshot, summed against `maxWeight`. Default 1 each. */
  weight?(state: S): number
  /** Copy a tag value when a clip freezes or is retagged. Default: share the reference. */
  cloneExtra?(value: unknown): unknown
  /** Pre-rolls kept at once. Default 6. */
  rollLimit?: number
  /** Cut clips kept. Default 6. */
  takeLimit?: number
  /** Total snapshot weight per queue. Default Infinity. */
  maxWeight?: number
  /** A roll longer than this many steps is dropped. Default 100000. */
  maxSteps?: number
  /** Wall seconds between new pre-roll snapshots. Default 0.32. */
  interval?: number
  /** Shortest wall duration a recorded step may claim. Default 1/240. */
  minWall?: number
  /** Cuts of a repeated contact inside this window are refused when `isRepeat` agrees. Default 0.32. */
  dedupeWindow?: number
  /** Seconds replayed past the last recorded step. Default 4.8. */
  tail?: number
  /** Largest simulated tail step. Default 1/60. */
  tailStep?: number
  /** Replay speed bounds. Default [1/64, 64]. */
  speedRange?: readonly [number, number]
  /** Upper bound of steps run by one `tick`, which protects against a stalled frame. Default 240. */
  maxStepsPerTick?: number
}

export interface ReplayTake<S, P, M> {
  readonly state: S
  readonly steps: readonly ReplayStep<P>[]
  readonly extras: ReadonlyMap<string, unknown>
  readonly meta: M
  /** Cut serial, never reset: clips numbered above a mark were cut after it. */
  readonly n: number
}

export interface ReplayPhaseInfo {
  /** Seconds relative to contact: negative before, positive after. */
  readonly offset: number
  /** 0..1 over lead plus tail. */
  readonly progress: number
  /** Where contact sits on the same 0..1 axis. */
  readonly contact: number
}

interface Roll<S, P> {
  state: S
  steps: ReplayStep<P>[]
  extras?: Map<string, unknown>
  weight: number
}
interface Track<S, W, P, M> {
  world: W
  clip: number
  take: ReplayTake<S, P, M>
  index: number
  budget: number
  post: number
  paused: boolean
  lead: number
  played: number
}

const DEFAULTS = {rollLimit: 6, takeLimit: 6, maxSteps: 100000, interval: 0.32, minWall: 1 / 240, dedupeWindow: 0.32, tail: 4.8, tailStep: 1 / 60, maxStepsPerTick: 240}

function positive(value: number | undefined, fallback: number, name: string) {
  const v = value ?? fallback
  if (!(v > 0) || !Number.isFinite(v)) throw new RangeError(`Invalid replay option ${name}`)
  return v
}

/** Bounded queue: oldest entries are evicted past `limit` entries or `maxWeight`. An entry heavier than the budget is refused. */
function pushBounded<T extends {weight: number}>(queue: T[], item: T, limit: number, maxWeight: number) {
  if (item.weight > maxWeight) return false
  let total = item.weight
  for (const q of queue) total += q.weight
  while (queue.length && (queue.length >= limit || total > maxWeight)) total -= queue.shift()!.weight
  queue.push(item)
  return true
}

export function createImpactReplay<S, W, P = unknown, M = unknown>(options: ReplayOptions<S, W, P, M>) {
  const rollLimit = Math.floor(positive(options.rollLimit, DEFAULTS.rollLimit, 'rollLimit'))
  const takeLimit = Math.floor(positive(options.takeLimit, DEFAULTS.takeLimit, 'takeLimit'))
  const maxSteps = positive(options.maxSteps, DEFAULTS.maxSteps, 'maxSteps')
  const interval = positive(options.interval, DEFAULTS.interval, 'interval')
  const minWall = positive(options.minWall, DEFAULTS.minWall, 'minWall')
  const dedupeWindow = options.dedupeWindow ?? DEFAULTS.dedupeWindow
  const tail = options.tail ?? DEFAULTS.tail
  const tailStep = positive(options.tailStep, DEFAULTS.tailStep, 'tailStep')
  const maxPerTick = Math.floor(positive(options.maxStepsPerTick, DEFAULTS.maxStepsPerTick, 'maxStepsPerTick'))
  const maxWeight = options.maxWeight ?? Infinity
  if (!(maxWeight >= 0) || !(tail >= 0) || !Number.isFinite(tail)) throw new RangeError('Invalid replay bounds')
  const [minSpeed, maxSpeed] = options.speedRange ?? [1 / 64, 64]
  if (!(minSpeed > 0) || !(maxSpeed >= minSpeed)) throw new RangeError('Invalid replay speed range')
  const weigh = options.weight ?? (() => 1)
  const copy = options.cloneExtra ?? ((v: unknown) => v)

  type T = ReplayTake<S, P, M>
  let rolls: Roll<S, P>[] = []
  const takes: (T & {weight: number})[] = []
  let cuts = 0
  let elapsed = 0
  let due = 0
  let lastCut = -Infinity
  let track: Track<S, W, P, M> | undefined
  let speed = 1
  let loopOn = false
  let freezeOn = false

  const duration = (t: Track<S, W, P, M>) => t.lead + tail
  const clampSpeed = (v: number) => Math.min(maxSpeed, Math.max(minSpeed, v))

  function runLead(t: Track<S, W, P, M>, wall: number, phase: ReplayPhase) {
    const s = t.take.steps[t.index]
    options.step(t.world, {dt: s.dt, payload: s.payload, wall, phase, index: t.index})
    t.index++
    t.played += s.wall
  }
  function runTail(t: Track<S, W, P, M>, dt: number, rate: number, wall: number, phase: ReplayPhase) {
    const end = t.take.steps[t.take.steps.length - 1]
    t.post += dt
    // The tail keeps the simulated-time-per-wall-second of the last recorded step.
    if (end && rate > 0 && dt > 0) options.step(t.world, {dt: dt * rate * end.dt / end.wall, payload: end.payload, wall, phase, index: t.take.steps.length})
  }
  function build(clip: number, paused: boolean): Track<S, W, P, M> {
    const take = takes[clip]
    const world = options.restore(take.state, take.extras)
    return {world, clip, take, index: 0, budget: 0, post: 0, paused, lead: take.steps.reduce((a, s) => a + s.wall, 0), played: 0}
  }

  const api = {
    // ---- recording -------------------------------------------------------------------------------------------------
    /** Call before every live step. Returns whether the step entered the pre-rolls. `speed` is the live time scale. */
    record(dt: number, liveSpeed: number, payload: P): boolean {
      if (!(dt > 0) || !Number.isFinite(dt)) return false
      if (elapsed >= due) {
        due = elapsed + interval
        const state = options.capture()
        if (state === undefined) { rolls = []; return false }
        const roll: Roll<S, P> = {state, steps: [], weight: weigh(state)}
        if (!pushBounded(rolls, roll, rollLimit, maxWeight)) rolls = []
      }
      const wall = Math.max(dt / Math.max(liveSpeed, 1e-7), minWall)
      const entry: ReplayStep<P> = {dt, wall, payload}
      if (rolls.some(r => r.steps.length >= maxSteps)) rolls = rolls.filter(r => r.steps.length < maxSteps)
      for (const r of rolls) r.steps.push(entry)
      elapsed += wall
      return true
    },
    /** A live edit that must not branch history: tag every pre-roll, read when a clip restores. Live references are shared. */
    tag(key: string, value: unknown) { for (const r of rolls) (r.extras ??= new Map()).set(key, value) },
    /** A withdrawn edit: pre-rolls and clips cut after serial `since` restore this (copied) value instead. */
    retag(key: string, value: unknown, since: number) {
      const v = copy(value)
      api.tag(key, v)
      for (const t of takes) if (t.n > since) (t.extras as Map<string, unknown>).set(key, v)
    },
    /** Start a new history: drop pre-rolls (clips survive). */
    branch() { rolls = []; elapsed = due = 0; lastCut = -Infinity },
    /** Freeze the oldest pre-roll as a clip. Refused while a replay runs, with no pre-roll, or for a repeat of the last clip. */
    cut(meta: M, isRepeat?: (last: M) => boolean): boolean {
      const roll = rolls[0]
      if (track || !roll) return false
      const last = takes[takes.length - 1]
      if (last && isRepeat && elapsed - lastCut < dedupeWindow && isRepeat(last.meta)) return false
      const extras = new Map<string, unknown>()
      for (const [k, v] of roll.extras ?? []) extras.set(k, copy(v))
      const take = {state: roll.state, steps: roll.steps.slice(), extras, meta, n: cuts + 1, weight: roll.weight}
      if (!pushBounded(takes, take, takeLimit, maxWeight)) return false
      cuts++
      lastCut = elapsed
      return true
    },
    get taken() { return cuts },
    get available() { return takes.length > 0 },
    get clipCount() { return takes.length },
    clip(i: number): T | undefined { return takes[i] },
    get clipIndex() { return track?.clip ?? takes.length - 1 },
    get clipMeta(): M | undefined { return takes[api.clipIndex]?.meta },
    /** Wall seconds recorded in the pre-rolls and the longest roll's step count, for host gauges. */
    get recorded() { return {rolls: rolls.length, steps: rolls[0]?.steps.length ?? 0, elapsed} },

    // ---- playback --------------------------------------------------------------------------------------------------
    /** Open a clip in an isolated world. Returns false when there is none; a throwing `restore` leaves the old replay intact. */
    start(choice: ReplayClipChoice = 'latest'): boolean {
      const n = takes.length
      if (!n) return false
      const cur = track?.clip ?? n - 1
      const clip = typeof choice === 'number' ? Math.min(n - 1, Math.max(0, Math.trunc(choice) || 0))
        : choice === 'restart' ? cur : choice === 'next' ? (cur + 1) % n : choice === 'previous' ? (cur + n - 1) % n : n - 1
      track = build(clip, false)
      return true
    },
    exit() { track = undefined },
    get replay(): W | undefined { return track?.world },
    get active() { return !!track },
    get finished() { return !!track && track.index >= track.take.steps.length && track.post >= tail },
    get paused() { return !!track?.paused },
    pause() { if (track) track.paused = true },
    resume() { if (track) track.paused = false },
    toggle() { if (track) track.paused = !track.paused },
    get speed() { return speed },
    set speed(v: number) { if (Number.isFinite(v)) speed = clampSpeed(v) },
    get loop() { return loopOn },
    set loop(v: boolean) { loopOn = v },
    /** Pause at the last recorded step instead of running into the tail. */
    get freeze() { return freezeOn },
    set freeze(v: boolean) { freezeOn = v },
    get duration() { return track ? duration(track) : 0 },
    get time() { return track ? track.played + track.post : 0 },
    get phase(): ReplayPhaseInfo | undefined {
      const t = track
      if (!t) return
      const total = duration(t) || 1
      return {offset: t.post + t.played - t.lead, progress: (t.played + t.post) / total, contact: t.lead / total}
    },

    /** Advance by `dt` wall seconds (the host's frame time). `tailRate` scales the post-contact simulation (0 holds it). */
    tick(dt: number, tailRate = 1) {
      const t = track
      if (!t || t.paused || !(dt > 0) || !Number.isFinite(dt)) return
      dt *= speed
      const steps = t.take.steps
      let ran = 0
      if (t.index < steps.length) {
        t.budget += dt
        while (t.index < steps.length && t.budget >= steps[t.index].wall) {
          if (ran++ >= maxPerTick) { t.budget = 0; break }
          t.budget -= steps[t.index].wall
          runLead(t, steps[t.index].wall / speed, 'lead')
        }
        if (freezeOn && t.index === steps.length) t.paused = true
      } else {
        const d = Math.min(dt, tail - t.post)
        if (d > 0) runTail(t, d, tailRate, d / speed, 'tail')
        if (t.post >= tail) t.paused = true
      }
      if (loopOn && api.finished) api.start('restart')
    },
    /** Manual single step: one recorded request before contact, `tailStep` of playback after. Pauses the replay. */
    inspect(toContact = false) {
      const t = track
      if (!t) return
      t.paused = true
      t.budget = 0
      if (t.index < t.take.steps.length) {
        do runLead(t, 0, 'seek'); while (toContact && t.index < t.take.steps.length)
      } else if (!toContact && t.post < tail) {
        runTail(t, Math.min(tailStep, tail - t.post), 1, 0, 'seek')
      }
    },
    /** Jump to the first moment of contact (the last recorded step). */
    seekContact() { api.inspect(true) },
    /** Jump to `seconds` from the start of the clip (clamped). Backward jumps rebuild the world from the snapshot. */
    seek(seconds: number): boolean {
      let t = track
      if (!t || !Number.isFinite(seconds)) return false
      const target = Math.min(duration(t), Math.max(0, seconds))
      if (target < t.played + t.post - 1e-9) { t = track = build(t.clip, t.paused) }
      t.budget = 0
      const steps = t.take.steps
      while (t.index < steps.length && t.played + steps[t.index].wall <= target + 1e-9) runLead(t, 0, 'seek')
      if (t.index >= steps.length) {
        const remaining = target - t.lead
        while (t.post + 1e-9 < remaining) runTail(t, Math.min(tailStep, remaining - t.post), 1, 0, 'seek')
      }
      return true
    },
    /** Drop pre-rolls, clips and any replay; playback options return to defaults. */
    reset() { api.branch(); takes.length = 0; track = undefined; speed = 1; loopOn = freezeOn = false }
  }
  return api
}

export type ImpactReplay<S, W, P = unknown, M = unknown> = ReturnType<typeof createImpactReplay<S, W, P, M>>
