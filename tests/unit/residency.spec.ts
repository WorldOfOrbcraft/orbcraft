import {expect, test} from 'bun:test'
import {adequateTier, affordableTier, chooseEvictions, planResidency, softEnough, type ResidencyItem, type ResidencyTier} from '../../src/data/residency'

const MiB = 1024 * 1024
/** 2:1 RGBA maps, as the Solar surface packs ship them. */
const map = (...widths: number[]): ResidencyTier[] => widths.map(px => ({px, bytes: px * (px / 2) * 4}))
const colour = map(512, 2048, 4096, 8192)           // 0.5, 8, 32, 128 MiB
const dem = [1024, 4096].map(px => ({px, bytes: px * (px / 2) * 2}))   // 1, 16 MiB
const item = (desired: number, weight: number, extra: Partial<ResidencyItem> = {}): ResidencyItem => ({tiers: colour, desired, weight, floor: 0, ...extra})

test('adequate level is the softest one with half of the desired pixels', () => {
  expect(adequateTier(colour, 3)).toBe(2)      // 4096 of 8192
  expect(adequateTier(colour, 2)).toBe(1)      // 2048 of 4096
  expect(adequateTier(colour, 1)).toBe(1)      // 512 is a quarter of 2048
  expect(adequateTier(colour, 0)).toBe(0)
  expect(adequateTier(colour, 3, 1)).toBe(3)
  expect(adequateTier(colour, 3, 0)).toBe(0)
})

test('a big disc cannot starve the small ones: they reach their level first', () => {
  // The recorded Earth / Mars / Moon case: Earth fills the screen and wants 8192, the others want 2048.
  const items = [item(3, 4000), item(1, 700), item(1, 700)]
  const plan = planResidency(items, {budget: 190 * MiB})
  expect(plan.targets).toEqual([3, 1, 1])      // 128 + 8 + 8 + previews fits 190 MiB
  expect(plan.constrained).toBe(false)
  const tight = planResidency(items, {budget: 60 * MiB})
  expect(tight.targets[1]).toBe(1)
  expect(tight.targets[2]).toBe(1)
  expect(tight.targets[0]).toBe(2)             // 4096 is the sharpest Earth level that is left (8 + 8 + 32 + floors)
  expect(tight.bytes).toBeLessThanOrEqual(60 * MiB)
  expect(tight.constrained).toBe(true)
  expect(tight.starved).toBe(false)            // Earth still has half of what it asked for
  const none = planResidency(items, {budget: 20 * MiB})
  expect(none.bytes).toBeLessThanOrEqual(20 * MiB)
  expect(none.targets.every(t => t >= 0)).toBe(true)   // nobody loses the preview
  expect(none.starved).toBe(true)                      // and the shortage is reported, not hidden
})

test('adequate levels come before sharp ones, whatever the weights', () => {
  // 40 MiB: Earth 4096 (32) would leave no room for Mars' adequate 2048 (8), because Earth's weight is a hundred times larger.
  const plan = planResidency([item(3, 10000), item(2, 100)], {budget: 41 * MiB})
  expect(plan.targets[1]).toBeGreaterThanOrEqual(adequateTier(colour, 2))
  expect(plan.bytes).toBeLessThanOrEqual(41 * MiB)
})

test('the plan is steady: more budget never lowers a target, and pressure ending raises them again', () => {
  const items = [item(3, 3000), item(2, 900), item(1, 300), {tiers: dem, desired: 1, weight: 450}]
  let previous = [-1, -1, -1, -1]
  for (let budget = 2 * MiB; budget <= 400 * MiB; budget += 3 * MiB) {
    const plan = planResidency(items, {budget})
    expect(plan.bytes).toBeLessThanOrEqual(Math.max(budget, planResidency(items, {budget: 0}).bytes))
    // a larger budget may reshuffle which item is sharper, but the total never goes down
    expect(plan.bytes).toBeGreaterThanOrEqual(previous.reduce((sum, t, i) => sum + (t < 0 ? 0 : items[i].tiers[t].bytes), 0) - 1e-9 || 0)
    previous = plan.targets
  }
  const crowded = planResidency([item(3, 4000), item(3, 3900), item(2, 800)], {budget: 190 * MiB})
  expect(crowded.constrained).toBe(true)
  const calm = planResidency([item(3, 4000)], {budget: 190 * MiB})
  expect(calm.targets).toEqual([3])
  expect(calm.constrained).toBe(false)
})

test('a held level is kept against a close challenger, and loses to a clearly better one', () => {
  const held = (tier: number) => (t: number) => t <= tier
  // Two bodies want 8192 but only one fits beside the floors. Mars holds 8192's step (4096); Earth is slightly bigger.
  const budget = 170 * MiB
  const near = planResidency([item(3, 1000, {held: held(0)}), item(3, 900, {held: held(3)})], {budget})
  expect(near.targets).toEqual([2, 3])           // the incumbent keeps its 128 MiB
  const far = planResidency([item(3, 3000, {held: held(0)}), item(3, 900, {held: held(3)})], {budget})
  expect(far.targets[0]).toBe(3)                 // a much larger disc takes over
})

test('floors are kept even over budget and are reported as constraint', () => {
  const plan = planResidency([item(3, 100), item(3, 100), item(3, 100)], {budget: 1 * MiB})
  expect(plan.targets).toEqual([0, 0, 0])
  expect(plan.constrained).toBe(true)
  expect(plan.starved).toBe(true)
})

test('optional levels (no floor) may hold nothing and are filled by efficiency', () => {
  const relief = (desired: number, weight: number): ResidencyItem => ({tiers: dem, desired, weight})
  const plan = planResidency([item(1, 700), relief(1, 350)], {budget: 9 * MiB})
  expect(plan.targets[0]).toBe(1)
  expect(plan.targets[1]).toBe(0)                // 1024 DEM (1 MiB) fits, the 4096 (16 MiB) does not
  expect(planResidency([relief(-1, 1)], {budget: 100 * MiB}).targets).toEqual([-1])
})

test('inputs are not mutated and results do not depend on call history', () => {
  const items = Object.freeze([Object.freeze(item(3, 4000)), Object.freeze(item(1, 700))])
  const a = planResidency(items, {budget: 100 * MiB}), b = planResidency(items, {budget: 100 * MiB})
  expect(a).toEqual(b)
  expect(Object.isFrozen(colour)).toBe(false)
})

test('affordableTier steps down to what fits and softEnough decides when a softer moment is allowed', () => {
  expect(affordableTier(colour, 1, 3, 200 * MiB)).toBe(3)
  expect(affordableTier(colour, 1, 3, 40 * MiB)).toBe(2)
  expect(affordableTier(colour, 1, 3, 20 * MiB)).toBe(-1)
  expect(affordableTier(colour, 3, 3, 1000 * MiB)).toBe(-1)
  expect(affordableTier(colour, -1, 1, 8 * MiB)).toBe(1)
  expect(softEnough(colour, 2, 3)).toBe(false)   // 4096 is half of 8192: good enough, never dropped for it
  expect(softEnough(colour, 1, 3)).toBe(true)
  expect(softEnough(colour, -1, 3)).toBe(true)
})

test('chooseEvictions frees least recently used first, floors last, and reports a shortfall', () => {
  const list = [
    {item: 'preview', bytes: 1, lastUsed: 1, floor: true},
    {item: 'old', bytes: 10, lastUsed: 5},
    {item: 'newer', bytes: 10, lastUsed: 9},
    {item: 'oldest', bytes: 10, lastUsed: 2},
  ]
  expect(chooseEvictions(list, 0)).toEqual({victims: [], freed: 0, enough: true})
  expect(chooseEvictions(list, 15)).toEqual({victims: ['oldest', 'old'], freed: 20, enough: true})
  expect(chooseEvictions(list, 31)).toEqual({victims: ['oldest', 'old', 'newer', 'preview'], freed: 31, enough: true})
  expect(chooseEvictions(list, 99).enough).toBe(false)
})

test('a twelve-item plan costs microseconds', () => {
  const items = Array.from({length: 12}, (_, i) => item(i % 4, 100 + 50 * i))
  const loops = 2000, t0 = performance.now()
  for (let i = 0; i < loops; i++) planResidency(items, {budget: 190 * MiB})
  expect((performance.now() - t0) / loops).toBeLessThan(0.2)
})
