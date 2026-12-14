import {afterEach, beforeEach, describe, expect, test} from 'bun:test'
import {geoEqualEarth, geoMercator} from 'd3-geo'
import {sphereView} from '../../src/overlays/caps.ts'
import {setViewIdle, sliceIdle, viewGeometry} from '../../src/overlays/viewGeometry.ts'
import {viewRuns} from '../../src/overlays/viewRuns.ts'
import {LINES_WHOLE_FIRST, LINES_WHOLE_FROM, shownShare} from '../../src/overlays/viewShare.ts'
import {drawn, pointsOf, runCorpus, same} from './frame-corpus.ts'

// Where the realm has requestIdleCallback, viewGeometry gives a line it has not prepared yet to d3 as it is on a view
// that shows LINES_WHOLE_FIRST of the sphere or more, and prepares lines in idle time for the views after
// (docs/frames-0154.md). Bun has no requestIdleCallback: these tests lend it one whose callbacks run when told.
const generator = (seed: number) => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}
let callbacks: IdleRequestCallback[] = []
/** Runs the idle callbacks asked for so far, each with `budget` milliseconds or, when it is a function, what it gives. */
function drain(budget: number | (() => number) = Infinity) {
  let rounds = 0
  while (callbacks.length && rounds++ < 100000) {
    const now = callbacks
    callbacks = []
    for (const callback of now) {
      let left = typeof budget === 'function' ? budget() : budget
      callback({didTimeout: false, timeRemaining: () => Math.max(0, left--)})
    }
    if (budget !== Infinity && typeof budget !== 'function') break
  }
}
beforeEach(() => {callbacks = []; globalThis.requestIdleCallback = callback => callbacks.push(callback)})
afterEach(() => {Reflect.deleteProperty(globalThis, 'requestIdleCallback'); setViewIdle(null); viewRuns.idle = true; viewRuns.whole = true; viewRuns.on = true})

/** Short lines all over the world, as a coast is: a MultiLineString of a few hundred lines. */
function coast(seed: number, count = 300) {
  const random = generator(seed), lines = []
  for (let n = 0; n < count; n++) {
    let x = random() * 360 - 180, y = random() * 160 - 80
    const line = []
    for (let i = 2 + Math.floor(random() * 40); i > 0; i--) {line.push([((x + 540) % 360) - 180, y]); x += (random() - 0.5) * 0.4; y = Math.max(-85, Math.min(85, y + (random() - 0.5) * 0.4))}
    lines.push(line)
  }
  return {type: 'MultiLineString' as const, coordinates: lines}
}
const framed = (projection: import('d3-geo').GeoProjection, width: number, height: number) => projection.translate([width / 2, height / 2]).clipExtent([[0, 0], [width, height]]).precision(0)

describe('lines prepared in idle time', () => {
  test('near the rule a line seen the first time is given whole and prepared; the view after judges it, and d3 draws the same', () => {
    // Mercator on a phone at a zoom that shows half the sphere (Homo's 1.6).
    const projection = framed(geoMercator().rotate([-30, 0]).center([0, 20]).scale(256 * 2 ** 1.6 / (2 * Math.PI)), 390, 844)
    const share = shownShare(sphereView(projection)!)
    expect(share).toBeGreaterThanOrEqual(LINES_WHOLE_FIRST)
    expect(share).toBeLessThan(LINES_WHOLE_FROM)
    const several = coast(3), one = {type: 'LineString' as const, coordinates: several.coordinates.flat()}
    const prepared = viewRuns.prepared, view = viewGeometry(projection)
    expect(view(several)).toBe(several)
    expect(view(one)).toBe(one)
    // Asked again before idle time: still whole, and queued once.
    expect(viewGeometry(projection)(several)).toBe(several)
    expect(callbacks.length).toBe(1)
    drain()
    expect(viewRuns.prepared - prepared).toBe(2)
    // Prepared: judged, groups and runs from the first view on.
    const lines = viewRuns.lines, again = viewGeometry(projection), left = again(several), part = again(one)
    expect(left).not.toBe(several)
    expect(part).not.toBe(one)
    expect(pointsOf(left)).toBeLessThan(pointsOf(several))
    expect(viewRuns.lines).toBeGreaterThan(lines)
    expect(same(drawn(projection, several), drawn(projection, left))).toBe(true)
    expect(same(drawn(projection, one), drawn(projection, part))).toBe(true)
  })

  test('below LINES_WHOLE_FIRST the first view judges, and the groups are made in idle time', () => {
    const projection = framed(geoEqualEarth().rotate([-30, -20]).scale(256 * 2 ** 3.4 / 5.413259967393), 390, 844)
    expect(shownShare(sphereView(projection)!)).toBeLessThan(LINES_WHOLE_FIRST)
    const several = coast(5), view = viewGeometry(projection), prepared = viewRuns.prepared
    const first = view(several)
    expect(first).not.toBe(several)
    expect(same(drawn(projection, several), drawn(projection, first))).toBe(true)
    drain()
    expect(viewRuns.prepared - prepared).toBe(1)
    const lines = viewRuns.lines, second = viewGeometry(projection)(several)
    expect(viewRuns.lines).toBeGreaterThan(lines)
    expect(same(drawn(projection, several), drawn(projection, second))).toBe(true)
  })

  test('a little at a time: a period that runs out leaves the rest for the next, and a view in between still gives the line whole', () => {
    const projection = framed(geoMercator().rotate([-30, 0]).center([0, 20]).scale(256 * 2 ** 1.6 / (2 * Math.PI)), 390, 844)
    const several = coast(7, 2000), prepared = viewRuns.prepared
    expect(viewGeometry(projection)(several)).toBe(several)
    // Periods of one millisecond: sixteen lines each, and the groups with the last sixteen.
    drain(1)
    expect(callbacks.length).toBe(1)
    expect(viewRuns.prepared).toBe(prepared)
    expect(viewGeometry(projection)(several)).toBe(several)
    let periods = 1
    while (callbacks.length) {drain(1); periods++}
    expect(periods).toBe(125)
    expect(viewRuns.prepared - prepared).toBe(1)
    const left = viewGeometry(projection)(several)
    expect(left).not.toBe(several)
    expect(same(drawn(projection, several), drawn(projection, left))).toBe(true)
  })

  test('without requestIdleCallback, or with the preparation turned off, every view judges as before', () => {
    const projection = framed(geoMercator().rotate([-30, 0]).center([0, 20]).scale(256 * 2 ** 1.6 / (2 * Math.PI)), 390, 844)
    viewRuns.idle = false
    const a = coast(11)
    expect(viewGeometry(projection)(a)).not.toBe(a)
    expect(callbacks.length).toBe(0)
    viewRuns.idle = true
    Reflect.deleteProperty(globalThis, 'requestIdleCallback')
    const b = coast(13)
    expect(viewGeometry(projection)(b)).not.toBe(b)
  })

  test('corpus: idle periods of every length between the first and the second view of each geometry, d3 draws the same, on twenty seeds', () => {
    let wrong = 0, lines = 0
    const prepared = viewRuns.prepared, random = generator(71)
    for (let seed = 1; seed <= 20; seed++) {
      const stats = runCorpus({views: 26, seed: 20261211 + seed, crowd: 0.5, meridians: 0.2, whole: true, between: () => {
        const pick = random()
        if (pick < 0.3) drain(Infinity)
        else if (pick < 0.8) drain(() => Math.floor(random() * 4))
      }})
      wrong += stats.wrong; lines += stats.lines
    }
    drain()
    expect(wrong).toBe(0)
    expect(lines).toBeGreaterThan(3000)
    expect(viewRuns.prepared - prepared).toBeGreaterThan(1000)
  }, 60000)
})

// #35: a worker has no requestIdleCallback. The host can set a scheduler (setViewIdle); sliceIdle() is one made of
// setTimeout with periods of 2 ms. Without one, every view judges as in 0.15.4.
describe('lines prepared in a realm without requestIdleCallback', () => {
  const phone = () => framed(geoMercator().rotate([-30, 0]).center([0, 20]).scale(256 * 2 ** 1.6 / (2 * Math.PI)), 390, 844)
  /** Timeouts asked for, run when told, as a worker's event loop runs them between messages. */
  let timeouts: [() => void, number][] = []
  const realTimeout = globalThis.setTimeout
  const lendTimeout = () => {timeouts = []; Object.assign(globalThis, {setTimeout: (callback: () => void, delay: number) => timeouts.push([callback, delay])})}
  const runTimeouts = (count = Infinity) => {
    for (let n = 0; timeouts.length && n < count; n++) {const now = timeouts; timeouts = []; for (const [callback] of now) callback()}
  }
  afterEach(() => {globalThis.setTimeout = realTimeout})

  test('without a scheduler nothing is queued and the first view judges, as in 0.15.4; with one set by the host, as on a page', () => {
    Reflect.deleteProperty(globalThis, 'requestIdleCallback')
    const projection = phone(), prepared = viewRuns.prepared
    const a = coast(21)
    expect(viewGeometry(projection)(a)).not.toBe(a)
    expect(viewRuns.prepared).toBe(prepared)
    // A scheduler of the host's: queued once, prepared when it runs, then judged with groups.
    const queue: ((deadline: import('../../src/overlays/viewGeometry').IdleDeadline) => void)[] = []
    setViewIdle(callback => queue.push(callback))
    const b = coast(23)
    expect(viewGeometry(projection)(b)).toBe(b)
    expect(viewGeometry(projection)(b)).toBe(b)
    expect(queue.length).toBe(1)
    queue.shift()!({timeRemaining: () => Infinity})
    expect(viewRuns.prepared - prepared).toBe(1)
    const lines = viewRuns.lines, left = viewGeometry(projection)(b)
    expect(left).not.toBe(b)
    expect(viewRuns.lines).toBeGreaterThan(lines)
    expect(same(drawn(projection, b), drawn(projection, left))).toBe(true)
    // The host's scheduler is used where the realm has requestIdleCallback too, and null goes back to the realm's.
    globalThis.requestIdleCallback = callback => callbacks.push(callback)
    const c = coast(25)
    viewGeometry(projection)(c)
    expect([queue.length, callbacks.length]).toEqual([1, 0])
    // Null goes back to the realm's, which then prepares what is queued.
    setViewIdle(null)
    const d = coast(27)
    viewGeometry(projection)(d)
    expect(callbacks.length).toBe(1)
    const before = viewRuns.prepared
    drain()
    expect(viewRuns.prepared - before).toBe(2)
  })

  test('sliceIdle: each period is a setTimeout of 2 ms of time remaining, and a long queue takes many', () => {
    Reflect.deleteProperty(globalThis, 'requestIdleCallback')
    lendTimeout()
    setViewIdle(sliceIdle())
    let remaining = null
    sliceIdle()(deadline => {remaining = deadline.timeRemaining()})
    expect(timeouts.length).toBe(1)
    expect(timeouts[0][1]).toBe(0)
    runTimeouts()
    expect(remaining).toBeGreaterThan(0)
    expect(remaining).toBeLessThanOrEqual(2)
    const several = coast(29, 4000), prepared = viewRuns.prepared, projection = phone()
    expect(viewGeometry(projection)(several)).toBe(several)
    let periods = 0
    while (timeouts.length) {
      const started = performance.now()
      runTimeouts(1)
      periods++
      // A period ends within its 2 ms and the sixteen lines it started on.
      expect(performance.now() - started).toBeLessThan(50)
    }
    expect(periods).toBeGreaterThan(1)
    expect(viewRuns.prepared - prepared).toBe(1)
    const left = viewGeometry(projection)(several)
    expect(left).not.toBe(several)
    expect(same(drawn(projection, several), drawn(projection, left))).toBe(true)
  })

  test('sliceIdle with the real setTimeout: the line is prepared a few periods later, and the view after judges it', async () => {
    Reflect.deleteProperty(globalThis, 'requestIdleCallback')
    setViewIdle(sliceIdle())
    const projection = phone(), several = coast(31, 1500), prepared = viewRuns.prepared
    expect(viewGeometry(projection)(several)).toBe(several)
    for (let wait = 0; viewRuns.prepared === prepared && wait < 400; wait++) await new Promise(resolve => realTimeout(resolve, 5))
    expect(viewRuns.prepared - prepared).toBe(1)
    const left = viewGeometry(projection)(several)
    expect(left).not.toBe(several)
    expect(same(drawn(projection, several), drawn(projection, left))).toBe(true)
  })

  test('corpus: sliceIdle in a realm without requestIdleCallback, any number of periods between the two views, d3 draws the same, on twenty seeds', () => {
    Reflect.deleteProperty(globalThis, 'requestIdleCallback')
    lendTimeout()
    setViewIdle(sliceIdle())
    let wrong = 0, lines = 0
    const prepared = viewRuns.prepared, random = generator(73)
    for (let seed = 1; seed <= 20; seed++) {
      const stats = runCorpus({views: 26, seed: 20261211 + seed, crowd: 0.5, meridians: 0.2, whole: true, between: () => {
        const pick = random()
        if (pick < 0.3) runTimeouts()
        else if (pick < 0.8) runTimeouts(Math.floor(random() * 4))
      }})
      wrong += stats.wrong; lines += stats.lines
    }
    runTimeouts()
    expect(wrong).toBe(0)
    expect(lines).toBeGreaterThan(3000)
    expect(viewRuns.prepared - prepared).toBeGreaterThan(1000)
  }, 60000)
})
