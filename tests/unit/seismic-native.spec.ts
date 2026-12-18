// native/compute/seismic.rs against the TypeScript substep of src/simulation/planetForces/seismic.ts: every word of w
// and wt, the returned model time, the clock, the pending count, `live` and the shake field must be identical after
// every step, across the substep cap, sources due between substeps (same cell and same time in queue order), polar
// rows, the date line, widths that are not a multiple of the SIMD width, rest and recovery, snapshots, backend
// switches, bodies of different sizes interleaved on the one shared instance, a host without WebAssembly and the
// planet-force simulation of every material (gas and star have no seismic field).
import {afterEach, expect, test} from 'bun:test'
import {createPlanetForces} from '../../src/simulation/planetForces'
import {createForceGrid} from '../../src/simulation/planetForces/grid'
import {createSeismicField, type SeismicField, type SeismicSource} from '../../src/simulation/planetForces/seismic'
import {hasWasm} from '../../src/native/compute'
import {releaseSeismicKernel, seismicKernelStats, seismicRows, setSeismicBackend, useSeismicNative, SEISMIC_BYTES_PER_CELL, type SeismicBackend} from '../../src/native/seismic'

afterEach(() => setSeismicBackend('auto'))
const EARTH_R = 6371008.8, FRAME = 28 * Math.PI / 180 * EARTH_R / 3500 / 30
const skip = !hasWasm()

function words(a: Float32Array) {return new Uint32Array(a.buffer, a.byteOffset, a.length)}
function same(a: Float32Array, b: Float32Array, what: string) {
  const x = words(a), y = words(b)
  expect(x.length).toBe(y.length)
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) throw Error(`${what}: word ${i} differs (${a[i]} vs ${b[i]})`)
}

interface Trace {w: Float32Array, wt: Float32Array, shake: Float32Array, log: number[]}
function trace(f: SeismicField, done: number): Trace {
  const shake = new Float32Array(f.w.length)
  const peak = f.shake(shake, 1)
  return {w: f.w.slice(), wt: f.wt.slice(), shake, log: [done, f.clock, f.pending, f.live ? 1 : 0, peak]}
}
function compare(a: Trace[], b: Trace[]) {
  expect(a.length).toBe(b.length)
  a.forEach((t, k) => {
    expect(b[k].log).toEqual(t.log)
    same(t.w, b[k].w, `w after call ${k}`); same(t.wt, b[k].wt, `wt after call ${k}`); same(t.shake, b[k].shake, `shake after call ${k}`)
  })
}
/** Runs the script on the TypeScript path and on the kernel (with the kernel actually used) and compares the traces. */
function both(script: (select: (b: SeismicBackend) => void) => Trace[]) {
  setSeismicBackend('ts')
  const calls = seismicKernelStats().calls
  const ts = script(() => setSeismicBackend('ts'))
  expect(seismicKernelStats().calls).toBe(calls)
  setSeismicBackend('wasm')
  const wasm = script(setSeismicBackend)
  expect(seismicKernelStats().calls).toBeGreaterThan(calls)
  compare(ts, wasm)
}

/** A patch of cells around (cx, cy) with dv, wrapping across the date line. */
function patch(W: number, H: number, cx: number, cy: number, r: number, dv: number, atS = 0): SeismicSource[] {
  const out: SeismicSource[] = []
  for (let y = Math.max(0, cy - r); y <= Math.min(H - 1, cy + r); y++) for (let dx = -r; dx <= r; dx++) {
    const x = ((cx + dx) % W + W) % W
    if (dx * dx + (y - cy) ** 2 <= r * r) out.push({i: y * W + x, atS, dv: dv * (1 - .3 * Math.abs(dx) / (r + 1))})
  }
  return out
}
/** A rupture: cells fired one after another along a row, some sharing a cell and a time. */
function rupture(W: number, y: number, x0: number, n: number, every: number, dv: number): SeismicSource[] {
  const out: SeismicSource[] = []
  for (let j = 0; j < n; j++) {
    const i = y * W + (x0 + j) % W, atS = (j + 1) * every
    out.push({i, atS, dv}, {i, atS, dv: -.37 * dv})
  }
  return out
}

test('auto uses the kernel from 64 x 32 cells and only within its memory bound', () => {
  expect(useSeismicNative(64 * 32 - 1, 'auto')).toBe(false)
  expect(useSeismicNative(64 * 32, 'auto')).toBe(hasWasm())
  expect(useSeismicNative(64 * 32, 'ts')).toBe(false)
  expect(useSeismicNative((128 * 1024 * 1024) / SEISMIC_BYTES_PER_CELL + 1, 'auto')).toBe(false)
  expect(() => seismicRows(8, 1, [5], [0], [0], [0])).toThrow(RangeError)
})

for (const [W, H] of [[128, 64], [97, 48], [66, 33], [130, 6], [4, 2]] as const) {
  test.skipIf(skip)(`${W} x ${H}: multi-substep frames, timed sources, poles and the date line match bit for bit`, () => {
    both(() => {
      const g = createForceGrid(W, H, EARTH_R), f = createSeismicField(g, 3500, 150), out: Trace[] = []
      f.add([...patch(W, H, 0, Math.floor(H / 2), 3, .6), ...patch(W, H, W - 1, 0, 2, -.4), ...patch(W, H, W >> 1, H - 1, 2, .3)])
      f.add([...rupture(W, Math.floor(H / 3), W - 5, 40, 3, .25), {i: 0, atS: 0, dv: .1}, {i: W * H - 1, atS: 7, dv: .2}, {i: W * H - 1, atS: 7, dv: -.05}])
      // k 5: nothing to do; 9: the substep cap; 11: a fractional cap (the loop runs ceil(cap) substeps); 23: a zero cap
      for (let k = 0; k < 24; k++) {
        const cap = k === 9 ? 3 : k === 11 ? 2.5 : k === 23 ? 0 : 64
        out.push(trace(f, f.step(k === 5 ? 0 : k === 9 || k === 11 ? 1e4 : FRAME * (1 + (k % 3)), cap)))
      }
      return out
    })
  })
}

test.skipIf(skip)('a field that comes to rest resets the same way and recovers on a new source', () => {
  both(() => {
    const W = 64, H = 32, f = createSeismicField(createForceGrid(W, H, 1737.4e3), 1700, 20), out: Trace[] = []
    f.add(patch(W, H, 10, 10, 2, 2e-3))
    for (let k = 0; k < 400 && f.live; k++) out.push(trace(f, f.step(60, 64)))
    expect(f.live).toBe(false)
    out.push(trace(f, f.step(60, 64)))
    f.add(patch(W, H, 40, 20, 2, .5, 30))
    for (let k = 0; k < 6; k++) out.push(trace(f, f.step(25, 64)))
    return out
  })
})

test.skipIf(skip)('snapshots restored between calls, direct edits and backend switches match a TypeScript run', () => {
  const run = (mode: 'ts' | 'mixed') => {
    setSeismicBackend('ts')
    const W = 96, H = 48, f = createSeismicField(createForceGrid(W, H, EARTH_R), 3500, 150), out: Trace[] = []
    f.add([...patch(W, H, 20, 20, 3, .5), ...rupture(W, 30, 50, 30, 4, .2)])
    f.step(FRAME, 64)
    const back = f.snapshot()
    for (let pass = 0; pass < 3; pass++) {
      back()
      for (let k = 0; k < 6; k++) {
        if (mode === 'mixed') setSeismicBackend((k + pass) % 3 === 1 ? 'ts' : 'wasm')
        if (k === 2) {f.w[5 * W + 7] += .01; f.wt[W * H - 3] = -.2}
        out.push(trace(f, f.step(FRAME, 64)))
      }
    }
    return out
  }
  compare(run('ts'), run('mixed'))
})

test.skipIf(skip)('bodies of different sizes interleaved on one instance, with a release in between, match separate runs', () => {
  const run = (mode: 'ts' | 'wasm') => {
    setSeismicBackend(mode)
    const bodies = [[128, 64, EARTH_R, 3500, 150], [64, 32, 1737.4e3, 1700, 300], [256, 128, 3389.5e3, 3000, 50]] as const
    const fields = bodies.map(([W, H, R, c, q], b) => {
      const f = createSeismicField(createForceGrid(W, H, R), c, q)
      f.add([...patch(W, H, W / 4 + b, H / 2, 3, .4), ...rupture(W, H / 4, W - 3, 20, 5, .3)])
      return f
    })
    const out: Trace[] = []
    for (let k = 0; k < 8; k++) fields.forEach((f, b) => {
      if (mode === 'wasm' && k === 4 && b === 1) releaseSeismicKernel()
      out.push(trace(f, f.step(FRAME * (b + 1), 64)))
    })
    return out
  }
  compare(run('ts'), run('wasm'))
  const {bytes, peakBytes} = seismicKernelStats()
  // w and wt of the largest field (256 x 128), its ring and the sources, in whole 64 KiB pages plus the allocator
  expect(peakBytes).toBeLessThan(256 * 128 * SEISMIC_BYTES_PER_CELL + (4 << 20))
  expect(bytes).toBeLessThanOrEqual(peakBytes)
})

test.skipIf(skip)('without WebAssembly the field steps on the TypeScript path with the same result', () => {
  const script = () => {
    const W = 64, H = 32, f = createSeismicField(createForceGrid(W, H, EARTH_R), 3500, 150), out: Trace[] = []
    f.add([...patch(W, H, 3, 3, 2, .5), ...rupture(W, 20, 60, 10, 4, .2)])
    for (let k = 0; k < 5; k++) out.push(trace(f, f.step(FRAME, 64)))
    return out
  }
  setSeismicBackend('wasm')
  const native = script()
  const saved = globalThis.WebAssembly, calls = seismicKernelStats().calls
  try {
    ;(globalThis as {WebAssembly?: unknown}).WebAssembly = undefined
    compare(native, script())
    expect(seismicKernelStats().calls).toBe(calls)
  } finally {globalThis.WebAssembly = saved}
})

test.skipIf(skip)('the planet-force simulation of every material matches with the kernel, gas and star have no field', () => {
  const W = 128, H = 64, elevation = new Float32Array(W * H)
  for (let i = 0; i < W * H; i++) elevation[i] = 3000 * Math.sin(i * .37) - 1000
  for (const material of ['ocean', 'rock', 'ice', 'magma', 'gas', 'star'] as const) {
    const run = (mode: 'ts' | 'wasm') => {
      // A body-specific choice must win over the module default in either direction.
      setSeismicBackend(mode === 'ts' ? 'wasm' : 'ts')
      const f = createPlanetForces({width: W, height: H, elevation, material, backend: mode})
      f.apply({kind: 'impact', lon: 179, lat: 80, radiusDeg: 3, strength: 1})
      f.apply({kind: 'quake', lon: -20, lat: -10, radiusDeg: 8, strength: 1, bearingDeg: 60})
      const out: number[][] = []
      const back = f.checkpoint()
      for (let pass = 0; pass < 2; pass++) {
        back()
        for (let k = 0; k < 8; k++) {
          f.step(1 / 30)
          const m = f.motion()
          out.push([...words(f.shake)], [m.shakePeakMs, m.active ? 1 : 0, m.changing ? 1 : 0, f.revision.shake])
        }
      }
      return out
    }
    const calls = seismicKernelStats().calls
    const a = run('ts')
    expect(seismicKernelStats().calls).toBe(calls)
    const b = run('wasm')
    expect(b).toEqual(a)
    if (material === 'gas' || material === 'star') expect(seismicKernelStats().calls).toBe(calls)
    else expect(seismicKernelStats().calls).toBeGreaterThan(calls)
  }
})
