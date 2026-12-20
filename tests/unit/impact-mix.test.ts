import {expect, test} from 'bun:test'
import {canonicalImpact, canonicalKind, canonicalMaterial, canonicalSeed, ChatterLimiter, createImpactMixBus, DuckTracker, duckDepth, duckEvents,
  maxLateFor, planImpactEvent, resolveMixVolumes, softCeilingCurve, usableMoment, VOICE_PRIORITY, VoiceBudget} from '../../src/simulation/impactMix'

test('importing the module needs no browser global', () => {
  expect(typeof (globalThis as {AudioContext?: unknown}).AudioContext).toBe('undefined')
  expect(typeof (globalThis as {document?: unknown}).document).toBe('undefined')
})

test('materials, kinds and seeds are canonical', () => {
  expect(canonicalMaterial('  Magma ')).toBe('lava')
  expect(canonicalMaterial('Gas_Giant')).toBe('gas')
  expect(canonicalMaterial('ice-giant')).toBe('ice')
  expect(canonicalMaterial('basalt')).toBe('rock')
  expect(canonicalMaterial('basalt', {basalt: 'lava'})).toBe('lava')
  expect(canonicalMaterial(7)).toBe('rock')
  expect(canonicalKind('tear')).toBe('tear')
  expect(canonicalKind('boom')).toBe('bounce')
  expect(canonicalSeed(3.9)).toBe(3)
  expect(canonicalSeed(NaN)).toBe(0)
  expect(canonicalSeed('1')).toBe(0)
})

test('canonicalImpact clamps and does not mutate', () => {
  const input = {strength: 3, pan: -9, obliqueness: NaN, kind: 'x', seed: 1.5, materialA: 'water', materialB: 'sun', distance: 2}
  const copy = {...input}
  expect(canonicalImpact(input)).toEqual({strength: 1, pan: -1, obliqueness: 0, kind: 'bounce', seed: 1, materialA: 'ocean', materialB: 'star', distance: 1})
  expect(input).toEqual(copy)
  expect('distance' in canonicalImpact({...input, distance: undefined})).toBe(false)
})

test('usableMoment rejects what cannot place a contact', () => {
  const ok = {contact: 10, frameTime: 9, frameAt: 1000}
  expect(usableMoment(ok)).toBe(ok)
  expect(usableMoment(undefined)).toBeUndefined()
  expect(usableMoment({...ok, contact: NaN})).toBeUndefined()
  expect(usableMoment({...ok, rate: 0})).toBeUndefined()
  expect(usableMoment({...ok, rate: -1})).toBeUndefined()
  expect(usableMoment({...ok, rate: 4})).toBeDefined()
})

test('lateness grows with strength', () => {
  expect(maxLateFor(0)).toBeCloseTo(0.12)
  expect(maxLateFor(1)).toBeCloseTo(0.62)
  expect(maxLateFor(NaN)).toBeCloseTo(0.12)
})

test('planImpactEvent places on the simulation clock and refuses chatter', () => {
  const clock = {now: 5, stamp: {contextTime: 5, performanceTime: 1000}}
  const input = {strength: 0.2, pan: 0, obliqueness: 0, kind: 'bounce', seed: 1, materialA: 'rock', materialB: 'rock'}
  const moment = {contact: 11, frameTime: 10, frameAt: 1000}
  const limiter = new ChatterLimiter()
  const a = planImpactEvent(input, clock, moment, limiter)
  expect(a.play).toBe(true)
  expect(a.heard).toBeCloseTo(6) // one simulation second ahead at rate 1
  expect(a.moment).toBe(moment)
  expect(planImpactEvent(input, clock, moment, limiter)).toMatchObject({play: false, reason: 'chatter'})
  const past = planImpactEvent(input, clock, {contact: 1, frameTime: 10, frameAt: 1000})
  expect(past.heard).toBe(5)
  const paused = planImpactEvent(input, clock, {...moment, rate: 0})
  expect(paused.heard).toBe(5)
  expect(paused.moment).toBeUndefined()
  expect(planImpactEvent(input, {now: 5}, moment).heard).toBe(5) // no stamp: now
})

test('chatter limiter keeps only repeated weak bounces out', () => {
  const l = new ChatterLimiter(0.09, 4)
  expect(l.admit(1, 'bounce', 0.2, 1)).toBe(true)
  expect(l.admit(1, 'bounce', 0.2, 1.05)).toBe(false)
  expect(l.admit(1, 'bounce', 0.9, 1.05)).toBe(true) // harder
  expect(l.admit(1, 'shatter', 0.2, 1.06)).toBe(true) // other kind
  expect(l.admit(2, 'bounce', 0.2, 1.06)).toBe(true) // other pair
  expect(l.admit(1, 'bounce', 0.2, 5)).toBe(true) // time passed
  expect(l.admit(1, 'bounce', 0.2, NaN)).toBe(true)
  for (let i = 10; i < 40; i++) l.admit(i, 'bounce', 0.5, 100 + i)
  expect(l.size).toBeLessThanOrEqual(5)
  l.clear(); expect(l.size).toBe(0)
})

test('ducking depth is bounded and the envelope follows the deepest live hit', () => {
  expect(duckDepth('shatter', 1)).toBe(0.5)
  expect(duckDepth('fall', 1)).toBeCloseTo(0.15)
  expect(duckDepth('merge', -3)).toBe(0)
  const events = duckEvents([{start: 1, end: 1.4, depth: 0.2}, {start: 1.1, end: 1.2, depth: 0.5}], 0)
  expect(events.map(e => e.time)).toEqual([1, 1.1, 1.2, 1.4])
  expect(events.map(e => +e.target.toFixed(2))).toEqual([0.8, 0.5, 0.8, 1])
  expect(events[0].timeConstant).toBeLessThan(events[3].timeConstant)
  expect(duckEvents([{start: 1, end: 2, depth: 0.3}], 3)).toEqual([])
  const t = new DuckTracker(2)
  t.add('shatter', 1, 1, 0); t.add('shatter', 1, 1, 0)
  const e = t.add('bounce', 1, 1, 0)
  expect(t.size).toBe(2)
  expect(e.length).toBeGreaterThan(0)
  expect(t.add('bounce', 1, 5, 4).length).toBeGreaterThan(0)
  expect(t.size).toBe(1)
})

test('soft ceiling is linear below the knee and stays under 0.98', () => {
  const c = softCeilingCurve()
  expect(c.length).toBe(2049)
  expect(c[1024]).toBe(0)
  expect(c[1024 + 512]).toBeCloseTo(0.5, 6)
  expect(c[2048]).toBeLessThan(0.98)
  expect(c[2048]).toBeGreaterThan(0.9)
  expect(c[0]).toBe(-c[2048])
  for (let i = 1; i < c.length; i++) expect(c[i]).toBeGreaterThanOrEqual(c[i - 1])
  expect(softCeilingCurve(1).length).toBe(3)
})

test('voice budget steals the oldest of the lowest lower priority', () => {
  const b = new VoiceBudget(3, 1)
  const cue1 = b.begin(VOICE_PRIORITY.cue), cue2 = b.begin(VOICE_PRIORITY.cue), rel = b.begin(VOICE_PRIORITY.release)
  expect(b.reserve(VOICE_PRIORITY.cue)).toEqual({ok: false}) // equal priority never replaces
  expect(b.reserve(VOICE_PRIORITY.collision)).toEqual({ok: true, steal: cue1})
  expect(b.reserve(VOICE_PRIORITY.collision)).toEqual({ok: true, steal: cue2}) // cue1 already stolen
  b.begin(VOICE_PRIORITY.collision) // 4 = limit + headroom
  expect(b.reserve(VOICE_PRIORITY.collision)).toEqual({ok: false})
  b.end(cue1); expect(b.active).toBe(3)
  expect(b.reserve(VOICE_PRIORITY.release)).toEqual({ok: false}) // the only lower voice (cue2) is already fading
  expect(b.reserve(VOICE_PRIORITY.collision)).toEqual({ok: true, steal: rel})
  b.clear(); expect(b.active).toBe(0)
})

test('mix volumes keep the previous value for non-numbers', () => {
  expect(resolveMixVolumes([0.7, 0.35, 0.7], [NaN, 2, -1])).toEqual({volumes: [0.7, 1, 0], muted: true})
  expect(resolveMixVolumes([0.7, 0.35, 0.7], [0, 0.1, 0.5]).muted).toBe(true)
  expect(resolveMixVolumes([0.7, 0.35, 0.7], [0.5]).volumes).toEqual([0.5, 0.35, 0.7])
})

function fakeContext(shaper = true) {
  const nodes: FakeNode[] = []
  class FakeNode {
    links: unknown[] = []; disconnected = false; curve?: Float32Array
    calls: unknown[][] = []
    gain = {value: 0, setTargetAtTime: (...a: unknown[]) => this.calls.push(['target', ...a]), cancelScheduledValues: (...a: unknown[]) => this.calls.push(['cancel', ...a])}
    connect(n: unknown) { this.links.push(n) }
    disconnect() { this.disconnected = true }
  }
  const make = () => { const n = new FakeNode(); nodes.push(n); return n }
  const destination = new FakeNode()
  const context = {currentTime: 2, destination, createGain: make, ...(shaper ? {createWaveShaper: make} : {})} as unknown as BaseAudioContext
  return {context, nodes, destination}
}

test('mix bus wires music through the duck stage and the ceiling', () => {
  const {context, nodes, destination} = fakeContext()
  const bus = createImpactMixBus(context)
  const [master, music, effects, duck, shaper] = nodes
  expect(music.links).toEqual([duck]); expect(duck.links).toEqual([master]); expect(effects.links).toEqual([master])
  expect(master.links).toEqual([shaper]); expect(shaper.links).toEqual([destination])
  expect(shaper.curve?.length).toBe(2049)
  expect([master.gain.value, music.gain.value, effects.gain.value]).toEqual([0.7, 0.35, 0.7])
  const r = bus.setVolumes(0.5, NaN, 1)
  expect(r.muted).toBe(false); expect(bus.volumes()).toEqual([0.5, 0.35, 1])
  expect(master.calls.at(-1)).toEqual(['target', 0.5, 2, 0.015])
  const ev = bus.duck('shatter', 1, 2.5)
  expect(ev[0].target).toBe(0.5)
  expect(duck.calls[0][0]).toBe('cancel'); expect(duck.calls.length).toBe(1 + ev.length)
  bus.dispose(); bus.dispose()
  expect(nodes.every(n => n.disconnected)).toBe(true)
  const before = master.calls.length
  bus.setVolumes(1, 1, 1); bus.duck('merge', 1, 3)
  expect(master.calls.length).toBe(before)
})

test('mix bus works on a context without a wave shaper, or with the ceiling off', () => {
  const a = fakeContext(false), b = fakeContext(true)
  createImpactMixBus(a.context); createImpactMixBus(b.context, {ceiling: false, volumes: [1, 0, 1]})
  expect(a.nodes[0].links).toEqual([a.destination])
  expect(b.nodes[0].links).toEqual([b.destination])
  expect(b.nodes[1].gain.value).toBe(0)
})

test('a half-built bus is torn down', () => {
  const made: {disconnected: boolean}[] = []
  const context = {destination: {}, createGain: () => { if (made.length === 2) throw new Error('boom'); const n = {disconnected: false, connect() {}, disconnect() { this.disconnected = true }, gain: {value: 0}}; made.push(n); return n}} as unknown as BaseAudioContext
  expect(() => createImpactMixBus(context)).toThrow('boom')
  expect(made.every(n => n.disconnected)).toBe(true)
})
