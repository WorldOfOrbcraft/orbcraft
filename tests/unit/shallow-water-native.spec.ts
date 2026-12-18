// native/compute/shallow_water.rs against the TypeScript substep of src/simulation/planetForces/fluid.ts: every word of
// h, u and v, the returned model time, dtMax, the volume and `live` must be identical after every step, across
// velocity, volume, bed edits, overtopping of coasts, polar rows, the substep cap, forcing, snapshots, backend switches
// and layers of different bodies interleaved on the one shared instance.
import {afterEach, expect, test} from 'bun:test'
import {createPlanetForces} from '../../src/simulation/planetForces'
import {createForceGrid} from '../../src/simulation/planetForces/grid'
import {createFluidLayer, type FluidForcing, type FluidLayer, type FluidSettings} from '../../src/simulation/planetForces/fluid'
import {hasWasm} from '../../src/native/compute'
import {releaseShallowWaterKernel, setShallowWaterBackend, shallowWaterKernelStats, useShallowWaterNative, type ShallowWaterBackend} from '../../src/native/shallowWater'

afterEach(() => setShallowWaterBackend('auto'))

const EARTH: FluidSettings = {gravity: 9.81, rotation: 7.2921e-5, density: 1025, drag: .0025, dampingS: 86400}
const LAVA: FluidSettings = {gravity: 3.7, rotation: 0, density: 2700, drag: .01, dampingS: 0}

function continents(W: number, H: number, seed = 0) {
  const e = new Float32Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const lon = (-180 + (x + .5) * 360 / W) * Math.PI / 180, lat = (90 - (y + .5) * 180 / H) * Math.PI / 180
    const v = Math.sin(2 * lon + 1 + seed) * Math.cos(lat * 3) + .6 * Math.sin(5 * lon - 2 * lat) + .4 * Math.cos(3 * lat + lon * 7 + seed) - .55
    e[y * W + x] = v > 0 ? 2500 * v : 4500 * v - 200
  }
  return e
}

function bump(f: FluidLayer, W: number, H: number, cx: number, cy: number, r: number, a: number) {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = Math.min(Math.abs(x - cx), W - Math.abs(x - cx)), dy = y - cy, d2 = (dx * dx + dy * dy) / (r * r)
    if (d2 < 4) {const i = y * W + x; if (f.h[i] > 0 || a > 0) f.h[i] += a * Math.exp(-d2)}
  }
  f.live = true
}

function forcing(W: number, H: number, t: number, parts: 'all' | 'stress' | 'pressure' = 'all'): FluidForcing {
  const N = W * H, p = new Float32Array(N), e = new Float32Array(N), n = new Float32Array(N)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, dx = (x - W * .3 - t) / (W * .05), dy = (y - H * .4) / (H * .08), r = Math.exp(-(dx * dx + dy * dy))
    p[i] = -4000 * r; e[i] = -2 * dy * r; n[i] = 2 * dx * r
  }
  return {pressure: parts === 'stress' ? null : p, tauE: parts === 'pressure' ? null : e, tauN: parts === 'pressure' ? null : n}
}

/** One scripted scenario; returns the trace of every observable after every call. */
type Script = (backend: () => void) => {h: Float64Array, u: Float32Array, v: Float32Array, log: number[]}[]

function words(a: ArrayBufferView) {return new Uint32Array(a.buffer, a.byteOffset, a.byteLength / 4)}
function same(a: ArrayBufferView, b: ArrayBufferView, what: string) {
  const x = words(a), y = words(b)
  expect(x.length).toBe(y.length)
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) throw Error(`${what}: first difference at word ${i}`)
}

function compare(script: Script, native: ShallowWaterBackend = 'wasm') {
  setShallowWaterBackend('ts')
  const ref = script(() => {})
  setShallowWaterBackend(native)
  const calls = shallowWaterKernelStats().calls
  const got = script(() => {})
  if (native === 'wasm') expect(shallowWaterKernelStats().calls).toBeGreaterThan(calls)
  expect(got.length).toBe(ref.length)
  ref.forEach((r, k) => {
    same(got[k].h, r.h, `h after call ${k}`); same(got[k].u, r.u, `u after call ${k}`); same(got[k].v, r.v, `v after call ${k}`)
    expect(got[k].log).toEqual(r.log)
  })
  return ref
}

function trace(f: FluidLayer) {return {h: f.h.slice(), u: f.u.slice(), v: f.v.slice(), log: [f.dtMax, f.volume(), +f.live]}}

const skip = !hasWasm()

test.skipIf(skip)('substeps with rotation, drag and full forcing match the TypeScript reference word for word', () => {
  const W = 128, H = 64
  const ref = compare(() => {
    const g = createForceGrid(W, H, 6371008.8), bed = continents(W, H), f = createFluidLayer(g, EARTH), out = []
    f.rest(bed, 0)
    bump(f, W, H, 40, 30, 4, 300)
    for (let k = 0; k < 12; k++) {
      const done = f.step(5000 / 30, bed, k % 3 ? forcing(W, H, k) : null, 64)
      out.push({...trace(f), log: [...trace(f).log, done]})
    }
    return out
  })
  // the scenario moves water and conserves it
  expect(ref.at(-1)!.u.some(x => x !== 0)).toBe(true)
  expect(Math.abs(ref.at(-1)!.log[1] / ref[0].log[1] - 1)).toBeLessThan(1e-12)
})

test.skipIf(skip)('overtopped coasts, drying cells, polar rows, bed edits and the substep cap match', () => {
  const W = 96, H = 48
  compare(() => {
    const g = createForceGrid(W, H, 3389.5e3), bed = continents(W, H, 2), f = createFluidLayer(g, EARTH), out = []
    f.rest(bed, 0)
    // a wall of water onto land and a mound at each pole (strided reduced rows)
    bump(f, W, H, 10, 20, 6, 3000); bump(f, W, H, 50, 1, 8, 800); bump(f, W, H, 70, H - 2, 8, 800)
    // a pushed band of thin water, as the tsunami gesture writes velocities: the first substep's bound does not know
    // these speeds, so the positivity limiter has to scale outgoing fluxes (both signs, both face kinds)
    for (let y = 18; y < 30; y++) for (let x = 30; x < 60; x++) {
      const i = y * W + x
      f.h[i] = Math.max(f.h[i], 2 + (x % 5)); f.u[i] = (y % 2 ? 1 : -1) * 900; f.v[i] = (x % 2 ? 1 : -1) * 700
    }
    for (let k = 0; k < 14; k++) {
      if (k === 4) {for (let i = 0; i < W * H; i += 7) bed[i] += 150; f.bedChanged = true}
      if (k === 8) {for (let i = 3 * W; i < 5 * W; i++) bed[i] -= 400; f.bedChanged = true}
      // k 10..: far more model time than 2 substeps allow (slow motion)
      const done = f.step(k >= 10 ? 1e6 : 900, bed, k % 2 ? forcing(W, H, k, 'stress') : forcing(W, H, k, 'pressure'), k >= 10 ? 2 : 64)
      out.push({...trace(f), log: [...trace(f).log, done]})
    }
    return out
  })
})

test.skipIf(skip)('a replaced bed array, snapshots restored twice and zero-length steps match', () => {
  const W = 64, H = 32
  compare(() => {
    const g = createForceGrid(W, H, 6371008.8), f = createFluidLayer(g, LAVA), out = []
    let bed = continents(W, H, 1)
    f.rest(bed, -500)
    bump(f, W, H, 20, 16, 3, 900)
    f.step(2000, bed, null, 64)
    const restore = f.snapshot()
    for (let pass = 0; pass < 2; pass++) {
      restore()
      for (let k = 0; k < 5; k++) {out.push({...trace(f), log: [...trace(f).log, f.step(k === 2 ? 0 : 1500, bed, null, 64)]})}
    }
    bed = bed.slice(); bed[100] += 3000
    for (let k = 0; k < 3; k++) out.push({...trace(f), log: [...trace(f).log, f.step(1500, bed, null, 64)]})
    return out
  })
})

test.skipIf(skip)('switching backends between steps and interleaving bodies on one instance match separate TypeScript runs', () => {
  const run = (mode: 'ts' | 'mixed') => {
    const grids = [[128, 64, 6371008.8, EARTH, 0], [64, 32, 1737.4e3, LAVA, 3], [128, 64, 2439.7e3, EARTH, 5]] as const
    const layers = grids.map(([W, H, R, s, seed]) => {
      const bed = continents(W, H, seed), f = createFluidLayer(createForceGrid(W, H, R), s)
      f.rest(bed, 0); bump(f, W, H, W / 3, H / 2, 3, 500)
      return {f, bed, W, H}
    })
    const out = []
    for (let k = 0; k < 9; k++) for (const [q, {f, bed, W, H}] of layers.entries()) {
      if (mode === 'mixed') setShallowWaterBackend((k + q) % 4 === 3 ? 'ts' : 'wasm')
      if (k === 5 && q === 1) {bed[200] += 800; f.bedChanged = true}
      if (k === 6 && q === 2) releaseShallowWaterKernel()
      f.step(1200, bed, q === 0 ? forcing(W, H, k) : null, 64)
      out.push(trace(f))
    }
    return out
  }
  setShallowWaterBackend('ts')
  const ref = run('ts'), got = run('mixed')
  ref.forEach((r, k) => {same(got[k].h, r.h, `h ${k}`); same(got[k].u, r.u, `u ${k}`); same(got[k].v, r.v, `v ${k}`); expect(got[k].log).toEqual(r.log)})
})

test('the TypeScript path stays available and auto keeps tiny grids on it', () => {
  setShallowWaterBackend('ts')
  expect(useShallowWaterNative(1 << 20)).toBe(false)
  setShallowWaterBackend('auto')
  expect(useShallowWaterNative(16 * 8)).toBe(false)
  expect(useShallowWaterNative(512 * 256)).toBe(hasWasm())
  // too large to keep an instance between frames: auto stays on TypeScript, an explicit 'wasm' still runs the kernel
  expect(useShallowWaterNative(2048 * 1024)).toBe(false)
  setShallowWaterBackend('wasm')
  expect(useShallowWaterNative(2048 * 1024)).toBe(hasWasm())
})

test('an explicit solver backend belongs to its planet across interleaved steps and resets', () => {
  const options = {width: 64, height: 32, radiusM: 6_371_008.8}
  const reference = createPlanetForces({...options, backend: 'ts'})
  const native = createPlanetForces({...options, backend: 'wasm'})
  const event = {kind: 'impact', lon: 179.8, lat: -12, radiusDeg: 8, strength: 1} as const
  for (const ambient of ['ts', 'wasm'] as const) {
    setShallowWaterBackend(ambient)
    for (const f of [reference, native]) {f.reset(); f.apply(event)}
    for (const dt of [.02, .04, .03]) {
      const count = shallowWaterKernelStats().calls
      reference.step(dt)
      expect(shallowWaterKernelStats().calls).toBe(count)
      native.step(dt)
      expect(shallowWaterKernelStats().calls).toBeGreaterThan(count)
      expect(native.water).toEqual(reference.water)
      expect(native.wave).toEqual(reference.wave)
      expect(native.fluidVolume()).toBe(reference.fluidVolume())
    }
  }
})
