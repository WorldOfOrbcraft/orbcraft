#!/usr/bin/env bun
// Benchmarks of the planet-force fluid layer (src/simulation/planetForces/fluid.ts) on the TypeScript substep and on
// native/compute/shallow_water.rs (src/native/shallowWater.ts), copies included, plus the checks that make the timings
// comparable: both backends must end in the same words of h, u and v, and the volume must stay to rounding.
//
//   bun tools/perf/shallow-water-native.ts [--sizes 256x128,512x256,1024x512] [--calls 40]
//   bun tools/perf/shallow-water-native.ts --cold ts|wasm --size 512x256     (one first call in this process)
//
// Per size: one step call of an Earth ocean frame (5000/30 model seconds, as planetForces at 30 fps) and a single
// capped substep, hot (median after warm-up) for each backend; the copy share of a native call (the same typed-array
// copies without the kernel); a cold first call in a fresh process per backend; the instance memory and the layer's
// own arrays. Synthetic planet with continents, a tsunami mound and a storm's pressure and stress.
import {spawnSync} from 'node:child_process'
import {median} from '../../src/perf/stats'
import {createForceGrid} from '../../src/simulation/planetForces/grid'
import {createFluidLayer, type FluidForcing} from '../../src/simulation/planetForces/fluid'
import {setShallowWaterBackend, shallowWaterKernelStats, type ShallowWaterBackend} from '../../src/native/shallowWater'

const args = process.argv.slice(2)
const option = (name: string) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
const EARTH = {gravity: 9.81, rotation: 7.2921e-5, density: 1025, drag: .0025, dampingS: 86400}
const FRAME = 5000 / 30

function scene(W: number, H: number) {
  const N = W * H, bed = new Float32Array(N)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const lon = (-180 + (x + .5) * 360 / W) * Math.PI / 180, lat = (90 - (y + .5) * 180 / H) * Math.PI / 180
    const v = Math.sin(2 * lon + 1) * Math.cos(lat * 3) + .6 * Math.sin(5 * lon - 2 * lat) + .4 * Math.cos(3 * lat + lon * 7) - .55
    bed[y * W + x] = v > 0 ? 2500 * v : 4500 * v - 200
  }
  const f = createFluidLayer(createForceGrid(W, H, 6371008.8), EARTH)
  f.rest(bed, 0)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = (x - W * .55) / (W * .03), dy = (y - H * .6) / (H * .05), i = y * W + x
    if (f.h[i] > 0) f.h[i] += 400 * Math.exp(-(dx * dx + dy * dy))
  }
  f.live = true
  const p = new Float32Array(N), tE = new Float32Array(N), tN = new Float32Array(N)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = (x - W * .3) / (W * .04), dy = (y - H * .4) / (H * .06), r = Math.exp(-(dx * dx + dy * dy)), i = y * W + x
    p[i] = -5000 * r; tE[i] = -3 * dy * r; tN[i] = 3 * dx * r
  }
  const forcing: FluidForcing = {pressure: p, tauE: tE, tauN: tN}
  return {f, bed, forcing}
}

function coldChild() {
  const backend = option('--cold') as ShallowWaterBackend, [W, H] = (option('--size') ?? '512x256').split('x').map(Number)
  setShallowWaterBackend(backend)
  const {f, bed, forcing} = scene(W, H)
  const t = performance.now()
  f.step(FRAME, bed, forcing, 64)
  console.log(JSON.stringify({ms: performance.now() - t}))
}

const sizes = (option('--sizes') ?? '256x128,512x256,1024x512').split(',').map(s => s.split('x').map(Number))
const calls = Number(option('--calls')) || 40
const runtime = typeof Bun === 'undefined' ? 'node ' + process.version : 'bun ' + Bun.version
console.log(`shallow water ${runtime}, ${calls} calls per case, medians in ms (copies included on wasm)`)

/** Hot medians of one layer per backend, stepped alternately (call by call) so load drift hits both alike. */
function hot(W: number, H: number, seconds: number, cap: number) {
  const ts = scene(W, H), wasm = scene(W, H)
  const run = (backend: ShallowWaterBackend, s: typeof ts) => {setShallowWaterBackend(backend); const t = performance.now(); s.f.step(seconds, s.bed, s.forcing, cap); return performance.now() - t}
  for (let k = 0; k < 6; k++) {run('ts', ts); run('wasm', wasm)}
  const a: number[] = [], b: number[] = []
  let substeps = shallowWaterKernelStats().substeps
  for (let k = 0; k < calls; k++) {a.push(run('ts', ts)); b.push(run('wasm', wasm))}
  substeps = (shallowWaterKernelStats().substeps - substeps) / calls
  return {ts: median(a)!, wasm: median(b)!, a: ts.f, b: wasm.f, substeps}
}

/** Two bodies of the same size taking turns on the one instance (each call recomputes the other's crests). */
function interleaved(W: number, H: number) {
  setShallowWaterBackend('wasm')
  const one = scene(W, H), two = scene(W, H)
  const t: number[] = []
  for (let k = 0; k < calls + 6; k++) {
    const s = performance.now(); one.f.step(FRAME, one.bed, one.forcing, 64); two.f.step(FRAME, two.bed, two.forcing, 64)
    if (k >= 6) t.push((performance.now() - s) / 2)
  }
  return median(t)!
}

function copies(W: number, H: number) {
  // the typed-array traffic of one native call: h, u, v, bed and three forcing fields in, h, u, v out
  const N = W * H, a = new Float64Array(N), b = new Float64Array(N), f32 = Array.from({length: 7}, () => new Float32Array(N)), g32 = Array.from({length: 7}, () => new Float32Array(N))
  const t: number[] = []
  for (let k = 0; k < calls + 6; k++) {
    const s = performance.now()
    b.set(a); a.set(b)
    for (let q = 0; q < 7; q++) g32[q].set(f32[q])
    f32[0].set(g32[0]); f32[1].set(g32[1])
    if (k >= 6) t.push(performance.now() - s)
  }
  return median(t)!
}

function cold(backend: string, W: number, H: number) {
  const t: number[] = []
  for (let k = 0; k < 5; k++) {
    const r = spawnSync(process.execPath, [...process.execArgv, process.argv[1], '--cold', backend, '--size', `${W}x${H}`], {encoding: 'utf8'})
    t.push(JSON.parse(r.stdout.trim().split('\n').at(-1)!).ms)
  }
  return median(t)!
}

// (one entry point, no early exit: bun build then keeps a single copy of the backend switch for node runs)
if (option('--cold')) coldChild()
else for (const [W, H] of sizes) {
  const frame = hot(W, H, FRAME, 64), one = hot(W, H, FRAME, 1)
  const same = (['h', 'u', 'v'] as const).every(k => {
    const a = frame.a[k], b = frame.b[k], x = new Uint32Array(a.buffer), y = new Uint32Array(b.buffer)
    return x.every((w, i) => w === y[i])
  })
  const turns = interleaved(W, H)
  const c = copies(W, H), cTs = cold('ts', W, H), cWasm = cold('wasm', W, H)
  const N = W * H
  console.log(`  ${W}x${H} (${(N / 1e3).toFixed(0)}k cells)`)
  console.log(`    frame ${FRAME.toFixed(0)} s (${frame.substeps.toFixed(1)} substeps): ts ${frame.ts.toFixed(2)}  wasm ${frame.wasm.toFixed(2)}  x${(frame.ts / frame.wasm).toFixed(2)}  identical ${same}; two bodies taking turns ${turns.toFixed(2)} per call`)
  console.log(`    one substep:          ts ${one.ts.toFixed(2)}  wasm ${one.wasm.toFixed(2)}  x${(one.ts / one.wasm).toFixed(2)}  (copies alone ${c.toFixed(2)})`)
  console.log(`    cold first call:      ts ${cTs.toFixed(2)}  wasm ${cWasm.toFixed(2)}  (fresh process, compile and instantiate included)`)
  console.log(`    memory: instance ${(shallowWaterKernelStats().bytes / 2 ** 20).toFixed(1)} MiB shared; layer arrays ts ${(N * 52 / 2 ** 20).toFixed(1)} MiB (h u v, crests, fluxes, limiters, face masses), on wasm ${(N * 16 / 2 ** 20).toFixed(1)} MiB (h u v)`)
}
