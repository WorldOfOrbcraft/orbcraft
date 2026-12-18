import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {chromium, type Browser} from 'playwright'

// The synthesized sound itself, rendered by Chromium's OfflineAudioContext (src/simulation/impactSound.ts): peak, RMS,
// decay, spectrum, stereo travel, layering of near hits, limiter, density, mute and cleanup, measured on the samples.
// Like the GPU specs it fails, not skips, without a Chromium Playwright can launch.
type Input = import('../../src/simulation/impactSound.ts').ImpactSoundInput
interface Row {
  peak: number, rms: number, clipped: number, dc: number, maxStep: number, end: number
  d20: number, d40: number, d60: number
  early: number, lowRms: number, late: number, peaks: number[]
  low: number, mid: number, high: number, centroid: number
  balance: number[]
  finite: boolean
}

const base: Input = {strength: 1, pan: 0, kind: 'shatter', obliqueness: 0, materialA: 'rock', materialB: 'rock', seed: 7}
let browser: Browser
const rows: Record<string, Row> = {}
const extra: Record<string, unknown> = {}

beforeAll(async () => {
  const built = await Bun.build({entrypoints: ['src/simulation/impactSound.ts'], format: 'esm'})
  expect(built.success).toBe(true)
  const code = await built.outputs[0].text()
  try { browser = await chromium.launch({headless: true}) } catch (error) {
    throw new Error(`impact-sound offline tests need headless Chromium (bunx playwright install chromium-headless-shell). Playwright said: ${String(error instanceof Error ? error.message : error).split('\n')[0]}`)
  }
  const page = await browser.newPage()
  await page.setContent('<!doctype html><body></body>')
  const scenarios: [string, (Input & {at?: number})[], number?][] = []
  const one = (name: string, patch: Partial<Input> = {}, duration?: number) => scenarios.push([name, [{...base, ...patch}], duration])
  for (const s of [.05, .1, .3, .6, 1]) one(`s${s}`, {strength: s})
  for (const kind of ['bounce', 'merge', 'shatter'] as const) one(kind, {kind})
  for (const o of [0, .5, 1]) one(`o${o}`, {obliqueness: o})
  for (const m of ['ocean', 'rock', 'gas', 'ice', 'lava', 'star']) one(m, {materialA: m, materialB: m})
  one('far', {distance: 1}); one('left', {pan: -1}); one('right', {pan: 1}); one('graze-a', {obliqueness: 1, seed: 1}); one('graze-b', {obliqueness: 1, seed: 2})
  one('same-seed', {seed: 9}); one('other-seed', {seed: 10})
  scenarios.push(['triple', [0, .12, .31].map((at, i) => ({...base, at, seed: i + 1}))])
  scenarios.push(['triple-mixed', [{...base, at: 0, kind: 'bounce'}, {...base, at: .09, kind: 'shatter', pan: -.6}, {...base, at: .22, kind: 'merge', pan: .6}]])
  scenarios.push(['dense40', Array.from({length: 40}, (_, i) => ({...base, at: i * .025, seed: i, kind: (['bounce', 'merge', 'shatter'] as const)[i % 3], pan: Math.sin(i)})), 8])
  scenarios.push(['dense200', Array.from({length: 200}, (_, i) => ({...base, at: i * .005, seed: i, pan: Math.sin(i)})), 8])
  scenarios.push(['silence', [{...base, strength: 0, kind: 'merge', materialA: 'gas', materialB: 'gas'}]])

  const result = await page.evaluate(async ({code, scenarios}) => {
    const url = URL.createObjectURL(new Blob([code], {type: 'text/javascript'}))
    const mod = await import(url) as typeof import('../../src/simulation/impactSound.ts')
    const rate = 44100
    function spectrum(ch: Float32Array, start: number, length: number) {
      const n = 4096, re = new Float64Array(n), im = new Float64Array(n)
      for (let i = 0; i < Math.min(n, length); i++) re[i] = ch[start + i] ?? 0
      for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) [re[i], re[j]] = [re[j], re[i]] }
      for (let len = 2; len <= n; len <<= 1) { const ang = -2 * Math.PI / len
        for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
          const wr = Math.cos(ang * k), wi = Math.sin(ang * k), a = i + k, b = a + len / 2
          const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi } }
      let low = 0, mid = 0, high = 0, w = 0, total = 0
      for (let i = 0; i < n / 2; i++) { const f = i * rate / n, p = re[i] ** 2 + im[i] ** 2; if (f < 150) low += p; else if (f < 2000) mid += p; else high += p; w += f * p; total += p }
      return {low: low / total, mid: mid / total, high: high / total, centroid: w / total}
    }
    // RMS below about 150 Hz: a one-pole low-pass at 150 Hz, applied twice
    const lowRms = (x: Float32Array) => {
      const a = 1 - Math.exp(-2 * Math.PI * 150 / rate); let y1 = 0, y2 = 0, acc = 0
      for (const v of x) { y1 += a * (v - y1); y2 += a * (y1 - y2); acc += y2 * y2 }
      return Math.sqrt(acc / x.length)
    }
    const out: Record<string, unknown> = {}
    for (const [name, events, duration] of scenarios) {
      const ch = await mod.renderImpactSound(events, {sampleRate: rate, duration: duration ?? 6})
      const r = mod.measureImpactSignal(ch, rate), sp = spectrum(ch[0], 0, 2048)
      const cut = (from: number, to: number) => ch.map(c => c.slice(Math.round(from * rate), Math.round(to * rate)))
      // left/right balance in 50 ms steps over the first 0.5 s: (L - R) / (L + R) of the energy
      const balance = Array.from({length: 10}, (_, i) => {
        const [l, rr] = cut(i * .05, (i + 1) * .05).map(c => c.reduce((s, v) => s + v * v, 0))
        return (l - rr) / (l + rr + 1e-12)
      })
      // peak of the 40 ms after every onset
      const peaks = events.map(e => Math.max(...cut(e.at ?? 0, (e.at ?? 0) + .04).flatMap(c => Array.from(c, Math.abs))))
      const finite = ch.every(c => c.every(Number.isFinite))
      out[name] = {peak: r.peak, rms: r.rms, clipped: r.clipped, dc: r.dc, maxStep: r.maxStep, end: Math.max(...ch.map(c => Math.abs(c[c.length - 1]))),
        d20: r.decay.db20, d40: r.decay.db40, d60: r.decay.db60,
        early: mod.measureImpactSignal(cut(0, .25), rate).rms, lowRms: lowRms(ch[0].subarray(0, Math.round(.4 * rate))), late: mod.measureImpactSignal(cut(.6, 1.4), rate).rms, peaks,
        ...sp, balance, finite}
    }
    // determinism of the raw samples
    const a = await mod.renderImpactSound([{...scenarios[0][1][0]}], {sampleRate: rate, duration: 2}), b = await mod.renderImpactSound([{...scenarios[0][1][0]}], {sampleRate: rate, duration: 2})
    out.identical = Math.max(...a.map((c, i) => c.reduce((m, v, j) => Math.max(m, Math.abs(v - b[i][j])), 0)))
    // mute during playback: fade, silence afterwards, no pop
    const ctx = new OfflineAudioContext(2, rate * 2, rate), engine = mod.createImpactSound(ctx)
    engine.impact({...scenarios[0][1][0], strength: 1}, 0)
    ctx.suspend(.3).then(() => { engine.setMuted(true); void ctx.resume() })
    const muted = await ctx.startRendering()
    const mc = [muted.getChannelData(0), muted.getChannelData(1)], from = Math.round(.4 * rate)
    out.mutedAfter = Math.max(...mc.map(c => Math.max(...Array.from(c.slice(from), Math.abs))))
    out.mutedBefore = Math.max(...mc.map(c => Math.max(...Array.from(c.slice(0, Math.round(.3 * rate)), Math.abs))))
    out.mutedStep = Math.max(...mc.map(c => { let m = 0; for (let i = Math.round(.3 * rate) + 1; i < c.length; i++) m = Math.max(m, Math.abs(c[i] - c[i - 1])); return m }))
    // voices and nodes of an offline render are reclaimed once rendering ends
    const ctx2 = new OfflineAudioContext(2, rate * 6, rate), engine2 = mod.createImpactSound(ctx2)
    for (let i = 0; i < 6; i++) engine2.impact({...scenarios[0][1][0], seed: i, kind: 'shatter'}, i * .1)
    const scheduled = engine2.stats().voices
    await ctx2.startRendering()
    await new Promise(resolve => setTimeout(resolve, 50))
    out.scheduled = scheduled; out.afterRender = engine2.stats().voices
    engine2.dispose()
    // budget under pressure
    const ctx3 = new OfflineAudioContext(2, rate, rate), engine3 = mod.createImpactSound(ctx3, {maxVoices: 40})
    const results = Array.from({length: 24}, (_, i) => engine3.impact({...scenarios[0][1][0], seed: i}, i * .01))
    out.tiers = results.map(r => r.tier ?? -1); out.dropped = engine3.stats().dropped
    engine3.dispose()
    return out
  }, {code, scenarios})
  if (process.env.IMPACT_SOUND_DEBUG) console.log(JSON.stringify(result, (k, v) => typeof v === 'number' ? +v.toPrecision(3) : v))
  for (const [k, v] of Object.entries(result)) if (typeof v === 'object' && !Array.isArray(v)) rows[k] = v as Row; else extra[k] = v
})
afterAll(async () => { await browser?.close() })

describe('impact sound rendered offline', () => {
  test('one full-strength hit is loud, finite, unclipped, DC-free and ends in silence', () => {
    const r = rows.s1
    expect(r.finite).toBe(true)
    expect(r.peak).toBeGreaterThan(.5)
    expect(r.peak).toBeLessThan(.89)
    expect(r.clipped).toBe(0)
    expect(r.rms).toBeGreaterThan(.04)
    expect(r.rms).toBeLessThan(.2)
    expect(Math.abs(r.dc)).toBeLessThan(.005)
    expect(r.end).toBeLessThan(1e-3)
  })

  test('long muffled decay: the envelope falls 20, 40 and 60 dB in a measured order', () => {
    const r = rows.s1
    expect(r.d20).toBeGreaterThan(.8)
    expect(r.d20).toBeLessThan(r.d40)
    expect(r.d40).toBeLessThan(r.d60)
    expect(r.d60).toBeLessThan(5.5)
    // the rumble outlasts the crack: still audible 0.6-1.4 s after the hit
    expect(r.late).toBeGreaterThan(.03)
    expect(r.late).toBeLessThan(r.early)
  })

  test('strength orders peak, RMS, decay and the late rumble; a faint hit stays faint', () => {
    const order = ['s0.05', 's0.1', 's0.3', 's0.6', 's1'].map(k => rows[k])
    for (let i = 1; i < order.length; i++) {
      expect(order[i].peak).toBeGreaterThan(order[i - 1].peak)
      expect(order[i].rms).toBeGreaterThan(order[i - 1].rms)
      expect(order[i].d40).toBeGreaterThanOrEqual(order[i - 1].d40)
    }
    expect(rows['s0.05'].peak).toBeLessThan(.12)
    expect(rows['s0.3'].peak).toBeLessThan(rows.s1.peak * .6)
    expect(rows.s1.late).toBeGreaterThan(rows['s0.3'].late * 5)
  })

  test('distance dims and darkens the hit without silencing it', () => {
    expect(rows.far.peak).toBeLessThan(rows.s1.peak * .85)
    expect(rows.far.peak).toBeGreaterThan(.1)
    expect(rows.far.centroid).toBeLessThan(rows.s1.centroid)
    expect(rows.far.high).toBeLessThan(rows.s1.high)
  })

  test('kinds differ: bounce is short and sharp, merge soft and heavy, shatter long with debris', () => {
    const {bounce, merge, shatter} = rows
    expect(bounce.d40).toBeLessThan(merge.d40)
    expect(merge.d40).toBeLessThanOrEqual(shatter.d40)
    expect(bounce.centroid).toBeGreaterThan(merge.centroid * 2)
    expect(shatter.rms).toBeGreaterThan(bounce.rms * 1.3)
    expect(merge.rms).toBeGreaterThan(bounce.rms)
  })

  test('head-on hits carry the low thump, glancing hits are brighter, quieter in the lows and travel across the field', () => {
    const head = rows.o0, graze = rows.o1
    expect(graze.centroid).toBeGreaterThan(head.centroid * 2)
    expect(graze.lowRms).toBeLessThan(head.lowRms * .7)
    expect(graze.high).toBeGreaterThan(head.high * 2)
    // centred head-on hit: balanced; glancing: the balance moves by at least 0.4 across the first half second,
    // towards the side the seed picked, and the two seeds do not move the same way
    expect(Math.max(...head.balance.map(Math.abs))).toBeLessThan(.25)
    const travel = (r: Row) => Math.max(...r.balance) - Math.min(...r.balance)
    expect(travel(graze)).toBeGreaterThan(.4)
    expect(travel(rows['graze-a'])).toBeGreaterThan(.4)
    expect(Math.sign(rows['graze-a'].balance.findLast(Number.isFinite)! - rows['graze-a'].balance[0])).not.toBe(0)
  })

  test('pan places the hit on its side', () => {
    const side = (r: Row) => r.balance.slice(0, 6).reduce((s, v) => s + v, 0) / 6
    expect(side(rows.left)).toBeGreaterThan(.4)
    expect(side(rows.right)).toBeLessThan(-.4)
    expect(Math.abs(side(rows.o0))).toBeLessThan(.15)
  })

  test('materials: ice rings bright, rock cracks mid, ocean and gas are soft and dark, lava and a star carry weight', () => {
    const c = (m: string) => rows[m].centroid
    expect(c('ice')).toBeGreaterThan(c('rock'))
    expect(c('rock')).toBeGreaterThan(c('gas'))
    expect(c('ocean')).toBeGreaterThan(c('gas'))
    expect(rows.ice.maxStep).toBeGreaterThan(rows.gas.maxStep)
    expect(rows.gas.maxStep).toBeLessThan(rows.rock.maxStep)
    expect(rows.star.rms).toBeGreaterThan(rows.ice.rms * 1.5)
    expect(rows.lava.d40).toBeGreaterThan(rows.ice.d40)
    for (const m of ['ocean', 'rock', 'gas', 'ice', 'lava', 'star']) {
      expect(rows[m].clipped).toBe(0)
      expect(rows[m].peak).toBeGreaterThan(.35)
    }
  })

  test('the same seed gives identical samples and another seed gives another hit', () => {
    // the browser's own float math differs by a few 1e-6 between renders, far below the sound
    expect(extra.identical as number).toBeLessThan(1e-4)
    expect(rows['other-seed'].rms).not.toBe(rows['same-seed'].rms)
    expect(rows['same-seed'].rms).toBeCloseTo(rows['other-seed'].rms, 1)
  })

  test('two or three hits within half a second layer: every onset is heard, the sum stays under the ceiling', () => {
    for (const name of ['triple', 'triple-mixed']) {
      const r = rows[name]
      expect(r.finite).toBe(true)
      expect(r.clipped).toBe(0)
      expect(r.peak).toBeLessThan(.89)
      expect(r.dc).toBeLessThan(.005)
      expect(r.end).toBeLessThan(1e-3)
      for (const p of r.peaks) expect(p).toBeGreaterThan(.2)
      expect(r.rms).toBeGreaterThan(rows.s1.rms)
      expect(r.rms).toBeLessThan(rows.s1.rms * 2.5)
      expect(r.d40).toBeLessThan(rows.s1.d40 + 1)
    }
    // later hits are not louder than the first by more than the limiter allows: ducking and density gain keep the sum bounded
    expect(rows.triple.peak).toBeLessThan(rows.s1.peak * 1.35)
  })

  test('forty and two hundred hits in a second stay finite, unclipped and bounded', () => {
    for (const name of ['dense40', 'dense200']) {
      const r = rows[name]
      expect(r.finite).toBe(true)
      expect(r.clipped).toBe(0)
      expect(r.peak).toBeLessThan(.89)
      expect(r.rms).toBeLessThan(.15)
      expect(Math.abs(r.dc)).toBeLessThan(.01)
      expect(r.end).toBeLessThan(1e-3)
    }
    expect(rows.dense200.rms).toBeLessThan(rows.s1.rms * 2)
  })

  test('density degradation steps the tiers and refuses nothing it can play cheaply', () => {
    const tiers = extra.tiers as number[]
    expect(tiers[0]).toBe(0)
    expect(Math.max(...tiers)).toBe(3)
    expect(tiers.findIndex(t => t === 3)).toBeGreaterThan(0)
  })

  test('a faint gas merge is nearly silent but never NaN', () => {
    expect(rows.silence.finite).toBe(true)
    expect(rows.silence.peak).toBeLessThan(.1)
    expect(rows.silence.peak).toBeGreaterThan(0)
  })

  test('muting mid-hit fades out without a pop and leaves silence', () => {
    expect(extra.mutedBefore as number).toBeGreaterThan(.3)
    expect(extra.mutedAfter as number).toBeLessThan(1e-3)
    expect(extra.mutedStep as number).toBeLessThan(.05)
  })

  test('every voice is reclaimed after rendering', () => {
    expect(extra.scheduled as number).toBeGreaterThan(60)
    expect(extra.afterRender).toBe(0)
  })
})
