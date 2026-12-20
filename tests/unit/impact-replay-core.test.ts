import {expect,test} from 'bun:test'
import {createImpactReplay} from '../../src/simulation/impactReplay'

// A 1-D "world": x advances by v*dt. Deterministic, host-agnostic.
type World = {x: number, v: number, log: number[], tag?: unknown}
type Snap = {x: number, v: number}

function setup(opts: Partial<Parameters<typeof createImpactReplay<Snap, World, number, string>>[0]> = {}) {
  const live: World = {x: 0, v: 2, log: []}
  const replay = createImpactReplay<Snap, World, number, string>({
    capture: () => ({x: live.x, v: live.v}),
    restore: (s, extras) => ({x: s.x, v: s.v, log: [], tag: extras.get('ink')}),
    step: (w, r) => {w.x += w.v * r.dt * (r.payload ?? 1); w.log.push(r.dt)},
    ...opts
  })
  const live1 = (dt: number, speed = 1) => {replay.record(dt, speed, 1); live.x += live.v * dt}
  return {live, replay, live1}
}

function recordThenCut(s: ReturnType<typeof setup>, steps = 20, dt = 0.05) {
  for (let i = 0; i < steps; i++) s.live1(dt)
  return s.replay.cut('hit')
}

test('replay reproduces the live trajectory in an isolated world', () => {
  const s = setup()
  expect(recordThenCut(s)).toBe(true)
  const liveX = s.live.x
  expect(s.replay.start()).toBe(true)
  s.replay.seekContact()
  expect(s.replay.replay!.x).toBeCloseTo(liveX, 9)
  expect(s.live.x).toBe(liveX)
})

test('pre-roll is bounded by roll count, steps and weight', () => {
  const s = setup({rollLimit: 2, maxSteps: 10})
  for (let i = 0; i < 100; i++) s.live1(0.1)
  expect(s.replay.recorded.rolls).toBeLessThanOrEqual(2)
  expect(s.replay.recorded.steps).toBeLessThanOrEqual(10)
  const heavy = setup({weight: () => 10, maxWeight: 5})
  heavy.live1(0.1)
  expect(heavy.replay.cut('x')).toBe(false)
  const skip = setup({capture: () => undefined})
  expect(skip.replay.record(0.1, 1, 1)).toBe(false)
})

test('invalid steps are not recorded and options are validated', () => {
  const s = setup()
  expect(s.replay.record(0, 1, 1)).toBe(false)
  expect(s.replay.record(NaN, 1, 1)).toBe(false)
  expect(() => setup({rollLimit: 0})).toThrow(RangeError)
  expect(() => setup({speedRange: [0, 2]})).toThrow(RangeError)
})

test('takes are bounded and cuts are refused while a replay runs', () => {
  const s = setup({takeLimit: 2})
  for (let i = 0; i < 3; i++) {recordThenCut(s, 5); s.replay.branch()}
  expect(s.replay.clipCount).toBe(2)
  expect(s.replay.taken).toBe(3)
  s.replay.start()
  for (let i = 0; i < 3; i++) s.live1(0.05)
  expect(s.replay.cut('during')).toBe(false)
})

test('repeat contacts inside the window are suppressed, later ones kept', () => {
  const s = setup()
  for (let i = 0; i < 4; i++) s.live1(0.05)
  expect(s.replay.cut('bounce')).toBe(true)
  s.live1(0.05)
  expect(s.replay.cut('bounce', last => last === 'bounce')).toBe(false)
  for (let i = 0; i < 20; i++) s.live1(0.05)
  expect(s.replay.cut('bounce', last => last === 'bounce')).toBe(true)
  expect(s.replay.clipCount).toBe(2)
})

test('clips freeze: later steps do not grow a completed take', () => {
  const s = setup()
  recordThenCut(s, 5)
  const n = s.replay.clip(0)!.steps.length
  for (let i = 0; i < 10; i++) s.live1(0.05)
  expect(s.replay.clip(0)!.steps.length).toBe(n)
})

test('clip navigation wraps and restart keeps the index', () => {
  const s = setup({rollLimit: 1})
  for (let i = 0; i < 3; i++) {recordThenCut(s, 3); s.replay.branch()}
  expect(s.replay.start()).toBe(true)
  expect(s.replay.clipIndex).toBe(2)
  s.replay.start('next'); expect(s.replay.clipIndex).toBe(0)
  s.replay.start('previous'); expect(s.replay.clipIndex).toBe(2)
  s.replay.start(1); expect(s.replay.clipIndex).toBe(1)
  s.replay.start('restart'); expect(s.replay.clipIndex).toBe(1)
  expect(s.replay.clipMeta).toBe('hit')
  s.replay.start(99); expect(s.replay.clipIndex).toBe(2)
  s.replay.exit()
  expect(s.replay.replay).toBeUndefined()
})

test('tick plays recorded steps by wall time, pause holds, speed scales', () => {
  const s = setup()
  recordThenCut(s, 20, 0.05) // wall 1s total
  s.replay.start()
  s.replay.tick(0.5)
  expect(s.replay.replay!.log.length).toBe(10)
  s.replay.pause()
  s.replay.tick(0.5)
  expect(s.replay.replay!.log.length).toBe(10)
  s.replay.resume()
  s.replay.speed = 2
  s.replay.tick(0.25)
  expect(s.replay.replay!.log.length).toBe(20)
  s.replay.speed = 1e9
  expect(s.replay.speed).toBe(64)
  s.replay.speed = NaN
  expect(s.replay.speed).toBe(64)
})

test('time scaling honours the live speed when recorded', () => {
  const s = setup()
  for (let i = 0; i < 4; i++) s.live1(0.1, 0.5) // wall 0.2 each
  s.replay.cut('slow')
  s.replay.start()
  expect(s.replay.phase!.contact).toBeCloseTo(0.8 / (0.8 + 4.8), 9)
})

test('freeze stops at contact; loop restarts after the tail', () => {
  const s = setup({tail: 0.2})
  recordThenCut(s, 4, 0.05)
  s.replay.start()
  s.replay.freeze = true
  s.replay.tick(10)
  expect(s.replay.paused).toBe(true)
  expect(s.replay.phase!.offset).toBeCloseTo(0, 9)
  s.replay.freeze = false
  s.replay.resume()
  s.replay.tick(1)
  expect(s.replay.finished).toBe(true)
  expect(s.replay.paused).toBe(true)
  s.replay.start('restart')
  s.replay.loop = true
  s.replay.tick(10)
  s.replay.tick(10)
  expect(s.replay.finished).toBe(false)
  expect(s.replay.time).toBe(0)
})

test('inspect steps one request, seekContact jumps, tail inspect uses tailStep', () => {
  const s = setup({tail: 0.1})
  recordThenCut(s, 5, 0.05)
  s.replay.start()
  s.replay.inspect()
  expect(s.replay.paused).toBe(true)
  expect(s.replay.replay!.log.length).toBe(1)
  s.replay.seekContact()
  expect(s.replay.replay!.log.length).toBe(5)
  s.replay.inspect()
  expect(s.replay.time).toBeGreaterThan(0.25)
  s.replay.seekContact() // no-op past contact
  expect(s.replay.replay!.log.length).toBeGreaterThanOrEqual(5)
})

test('seek jumps forward and backward deterministically', () => {
  const s = setup()
  recordThenCut(s, 20, 0.05)
  s.replay.start()
  expect(s.replay.seek(0.5)).toBe(true)
  const mid = s.replay.replay!.x
  s.replay.seek(1)
  const end = s.replay.replay!.x
  expect(end).toBeGreaterThan(mid)
  s.replay.seek(0.5)
  expect(s.replay.replay!.x).toBeCloseTo(mid, 9)
  s.replay.seek(-5)
  expect(s.replay.time).toBe(0)
  expect(s.replay.seek(Infinity)).toBe(false)
  s.replay.seek(1e6)
  expect(s.replay.time).toBeCloseTo(s.replay.duration, 6)
})

test('tags replay live edits without branching; retag rewrites later clips only', () => {
  const s = setup({cloneExtra: v => [...(v as number[])]})
  s.live1(0.05)
  const strokes = [1]
  s.replay.tag('ink', strokes)
  recordThenCut(s, 5)
  strokes.push(2) // live edit after the cut must not leak
  s.replay.start()
  expect(s.replay.replay!.tag).toEqual([1])
  s.replay.retag('ink', [9], 0)
  s.replay.start()
  expect(s.replay.replay!.tag).toEqual([9])
  const before = s.replay.taken
  s.replay.retag('ink', [7], before)
  s.replay.start()
  expect(s.replay.replay!.tag).toEqual([9])
})

test('a throwing restore keeps the previous replay; reset clears everything', () => {
  let fail = false
  const s = setup({restore: (st, _e) => {if (fail) throw new Error('boom'); return {x: st.x, v: st.v, log: []}}})
  recordThenCut(s, 5)
  s.replay.start()
  const world = s.replay.replay
  fail = true
  expect(() => s.replay.start('restart')).toThrow('boom')
  expect(s.replay.replay).toBe(world)
  s.replay.speed = 4; s.replay.loop = true
  s.replay.reset()
  expect(s.replay.available).toBe(false)
  expect(s.replay.active).toBe(false)
  expect(s.replay.speed).toBe(1)
  expect(s.replay.loop).toBe(false)
  expect(s.replay.start()).toBe(false)
})

test('a stalled frame is bounded per tick', () => {
  const s = setup({maxStepsPerTick: 5})
  recordThenCut(s, 20, 0.05)
  s.replay.start()
  s.replay.tick(100)
  expect(s.replay.replay!.log.length).toBe(5)
})
