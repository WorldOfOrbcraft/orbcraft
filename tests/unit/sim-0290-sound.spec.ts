import {expect, test} from 'bun:test'
import {audioClockStamp, createImpactSound, impactAudioTime, planImpact, type ImpactSoundInput} from '../../src/simulation/impactSound'

// docs/sim-0290.md, section 6: impacts scheduled on the simulation clock, and the tear and fall sounds.
const base: ImpactSoundInput = {strength: .8, pan: .2, kind: 'shatter', obliqueness: .3, materialA: 'rock', materialB: 'ice', seed: 11}

function fakeContext(currentTime = 0, extra: object = {}) {
  const starts: number[] = []
  class Param {setValueAtTime() {} linearRampToValueAtTime() {} exponentialRampToValueAtTime() {} setTargetAtTime() {} cancelScheduledValues() {} value = 0}
  class Node {
    gain = new Param(); frequency = new Param(); Q = new Param(); pan = new Param(); threshold = new Param(); knee = new Param(); ratio = new Param()
    attack = new Param(); release = new Param(); type = ''; curve = null; oversample = ''; loop = false; buffer = null; onended = null
    constructor(public name: string) {}
    connect(n: Node) {return n} disconnect() {}
    start(when = 0) {if (this.name === 'source') starts.push(when)} stop() {}
  }
  const context = {sampleRate: 48000, currentTime, state: 'running', destination: new Node('out'),
    createGain: () => new Node('gain'), createOscillator: () => new Node('source'), createBufferSource: () => new Node('source'),
    createBiquadFilter: () => new Node('filter'), createWaveShaper: () => new Node('shaper'), createDynamicsCompressor: () => new Node('comp'),
    createStereoPanner: () => new Node('pan'),
    createBuffer: (_c: number, length: number) => ({getChannelData: () => new Float32Array(length)}), ...extra}
  return {context: context as unknown as BaseAudioContext, starts}
}

test('the three contact kinds plan exactly as in 0.28', () => {
  // FNV-1a of the JSON of 720 plans, computed with the 0.28 module (git archive 7fcc2c7): fdc3840e.
  let h = 2166136261, compared = 0
  for (const kind of ['bounce', 'merge', 'shatter'] as const) for (const strength of [0, .05, .3, .7, 1]) for (const obliqueness of [0, .3, .6, 1])
    for (const distance of [0, .5]) for (const load of [0, 2.5, 4]) for (const seed of [0, 9]) {
      const text = JSON.stringify(planImpact({...base, kind, strength, obliqueness, distance, seed}, {load}))
      for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
      compared++
    }
  expect(compared).toBe(720)
  expect((h >>> 0).toString(16)).toBe('fdc3840e')
})

test('tear: no transient, a low slow tearing band, a long rumble; fall: a short dull thud', () => {
  const of = (kind: ImpactSoundInput['kind'], type: string) => planImpact({...base, kind}).layers.filter(l => l.type === type)
  expect(of('tear', 'click')).toHaveLength(0)
  expect(of('tear', 'crack')[0].freq).toBeLessThan(of('shatter', 'crack')[0].freq * .25)
  expect(of('tear', 'crack')[0].duration).toBeGreaterThan(of('shatter', 'crack')[0].duration * 5)
  expect(of('tear', 'scrape')).toHaveLength(1)
  expect(planImpact({...base, kind: 'tear', obliqueness: 0}).layers.some(l => l.type === 'scrape')).toBe(true)
  expect(of('tear', 'tail')[0].duration).toBeGreaterThan(of('shatter', 'tail')[0].duration * 1.5)
  const fall = planImpact({...base, kind: 'fall'}), bounce = planImpact({...base, kind: 'bounce'})
  expect(fall.duration).toBeLessThan(bounce.duration)
  expect(of('fall', 'crack')[0].freq).toBeLessThan(of('bounce', 'crack')[0].freq * .5)
  expect(of('fall', 'thump')[0].level).toBeGreaterThan(of('fall', 'click')[0].level * 2)
  for (const kind of ['tear', 'fall'] as const) {
    expect(planImpact({...base, kind})).toEqual(planImpact({...base, kind}))
    for (const l of planImpact({...base, kind, strength: 1}).layers) expect([l.at, l.duration, l.level, l.freq, l.freqEnd].every(Number.isFinite)).toBe(true)
  }
})

test('impactAudioTime maps a simulation contact through the frame clock and the output stamp', () => {
  const stamp = {contextTime: 10, performanceTime: 5000}
  // The frame at 5000 ms shows t = 100 s; at 4x the contact at 100.4 s is shown 100 ms later, heard at context 10.1 s.
  expect(impactAudioTime(stamp, {contact: 100.4, frameTime: 100, frameAt: 5000, rate: 4})).toBeCloseTo(10.1, 12)
  expect(impactAudioTime(stamp, {contact: 99, frameTime: 100, frameAt: 5000})).toBeCloseTo(9, 12)
  expect(impactAudioTime(stamp, {contact: 1, frameTime: 0, frameAt: 0, rate: 0})).toBeNaN()
  // Without getOutputTimestamp the output latency is subtracted from currentTime.
  expect(audioClockStamp(fakeContext(2, {outputLatency: .04}).context, 700)).toEqual({contextTime: 2 - .04, performanceTime: 700})
  expect(audioClockStamp(fakeContext(2, {getOutputTimestamp: () => ({contextTime: 1.9, performanceTime: 650})}).context, 700)).toEqual({contextTime: 1.9, performanceTime: 650})
  expect(audioClockStamp(fakeContext(2, {getOutputTimestamp: () => ({contextTime: 0, performanceTime: 0}), baseLatency: .01}).context, 700)).toEqual({contextTime: 1.99, performanceTime: 700})
})

test('an ImpactSchedule starts exactly at `when`, reports lateness and drops beyond maxLate; a bare number is unchanged', () => {
  const {context, starts} = fakeContext(1)
  const engine = createImpactSound(context)
  const plan = planImpact(base)
  const on = engine.impact(base, {when: 1.5})
  expect(on).toMatchObject({played: true, at: 1.5, late: 0})
  expect(Math.min(...starts)).toBe(1.5 + Math.min(...plan.layers.map(l => l.at)))
  starts.length = 0
  const late = engine.impact({...base, seed: 3}, {when: .9})
  expect(late.played).toBe(true)
  expect(late.late).toBeCloseTo(.104, 12)
  expect(late.at).toBeCloseTo(1.004, 12)
  expect(engine.impact(base, {when: .9, maxLate: .05})).toMatchObject({played: false, reason: 'late'})
  starts.length = 0
  const old = engine.impact({...base, seed: 4}, 1.5)
  expect(old.at).toBeUndefined()
  expect(Math.min(...starts)).toBeCloseTo(1.504 + Math.min(...planImpact({...base, seed: 4}).layers.map(l => l.at)), 12)
  starts.length = 0
  const stamped = createImpactSound(fakeContext(3, {getOutputTimestamp: () => ({contextTime: 2.95, performanceTime: 1000})}).context)
  expect(stamped.impactAt(base, {contact: 50.5, frameTime: 50, frameAt: 1000, rate: 2}).at).toBeCloseTo(3.2, 12)
})
