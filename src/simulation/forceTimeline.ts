/** A bounded log of what a force solver was offered, so the same history can be re-integrated on another solver
 * (for example one built on terrain that arrived late). Pure data: no clock, no DOM, no allocation per step. */

/** The part of a solver a replay drives. `PlanetForces` and `AdvectedForces` satisfy it. */
export interface ReplayableForces<E = unknown> {
  readonly active: boolean
  step(seconds: number): unknown
  apply(event: E): unknown
}

export interface ForceReplayOptions<S> {
  /** Whether a solver advances when offered a step. Use the same deterministic rule
   * for live steps and replay. Defaults to the solver's physical `active` flag. */
  activity?: (solver: S) => boolean
}

export interface ForceTimelineOptions {
  /** Most steps the log keeps. The same number bounds the event marks. Past it the log overflows and stops. */
  capacity: number
}

export interface ForceTimelineMark {readonly at: number; readonly count: number}

/** Records every step offered to a solver and the tape length applied before each step. A preview baseline
 * (`begin`) lets a caller rewind the log together with a `createForcePreview` trial. */
export function createForceTimeline({capacity}: ForceTimelineOptions) {
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw RangeError('Invalid force timeline capacity')
  const steps = new Float64Array(capacity)
  const marks: ForceTimelineMark[] = []
  let length = 0, saved = -1, savedMarks = 0, overflow = false
  function checkCount(count: number, prefix: number) {
    if (!Number.isSafeInteger(count) || count < 0 || (prefix > 0 && count < marks[prefix - 1].count)) {
      throw RangeError('Force timeline marks must be non-decreasing event counts')
    }
  }
  const timeline = {
    capacity,
    get length() {return length},
    /** True once the log ran out of room. It records nothing more and a replay can never reach the live state. */
    get overflow() {return overflow},
    /** Steps that an open preview can no longer discard. */
    get stable() {return saved < 0 ? length : Math.min(saved, length)},
    /** True while a preview baseline is open. */
    get open() {return saved >= 0},
    /** Bytes held by the log. */
    get bytes() {return steps.byteLength + marks.length * 16},
    marks: marks as readonly ForceTimelineMark[],
    step(i: number) {return steps[i]},
    record(seconds: number) {
      if (!(seconds >= 0) || !Number.isFinite(seconds)) throw RangeError('Invalid force timeline step')
      if (overflow) return false
      if (length >= capacity) {overflow = true; return false}
      steps[length++] = seconds
      return true
    },
    /** `count` events are now applied, before the next recorded step. Marks are append-only so a replay can
     * consume them in order. */
    mark(count: number) {
      checkCount(count, marks.length)
      if (overflow) return false
      if (marks.length >= capacity) {overflow = true; return false}
      marks.push({at: length, count})
      return true
    },
    /** A preview baseline is taken before the next step. */
    begin() {
      if (saved >= 0) return
      saved = length; savedMarks = marks.length
    },
    /** The preview ended. Without `count` it was cancelled and its steps are discarded. With `count` it was
     * committed, and its events are marked at the baseline. */
    end(count?: number) {
      if (saved < 0) return
      if (count === undefined) timeline.rewind()
      else if (!overflow) {
        // Replace all trial marks with one commit, including trial marks made
        // before the first step. A rejected commit leaves the preview usable.
        checkCount(count, savedMarks)
        marks.length = savedMarks
        if (marks.length >= capacity) overflow = true
        else marks.push({at: saved, count})
      }
      saved = -1
    },
    /** The preview restarted from its baseline. Its steps so far are discarded. */
    rewind() {
      if (saved < 0) return
      length = Math.min(length, saved)
      marks.length = savedMarks
    },
    /** Cuts the log back to step `at` with `count` events applied there: later steps and the marks after that
     * point go, in place. The point must have been recorded before any overflow (`at <= length`); the cut log no
     * longer overflows. Not allowed while a preview is open. */
    truncate(at: number, count: number) {
      if (saved >= 0) throw RangeError('Close the force timeline preview before truncating')
      if (!Number.isSafeInteger(at) || at < 0 || at > length || !Number.isSafeInteger(count) || count < 0) {
        throw RangeError('Invalid force timeline cut')
      }
      length = at
      while (marks.length && (marks[marks.length - 1].at > at || (marks[marks.length - 1].at === at && marks[marks.length - 1].count > count))) marks.pop()
      overflow = false
    },
  }
  return timeline
}
export type ForceTimeline = ReturnType<typeof createForceTimeline>

/** Re-integrates a timeline on another solver: the same events before the same steps, stepping only while the
 * solver is active, as if it had run from the start. `advance` is budgeted per call; results never depend on the
 * budget. `tape` must hold at least every count marked so far. */
export function createForceReplay<E, S extends ReplayableForces<E>>(solver: S, timeline: ForceTimeline, tape: readonly E[],
  {activity = s => s.active}: ForceReplayOptions<S> = {}) {
  let position = 0, mark = 0, applied = 0, seconds = 0
  function marksAt(at: number) {
    const marks = timeline.marks
    while (mark < marks.length && marks[mark].at === at) {
      const count = marks[mark].count
      if (count > tape.length) throw RangeError('Force timeline mark beyond tape')
      while (applied < count) {solver.apply(tape[applied]); applied++}
      mark++
    }
  }
  return {
    solver,
    get seconds() {return seconds},
    get applied() {return applied},
    get position() {return position},
    /** Replays at most `budget` steps of the stable prefix. True once it has reached the live state. */
    advance(budget: number) {
      if (budget !== Infinity && !(Number.isSafeInteger(budget) && budget >= 0)) throw RangeError('Invalid force replay budget')
      if (timeline.overflow) return false
      const end = timeline.stable
      while (budget > 0 && position < end) {
        marksAt(position)
        const dt = timeline.step(position)
        if (activity(solver)) {solver.step(dt); seconds += dt}
        position++
        budget--
      }
      if (position === timeline.length && !timeline.open) {marksAt(position); return mark === timeline.marks.length}
      return false
    },
  }
}
export type ForceReplay<E = unknown, S extends ReplayableForces<E> = ReplayableForces<E>> = ReturnType<typeof createForceReplay<E, S>>
