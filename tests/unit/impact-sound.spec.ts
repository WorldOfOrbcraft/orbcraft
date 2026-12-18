import {describe, expect, test} from 'bun:test'
import {createImpactSound, impactSoundSupported, planImpact, type ImpactSoundInput} from '../../src/simulation/impactSound.ts'

// The plan is data and needs no audio; the engine is run against a recording stand-in for BaseAudioContext that
// counts every node, start, stop and disconnect. The sound itself is measured in impact-sound-offline.spec.ts.
const base: ImpactSoundInput = {strength: 1, pan: 0, kind: 'shatter', obliqueness: 0, materialA: 'rock', materialB: 'rock', seed: 7}
const sum = (input: ImpactSoundInput, type?: string) => planImpact(input).layers.filter(l => !type || l.type === type)

describe('planImpact', () => {
  test('is deterministic, leaves its input alone and varies with the seed', () => {
    const input = Object.freeze({...base})
    const a = planImpact(input), b = planImpact({...base})
    expect(b).toEqual(a)
    expect(planImpact({...base, seed: 8}).layers.map(l => l.at)).not.toEqual(a.layers.map(l => l.at))
    expect(input).toEqual(base)
  })

  test('clamps strength, pan, obliqueness and distance and ignores non-finite values', () => {
    for (const bad of [Number.NaN, Infinity, -Infinity, 9, -9]) {
      const plan = planImpact({...base, strength: bad, pan: bad, obliqueness: bad, distance: bad, seed: bad})
      expect(plan.layers.length).toBeGreaterThan(1)
      for (const l of plan.layers) {
        for (const v of [l.at, l.duration, l.attack, l.level, l.freq, l.freqEnd, l.q, l.offset]) expect(Number.isFinite(v)).toBe(true)
        expect(Math.abs(l.pan)).toBeLessThanOrEqual(1)
        expect(Math.abs(l.panEnd)).toBeLessThanOrEqual(1)
        expect(l.duration).toBeGreaterThan(0)
      }
    }
  })

  test('strength raises level, depth and length', () => {
    const total = (s: number) => sum({...base, strength: s}).reduce((n, l) => n + l.level, 0)
    expect(total(.2)).toBeLessThan(total(.5))
    expect(total(.5)).toBeLessThan(total(1))
    expect(planImpact({...base, strength: .2}).duration).toBeLessThan(planImpact({...base, strength: 1}).duration)
    expect(sum({...base, strength: 1}, 'thump')[0].freq).toBeGreaterThan(sum({...base, strength: .2}, 'thump')[0].freq)
    expect(sum({...base, strength: 0}, 'sub')).toHaveLength(0)
    expect(sum({...base, strength: 1}, 'sub')).toHaveLength(1)
  })

  test('the rumble starts after the crack, later when far, and is muffled', () => {
    const tail = (d: number) => sum({...base, distance: d}, 'tail')[0]
    expect(tail(0).at).toBeGreaterThan(.08)
    expect(tail(1).at).toBeGreaterThan(tail(0).at + .2)
    expect(tail(0).filter).toBe('lowpass')
    expect(tail(0).freq).toBeLessThan(1000)
    expect(tail(1).freq).toBeLessThan(tail(0).freq)
    expect(tail(0).duration).toBeGreaterThan(1.5)
    expect(sum({...base, distance: 1}, 'crack')[0].level).toBeLessThan(sum({...base, distance: 0}, 'crack')[0].level)
  })

  test('kinds: shatter scatters debris, merge sags without a sharp click, bounce rings and ends first', () => {
    const grains = (kind: ImpactSoundInput['kind']) => sum({...base, kind}, 'grain').length
    expect(grains('shatter')).toBeGreaterThan(grains('bounce') + 6)
    expect(grains('bounce')).toBeGreaterThanOrEqual(grains('merge'))
    expect(sum({...base, kind: 'merge'}, 'sag')).toHaveLength(1)
    expect(sum({...base, kind: 'shatter'}, 'sag')).toHaveLength(0)
    expect(sum({...base, kind: 'merge'}, 'click')[0].level).toBeLessThan(sum({...base, kind: 'bounce'}, 'click')[0].level * .5)
    const tail = (kind: ImpactSoundInput['kind']) => sum({...base, kind}, 'tail')[0].duration
    expect(tail('bounce')).toBeLessThan(tail('merge'))
    expect(tail('merge')).toBeLessThan(tail('shatter'))
    expect(sum({...base, kind: 'shatter'}, 'grain').some(g => g.at > .2)).toBe(true)
    expect(sum({...base, kind: 'bounce'}, 'grain').every(g => g.at < .4)).toBe(true)
  })

  test('head-on opens left and right with weight, a glancing hit travels and scrapes', () => {
    const head = {...base, obliqueness: 0, pan: .2}, graze = {...base, obliqueness: 1, pan: .2}
    const cracks = sum(head, 'crack'), glancing = sum(graze, 'crack')
    expect(cracks[0].pan).toBeLessThan(cracks[1].pan)
    expect(cracks[0].pan).toBe(cracks[0].panEnd)
    expect(Math.abs(glancing[0].panEnd - glancing[0].pan)).toBeGreaterThan(.5)
    expect(sum(head, 'scrape')).toHaveLength(0)
    expect(sum(graze, 'scrape')).toHaveLength(1)
    expect(sum(graze, 'thump')[0].level).toBeLessThan(sum(head, 'thump')[0].level * .6)
    expect(sum(graze, 'sub')[0].level).toBeLessThan(sum(head, 'sub')[0].level * .6)
    // the direction of travel comes from the seed, both directions occur
    const directions = new Set(Array.from({length: 24}, (_, seed) => Math.sign(sum({...graze, pan: 0, seed}, 'crack')[0].panEnd)))
    expect(directions.size).toBe(2)
  })

  test('materials move the fracture band and the ring, and unknown names count as rock', () => {
    const band = (m: string) => sum({...base, materialA: m, materialB: m}, 'crack')[0].freq
    expect(band('ice')).toBeGreaterThan(band('rock'))
    expect(band('rock')).toBeGreaterThan(band('lava'))
    expect(band('lava')).toBeGreaterThan(band('ocean'))
    expect(band('ocean')).toBeGreaterThan(band('gas'))
    expect(planImpact({...base, materialA: 'unobtainium', materialB: '', seed: 1})).toEqual(planImpact({...base, materialA: 'rock', materialB: 'rock', seed: 1}))
    expect(sum({...base, materialA: 'ice', materialB: 'ice', kind: 'bounce'}, 'ping').length).toBeGreaterThan(0)
    expect(sum({...base, materialA: 'gas', materialB: 'gas'}, 'ping')).toHaveLength(0)
    // a pair mixes the two bands: rock against ice cracks at two different frequencies
    const pair = sum({...base, materialA: 'rock', materialB: 'ice'}, 'crack')
    expect(pair[1].freq).toBeGreaterThan(pair[0].freq * 1.5)
  })

  test('density steps down through four tiers, removes optional layers first and respects the voice budget', () => {
    const at = (load: number, voices = 0, maxVoices = 96) => planImpact({...base, kind: 'merge', obliqueness: .8}, {load, voices, maxVoices})
    const tiers = [0, 2.2, 3.5, 6].map(load => at(load))
    expect(tiers.map(p => p.tier)).toEqual([0, 1, 2, 3])
    const counts = tiers.map(p => p.layers.length)
    expect(counts[0]).toBeGreaterThan(counts[1])
    expect(counts[1]).toBeGreaterThan(counts[2])
    expect(counts[2]).toBeGreaterThan(counts[3])
    expect(tiers[3].layers.map(l => l.type).sort()).toEqual(['click', 'thump'])
    expect(tiers[2].layers.every(l => l.essential)).toBe(true)
    expect(tiers[0].gain).toBe(1)
    expect(tiers[1].gain).toBeLessThan(tiers[0].gain)
    expect(tiers[3].gain).toBeLessThan(tiers[1].gain)
    // crowded by voices alone
    expect(at(0, 50).tier).toBe(0)
    expect(at(0, 60).tier).toBe(1)
    expect(at(0, 80).tier).toBe(2)
    expect(at(0, 90).tier).toBe(3)
    expect(at(0, 95, 96).layers.length).toBe(1)
    expect(at(0, 96, 96).layers).toHaveLength(0)
    for (let voices = 0; voices <= 96; voices += 8) expect(at(0, voices).layers.length).toBeLessThanOrEqual(96 - voices)
  })
})

interface Event { time: number, node: string, kind: 'start' | 'stop' | 'disconnect' }

function fakeContext(sampleRate = 48000) {
  const events: Event[] = [], nodes: FakeNode[] = []
  class Param {
    value = 0
    cancelled = 0
    setValueAtTime() { return this }
    linearRampToValueAtTime() { return this }
    exponentialRampToValueAtTime() { return this }
    setTargetAtTime() { return this }
    cancelScheduledValues() { this.cancelled++; return this }
  }
  class FakeNode {
    gain = new Param(); frequency = new Param(); Q = new Param(); pan = new Param(); threshold = new Param(); knee = new Param()
    ratio = new Param(); attack = new Param(); release = new Param()
    type = ''; curve: Float32Array | null = null; oversample = 'none'; loop = false; buffer: unknown = null
    onended: (() => void) | null = null
    connections: FakeNode[] = []; started = -1; stopped = Infinity; disconnected = 0
    constructor(public name: string) { nodes.push(this) }
    connect(node: FakeNode) { this.connections.push(node); return node }
    disconnect() { this.disconnected++; events.push({time: 0, node: this.name, kind: 'disconnect'}) }
    start(when = 0) { this.started = when; events.push({time: when, node: this.name, kind: 'start'}) }
    stop(when = 0) { this.stopped = Math.min(this.stopped, when); events.push({time: when, node: this.name, kind: 'stop'}) }
  }
  const context = {
    sampleRate, currentTime: 0, state: 'running', destination: new FakeNode('destination'),
    createGain: () => new FakeNode('gain'), createOscillator: () => new FakeNode('osc'), createBufferSource: () => new FakeNode('noise'),
    createBiquadFilter: () => new FakeNode('filter'), createWaveShaper: () => new FakeNode('shaper'), createDynamicsCompressor: () => new FakeNode('compressor'),
    createStereoPanner: () => new FakeNode('panner'),
    createBuffer: (channels: number, length: number, rate: number) => ({numberOfChannels: channels, length, sampleRate: rate, getChannelData: () => new Float32Array(length)}),
  }
  const sources = () => nodes.filter(n => n.name === 'osc' || n.name === 'noise')
  /** Largest number of sources sounding at once, from their scheduled starts and stops. */
  const concurrency = () => {
    const edges = sources().flatMap(n => [[n.started, 1], [Math.min(n.stopped, 1e9), -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
    let live = 0, most = 0
    for (const [, d] of edges) { live += d; most = Math.max(most, live) }
    return most
  }
  return {context: context as unknown as BaseAudioContext, nodes, events, sources, concurrency, end: () => sources().forEach(n => n.onended?.())}
}

describe('createImpactSound', () => {
  test('support check names the missing nodes', () => {
    expect(impactSoundSupported(fakeContext().context)).toBe(true)
    expect(impactSoundSupported({createGain() {}, createOscillator() {}} as unknown as BaseAudioContext)).toBe(false)
  })

  test('builds its chain on first use and releases voices as they end', () => {
    const fake = fakeContext(), engine = createImpactSound(fake.context)
    expect(fake.nodes).toHaveLength(1) // only the destination: nothing built before the first impact
    const result = engine.impact(base)
    expect(result.played).toBe(true)
    expect(result.layers).toBe(fake.sources().length)
    expect(engine.stats().voices).toBe(result.layers)
    expect(fake.sources().every(n => n.started >= 0 && Number.isFinite(n.stopped))).toBe(true)
    fake.end()
    expect(engine.stats().voices).toBe(0)
    // each ended voice detached its source, filter, gain and panner; none was released twice
    expect(fake.nodes.filter(n => ['osc', 'noise', 'filter', 'panner'].includes(n.name)).every(n => n.disconnected === 1)).toBe(true)
    fake.end()
    expect(fake.nodes.filter(n => n.name === 'osc').every(n => n.disconnected === 1)).toBe(true)
    // output chain: gate -> compressor -> pre-gain -> shaper -> master -> destination, soft ceiling below 1
    const shaper = fake.nodes.find(n => n.name === 'shaper')!
    expect(shaper.oversample).toBe('2x')
    expect(Math.max(...Array.from(shaper.curve!, Math.abs))).toBeLessThan(.9)
    expect(fake.nodes.find(n => n.name === 'destination')).toBeDefined()
    engine.dispose()
  })

  test('muted and zero-volume engines schedule nothing; unmuting restores sound', () => {
    const fake = fakeContext(), engine = createImpactSound(fake.context, {volume: 0})
    expect(engine.impact(base)).toMatchObject({played: false, reason: 'muted'})
    expect(fake.sources()).toHaveLength(0)
    engine.setVolume(.8)
    expect(engine.impact(base).played).toBe(true)
    const live = fake.sources().length
    engine.setMuted(true)
    expect(fake.sources().every(n => Number.isFinite(n.stopped))).toBe(true)
    expect(engine.impact(base)).toMatchObject({played: false, reason: 'muted'})
    expect(fake.sources()).toHaveLength(live)
    engine.setMuted(false)
    expect(engine.impact(base).played).toBe(true)
    engine.dispose()
  })

  test('a closed context refuses quietly and a throwing node never escapes', () => {
    const fake = fakeContext()
    ;(fake.context as unknown as {state: string}).state = 'closed'
    expect(createImpactSound(fake.context).impact(base)).toMatchObject({played: false, reason: 'closed'})
    const broken = fakeContext()
    broken.context.createOscillator = () => { throw new Error('device lost') }
    const engine = createImpactSound(broken.context)
    expect(() => engine.impact(base)).not.toThrow()
    expect(engine.stats().dropped).toBe(1)
  })

  test('dense hits degrade, never exceed the voice budget and are all reclaimed', () => {
    const fake = fakeContext(), engine = createImpactSound(fake.context, {maxVoices: 48})
    const results = Array.from({length: 60}, (_, i) => engine.impact({...base, seed: i, kind: (['bounce', 'merge', 'shatter'] as const)[i % 3]}, i * .01))
    expect(results[0].tier).toBe(0)
    expect(Math.max(...results.map(r => r.tier ?? 0))).toBe(3)
    expect(fake.concurrency()).toBeLessThanOrEqual(48)
    const stats = engine.stats()
    expect(stats.played + stats.dropped).toBe(60)
    expect(stats.load).toBeGreaterThan(5)
    fake.end()
    expect(engine.stats().voices).toBe(0)
    engine.dispose()
  })

  test('two or three near hits all play in full and duck the earlier low end', () => {
    const fake = fakeContext(), engine = createImpactSound(fake.context)
    const results = [0, .12, .31].map((t, i) => engine.impact({...base, seed: i + 1}, t))
    expect(results.map(r => r.tier)).toEqual([0, 0, 0])
    const low = fake.nodes.filter(n => n.name === 'gain' && n.gain.cancelled > 0)
    expect(low).toHaveLength(1)
    expect(low[0].gain.cancelled).toBe(3)
    engine.dispose()
  })

  test('dispose stops and disconnects everything, is idempotent and ends the engine', () => {
    const fake = fakeContext(), engine = createImpactSound(fake.context)
    engine.impact(base)
    engine.impact(base, .5)
    const built = fake.nodes.length
    engine.dispose()
    engine.dispose()
    expect(engine.stats().voices).toBe(0)
    expect(fake.sources().every(n => n.stopped === 0 && n.disconnected >= 1)).toBe(true)
    expect(fake.nodes.filter(n => ['gain', 'compressor', 'shaper'].includes(n.name)).every(n => n.disconnected >= 1)).toBe(true)
    expect(engine.impact(base)).toMatchObject({played: false, reason: 'disposed'})
    expect(fake.nodes).toHaveLength(built)
  })

  test('equal inputs schedule equal graphs', () => {
    const run = () => {
      const fake = fakeContext(), engine = createImpactSound(fake.context)
      engine.impact({...base, seed: 3, obliqueness: .6, materialA: 'ice', materialB: 'lava'}, 1)
      return fake.events.filter(e => e.kind !== 'disconnect')
    }
    expect(run()).toEqual(run())
  })
})
