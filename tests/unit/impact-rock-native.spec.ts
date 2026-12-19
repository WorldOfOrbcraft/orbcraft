import {afterEach, expect, test} from 'bun:test'
import {createImpactRockPainter, heatPixels, litPixels, rockField, rockLevel, rockLook, rockShape, type ImpactRockBody, type RockField} from '../../src/simulation/impactRock'
import {rockFieldJob} from '../../src/simulation/impactRock/pixels'
import {loadImpactRockKernel} from '../../src/simulation/impactRock/kernel'
import {IMPACT_ROCK_NATIVE_COLD_PIXELS, impactRockKernelStats, releaseImpactRockKernel, setImpactRockBackend, useImpactRockNative, type ImpactRockBackend} from '../../src/native/impactRock'

// 0.44: the kernel is a chunk loaded on demand; until it is, every bake runs the TypeScript passes.
expect(await loadImpactRockKernel()).toBe(true)
afterEach(() => setImpactRockBackend('auto'))

const KINDS = ['rock', 'lava', 'metal', 'ice', 'ocean'] as const
const lookOf = (kind: string) => rockLook({material: kind, color: '#386c54', accent: '#9bcf72', shadow: '#1c4035', atmosphere: .65})
const ARRAYS = ['cov', 'h', 'idx', 'nx', 'ny', 'nz', 'ar', 'ag', 'ab', 'ao', 'gloss', 'heat'] as const
const fnv = (a: ArrayBufferView, h = 0x811c9dc5) => {
  const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
  for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193) >>> 0
  return h
}
const hex = (x: number) => x.toString(16).padStart(8, '0')
const bake = (backend: ImpactRockBackend, shape: ReturnType<typeof rockShape>, kind: string, seed: number, R: number) => {
  setImpactRockBackend(backend)
  return rockField(shape, lookOf(kind), seed, R)
}
function identical(a: RockField, b: RockField, label: string) {
  expect(a.side).toBe(b.side)
  for (const key of ARRAYS) {
    const x = a[key], y = b[key]
    expect(x.length, label + ' ' + key).toBe(y.length)
    let differing = 0
    for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) differing++
    expect(differing, label + ' ' + key).toBe(0)
  }
}

// FNV-1a of every field array, of two lit bearings and of one heat layer, recorded from the TypeScript bake before
// the kernel existed. Both backends must reproduce them: same seeded layout, same values, same pixels.
const GOLDEN: Record<string, string> = {
  'rock-5': '84cd88c2 50d5aeed 2ee7bd76 82cdf0e9', 'rock-19': 'eae51e97 84a930f5 8656c5b5 15312885',
  'rock-64': '6d18ba12 c98e4dd2 6a63983f 4318858b', 'rock-150': 'a81318af 49fe4f69 7dea483e 349e00fc',
  'lava-19': 'c37e809d 1f5a2f4b 2acdbf11 1a86f6d3', 'lava-64': 'aa22653c 4c279661 fafee83a d692c73b',
  'metal-64': 'c0995cca 08fff125 811584fa 35998ee5', 'metal-150': '8a05fce9 053eaa34 e4e3eb9d 931311db',
  'ice-64': '5a0871b2 eea96c33 f2063157 36f1e861', 'ice-150': '473161df e8c1a14e b5ff615c 30de6f80',
  'ocean-19': 'e72d8d5d 30f34d35 9c50e03d e334b2c9', 'ocean-64': 'b281f0ec e758565b 1c7a5f72 7a66a165',
}

test('both backends reproduce the recorded TypeScript bake: fields, lit bearings and heat', () => {
  for (const backend of ['ts', 'wasm'] as const) for (const [key, want] of Object.entries(GOLDEN)) {
    const [kind, R] = key.split('-')
    const F = bake(backend, rockShape(4242 * 7919, 3, rockLevel(+R)), kind, 4242, +R)
    let h = 0x811c9dc5
    for (const k of ARRAYS) h = fnv(F[k], h)
    const got = [h, fnv(litPixels(F, -.48, -.62, .62)), fnv(litPixels(F, .7, -.1, .2)), fnv(heatPixels(F, t => [255 * t | 0, 128, 40], .22, 1))]
    expect(got.map(hex).join(' '), backend + ' ' + key).toBe(want)
  }
})

test('kernel and TypeScript agree bit for bit across materials, sizes, skins and fractional radii', () => {
  // Shape 186/6 keeps no surface skin (no crust, no craters); 4242 does. 2^(step/3) radii are what the painter bakes.
  for (const [seed, id] of [[4242, 3], [186, 6]] as const) for (const kind of KINDS) for (const R of [3, 2 ** (14 / 3), 31.7, 101.6]) {
    const shape = rockShape(seed, id, rockLevel(R))
    identical(bake('ts', shape, kind, seed, R), bake('wasm', shape, kind, seed, R), `${seed}/${id} ${kind} R${R}`)
  }
})

test('the job yields the same work in the same chunks, so per-frame budgets do not change', () => {
  const shape = rockShape(99, 4, 3), look = lookOf('lava')
  const trace = (backend: ImpactRockBackend) => {
    setImpactRockBackend(backend)
    const job = rockFieldJob(shape, look, 99, 90), work: number[] = []
    for (let r = job.next(); !r.done; r = job.next()) work.push(r.value)
    return work
  }
  const ts = trace('ts')
  expect(ts.length).toBeGreaterThan(20)
  expect(trace('wasm')).toEqual(ts)
})

test('interleaved and abandoned kernel jobs do not disturb each other', () => {
  setImpactRockBackend('wasm')
  const a = rockShape(5, 1, 3), b = rockShape(6, 2, 3)
  const ja = rockFieldJob(a, lookOf('rock'), 5, 80), jb = rockFieldJob(b, lookOf('ice'), 6, 70)
  // Abandoned halfway through its first pass, as when the painter evicts a job.
  const dropped = rockFieldJob(rockShape(7, 3, 3), lookOf('metal'), 7, 120)
  for (let i = 0; i < 12; i++) dropped.next()
  let ra = ja.next(), rb = jb.next()
  while (!ra.done || !rb.done) {
    if (!ra.done) ra = ja.next()
    if (!rb.done) { rb = jb.next(); if (!rb.done) rb = jb.next() }
  }
  identical(ra.value as RockField, bake('ts', a, 'rock', 5, 80), 'interleaved a')
  identical(rb.value as RockField, bake('ts', b, 'ice', 6, 70), 'interleaved b')
})

test('without WebAssembly the TypeScript passes run and give the same field', () => {
  const shape = rockShape(31, 1, 3), want = bake('ts', shape, 'rock', 31, 90)
  const saved = globalThis.WebAssembly
  // @ts-expect-error a realm without WebAssembly
  globalThis.WebAssembly = undefined
  try {
    setImpactRockBackend('wasm')
    expect(useImpactRockNative(1000)).toBe(false)
    identical(rockField(shape, lookOf('rock'), 31, 90), want, 'no wasm')
  } finally {globalThis.WebAssembly = saved}
})

test('auto compiles the kernel only for large sprites, then uses it for every size; ts never calls it', () => {
  releaseImpactRockKernel()
  setImpactRockBackend('auto')
  const cold = Math.ceil(Math.sqrt(IMPACT_ROCK_NATIVE_COLD_PIXELS))
  expect(useImpactRockNative(cold - 1)).toBe(false)
  expect(useImpactRockNative(cold)).toBe(true)
  rockField(rockShape(1, 1, 3), lookOf('rock'), 1, 12)
  expect(impactRockKernelStats().bytes).toBe(0)
  rockField(rockShape(1, 1, 3), lookOf('rock'), 1, 60)
  expect(impactRockKernelStats().bytes).toBeGreaterThan(0)
  expect(useImpactRockNative(8)).toBe(true)
  setImpactRockBackend('ts')
  const calls = impactRockKernelStats().calls
  rockField(rockShape(1, 1, 3), lookOf('rock'), 1, 60)
  expect(impactRockKernelStats().calls).toBe(calls)
})

test('memory: chunks keep the instance small at the default largest sprite, and inputs stay untouched', () => {
  releaseImpactRockKernel()
  setImpactRockBackend('wasm')
  const shape = rockShape(4242, 7, rockLevel(220)), outline = Float64Array.from(shape.outline), look = lookOf('lava')
  const before = JSON.stringify(look)
  rockField(shape, look, 4242, 220)
  const {bytes, dropped} = impactRockKernelStats()
  expect(bytes).toBeLessThanOrEqual(8 * 2 ** 20)
  expect(dropped).toBe(0)
  expect(Float64Array.from(shape.outline)).toEqual(outline)
  expect(JSON.stringify(look)).toBe(before)
})

test('the painter bakes its close-up fields through the kernel', () => {
  setImpactRockBackend('auto')
  const surface = () => {
    const ctx = new Proxy({}, {get: (_t, key) => key === 'getTransform' ? () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})
      : key === 'createImageData' ? (w: number, h: number) => ({data: new Uint8ClampedArray(w * h * 4)})
      : key === 'createLinearGradient' || key === 'createRadialGradient' ? () => ({addColorStop() {}})
      : key === 'globalAlpha' ? 1 : () => {}, set: () => true})
    return {width: 1, height: 1, getContext: () => ctx} as unknown as OffscreenCanvas
  }
  const painter = createImpactRockPainter({createCanvas: () => surface(), bakeBudget: Infinity})
  const body: ImpactRockBody = {id: 2, seed: 4242, material: 'rock', color: '#386c54'}
  const calls = impactRockKernelStats().calls
  painter.draw(surface().getContext('2d') as unknown as CanvasRenderingContext2D, body, 0, 0, 120)
  expect(painter.stats.fields).toBe(1)
  expect(impactRockKernelStats().calls).toBeGreaterThan(calls)
})

test('explicit bakes keep their backend when another caller changes the default', () => {
  const R = 30, seed = 590, shape = rockShape(seed, 2, rockLevel(R)), look = lookOf('ice')
  for (const ambient of ['ts', 'wasm'] as const) {
    setImpactRockBackend(ambient)
    const count = impactRockKernelStats().calls
    const reference = rockField(shape, look, seed, R, 'ts')
    expect(impactRockKernelStats().calls).toBe(count)
    const native = rockField(shape, look, seed, R, 'wasm')
    expect(impactRockKernelStats().calls).toBeGreaterThan(count)
    identical(reference, native, ambient)
  }
})
