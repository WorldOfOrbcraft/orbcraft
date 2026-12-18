/** An editable, replayable history of force gestures over a solver: late beds (terrain that arrives after the
 * first gestures) and undo keep every gesture at its own moment of the animation. Pure logic: the solver, the bed
 * and the clock are supplied by the host. Docs: docs/force-history.md. */
import {createForceTimeline, type ForceReplayOptions, type ForceTimeline, type ForceTimelineMark, type ReplayableForces} from './forceTimeline'

/** What the history drives: a replayable solver that can also zero itself and capture its complete state. */
export interface HistorySolver<E> extends ReplayableForces<E> {
  reset(): void
  /** Captures the complete state; the returned function restores it exactly, so the following steps repeat bit for
   * bit (`PlanetForces.checkpoint`). */
  checkpoint(): () => void
}

export interface ForceHistoryOptions<E, B, S> extends ForceReplayOptions<S> {
  /** A fresh solver on a bed (`undefined`: the provisional bed used before one arrives). */
  create(bed: B | undefined): S
  /** Optional initial bed, avoiding a provisional solver when terrain is already available. */
  initialBed?: B
  /** Most steps the canonical log keeps (Float64 each). Default 2^18: about 73 minutes of motion at 60 fps. */
  capacity?: number
  /** Stroke-start snapshots kept per solver (each holds the solver's complete state). Default 2. */
  checkpoints?: number
  /** Wall-clock replay budget per `step` call while the shown solver also runs, ms. Default 8. Only spreads work. */
  frameMs?: number
  /** A replay estimated at most this long (steps left × measured step cost) finishes inside the call that started
   * it, ms. Default 24. Only spreads work. */
  syncMs?: number
  /** Least replay entries per `step` call (at least 2, so a replay always gains on the growing log). Default 2. */
  catchUpSteps?: number
  /** Optional deterministic budgets, in recorded steps: an undo that would have to replay more than this from the
   * start is refused (`undo` returns false). Default: no limit. */
  maxUndoReplaySteps?: number
  /** As above for a new bed: the bed waits (`stats().bedPending`) instead of replaying more than this. */
  maxRebaseReplaySteps?: number
  events?: number
  strokes?: number
  perStroke?: number
  /** Wall clock, ms. Used only to spread replay work over calls, never to choose a result. */
  now?: () => number
}

export type ForceHistoryRefusal = 'overflow' | 'budget'

export interface ForceHistoryStats {
  /** Canonical steps (those the solver actually took), the log's capacity and whether it ran out of room. */
  steps: number; capacity: number; overflow: boolean
  /** Bytes of step logs and marks, including a pending replay's input and output (snapshots are not counted). */
  logBytes: number
  /** Snapshots held, on the shown solver and on a replay in progress. */
  checkpoints: number
  /** Replay in progress: 'rebase' keeps the shown solver running, 'undo' holds it still. */
  replay: false | 'rebase' | 'undo'
  /** Recorded entries the replay still has to go through. */
  pending: number
  /** Replayed share of its input, 0..1 (1 without a replay). */
  progress: number
  /** A newer bed waits because replaying onto it was refused (overflow or budget). */
  bedPending: boolean
  /** Operations refused, and the last reason. */
  refused: number
  lastRefusal: ForceHistoryRefusal | undefined
  /** Times the host asked for `restart`. */
  restarts: number
  /** Running estimate of one solver step, ms (scheduling only). */
  stepMs: number
}

interface Stroke {readonly event: number; at: number}
interface Checkpoint<S> {readonly stroke: Stroke; readonly solver: S; readonly restore: () => void}

/** Steps and marks offered while a replay is behind: growable, so its length never decides a result. */
function createTail() {
  let steps = new Float64Array(256), length = 0
  const marks: ForceTimelineMark[] = []
  return {
    marks,
    get length() {return length},
    get bytes() {return steps.byteLength + marks.length * 16},
    step: (i: number) => steps[i],
    record(dt: number) {
      if (length === steps.length) {const next = new Float64Array(length * 2); next.set(steps); steps = next}
      steps[length++] = dt
    },
    /** `at` is an absolute input position. */
    mark(at: number, count: number) {marks.push({at, count})},
    /** Keeps entries before absolute position `at` (and its marks up to `count`), given the tail starts at `start`. */
    truncate(start: number, at: number, count: number) {
      length = Math.max(0, Math.min(length, at - start))
      while (marks.length && (marks[marks.length - 1].at > at || (marks[marks.length - 1].at === at && marks[marks.length - 1].count > count))) marks.pop()
    },
  }
}
type Tail = ReturnType<typeof createTail>

interface Job<B, S> {
  bed: B | undefined
  solver: S
  mode: 'rebase' | 'undo'
  /** Input: the canonical log when the replay began (frozen), then everything offered since. */
  readonly src: ForceTimeline
  readonly tail: Tail
  /** The canonical log the replay writes: only steps its solver actually took. */
  out: ForceTimeline
  pos: number; mark: number; applied: number
  /** Next stroke to pass, and the output positions of the stroke starts passed. */
  stroke: number
  readonly starts: Map<Stroke, number>
  checkpoints: Checkpoint<S>[]
}

/**
 * The ordered history of force gestures and the steps between them. Same operations, same result: the wall clock
 * only decides how a replay is spread over calls. Late beds and undo re-integrate the same events before the same
 * steps on a fresh solver (or restore a stroke-start snapshot) while the timeline keeps going; steps offered during a
 * replay are queued and replayed too, so how long a replay takes never moves a gesture in time. The log is
 * canonical: it keeps only the steps the solver actually took.
 */
export function createForceHistory<E extends object, B, S extends HistorySolver<E>>(options: ForceHistoryOptions<E, B, S>) {
  const capacity = options.capacity ?? 1 << 18, keep = Math.max(0, Math.floor(options.checkpoints ?? 2))
  const frameMs = options.frameMs ?? 8, syncMs = options.syncMs ?? 24, catchUpSteps = Math.max(2, Math.floor(options.catchUpSteps ?? 2))
  const maxUndo = options.maxUndoReplaySteps ?? Infinity, maxRebase = options.maxRebaseReplaySteps ?? Infinity
  const maxEvents = options.events ?? 720, maxStrokes = options.strokes ?? 48, perStroke = options.perStroke ?? 120
  const now = options.now ?? (() => performance.now())
  const activity = options.activity ?? ((s: S) => s.active)
  const tape: E[] = []
  const strokes: Stroke[] = []
  /** Canonical log of the shown solver. While a replay runs it is that replay's frozen input (`job.src`). */
  let log = createForceTimeline({capacity})
  let bed = options.initialBed
  let fieldBed = bed
  let field = options.create(bed)
  let current: Stroke | undefined
  let checkpoints: Checkpoint<S>[] = []
  let job: Job<B, S> | undefined
  let stepMs = 10, restarts = 0, refused = 0, pumping = false
  let lastRefusal: ForceHistoryRefusal | undefined

  const recent = (s: Stroke) => {const i = strokes.indexOf(s); return i > 0 && i >= strokes.length - keep}
  const trim = (list: Checkpoint<S>[]) => list.filter(c => recent(c.stroke))
  function learn(ms: number) {if (ms > .05) stepMs += (ms - stepMs) * .1}
  function refuse(reason: ForceHistoryRefusal) {refused++; lastRefusal = reason; return false}
  const inputLength = (j: Job<B, S>) => j.src.length + j.tail.length
  const markCount = (j: Job<B, S>) => j.src.marks.length + j.tail.marks.length
  const markAt = (j: Job<B, S>, k: number) => k < j.src.marks.length ? j.src.marks[k] : j.tail.marks[k - j.src.marks.length]

  function freshField() {
    if (fieldBed === bed) field.reset()
    else {field = options.create(bed); fieldBed = bed}
  }

  function startJob(mode: 'rebase' | 'undo') {
    job = {
      bed, solver: options.create(bed), mode, src: log, tail: createTail(), out: createForceTimeline({capacity}),
      pos: 0, mark: 0, applied: 0, stroke: 0, starts: new Map(), checkpoints: [],
    }
  }

  /** Starts the replay over on a new solver, keeping its input. */
  function restartJob(j: Job<B, S>, solver = options.create(j.bed)) {
    j.solver = solver
    j.out = createForceTimeline({capacity})
    j.pos = j.mark = j.applied = j.stroke = 0
    j.starts.clear(); j.checkpoints = []
  }

  /** Stroke starts at the replay's current point: their output position, and a snapshot for the recent ones. */
  function passStrokes(j: Job<B, S>) {
    while (j.stroke < strokes.length) {
      const s = strokes[j.stroke]
      if (s.at > j.pos || (s.at === j.pos && s.event > j.applied)) return
      j.starts.set(s, j.out.overflow ? -1 : j.out.length)
      if (s.at === j.pos && s.event === j.applied && recent(s)) {
        j.checkpoints.push({stroke: s, solver: j.solver, restore: j.solver.checkpoint()})
        if (j.checkpoints.length > keep) j.checkpoints.splice(0, j.checkpoints.length - keep)
      }
      j.stroke++
    }
  }

  /** One input entry: the marks before it, then the step if the solver is active. 0: input used up, 1: skipped, 2: stepped. */
  function advance(j: Job<B, S>) {
    for (;;) {
      passStrokes(j)
      const m = j.mark < markCount(j) ? markAt(j, j.mark) : undefined
      if (!m || m.at !== j.pos) break
      if (m.count > tape.length) throw RangeError('Force history mark beyond tape')
      while (j.applied < m.count) j.solver.apply(tape[j.applied++])
      j.out.mark(m.count)
      j.mark++
    }
    if (j.pos >= inputLength(j)) return 0
    const S = j.src.length, dt = j.pos < S ? j.src.step(j.pos) : j.tail.step(j.pos - S)
    j.pos++
    if (!activity(j.solver)) return 1
    j.solver.step(dt)
    j.out.record(dt)
    return 2
  }

  function adopt(j: Job<B, S>) {
    field = j.solver; fieldBed = j.bed
    log = j.out
    for (const s of strokes) s.at = j.starts.get(s) ?? -1
    checkpoints = trim(j.checkpoints)
    job = undefined
    if (bed !== fieldBed) rebaseNow()
  }

  /** Replays until the time budget is spent (and at least `least` entries), or swaps the replay in at the live end. */
  function pump(budgetMs: number, least: number) {
    const j = job
    if (!j || pumping) return
    pumping = true
    try {
      const t0 = now()
      for (let n = 0; ; n++) {
        const t = now()
        const r = advance(j)
        if (r === 0) {
          if (j.applied !== tape.length) throw RangeError('Force history tape ahead of its marks')
          adopt(j); return
        }
        if (r === 2) learn(now() - t)
        if (n + 1 >= least && now() - t0 >= budgetMs) return
      }
    } finally {pumping = false}
  }

  /** Finishes a short replay now; a longer one is spread over the following calls. */
  function settle() {
    if (job && (inputLength(job) - job.pos) * stepMs <= syncMs) pump(Infinity, 0)
  }

  function rebaseNow(): boolean {
    // A replay in progress finishes first: its output is the canonical log the new bed replays (the steps its own
    // solver took), exactly as if it had finished before the bed arrived. `adopt` then starts the next one.
    if (job) return true
    if (!tape.length) {
      freshField()
      log.truncate(0, 0); checkpoints = []
      return true
    }
    if (fieldBed === bed) return true
    if (log.overflow) return refuse('overflow')
    if (log.length > maxRebase) return refuse('budget')
    startJob('rebase')
    settle()
    return true
  }

  function clearAll() {
    tape.length = 0; strokes.length = 0; current = undefined
    job = undefined; checkpoints = []
    log.truncate(0, 0)
    freshField()
  }

  function pop(s: Stroke) {strokes.pop(); tape.length = s.event; current = undefined}

  function undoLive(s: Stroke) {
    const shown = checkpoints.find(c => c.stroke === s)
    if (shown) {
      shown.restore()
      pop(s)
      checkpoints = trim(checkpoints.filter(c => c !== shown))
      if (s.at >= 0) log.truncate(s.at, s.event)
      if (bed !== fieldBed) rebaseNow()
      return true
    }
    if (s.at < 0) return refuse('overflow')
    if (s.at > maxUndo) return refuse('budget')
    pop(s)
    log.truncate(s.at, s.event)
    checkpoints = []
    startJob('undo')
    settle()
    return true
  }

  function undoJob(j: Job<B, S>, s: Stroke) {
    const passed = j.pos > s.at || j.applied > s.event
    const replayed = passed ? j.checkpoints.find(c => c.stroke === s) : undefined
    if (passed && !replayed && s.at > maxUndo) return refuse('budget')
    const shown = checkpoints.find(c => c.stroke === s)
    pop(s)
    // Cut the input back to the stroke start.
    if (s.at <= j.src.length) j.src.truncate(s.at, s.event)
    j.tail.truncate(j.src.length, s.at, s.event)
    const out = j.starts.get(s)
    j.starts.delete(s)
    j.checkpoints = j.checkpoints.filter(c => c.stroke !== s)
    j.stroke = Math.min(j.stroke, strokes.length)
    if (replayed) {
      replayed.restore()
      j.pos = s.at; j.applied = s.event; j.mark = markCount(j)
      if (out !== undefined && out >= 0) j.out.truncate(out, s.event)
    } else if (passed) restartJob(j)
    if (j.mode === 'rebase') {
      if (shown) {shown.restore(); checkpoints = trim(checkpoints.filter(c => c !== shown))}
      else {j.mode = 'undo'; checkpoints = []}
    }
    settle()
    return true
  }

  /** Every remaining event applied at once to a still solver on the current bed: their timing is lost. Only on the
   * host's request (for example after a refusal). */
  function restart() {
    job = undefined
    freshField()
    log.truncate(0, 0)
    for (const e of tape) field.apply(e)
    for (let i = 0; i < strokes.length; i++) {
      log.mark(i + 1 < strokes.length ? strokes[i + 1].event : tape.length)
      strokes[i].at = 0
    }
    checkpoints = []
    if (tape.length) restarts++
  }

  return {
    get field(): S {return field},
    /** True while the shown solver moves or a replay is pending, so the host keeps calling `step`. */
    get active() {return job !== undefined || activity(field)},
    /** True while a replay is pending. A paused host can call `work` to finish it without advancing time. */
    get busy() {return job !== undefined},
    get count() {return strokes.length},
    get events() {return tape.length},
    stats(): ForceHistoryStats {
      const j = job
      const total = j ? inputLength(j) : 0
      return {
        steps: j ? j.out.length : log.length, capacity, overflow: j ? j.out.overflow : log.overflow,
        logBytes: log.bytes + (j ? j.tail.bytes + j.out.bytes : 0),
        checkpoints: checkpoints.length + (j ? j.checkpoints.length : 0),
        replay: j ? j.mode : false,
        pending: j ? total - j.pos : 0,
        progress: j ? (total ? Math.min(1, j.pos / total) : 0) : 1,
        bedPending: j ? j.bed !== bed : bed !== fieldBed,
        refused, lastRefusal, restarts, stepMs,
      }
    },
    /** A measured bed arrived (or changed): the recorded history is re-integrated on it. False if it has to wait
     * (overflowed log or budget); it is retried after `undo` or `clear`, or applied by `restart`. */
    rebase(next: B) {
      bed = next
      return rebaseNow()
    },
    /** The next `add` starts a new stroke. */
    begin() {current = undefined},
    add(event: E) {
      if (tape.length >= maxEvents) return false
      let stroke = current
      if (!stroke) {
        if (strokes.length >= maxStrokes) return false
        stroke = {event: tape.length, at: job ? inputLength(job) : log.overflow ? -1 : log.length}
        if (tape.length && keep && (!job || job.mode === 'rebase')) {
          checkpoints.push({stroke, solver: field, restore: field.checkpoint()})
        }
        strokes.push(current = stroke)
        checkpoints = trim(checkpoints)
      } else if (tape.length - stroke.event >= perStroke) return false
      const e = {...event}
      tape.push(e)
      if (job) job.tail.mark(inputLength(job), tape.length)
      else log.mark(tape.length)
      field.apply(e)
      return true
    },
    /** Advances the timeline by `dt` animation seconds. */
    step(dt: number) {
      if (!Number.isFinite(dt) || dt <= 0 || pumping) return
      const j = job
      if (!j) {
        if (!activity(field)) return
        const t = now()
        field.step(dt)
        learn(now() - t)
        log.record(dt)
        return
      }
      j.tail.record(dt)
      if (j.mode === 'rebase' && activity(field)) field.step(dt)
      pump(j.mode === 'undo' ? frameMs * 1.5 : frameMs, catchUpSteps)
    },
    /** Replay work without advancing time, for a paused host. */
    work(budgetMs = frameMs) {pump(budgetMs >= 0 ? budgetMs : 0, 1)},
    /** Back to the state just before the last stroke began, at that moment of the animation. False if refused. */
    undo() {
      const s = strokes[strokes.length - 1]
      if (!s) return false
      current = undefined
      if (strokes.length === 1) {clearAll(); return true}
      return job ? undoJob(job, s) : undoLive(s)
    },
    clear: clearAll,
    restart,
  }
}
export type ForceHistory<E extends object, B, S extends HistorySolver<E>> = ReturnType<typeof createForceHistory<E, B, S>>
