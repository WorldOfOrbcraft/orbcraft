import {platformDigest} from './platformDigest'
import {expect, test} from 'bun:test'
import {createHash} from 'node:crypto'
import {mulberry32} from '../fixtures/random'
import {advanceCollisions, createCollisionStepper, predictTrajectories, type CollisionOptions, type CollisionStepperOptions,
  type OrbitalBody} from '../../src/simulation/collisions'

// 0.36 simulation line (docs/releases.md, 0.36.0): aligned runs close their slow cycle where the clock rounds to the end,
// and `minFragmentMass` bounds the shatter cascade of kept fragments.

const exact = (value: unknown) => JSON.stringify(value, (_, v) => typeof v === 'number' && Object.is(v, -0) ? '-0' : v)
const digest = (value: unknown) => createHash('sha256').update(exact(value)).digest('hex').slice(0, 16)

/** A planet and seven passive debris pieces on near-circular orbits: the slow cycle of `{every: 4}` has work to do. */
function debrisRing(): {bodies: OrbitalBody[], options: CollisionStepperOptions} {
  const bodies: OrbitalBody[] = [{id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: 1000, radius: 10}]
  for (let k = 0; k < 7; k++) {
    const a = k * .9, r = 60 + 3 * k, v = Math.sqrt(1000 / r)
    bodies.push({id: 2 + k, x: r * Math.cos(a), y: r * Math.sin(a), vx: -v * Math.sin(a), vy: v * Math.cos(a), mass: .5, radius: 1})
  }
  return {bodies, options: {gravity: 1, passiveIds: bodies.slice(1).map(b => b.id), passiveGravity: {every: 4}, fragments: 'drop'}}
}

/** The collision scene of tools/perf/collisions-0350.ts: 8 bodies with `gravity` 800000 that start shattering at 0.46 s. */
function crowd(count = 8, seed = 2034, width = 1600, height = 900): OrbitalBody[] {
  const random = mulberry32(seed), out: OrbitalBody[] = []
  for (let tries = 0; out.length < count && tries < 100000; tries++) {
    const radius = 40 + 52 * random(), x = radius + random() * (width - 2 * radius), y = radius + random() * (height - 2 * radius)
    if (out.some(b => Math.hypot(b.x - x, b.y - y) < b.radius + radius + 2)) continue
    const speed = 50 + 550 * random(), angle = 2 * Math.PI * random()
    out.push({id: out.length + 1, x, y, vx: speed * Math.cos(angle), vy: speed * Math.sin(angle), mass: (radius / 50) ** 3, radius})
  }
  return out
}

test('an aligned run whose clock rounds to the end closes its cycle there, as one-substep runs do', () => {
  const {bodies, options} = debrisRing(), frame = .2, dt = frame / 24
  const whole = createCollisionStepper(bodies, options), single = createCollisionStepper(bodies, options)
  let closings = 0
  for (let f = 0; f < 120; f++) {
    const run = whole.run(frame, {dt, from: 0, align: true, limit: false})
    expect(run.stopped).toBe('done')
    expect(run.clock).toBe(frame)
    // Ends on a cycle boundary every frame; 0.35 left about every other frame up to three slivers into a cycle.
    expect(whole.cycle!.phase).toBe(0)
    if (run.steps % 4) closings++
    let clock = 0
    while (clock < frame) clock = single.run(frame, {dt, from: clock, align: true, limit: false, maxSteps: 1}).clock!
    expect(exact(single.bodies())).toBe(exact(whole.bodies()))
    expect(exact(single.cycle)).toBe(exact(whole.cycle))
  }
  // The rounding case did occur: those frames took a number of substeps that is not a multiple of the cycle.
  expect(closings).toBeGreaterThan(20)
})

test('a run not cut by align, or one the step limit cuts, keeps its open cycle', () => {
  const {bodies, options} = debrisRing()
  const s = createCollisionStepper(bodies, options)
  s.run(.05, {dt: .02, limit: false})
  expect(s.cycle!.phase).toBe(3)
  const t = createCollisionStepper(bodies, options)
  t.run(.05, {dt: .02, limit: false, align: true})
  expect(t.cycle!.phase).toBe(0)
})

test('the default fragment floor bounds the cascade that never ended in 0.35', () => {
  const bodies = crowd(), options = {gravity: 800000, seed: 1}
  // 0.35 behaviour, kept under minFragmentMass: 0: more than a thousand bodies within 70 substeps.
  const loose = createCollisionStepper(bodies, {...options, minFragmentMass: 0})
  let steps = 0
  while (loose.size <= 1000 && steps < 70) {loose.run(1 / 120, {dt: 1 / 120, limit: false}); steps++}
  expect(loose.size).toBeGreaterThan(1000)
  const s = createCollisionStepper(bodies, options), mass = bodies.reduce((m, b) => m + b.mass, 0)
  const run = s.run(2, {dt: 1 / 120, limit: false})
  expect(run.stopped).toBe('done')
  expect(s.size).toBeLessThan(40)
  const floored = run.impacts.filter(e => e.fragmentFloor !== undefined)
  expect(floored.length).toBeGreaterThan(0)
  for (const e of floored) {expect(e.kind).toBe('bounce'); expect(e.fragments).toEqual([])}
  const live = s.bodies()
  expect(live.reduce((m, b) => m + b.mass, 0)).toBeCloseTo(mass, 9)
  // Every kept fragment weighs at least its floor; bodies that came out of no shatter have none.
  for (const b of live) {
    const floor = s.floor(b.id)!
    expect(b.mass).toBeGreaterThanOrEqual(floor)
    if (b.id <= bodies.length) expect(floor).toBe(0)
    else expect(floor).toBeGreaterThan(0)
  }
})

test('the floor falls back to merge under merge and under the scaling law', () => {
  const bodies = crowd()
  for (const extra of [{merge: true}, {disruption: true}] as CollisionOptions[]) {
    const s = createCollisionStepper(bodies, {gravity: 800000, seed: 1, ...extra}), run = s.run(2, {dt: 1 / 120, limit: false})
    expect(s.size).toBeLessThan(60)
    for (const e of run.impacts) if (e.fragmentFloor !== undefined) expect(e.kind).toBe('merge')
  }
})

test('scenes are those of 0.35, bit for bit, up to the first contact the floor holds back', () => {
  const sets: CollisionOptions[] = [{}, {merge: true}, {disruption: true}, {disruption: {outcome: 'speed', remnant: true}}, {splitSpeed: 300}]
  let held = 0
  for (const [k, o] of sets.entries()) for (const fragments of ['keep', 'passive'] as const) {
    const bodies = crowd(16, 77 + k, 2400, 1200), options = {gravity: 800000, seed: k, fragments, ...o}
    const a = createCollisionStepper(bodies, options), b = createCollisionStepper(bodies, {...options, minFragmentMass: 0})
    for (let r = 0; r < 40 && b.size < 500; r++) {
      const ra = a.run(1 / 30, {dt: 1 / 120, limit: false}), rb = b.run(1 / 30, {dt: 1 / 120, limit: false})
      if (ra.impacts.some(e => e.fragmentFloor !== undefined)) {held++; break}
      expect(exact([ra, a.bodies()])).toBe(exact([rb, b.bodies()]))
    }
  }
  expect(held).toBeGreaterThan(0)
  // advanceCollisions and predictions keep no fragments, so the default floor never applies there.
  const bodies = crowd(), options = {gravity: 800000, seed: 1}
  let state = bodies, loose = bodies
  for (let n = 0; n < 90; n++) {
    const a = advanceCollisions(state, 1 / 120, options), b = advanceCollisions(loose, 1 / 120, {...options, minFragmentMass: 0})
    expect(exact(a)).toBe(exact(b))
    state = a.bodies; loose = b.bodies
  }
  expect(exact(predictTrajectories(bodies, [1, 2, 3], 1 / 120, 240, options)))
    .toBe(exact(predictTrajectories(bodies, [1, 2, 3], 1 / 120, 240, {...options, minFragmentMass: 0})))
  // The 0.35.0 stepper on the same scene, recorded before 0.36, through its first shatter at substep 55 (the next substep is the first re-shatter, which the floor holds back).
  const s = createCollisionStepper(bodies, options), runs = []
  for (let r = 0; r < 55; r++) runs.push(s.run(1 / 120, {dt: 1 / 120, limit: false}))
  expect(digest([runs, s.bodies()])).toBe(RECORDED_035)
})

const RECORDED_035 = platformDigest('ce2f7ec43f0f1d0a', '18f56ded3356e76f')

test('a numeric floor holds back every shatter that would make a lighter piece', () => {
  const pair: OrbitalBody[] = [{id: 1, x: 0, y: 0, vx: 200, vy: 0, mass: 1, radius: 1}, {id: 2, x: 3, y: 0, vx: -200, vy: 0, mass: 1, radius: 1}]
  const free = advanceCollisions(pair, .01, {gravity: 0})
  expect(free.impacts[0].kind).toBe('shatter')
  const held = advanceCollisions(pair, .01, {gravity: 0, minFragmentMass: .5})
  expect(held.impacts[0]).toMatchObject({kind: 'bounce', fragmentFloor: .5, fragments: []})
  expect(held.bodies.map(b => b.id)).toEqual([1, 2])
  const merged = advanceCollisions(pair, .01, {gravity: 0, minFragmentMass: .5, merge: true})
  expect(merged.impacts[0]).toMatchObject({kind: 'merge', merged: 1})
  // A floor below every piece changes nothing.
  expect(exact(advanceCollisions(pair, .01, {gravity: 0, minFragmentMass: 1e-6}).bodies)).toBe(exact(free.bodies))
  expect(() => advanceCollisions(pair, .01, {minFragmentMass: -1})).toThrow(RangeError)
  expect(() => advanceCollisions(pair, .01, {minFragmentMass: 'none' as never})).toThrow(RangeError)
})

test('floors survive compaction and sync, and sync({floors}) restores them from a save', () => {
  const bodies = crowd(), s = createCollisionStepper(bodies, {gravity: 800000, seed: 1})
  s.run(1, {dt: 1 / 120, limit: false})
  const saved = s.bodies(), floors = new Map(saved.map(b => [b.id, s.floor(b.id)!]))
  expect([...floors.values()].some(v => v > 0)).toBe(true)
  expect(s.floor(-5)).toBeUndefined()
  // A live body keeps its floor through a sync that changes the state.
  s.sync(saved.map(b => ({...b, vx: b.vx + 1e-9})))
  for (const b of saved) expect(s.floor(b.id)).toBe(floors.get(b.id)!)
  s.set(saved.at(-1)!.id, {vy: 0})
  expect(s.floor(saved.at(-1)!.id)).toBe(floors.get(saved.at(-1)!.id)!)
  // A fresh stepper takes them from the save and then runs as the original does.
  const original = createCollisionStepper(bodies, {gravity: 800000, seed: 1})
  original.run(1, {dt: 1 / 120, limit: false})
  const loaded = createCollisionStepper([], {gravity: 800000, seed: 1})
  loaded.sync(original.bodies(), {floors: Object.fromEntries(floors), nextId: original.nextId})
  original.run(1, {dt: 1 / 120, limit: false}); loaded.run(1, {dt: 1 / 120, limit: false})
  expect(exact(loaded.bodies())).toBe(exact(original.bodies()))
  expect(() => loaded.sync(loaded.bodies(), {floors: {1: -1}})).toThrow(RangeError)
})
