// The dry-run shortcut of native/compute/shallow_water.rs: a SIMD run of east or north faces whose faces are all dry
// stores zeros without computing them (docs/shallow-water-native.md). These cases put exactly one wet face at every
// lane of a run, among dry land whose faces still hold stale velocities, and require the TypeScript reference word for
// word: a run that skipped a wet lane, or left a stale velocity or flux behind, differs.
import {afterEach, expect, test} from 'bun:test'
import {createForceGrid} from '../../src/simulation/planetForces/grid'
import {createFluidLayer, type FluidForcing, type FluidLayer, type FluidSettings} from '../../src/simulation/planetForces/fluid'
import {hasWasm} from '../../src/native/compute'
import {setShallowWaterBackend, shallowWaterKernelStats} from '../../src/native/shallowWater'

afterEach(() => setShallowWaterBackend('auto'))

const EARTH: FluidSettings = {gravity: 9.81, rotation: 7.2921e-5, density: 1025, drag: .0025, dampingS: 86400}
const W = 128, H = 64, N = W * H

/** Land at 100 m with one-cell lakes (bed 50 m, surface 130 m) at column 17 q + y % 16 of row y: every lane offset of
 * a run of 8 or 16 faces gets a lake on some row; an ocean band and a polar sea keep reduced rows and waves alive. */
function lakes() {
  const bed = new Float32Array(N).fill(100)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (y >= 40 && y < 52 || y < 3) bed[y * W + x] = -2000
  for (let y = 3; y < 40; y++) for (let q = 0; q < 7; q++) bed[y * W + (17 * q + y % 16) % W] = 50
  return bed
}

function layer(bed: Float32Array) {
  const f = createFluidLayer(createForceGrid(W, H, 6371008.8), EARTH)
  f.rest(bed, 0)
  for (let i = 0; i < N; i++) if (bed[i] === 50) f.h[i] = 80
  // stale motion everywhere, dry faces included: the reference zeroes every dry face it visits
  for (let i = 0; i < N; i++) {f.u[i] = Math.fround(.3 * Math.sin(i * .7)); f.v[i] = Math.fround(.3 * Math.cos(i * 1.3))}
  for (let i = 40 * W; i < 52 * W; i++) f.h[i] += 30 * Math.exp(-(((i % W) - 64) ** 2) / 50)
  f.live = true
  return f
}

function storm(): FluidForcing {
  const p = new Float32Array(N), e = new Float32Array(N), n = new Float32Array(N)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, dx = (x - 40) / 10, dy = (y - 30) / 8, r = Math.exp(-(dx * dx + dy * dy))
    p[i] = -3000 * r; e[i] = -2 * dy * r; n[i] = 2 * dx * r
  }
  return {pressure: p, tauE: e, tauN: n}
}

function run(backend: 'ts' | 'wasm') {
  setShallowWaterBackend(backend)
  const bed = lakes(), f: FluidLayer = layer(bed), force = storm(), out: {h: Float64Array, u: Float32Array, v: Float32Array, log: number[]}[] = []
  // one capped substep, a 1/60 s frame and a 0.2 s frame (many substeps), with and without forcing
  for (const [seconds, cap, forced] of [[600, 1, true], [5000 / 60, 64, true], [1000, 64, false], [1000, 64, true], [5000 / 60, 64, false]] as const) {
    const done = f.step(seconds, bed, forced ? force : null, cap)
    out.push({h: f.h.slice(), u: f.u.slice(), v: f.v.slice(), log: [done, f.dtMax, f.signal, +f.live, f.volume()]})
  }
  return out
}

const words = (a: ArrayBufferView) => new Uint32Array(a.buffer, a.byteOffset, a.byteLength / 4)
function same(a: ArrayBufferView, b: ArrayBufferView, what: string) {
  const x = words(a), y = words(b)
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) throw Error(`${what}: first difference at word ${i}`)
}

test.skipIf(!hasWasm())('runs of dry faces with one wet face at any lane match the TypeScript reference word for word', () => {
  const ref = run('ts')
  const calls = shallowWaterKernelStats().calls
  const got = run('wasm')
  expect(shallowWaterKernelStats().calls).toBeGreaterThan(calls)
  ref.forEach((r, k) => {
    same(got[k].h, r.h, `h after call ${k}`); same(got[k].u, r.u, `u after call ${k}`); same(got[k].v, r.v, `v after call ${k}`)
    expect(got[k].log).toEqual(r.log)
  })
  // the lakes spilled: faces next to them moved, and dry land kept zero velocity away from them
  const last = ref.at(-1)!
  expect(last.log[0]).toBeGreaterThan(0)
  let moving = 0
  for (let i = 3 * W; i < 40 * W; i++) if (last.u[i] !== 0) moving++
  expect(moving).toBeGreaterThan(0)
  expect(moving).toBeLessThan(37 * W / 2)
})
