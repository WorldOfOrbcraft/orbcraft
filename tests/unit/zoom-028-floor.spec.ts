import {describe, expect, test} from 'bun:test'
import {zoomLevels} from '../../src/view/zoomLevels'

// 0.28.0, the zoom level floor (docs/zoom-028-floor.md): a tracker can hold a level while the zoom gives a lower one, for a
// fit onto a sub-area (warhammer's Drill down), and lets it go by the zoom or by hand. Without a hold nothing changes.
// Warhammer's thresholds: the zoom gives level 1 from −0.1 (down below −0.3), 2 from 1.0 (down below 0.8), 3 from 1.8 (down below 1.6).
const levels = zoomLevels({thresholds: [-0.2, 0.9, 1.7], hysteresis: 0.1})
const feed = (tracker: ReturnType<typeof levels.tracker>, zooms: number[]) => zooms.map(zoom => tracker.update(zoom))

describe('without a hold: what 0.26.0 did', () => {
  test('the same changes and levels; `held` stays undefined and the other calls are no-ops', () => {
    const tracker = zoomLevels({thresholds: [2, 4], hysteresis: 0.25}).tracker()
    expect(feed(tracker, [2.1, 2.3, 2.4, 2.0, 1.7, 1.6])).toEqual([undefined, 1, undefined, undefined, 0, undefined])
    tracker.set(2)
    expect([tracker.level, tracker.held, tracker.update(3.9)]).toEqual([2, undefined, undefined])
    tracker.unhold()
    tracker.settle(3)
    expect([tracker.level, tracker.held]).toEqual([2, undefined])
  })
  test('levelAt, zoomOf, count and the thresholds check do not depend on a tracker with a hold', () => {
    levels.tracker(1).hold(3, {zoom: 0})
    expect([levels.levelAt(-1), levels.zoomOf(2), levels.count]).toEqual([0, 1.0, 4])
    expect(() => zoomLevels({thresholds: [2, 2.3], hysteresis: 0.2})).toThrow(/hysteresis/)
  })
})

describe('hold: a floor that the zoom does not give', () => {
  test('a fit below the threshold of its level still shows the level; the zoom lets it go below the anchor by releaseBelow', () => {
    const tracker = levels.tracker(1)
    tracker.hold(2, {zoom: -0.5})
    expect([tracker.level, tracker.held]).toEqual([2, 2])
    // The zoom gives level 0 (−0.5 < −0.3); the floor lifts it. −1.0 is anchor − 0.5, not yet below it.
    expect(feed(tracker, [-0.5, -0.9, -1.0])).toEqual([undefined, undefined, undefined])
    expect([tracker.level, tracker.held]).toEqual([2, 2])
    expect(tracker.update(-1.01)).toBe(0)
    expect([tracker.level, tracker.held]).toEqual([0, undefined])
    expect(tracker.update(-3)).toBeUndefined()
  })
  test('no anchor yet (the camera is on its way): nothing is let go by the zoom until settle(zoom)', () => {
    const tracker = levels.tracker(1)
    tracker.hold(2)
    expect(feed(tracker, [0.2, -4, -Infinity, -0.5])).toEqual([undefined, undefined, undefined, undefined])
    expect(tracker.held).toBe(2)
    tracker.settle(Number.NaN)
    tracker.settle(Infinity)
    expect(feed(tracker, [-8])).toEqual([undefined])
    tracker.settle(-0.5)
    tracker.settle(5) // anchored already: kept at −0.5
    expect(tracker.update(-0.9)).toBeUndefined()
    expect(tracker.update(-1.2)).toBe(0)
  })
  test('the level the zoom gives goes on with its hysteresis under a floor, and is kept when the floor goes', () => {
    const kept = levels.tracker(1)
    kept.hold(2, {releaseBelow: Infinity})
    expect(feed(kept, [1.05, 0.95, 0.85])).toEqual([undefined, undefined, undefined]) // the zoom gives 2, and keeps it at 0.95 and 0.85
    kept.unhold()
    expect(kept.level).toBe(2)
    const fallen = levels.tracker(1)
    fallen.hold(2, {releaseBelow: Infinity})
    feed(fallen, [1.05, 0.75]) // 2, then 1 (0.75 < 0.8): the floor shows 2 throughout
    expect(fallen.level).toBe(2)
    fallen.unhold()
    expect(fallen.level).toBe(1)
  })
  test('the zoom giving a level above the floor lets it go; a later zoom out follows the zoom', () => {
    const tracker = levels.tracker(0)
    tracker.hold(1, {zoom: 0.5})
    expect([tracker.level, tracker.held]).toEqual([1, 1])
    expect(tracker.update(1.05)).toBe(2) // the zoom gives 2 > 1
    expect(tracker.held).toBeUndefined()
    expect(tracker.update(-3)).toBe(0)
  })
  test('a jump over levels: up past the floor lets it go, down past the band lets it go, down inside it keeps it', () => {
    const up = levels.tracker(0)
    up.hold(1, {zoom: 0})
    expect(up.update(5)).toBe(3)
    expect(up.held).toBeUndefined()
    const inside = levels.tracker(3)
    inside.hold(3, {zoom: 3, releaseBelow: 5}) // the zoom gives 0 after the jump; the floor stays: −0.5 ≥ 3 − 5
    expect(inside.update(-0.5)).toBeUndefined()
    expect([inside.level, inside.held]).toEqual([3, 3])
    expect(inside.update(-2.01)).toBe(0)
    expect(inside.held).toBeUndefined()
    const past = levels.tracker(3)
    past.hold(3, {zoom: 1.8})
    expect(past.update(-1)).toBe(0)
    expect(past.held).toBeUndefined()
  })
  test('zoom that rises and falls inside the band changes nothing; the level goes when the zoom falls below it', () => {
    const tracker = levels.tracker(1)
    tracker.hold(2, {zoom: 1.2, releaseBelow: 0.5}) // let go below 0.7
    expect(feed(tracker, [1.2, 1.0, 0.8, 1.4, 0.7, 1.0])).toEqual([undefined, undefined, undefined, undefined, undefined, undefined])
    expect([tracker.level, tracker.held]).toEqual([2, 2])
    expect(tracker.update(0.69)).toBe(1) // the zoom gives 1 (0.69 < 0.8), and the floor is let go
    expect(tracker.held).toBeUndefined()
  })
})

describe('a drill-down from a deeper zoom (the camera is on its way)', () => {
  test('the zoom passes levels above the floor on the way to the fit; nothing is let go until settle(zoom)', () => {
    const tracker = levels.tracker(1)
    expect(tracker.update(3)).toBe(3)
    tracker.hold(2)
    expect([tracker.level, tracker.held]).toEqual([3, 2])
    // The zoom gives 3 at 2.5 (shown 3), then 1 at 0.5, then 0: the floor shows 2 from there on.
    expect(feed(tracker, [2.5, 0.5, -1, -3, -1])).toEqual([undefined, 2, undefined, undefined, undefined])
    tracker.settle(-1)
    expect([tracker.level, tracker.held]).toEqual([2, 2])
    expect(tracker.update(-1.4)).toBeUndefined()
    expect(tracker.update(-1.6)).toBe(0)
  })
})

describe('letting go by hand', () => {
  test('unhold is at once: the level is the one the zoom gives; a second call, or none held, does nothing', () => {
    const tracker = levels.tracker(1)
    tracker.update(0.2)
    tracker.hold(3)
    expect(tracker.level).toBe(3)
    tracker.unhold()
    expect([tracker.level, tracker.held]).toEqual([1, undefined])
    tracker.unhold()
    expect(tracker.level).toBe(1)
  })
  test('set moves the level for a page that went by the URL or a button, and lets the hold go', () => {
    const tracker = levels.tracker(1)
    tracker.hold(3, {zoom: 0})
    tracker.set(2)
    expect([tracker.level, tracker.held]).toEqual([2, undefined])
    expect(tracker.update(1.7)).toBeUndefined()
    tracker.hold(3, {zoom: 0})
    tracker.set(0)
    expect([tracker.level, tracker.held]).toEqual([0, undefined])
  })
  test('another hold replaces the one in force, with its own anchor and release', () => {
    const tracker = levels.tracker(0)
    tracker.hold(2, {zoom: 1, releaseBelow: 0.5}) // would be let go below 0.5
    tracker.hold(1, {zoom: 0, releaseBelow: 0})
    expect([tracker.level, tracker.held]).toEqual([1, 1])
    expect(tracker.update(0.2)).toBeUndefined()
    expect(tracker.held).toBe(1)
    expect(tracker.update(-0.01)).toBeUndefined() // the zoom gives 1 as well: the floor goes and the level stays
    expect([tracker.level, tracker.held]).toEqual([1, undefined])
  })
})

describe('what is not held', () => {
  test('a floor at level 0 holds nothing (no zoom gives less), and lets a hold in force go', () => {
    const tracker = levels.tracker(2)
    tracker.hold(0)
    expect(tracker.held).toBeUndefined()
    const replaced = levels.tracker(2)
    replaced.hold(3, {zoom: 0})
    replaced.hold(0)
    expect([replaced.level, replaced.held]).toEqual([2, undefined])
  })
  test('a floor below the level the zoom gives is let go at the next update once anchored', () => {
    const tracker = levels.tracker(2)
    tracker.hold(1, {zoom: 1.5})
    expect([tracker.level, tracker.held]).toEqual([2, 1])
    expect(tracker.update(1.5)).toBeUndefined()
    expect([tracker.level, tracker.held]).toEqual([2, undefined])
  })
  test('a floor equal to the level of the zoom is held, for the day the zoom falls', () => {
    const tracker = levels.tracker(2)
    tracker.hold(2, {zoom: 0})
    expect(tracker.held).toBe(2)
    expect(tracker.update(0.2)).toBeUndefined() // the zoom gives 1
    expect([tracker.level, tracker.held]).toEqual([2, 2])
  })
  test('a level past the last is the last; a fractional one rounds like set; below the first holds nothing', () => {
    const tracker = levels.tracker()
    tracker.hold(99)
    expect([tracker.level, tracker.held]).toEqual([3, 3])
    tracker.hold(1.6)
    expect(tracker.held).toBe(2)
    tracker.hold(-4)
    expect(tracker.held).toBeUndefined()
  })
  test('no thresholds: one level and nothing to hold; nothing throws', () => {
    const single = zoomLevels({thresholds: []})
    expect(single.zoomOf(0)).toBe(0)
    expect(single.zoomOf(0, 'middle')).toBe(0)
    expect(single.count).toBe(1)
    const tracker = single.tracker()
    tracker.hold(5)
    tracker.hold(0, {zoom: 0})
    tracker.settle(2)
    tracker.set(3)
    expect([tracker.level, tracker.held, tracker.update(-100), tracker.update(100), tracker.update(Infinity)]).toEqual([0, undefined, undefined, undefined, undefined])
    expect(single.levelAt(1)).toBe(0)
  })
})

describe('invalid input is tolerated', () => {
  test('NaN is ignored by set and hold (a hold in force stays), a NaN start is level 0; levels past the ends are clamped', () => {
    const tracker = levels.tracker(1)
    tracker.hold(2, {zoom: 0})
    tracker.hold(Number.NaN)
    expect([tracker.level, tracker.held]).toEqual([2, 2])
    tracker.set(Number.NaN)
    expect([tracker.level, tracker.held]).toEqual([2, 2])
    tracker.hold(Infinity, {zoom: 0})
    expect(tracker.held).toBe(3)
    tracker.hold(-Infinity)
    expect(tracker.held).toBeUndefined()
    tracker.set(Infinity)
    expect(tracker.level).toBe(3)
    expect(levels.tracker(Number.NaN).level).toBe(0)
    expect(levels.levelAt(0.2, Number.NaN)).toBe(1)
  })
  test('update(NaN) changes nothing; infinite zooms are the ends', () => {
    const tracker = levels.tracker(1)
    tracker.hold(2, {zoom: 0})
    expect(tracker.update(Number.NaN)).toBeUndefined()
    expect([tracker.level, tracker.held]).toEqual([2, 2])
    expect(tracker.update(-Infinity)).toBe(0)
    expect(tracker.update(Infinity)).toBe(3)
  })
  test('releaseBelow: NaN is the default 0.5, negative is 0, Infinity never; a zoom that is not finite is no anchor', () => {
    const held = (options: {zoom?: number; releaseBelow?: number}, zoom: number) => {
      const tracker = levels.tracker(1)
      tracker.hold(2, options)
      tracker.update(zoom)
      return tracker.held
    }
    expect(held({zoom: 0, releaseBelow: Number.NaN}, -0.49)).toBe(2)
    expect(held({zoom: 0, releaseBelow: Number.NaN}, -0.51)).toBeUndefined()
    expect(held({zoom: 0}, -0.49)).toBe(2)
    expect(held({zoom: 0}, -0.51)).toBeUndefined()
    expect(held({zoom: 0, releaseBelow: -2}, -0.01)).toBeUndefined()
    expect(held({zoom: 0, releaseBelow: 0}, 0)).toBe(2)
    expect(held({zoom: 0, releaseBelow: Infinity}, -1e9)).toBe(2)
    for (const zoom of [Number.NaN, Infinity, -Infinity]) expect(held({zoom, releaseBelow: 0}, -9)).toBe(2)
  })
})

// Warhammer's GalaxyMap kept the drill-down by itself: `drilled` with its level and the zoom it settled at, let go when the
// zoom fell 0.5 below it or the zoom's own level passed it, and shown `max(level, drilled.level)`. This runs that code and the
// tracker's hold on the same steps (a zoom of the camera, a drill-down, the end of its fit, a level button).
describe('the migration of docs/zoom-028-floor.md (warhammer Drill down)', () => {
  type Step = {zoom: number} | {drill: number} | {settle: number} | {depth: number}
  const steps: Step[] = [
    {zoom: 0.4}, {zoom: 1.0}, {drill: 2}, {zoom: -0.6}, {zoom: -0.9}, {settle: -0.5}, {zoom: -0.55}, {zoom: -0.95}, {zoom: -1.01},
    {zoom: -1.2}, {drill: 3}, {zoom: -0.1}, {zoom: 0.5}, {settle: 1.2}, {zoom: 1.0}, {zoom: 0.8}, {zoom: 0.65}, {zoom: 0.69},
    {drill: 1}, {zoom: -3}, {settle: -3}, {zoom: 3}, {drill: 2}, {zoom: -1}, {depth: 0}, {zoom: -1.3}, {drill: 3}, {zoom: 5}, {zoom: -4}, {zoom: 1.0}, {drill: 2}, {zoom: -9},
  ]
  /** The page's code before: a tracker and its own `drilled`; returns the level shown and whether the focus is still there. */
  const before = () => {
    const tracker = levels.tracker(1)
    let drilled: {level: number; rel: number} | null = null
    return (step: Step) => {
      if ('zoom' in step) {
        tracker.update(step.zoom)
        if (drilled && (step.zoom < drilled.rel - 0.5 || tracker.level > drilled.level)) drilled = null
      } else if ('drill' in step) {tracker.set(step.drill); drilled = {level: step.drill, rel: -Infinity}}
      else if ('settle' in step) {if (drilled) drilled.rel = step.settle}
      else {drilled = null; tracker.set(step.depth)}
      return [Math.max(tracker.level, drilled?.level ?? 0), drilled !== null] as const
    }
  }
  /** After: the tracker holds; `held` says that the focus is still there. `first` calls set(level) before hold(level), as the old code set its tracker. */
  const after = (first: boolean) => {
    const tracker = levels.tracker(1)
    return (step: Step) => {
      if ('zoom' in step) tracker.update(step.zoom)
      else if ('drill' in step) {if (first) tracker.set(step.drill); tracker.hold(step.drill)}
      else if ('settle' in step) tracker.settle(step.settle)
      else tracker.set(step.depth)
      return [tracker.level, tracker.held !== undefined] as const
    }
  }
  test('set(level) then hold(level) is the old code step for step: the same levels, the focus let go at the same step', () => {
    const old = before(), migrated = after(true)
    expect(steps.map(step => migrated(step))).toEqual(steps.map(step => old(step)))
  })
  test('hold(level) alone: the zoom keeps its own level, so the same levels unless a drill-down\'s level lingers in the hysteresis', () => {
    const old = before(), migrated = after(false)
    const diffs: [number, readonly [number, boolean], readonly [number, boolean]][] = []
    steps.forEach((step, index) => {const was = old(step), now = migrated(step); if (was[0] !== now[0] || was[1] !== now[1]) diffs.push([index, was, now])})
    // Step 22 drills down to 2 from a zoom that gives 3: the old `set(2)` took the level down to 2 at once, the hold keeps the
    // zoom's own 3 (and the floor, which the camera on its way does not let go) until the fit has settled. After it: the same.
    expect(diffs).toEqual([[22, [2, true], [3, true]]])
  })
})

test('the doc names this line and its migration', async () => {
  const text = await Bun.file(new URL('../../docs/zoom-028-floor.md', import.meta.url)).text()
  expect(text).toContain('zoom-028-floor')
  expect(text).toContain('settle(')
})
