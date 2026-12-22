import type {GeoProjection} from 'd3-geo'
import type {Geometry, Position} from '../core/geojson'
import {TIGHT, capChordFree, capOfCaps, capOfPolygons, capOfUnits, capState, chordFree, clearOfCircle, lineChordFree, seamHeld, sphereView, stretchUnseen, thinFramed, thinPolygons, unitsOf, type Cap, type SphereView} from './caps'
import {viewRuns} from './viewRuns'
import {warnUnculled} from './culling'
import {nodeEnvWritten} from './nodeEnv'
import {LINES_WHOLE_FIRST, LINES_WHOLE_FROM, shownShare} from './viewShare'
import {linesViewed, planeJudge, viewed, type Cut, type GeometryView, type ViewGeometryOptions, type Viewable} from './planeGeometry'
import {RAD} from '../core/angles'

export type {GeometryView, ViewGeometryOptions, Viewable} from './planeGeometry'
export {cullingState, type CullingMode, type CullingReason, type CullingState, type CullingStateOptions} from './culling'



/** The most points a stretch of a line holds, and the cosine of how far from its first point they may lie. */
const STRETCH = 32, SPREAD = Math.cos(15 * RAD)

/**
 * A line as stretches that a view can do without one by one. Neighbouring stretches share a
 * point, so every edge belongs to one stretch.
 */
interface Stretches {
  /** The index of the first point of each stretch and, after them, the index of the last point of the line. */
  starts: Int32Array
  /** A cap that holds each stretch, or null when there is none to vouch for. */
  caps: (Cap | null)[]
  /** The cosine of the longest edge of each stretch. */
  longest: Float64Array
  /**
   * The caps of the whole line and of its runs of stretches (`Runs`): undefined until a view
   * has judged the line once, so that the first view of a line makes no more than its
   * stretches, and made by the next view that judges it.
   */
  runs?: Runs
}
/** What is kept of a line for judging runs of its stretches as one. */
interface Runs {
  /** A cap that holds the whole line, or null; the cap of its stretch when it has one. */
  whole: Cap | null
  /** The cosine of the longest edge of the line. */
  wholeLongest: number
  /** For a line of more than `BLOCK` stretches: a cap that holds each run of `BLOCK` stretches (the last may be shorter), or null. */
  blocks: (Cap | null)[] | null
  /** The cosine of the longest edge of each run. */
  blockLongest: Float64Array | null
}
/**
 * The stretches judged as one before they are judged one by one. A run of stretches is a stretch
 * as `stretchUnseen` reads one: a cap that holds its points and the cosine of its longest edge,
 * with ends that are ends of stretches.
 */
const BLOCK = 8
const stretchesByLine = new WeakMap<readonly Position[], Stretches | null>()
let held = new Float64Array(3 * 64)

function unitInto(point: Position, into: Float64Array, at: number): void {
  const lon = point[0] * RAD, lat = point[1] * RAD, c = Math.cos(lat)
  into[at] = c * Math.cos(lon); into[at + 1] = c * Math.sin(lon); into[at + 2] = Math.sin(lat)
}

/**
 * The stretches of a line, kept per array of positions; null for a line of fewer than two
 * points. A stretch ends where it holds 32 points or where the next point lies more than 15°
 * from its first, and a single edge longer than that is a stretch of its own. It never ends at
 * a point that d3 may take for the one before it (`TIGHT`): a line that is cut there would
 * start with a point that d3 left out of the whole line. Made for a line that has none kept yet.
 */
function stretchesOf(line: readonly Position[]): Stretches | null {
  const count = line.length
  let made: Stretches | null = null
  if (count >= 2) {
    const starts: number[] = [0], caps: (Cap | null)[] = [], longest: number[] = []
    // The points of the stretch being made, as unit vectors from its first point on.
    let unit = held
    unitInto(line[0], unit, 0)
    for (let first = 0; first < count - 1;) {
      let last = first + 1
      unitInto(line[last], unit, 3)
      let least = unit[0] * unit[3] + unit[1] * unit[4] + unit[2] * unit[5]
      if (least >= SPREAD) {
        for (; last < count - 1; last++) {
          const at = (last - first) * 3
          if (unit.length < at + 6) {
            const wider = new Float64Array(unit.length * 2)
            wider.set(unit)
            unit = wider
          }
          unitInto(line[last + 1], unit, at + 3)
          if (last - first + 1 >= STRETCH || unit[0] * unit[at + 3] + unit[1] * unit[at + 4] + unit[2] * unit[at + 5] < SPREAD) {
            const dx = unit[at] - unit[at - 3], dy = unit[at + 1] - unit[at - 2], dz = unit[at + 2] - unit[at - 1]
            if (!(dx * dx + dy * dy + dz * dz < TIGHT)) break
          }
          const edge = unit[at] * unit[at + 3] + unit[at + 1] * unit[at + 4] + unit[at + 2] * unit[at + 5]
          if (edge < least) least = edge
        }
      }
      caps.push(capOfUnits(unit, last - first + 1))
      longest.push(least)
      starts.push(last)
      // The next stretch starts at the point this one ends at.
      const at = (last - first) * 3
      unit[0] = unit[at]; unit[1] = unit[at + 1]; unit[2] = unit[at + 2]
      first = last
    }
    held = unit
    made = {starts: Int32Array.from(starts), caps, longest: Float64Array.from(longest)}
  }
  stretchesByLine.set(line, made)
  return made
}

let everyStretch = new Int32Array(0)
/** The caps of the whole line and of its runs of stretches, made on the first call for the line. */
function runsOf(made: Stretches): Runs {
  if (made.runs) return made.runs
  const {caps, longest} = made, count = caps.length
  let blocks: (Cap | null)[] | null = null, blockLongest: Float64Array | null = null, whole: Cap | null = caps[0], wholeLongest = longest[0]
  if (count > 1) {
    if (everyStretch.length < count) {everyStretch = new Int32Array(count * 2); for (let k = 0; k < everyStretch.length; k++) everyStretch[k] = k}
    for (let k = 1; k < count; k++) if (longest[k] < wholeLongest) wholeLongest = longest[k]
    whole = capOfCaps(caps, everyStretch, 0, count)
    if (count > BLOCK) {
      blocks = []; blockLongest = new Float64Array(Math.ceil(count / BLOCK))
      for (let b = 0, n = 0; b < count; b += BLOCK, n++) {
        const e = Math.min(count, b + BLOCK)
        let least = longest[b]
        for (let k = b + 1; k < e; k++) if (longest[k] < least) least = longest[k]
        blocks.push(capOfCaps(caps, everyStretch, b, e)); blockLongest[n] = least
      }
    }
  }
  return made.runs = {whole, wholeLongest, blocks, blockLongest}
}

const end = new Float64Array(3)
/** True when a point lies clear of the clip circle of a view (`clearOfCircle`). */
function clear(view: SphereView, point: Position): boolean {
  unitInto(point, end, 0)
  return clearOfCircle(view, end[0], end[1], end[2])
}

/** How far from the cut of a map, in radians, d3 moves a point that a crossing edge ends at, and a little more. */
const CUT_NUDGE = 2e-6
/**
 * True when d3 may take a point for one on the cut of a map without a clip circle (the turned
 * antimeridian, or a pole of the turned sphere, where the turned longitude says nothing). After
 * an edge that crosses the cut, d3's clipAntimeridian moves an end within a millionth of a radian
 * of the cut off it and keeps the moved longitude for the next edge, which it may then read as
 * passing a pole, or not crossing, where a line that starts at that point reads otherwise.
 */
function onCut(view: SphereView, point: Position): boolean {
  const seam = view.seam
  if (view.outer || !seam) return false
  unitInto(point, end, 0)
  const x = end[0] * seam[0] + end[1] * seam[1] + end[2] * seam[2], y = end[0] * seam[3] + end[1] * seam[4] + end[2] * seam[5]
  const across = Math.hypot(x, y)
  return across < CUT_NUDGE || x <= 0 && Math.abs(y) <= CUT_NUDGE * across
}

let keep = new Uint8Array(64), stretchUnits = new Float64Array(3 * 64)
/** False when d3 may draw a chord of a clip circle that is not half the globe for an edge of the stretch from `first` to `last` (`chordFree`). */
function chordless(view: SphereView, line: Position[], first: number, last: number): boolean {
  if (!view.turn || view.half) return true
  if (stretchUnits.length < (last - first + 1) * 3) stretchUnits = new Float64Array((last - first + 1) * 6)
  for (let i = first; i <= last; i++) unitInto(line[i], stretchUnits, (i - first) * 3)
  return lineChordFree(view, stretchUnits, 0, last - first)
}
/**
 * Writes to `into`, as lines of their own, the parts of a line that are left when every stretch
 * of which d3 draws nothing is taken out, and returns false; returns true, and writes nothing,
 * when that is the whole line. A part runs from the first point of a stretch to the last point
 * of a later one, so d3 is given the edges it draws with the ends they had. A part never starts
 * at a point d3 may take for one on the cut of the map (`onCut`): the stretch before it is kept.
 */
/** The stretches of the line `cutLine` was last given, or null for one of fewer than two points. */
let lastMade: Stretches | null = null
function cutLine(line: Position[], view: SphereView, into: Position[][]): boolean {
  const seen = stretchesByLine.get(line)
  const made = seen === undefined ? stretchesOf(line) : seen
  lastMade = made
  if (!made) return true
  const {starts, caps, longest} = made, count = caps.length
  // A run of stretches that the view does not show goes as one, from the second view of the line on, which makes the
  // caps of its runs; under a clip circle that is not half the globe, only when `chordless` holds of every stretch of
  // it because its cap keeps clear of where d3 draws chords (`capChordFree`).
  const runs = viewRuns.on && seen !== undefined && count > 1 ? runsOf(made) : null
  if (runs && runs.whole && runGone(view, runs.whole, runs.wholeLongest)) {
    viewRuns.stretches += count
    return false
  }
  const blocks = runs?.blocks, blockLongest = runs?.blockLongest
  if (keep.length < count) keep = new Uint8Array(count * 2)
  let cut = false
  for (let b = 0, n = 0; b < count; b += BLOCK, n++) {
    const e = Math.min(count, b + BLOCK)
    if (blocks) {
      const cap = blocks[n]
      if (cap && runGone(view, cap, blockLongest![n])) {
        keep.fill(0, b, e)
        viewRuns.stretches += e - b
        cut = true
        continue
      }
    }
    for (let k = b; k < e; k++) {
      const cap = caps[k], unseen = cap === null ? 0 : stretchUnseen(view, cap, longest[k])
      // A stretch that the clip circle cuts goes when d3 can take neither of its ends for a point of the circle.
      const gone = (unseen === 1 || unseen === 2 && clear(view, line[starts[k]]) && clear(view, line[starts[k + 1]])) && chordless(view, line, starts[k], starts[k + 1])
      keep[k] = gone ? 0 : 1
      if (gone) cut = true
    }
  }
  if (!cut) return true
  for (let k = count - 1; k > 0; k--) if (keep[k] && !keep[k - 1] && onCut(view, line[starts[k]])) keep[k - 1] = 1
  // The first point of the part being followed, or -1 after a stretch that went.
  let from = 0
  cut = false
  for (let k = 0; k < count; k++) {
    if (!keep[k]) {
      if (from >= 0 && starts[k] > from) into.push(line.slice(from, starts[k] + 1))
      from = -1
      cut = true
    } else if (from < 0) from = starts[k]
  }
  if (!cut) return true
  if (from >= 0) into.push(line.slice(from))
  return false
}

/**
 * The lines of a geometry of several, gathered by where they lie: lines whose cap is no wider
 * than `GROUP_RADIUS` fall into cells by the centre of their cap, and a cell of two lines or
 * more is a group with a cap that holds the caps of its lines and the cosine of their longest
 * edge. A view that shows nothing of a group (`stretchUnseen`) shows nothing of any of its
 * lines, which d3 draws one by one, so none of them is judged. The cells are those of a cube
 * round the globe, `GROUP_SIDE` by `GROUP_SIDE` on each face, 10° across or less: the centre of
 * a cap falls into the cell of the face its largest coordinate points to, by the other two
 * coordinates over that one.
 */
interface LineGroups {
  /** The indices of the lines of each group, one group after the other. */
  members: Int32Array
  /** Where the members of each group start in `members`, and after them the length of `members`. */
  starts: Int32Array
  caps: Cap[]
  longest: Float64Array
}
const GROUP_SIDE = 9, GROUP_RADIUS = 10 * RAD, GROUP_CELLS = 6 * GROUP_SIDE * GROUP_SIDE
/**
 * The groups of the lines of a geometry, per array of lines: after the first view of the
 * geometry, which judges its lines one by one as they are, the stretches it found of each line
 * (an array), and from the second view on the groups, or null when there are none.
 */
const groupsByLines = new WeakMap<readonly (readonly Position[])[], LineGroups | null | (Stretches | null)[]>()
let cellOf = new Int32Array(64), cellCount = new Int32Array(GROUP_CELLS + 1), lineLongest = new Float64Array(64)
const lineCaps: (Cap | null)[] = []

/** The groups of lines whose stretches the first view of their geometry found (`noted`), kept for the views after. */
function groupsOf(lines: Position[][], noted: readonly (Stretches | null)[]): LineGroups | null {
  const count = lines.length
  if (cellOf.length < count) {cellOf = new Int32Array(count * 2); lineLongest = new Float64Array(count * 2)}
  cellCount.fill(0)
  while (lineCaps.length < count) lineCaps.push(null)
  for (let i = 0; i < count; i++) {
    cellOf[i] = -1; lineCaps[i] = null
    const stretches = noted[i]
    if (!stretches) continue
    const one = stretches.caps.length === 1, runs = one ? null : runsOf(stretches), cap = one ? stretches.caps[0] : runs!.whole
    if (!cap || !(cap[3] <= GROUP_RADIUS)) continue
    const ax = Math.abs(cap[0]), ay = Math.abs(cap[1]), az = Math.abs(cap[2])
    // The axis the centre leans on most, its face of the cube, and the two other coordinates over that one, each in [-1, 1].
    const m = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2, d = Math.abs(cap[m]), u = cap[m ? 0 : 1] / d, v = cap[m > 1 ? 1 : 2] / d
    const cell = ((2 * m + (cap[m] > 0 ? 0 : 1)) * GROUP_SIDE + Math.min(GROUP_SIDE - 1, Math.floor((u + 1) * GROUP_SIDE / 2))) * GROUP_SIDE + Math.min(GROUP_SIDE - 1, Math.floor((v + 1) * GROUP_SIDE / 2))
    if (!(cell >= 0 && cell < GROUP_CELLS)) continue
    cellOf[i] = cell; lineCaps[i] = cap; lineLongest[i] = one ? stretches.longest[0] : runs!.wholeLongest
    cellCount[cell + 1]++
  }
  // The lines by cell, in the order they come within each.
  for (let c = 0; c < GROUP_CELLS; c++) cellCount[c + 1] += cellCount[c]
  const sorted = new Int32Array(cellCount[GROUP_CELLS])
  for (let i = 0; i < count; i++) if (cellOf[i] >= 0) sorted[cellCount[cellOf[i]]++] = i
  const members: number[] = [], starts: number[] = [], caps: Cap[] = [], longest: number[] = []
  for (let c = 0, from = 0; c < GROUP_CELLS; c++) {
    // After the pass above, cellCount[c] is where cell c ends.
    const to = cellCount[c]
    if (to - from >= 2) {
      const cap = groupCap(lineCaps, sorted, from, to)
      if (cap) {
        let least = 1
        for (let k = from; k < to; k++) if (lineLongest[sorted[k]] < least) least = lineLongest[sorted[k]]
        starts.push(members.length)
        for (let k = from; k < to; k++) members.push(sorted[k])
        caps.push(cap); longest.push(least)
      }
    }
    from = to
  }
  lineCaps.fill(null, 0, count)
  let made: LineGroups | null = null
  if (caps.length) {
    starts.push(members.length)
    made = {members: Int32Array.from(members), starts: Int32Array.from(starts), caps, longest: Float64Array.from(longest)}
  }
  groupsByLines.set(lines, made)
  return made
}

/**
 * A cap that holds the caps of the lines at `members` from `from` to `to`, as `capOfCaps` makes
 * one but without a trigonometric function: the angle from its centre to the centre of a member
 * is taken no smaller than the chord d between them over the square root of 1 - d² / 4, which
 * is the tangent of half the angle doubled, and is larger than the angle. Null when the members
 * cancel out or the cap would reach more than `GROUP_REACH` from its centre.
 */
function groupCap(caps: readonly (Cap | null)[], members: Int32Array, from: number, to: number): Cap | null {
  let sx = 0, sy = 0, sz = 0
  for (let k = from; k < to; k++) {const cap = caps[members[k]]!; sx += cap[0]; sy += cap[1]; sz += cap[2]}
  const length = Math.sqrt(sx * sx + sy * sy + sz * sz)
  if (!(length > 1e-9)) return null
  const cx = sx / length, cy = sy / length, cz = sz / length
  let reach = 0
  for (let k = from; k < to; k++) {
    const cap = caps[members[k]]!, dx = cap[0] - cx, dy = cap[1] - cy, dz = cap[2] - cz, chord = dx * dx + dy * dy + dz * dz
    // At the opposite point the angle is infinite, and there is no group (a floor of 1e-300 until 0.15.8, which minifiers
    // write out in full: 300 bytes).
    const angle = Math.sqrt(chord / Math.max(0, 1 - chord / 4)) + cap[3]
    if (angle > reach) reach = angle
  }
  const radius = reach * (1 + 1e-12) + 1e-9
  if (!(radius < GROUP_REACH)) return null
  return Float64Array.of(cx, cy, cz, radius, Math.cos(radius), Math.sin(radius))
}
/** How far from its centre the cap of a group may reach. */
const GROUP_REACH = 40 * RAD

/**
 * True when d3 draws nothing of a run of stretches, a whole line or a group of lines whose points a cap holds and whose
 * longest edge has the cosine given, and the line may be cut at the ends of the run: as `stretchUnseen` says of a
 * stretch, and, under a clip circle that is not half the globe, when no point of the cap lies where d3 may draw a chord
 * of the circle for an edge (`capChordFree`), so that `chordless` holds of every stretch of it.
 */
function runGone(view: SphereView, cap: Cap, longest: number): boolean {
  return stretchUnseen(view, cap, longest) === 1 && capChordFree(view, cap)
}

let goneLines = new Uint8Array(64)
/** The lines of a geometry of several under a view of a sphere, with the groups of them that the view does not show left out at once. */
function multiLineInView(geometry: Geometry & {type: 'MultiLineString'}, view: SphereView, cut: Cut): Geometry | null {
  const lines = geometry.coordinates
  if (!viewRuns.on) return linesViewed(geometry, cut)
  const known = groupsByLines.get(lines)
  if (known === undefined) {
    // The first view judges the lines one by one, as they are, and notes the stretches it finds of each.
    const noted: (Stretches | null)[] = new Array(lines.length)
    let at = 0
    const left = linesViewed(geometry, (line, into) => {const kept = cut(line, into); noted[at++] = lastMade; return kept})
    groupsByLines.set(lines, noted)
    // Its groups are made in idle time, where the realm has it, and on the next view otherwise.
    later(null, lines)
    return left
  }
  const groups = Array.isArray(known) ? groupsOf(lines, known) : known
  if (!groups) return linesViewed(geometry, cut)
  if (goneLines.length < lines.length) goneLines = new Uint8Array(lines.length * 2)
  goneLines.fill(0, 0, lines.length)
  const {members, starts, caps, longest} = groups
  let any = false
  for (let g = 0; g < caps.length; g++) {
    if (!runGone(view, caps[g], longest[g])) continue
    any = true
    viewRuns.lines += starts[g + 1] - starts[g]
    for (let k = starts[g]; k < starts[g + 1]; k++) goneLines[members[k]] = 1
  }
  if (!any) return linesViewed(geometry, cut)
  const gone = goneLines
  return linesViewed(geometry, cut, index => gone[index] === 1)
}

/**
 * Lines prepared in idle time for the views after: the positions of a LineString, whose stretches and runs are made,
 * or the lines of a MultiLineString, whose lines' stretches are made one by one (`at` of them so far) and then its
 * groups. A geometry is queued once, when a view gives it whole before it is prepared or judges it the first time.
 */
const pending: {line: Position[] | null; lines: Position[][] | null; at: number}[] = []
const queued = new WeakSet<object>()
let scheduled = false
/** What an idle callback is given: how many milliseconds of the period are left, and whether it was called on its timeout. */
export type IdleDeadline = {timeRemaining(): number; didTimeout?: boolean}
/** A scheduler of work in idle time, as `requestIdleCallback` is one (`setViewIdle`). */
export type IdleScheduler = (callback: (deadline: IdleDeadline) => void, options?: {timeout: number}) => unknown
type Idle = IdleScheduler
/** How long a queued preparation waits for idle time before it takes `FORCED` milliseconds of a busy frame. */
const WAIT = 200, FORCED = 2

let hostIdle: Idle | null = null
/**
 * Sets the scheduler by which `viewGeometry` prepares lines in idle time (`docs/frames-0154.md`), in place of the
 * realm's `requestIdleCallback`; null goes back to that. A worker has no `requestIdleCallback`: there, without a
 * scheduler, every view judges every line as 0.15.4 does, and with one (`sliceIdle()`) a view that shows 0.4 to 0.55 of
 * the sphere gives a line it has not prepared to d3 as it is and has the scheduler prepare it, as on a page.
 */
export function setViewIdle(idle: IdleScheduler | null): void {
  hostIdle = idle
  // What is queued goes on with the new scheduler; a period the old one still gives finds the queue as it is.
  scheduled = false
  const next = idleOf()
  if (pending.length && next) {scheduled = true; next(prepare, {timeout: WAIT})}
}
/**
 * A scheduler for a realm without `requestIdleCallback`, such as a worker (`setViewIdle`): each callback runs after a
 * `setTimeout` of `delay` milliseconds with a period of `slice` milliseconds (2 by default, as a page gives a busy frame),
 * and asks again for the rest, so that the messages of the worker are answered between periods.
 */
export function sliceIdle(slice = FORCED, delay = 0): IdleScheduler {
  return callback => setTimeout(() => {
    const until = performance.now() + slice
    callback({timeRemaining: () => Math.max(0, until - performance.now()), didTimeout: false})
  }, delay)
}

/** The scheduler set by the host, or the realm's `requestIdleCallback`; null where there is none or the preparation is turned off (`viewRuns.idle`). */
function idleOf(): Idle | null {
  const idle = hostIdle ?? (globalThis as {requestIdleCallback?: Idle}).requestIdleCallback
  return viewRuns.idle && typeof idle === 'function' ? idle : null
}
/** Queues the positions of a line, or the lines of a geometry of several, to be prepared in idle time. */
function later(line: Position[] | null, lines: Position[][] | null): void {
  const idle = idleOf(), key = (line ?? lines)!
  if (!idle || queued.has(key)) return
  queued.add(key)
  pending.push({line, lines, at: 0})
  if (!scheduled) {scheduled = true; idle(prepare, {timeout: WAIT})}
}
/**
 * Prepares what is queued while the idle period lasts, line by line, and asks for another period for the rest. A page
 * that leaves no idle time gets the callback after `WAIT` milliseconds anyway, which then works for `FORCED`.
 */
function prepare(deadline: IdleDeadline): void {
  scheduled = false
  const until = deadline.didTimeout ? performance.now() + FORCED : 0
  while (pending.length && (deadline.timeRemaining() > 0 || performance.now() < until)) {
    const item = pending[0], line = item.line
    if (line) {
      const made = stretchesByLine.get(line) ?? (stretchesByLine.has(line) ? null : stretchesOf(line))
      if (made && made.caps.length > 1) runsOf(made)
    } else {
      const lines = item.lines!
      if (groupsByLines.get(lines) === undefined) {
        // Sixteen lines at a time between looks at the clock.
        for (const stop = Math.min(lines.length, item.at + 16); item.at < stop; item.at++) if (!stretchesByLine.has(lines[item.at])) stretchesOf(lines[item.at])
        if (item.at < lines.length) continue
      }
      const known = groupsByLines.get(lines)
      if (known === undefined || Array.isArray(known)) groupsOf(lines, known ?? lines.map(one => stretchesByLine.get(one) ?? null))
    }
    pending.shift()
    viewRuns.prepared++
  }
  const idle = idleOf()
  if (pending.length && idle) {scheduled = true; idle(prepare, {timeout: WAIT})}
}

/** What is kept of a polygon for judging it on a sphere, per array of rings. */
interface Shape {
  /** A cap that holds it as d3 draws it, or null when there is none to vouch for. */
  cap: Cap | null
  /** The number of its ring points. */
  points: number
  /** Its ring points as unit vectors, from the first view that has to look at them. */
  units?: Float64Array[]
}
const shapesByPolygon = new WeakMap<readonly (readonly Position[])[], Shape>()
/** A polygon of fewer ring points is given to d3 as it is: there is too little to leave out. */
const THIN_FROM = 64
const one: Position[][][] = [[]], oneUnits: Float64Array[][] = [[]]

/**
 * What d3 is to be given of one polygon under a view of a sphere: its rings as they are, null
 * when nothing of it is drawn, or its rings without the runs of points that lie beyond one side
 * of the view (`thinPolygons`). The rings are read as d3 reads them: a polygon wound so that d3
 * takes it for the rest of the globe has no cap, and is given to d3 as it is.
 */
function polygonInView(polygon: Position[][], view: SphereView): Position[][] | null {
  let shape = shapesByPolygon.get(polygon)
  if (!shape) {
    let points = 0
    for (const ring of polygon) points += ring.length
    one[0] = polygon
    shapesByPolygon.set(polygon, shape = {cap: capOfPolygons(one), points})
  }
  const cap = shape.cap
  if (!cap) return polygon
  const state = capState(view, cap)
  // Under a clip circle that is not half the globe, d3 may draw a chord of it for an edge along a meridian, wherever
  // the edge lies (`chordFree`): the rings have to be looked at before anything of them is left out.
  const chords = view.turn !== null && !view.half
  if (state === 0 && !chords) return null
  if (state === 1 || (state === 2 || state === 4) && shape.points < THIN_FROM) return polygon
  one[0] = polygon
  oneUnits[0] = shape.units ??= polygon.map(ring => unitsOf(ring, true))
  if (chords && !chordFree(view, oneUnits)) return polygon
  if (state === 0) return null
  if (state === 3) return seamHeld(view, cap, oneUnits) ? null : polygon
  const left = state === 4 ? thinFramed(one, oneUnits, view.frame!, view.outer !== null) : thinPolygons(one, oneUnits, view.sides!)
  if (left === one) return polygon
  if (!left) return null
  // Thinning joins points that lay apart: d3 must not find a chord along the edges it makes either.
  if (!chords) return left[0]
  return chordFree(view, [left[0].map(ring => unitsOf(ring, true))]) ? left[0] : polygon
}


/**
 * What a view of a sphere leaves out of a geometry. Where it shows `LINES_WHOLE_FROM` of the
 * sphere or more (`shownShare`), lines are given to d3 as they are: what judging them would
 * leave out is not worth the judging, nor the parts it would make of them.
 */
function sphereJudge(view: SphereView): (geometry: Geometry) => Geometry | null {
  const cut: Cut = (line, into) => cutLine(line, view, into)
  const share = viewRuns.whole ? shownShare(view) : NaN, whole = share >= LINES_WHOLE_FROM
  if (whole) viewRuns.wholeViews++
  // Near the rule, a line seen for the first time is given as it is and prepared in idle time for the views after; a
  // frame that reads its own bounds says from what share (`FrameReading.first`).
  const early = !whole && share >= (view.frame?.reading?.first ?? LINES_WHOLE_FIRST) && idleOf() !== null
  return geometry => {
    switch (geometry.type) {
      case 'LineString': {
        if (whole) return geometry
        const line = geometry.coordinates, fresh = !stretchesByLine.has(line)
        if (fresh && early) {later(line, null); return geometry}
        const left = linesViewed(geometry, cut)
        if (fresh) later(line, null)
        return left
      }
      case 'MultiLineString': {
        if (whole) return geometry
        if (early && groupsByLines.get(geometry.coordinates) === undefined) {later(null, geometry.coordinates); return geometry}
        return multiLineInView(geometry, view, cut)
      }
      case 'Polygon': {
        const left = polygonInView(geometry.coordinates, view)
        return left === geometry.coordinates ? geometry : left ? {type: 'Polygon', coordinates: left} : null
      }
      case 'MultiPolygon': {
        // d3 clips the polygons of a geometry one by one, so each is judged by itself.
        const polygons = geometry.coordinates
        let out: Position[][][] | null = null
        for (let i = 0; i < polygons.length; i++) {
          const left = polygonInView(polygons[i], view)
          if (left !== polygons[i]) out ??= polygons.slice(0, i)
          if (left) out?.push(left)
        }
        return out === null ? geometry : out.length ? {type: 'MultiPolygon', coordinates: out} : null
      }
      default: return geometry
    }
  }
}

/**
 * For a projection as it stands, a function that returns of a geometry, a feature or a list of
 * features what d3 needs for the picture it would draw of all of it: the argument itself when
 * nothing can be left out, null when nothing of it is drawn, and otherwise a copy that shares
 * the positions of the argument and holds fewer of them. Nothing is changed in the argument.
 * Make the function again when the projection has changed, for it does not follow the
 * projection: a view of a sphere is read when the function is made, and a plane frame when the
 * function is first asked about a geometry and again for one that reaches beyond those before.
 *
 * Under a projection of a sphere, a line is given without its stretches of which d3 draws
 * nothing: those behind a clip circle, those beyond what the clip rectangle shows, and those
 * beyond one side of that in edges short enough for d3 to draw them where they lie. A stretch
 * that the clip circle cuts through goes with them under a circle of half the globe, as a globe
 * has, and is always given to d3 under any other circle, where d3 may draw of it what the line
 * does not hold. The line comes back in parts then, as a MultiLineString when there are
 * several, and d3 draws the same path of them, command for command: where a line leaves its
 * clip rectangle d3 ends a subpath anyway, and the parts keep the edges that cross the
 * rectangle with both their ends, so a dashed stroke keeps its dashes too. A polygon is left
 * out when nothing of it is drawn, and of 64 ring points or more it is given without the runs
 * of ring points that lie beyond one side of the view, as `drawRegions` gives it; each polygon
 * of a MultiPolygon is judged by itself, and rings are read as d3 reads them, clockwise for an
 * outline. On a map whose formula is known (`ViewFrame`: five azimuthal maps under their clip
 * circle, and Mercator, equirectangular, Equal Earth, Natural Earth, sinusoidal, Mollweide,
 * Eckert IV and Robinson maps; with `conicConformalFrame`, `conicEqualAreaFrame`,
 * `conicEquidistantFrame` and `transverseMercatorFrame` registered, d3's three conic maps with any
 * parallels and transverse Mercator) a stretch or a polygon also goes when the map itself puts all of
 * it beyond one side of the clip rectangle, at any precision and with `precision(0)`, and on
 * such a map without a clip circle a polygon of 64 ring points or more is given without the runs
 * of them that it puts beyond one side where the view has no sides (`thinFramed`). Any other projection whose
 * clip rectangle cannot be judged (none, `precision(0)` or a coarse precision, most of the globe
 * shown) leaves only what its clip circle hides to be told, and one without a circle then
 * returns everything.
 *
 * Under a plane frame, whole lines and whole polygons are left out, each line of a
 * MultiLineString and each polygon of a MultiPolygon by itself: those that the clip rectangle
 * of the projection cuts away, of which d3 draws nothing, and those that lie more than `room`
 * clear of `view` when one is given, which leave no mark in it. A line of more than 64 edges is
 * also given without its runs of 32 edges that the clip rectangle cuts away, with the same path
 * for d3 to draw. Without a clip rectangle d3 draws all of a line, and a part of it would start
 * its dashes elsewhere, so there a line is cut at the view only when `cut` is set.
 *
 * Points are returned as they are; `pointInView` tells of a point whether d3 draws it. What is kept between calls is kept per array of positions
 * and goes with it: a cap and the length of the longest edge for every 32 points of a line or
 * fewer on a sphere, and, from the second view that judges the line on, for the whole line and
 * every 8 such stretches of it, a box for every 32 edges of a long line on a plane, and for a
 * polygon what `drawRegions` keeps of a region. Of a MultiLineString on a sphere, its lines are
 * kept, from the second view of the geometry on, in groups of those that lie in the same cell of
 * a cube round the globe (9 by 9 on each face, 10° across or less), with a cap that holds each
 * group. Where a stretch goes on what its cap tells alone (without a clip circle, under one of
 * half the globe, or, under another circle, for a cap that keeps clear of the great circle d3
 * may join cut ends along: `capChordFree`), a group, a whole line and a run of 8 stretches that
 * the view does not show go at once, and only the rest is judged stretch by stretch. The first view of a geometry makes
 * only the caps of its stretches, as it did before runs and groups were judged.
 *
 * A view of a map whose formula is known that shows 55% of the sphere or more (`shownShare`,
 * `docs/view-cost.md`) gives every LineString and MultiLineString to d3 as it is: there d3 draws
 * nearly all of a line anyway, and judging it costs more than the points it would leave out.
 * Polygons are judged there as anywhere. A view that shows 40% to 55% gives a line it has not
 * prepared to d3 as it is too, and prepares it in idle time, where there is a scheduler of it:
 * the realm's `requestIdleCallback`, or one the host sets (`setViewIdle`; in a worker,
 * `setViewIdle(sliceIdle())`). Without one, the first view judges the line, as 0.15.4 does there.
 */
export function viewGeometry(projection: GeoProjection, options: ViewGeometryOptions = {}): GeometryView {
  let each: ((geometry: Geometry) => Geometry | null) | null = null
  if (typeof (projection as unknown as {rotate?: unknown}).rotate === 'function') {
    const view = sphereView(projection)
    if (view) each = sphereJudge(view)
    // In a build for development, a view that is not culled says so once (`cullingState`, docs/cull-dev-0156.md;
    // `nodeEnvWritten`: Vite's dev server writes NODE_ENV in where the browser has no `process`).
    else if ((typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production') warnUnculled(projection)
  } else each = planeJudge(projection, options)
  const judge = each
  return (judge ? (object: Viewable) => viewed(object, judge) : (object: Viewable) => object) as GeometryView
}
