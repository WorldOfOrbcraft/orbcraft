#!/usr/bin/env bun
// Benchmarks of the planet-force seismic field (src/simulation/planetForces/seismic.ts) on the TypeScript substep and
// on native/compute/seismic.rs (src/native/seismic.ts), copies included, plus the checks that make the timings
// comparable: both backends must end in the same words of w and wt after every call.
//
//   bun tools/perf/seismic-native.ts [--sizes 128x64,256x128,512x256,1024x512] [--calls 60]
//   node tools/perf/seismic-native.ts [...]          (V8; this file registers its own .ts resolve hook)
//   bun tools/perf/seismic-native.ts --cold ts|wasm --size 512x256     (one first call in this process)
//
// Per size: one step call of an Earth frame (planetForces at 30 fps: 28 deg/s of 3.5 km/s Rayleigh waves) and a
// single-substep call, hot (median after warm-up, the two backends alternating call by call) for each backend; the
// copy share of a native call (the same typed-array copies without the kernel); a cold first call in a fresh process
// per backend; the instance memory. Then the whole planet-force step (createPlanetForces, 512 x 256, an impact and a
// quake) per backend. Scene: an impact patch, a rupture of timed sources along a fault and a polar patch.
export {}
const isBun = typeof (globalThis as {Bun?: unknown}).Bun !== 'undefined'
if (!isBun) {
  // node resolves extensionless relative imports of the sources to .ts
  const {registerHooks} = await import('node:module') as unknown as {registerHooks: (h: object) => void}
  const {existsSync} = await import('node:fs'), {fileURLToPath} = await import('node:url')
  registerHooks({resolve(spec: string, ctx: {parentURL?: string}, next: (s: string, c: object) => unknown) {
    if ((spec.startsWith('./') || spec.startsWith('../')) && !/\.[cm]?[jt]s$/.test(spec) && ctx.parentURL) {
      const url = new URL(spec + '.ts', ctx.parentURL)
      if (existsSync(fileURLToPath(url))) return next(url.href, ctx)
    }
    return next(spec, ctx)
  }})
}
const {spawnSync} = await import('node:child_process')
const {median} = await import('../../src/perf/stats')
const {createForceGrid} = await import('../../src/simulation/planetForces/grid')
const {createSeismicField} = await import('../../src/simulation/planetForces/seismic')
const {createPlanetForces} = await import('../../src/simulation/planetForces')
const {setSeismicBackend, seismicKernelStats} = await import('../../src/native/seismic')
type Backend = 'ts' | 'wasm'

const args = process.argv.slice(2)
const option = (name: string) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
const R = 6371008.8, FRAME = 28 * Math.PI / 180 * R / 3500 / 30

function scene(W: number, H: number) {
  const f = createSeismicField(createForceGrid(W, H, R), 3500, 150), src = []
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = (x - W * .3) / (W * .01), dy = (y - H * .35) / (H * .02)
    if (dx * dx + dy * dy < 1) src.push({i: y * W + x, atS: 0, dv: .8 * (1 - dx * dx - dy * dy)})
    if (y < 2) src.push({i: y * W + x, atS: 0, dv: .05})
  }
  const row = Math.floor(H * .6)
  for (let j = 0; j < W / 4; j++) src.push({i: row * W + (Math.floor(W * .9) + j) % W, atS: j * 2 * 360 / W, dv: .3})
  f.add(src)
  return f
}

function coldChild() {
  const backend = option('--cold') as Backend, [W, H] = (option('--size') ?? '512x256').split('x').map(Number)
  setSeismicBackend(backend)
  const f = scene(W, H)
  const t = performance.now()
  f.step(FRAME, 64)
  console.log(JSON.stringify({ms: performance.now() - t, kernel: seismicKernelStats().calls}))
}

const sizes = (option('--sizes') ?? '128x64,256x128,512x256,1024x512').split(',').map(s => s.split('x').map(Number))
const calls = Number(option('--calls')) || 60
const runtime = isBun ? 'bun ' + (globalThis as unknown as {Bun: {version: string}}).Bun.version : 'node ' + process.version

/** Hot medians per backend, stepped alternately; the fields restart from their scene when they come to rest. */
function hot(W: number, H: number, seconds: number) {
  let a = scene(W, H), b = scene(W, H)
  const run = (backend: Backend, f: ReturnType<typeof scene>) => {setSeismicBackend(backend); const t = performance.now(); f.step(seconds, 64); return performance.now() - t}
  for (let k = 0; k < 6; k++) {run('ts', a); run('wasm', b)}
  const ta: number[] = [], tb: number[] = []
  let identical = true, substeps = seismicKernelStats().substeps, before = seismicKernelStats().calls
  for (let k = 0; k < calls; k++) {
    if (!a.live) {a = scene(W, H); b = scene(W, H)}
    ta.push(run('ts', a)); tb.push(run('wasm', b))
    const x = new Uint32Array(a.w.buffer), y = new Uint32Array(b.w.buffer), u = new Uint32Array(a.wt.buffer), v = new Uint32Array(b.wt.buffer)
    for (let i = 0; i < x.length && identical; i++) if (x[i] !== y[i] || u[i] !== v[i]) identical = false
  }
  const used = seismicKernelStats().calls - before
  substeps = used ? (seismicKernelStats().substeps - substeps) / used : 0
  return {ts: median(ta)!, wasm: median(tb)!, identical, substeps, used}
}

function copies(W: number, H: number) {
  // the typed-array traffic of one native call: w and wt in, w and wt out
  const N = W * H, a = [new Float32Array(N), new Float32Array(N)], b = [new Float32Array(N), new Float32Array(N)]
  const t: number[] = []
  for (let k = 0; k < calls + 6; k++) {
    const s = performance.now()
    b[0].set(a[0]); b[1].set(a[1]); a[0].set(b[0]); a[1].set(b[1])
    if (k >= 6) t.push(performance.now() - s)
  }
  return median(t)!
}

function cold(backend: Backend, W: number, H: number) {
  const t: number[] = []
  for (let k = 0; k < 5; k++) {
    const r = spawnSync(process.execPath, [...process.execArgv, process.argv[1], '--cold', backend, '--size', `${W}x${H}`], {encoding: 'utf8'})
    t.push(JSON.parse(r.stdout.trim().split('\n').at(-1)!).ms)
  }
  return median(t)!
}

/** The whole planet-force step (fluid, air, heat and shaking) at 512 x 256 with an impact and a quake. */
function planet() {
  const W = 512, H = 256, elevation = new Float32Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const lon = (-180 + (x + .5) * 360 / W) * Math.PI / 180, lat = (90 - (y + .5) * 180 / H) * Math.PI / 180
    const v = Math.sin(2 * lon + 1) * Math.cos(lat * 3) + .6 * Math.sin(5 * lon - 2 * lat) - .55
    elevation[y * W + x] = v > 0 ? 2500 * v : 4500 * v - 200
  }
  const make = () => {
    const f = createPlanetForces({width: W, height: H, elevation, material: 'ocean'})
    f.apply({kind: 'impact', lon: 3.2, lat: 53.6, radiusDeg: 2.5, strength: 1})
    f.apply({kind: 'quake', lon: 142, lat: 38, radiusDeg: 6, strength: 1, bearingDeg: 20})
    return f
  }
  const fa = make(), fb = make(), ta: number[] = [], tb: number[] = [], before = seismicKernelStats().calls
  const run = (backend: Backend, f: ReturnType<typeof make>) => {setSeismicBackend(backend); const t = performance.now(); f.step(1 / 30); return performance.now() - t}
  for (let k = 0; k < 90; k++) {const a = run('ts', fa), b = run('wasm', fb); if (k >= 5) {ta.push(a); tb.push(b)}}
  const same = fa.shake.every((v, i) => Object.is(v, fb.shake[i]))
  return {ts: median(ta)!, wasm: median(tb)!, same, used: seismicKernelStats().calls - before}
}

if (option('--cold')) coldChild()
else {
  console.log(`seismic field ${runtime}, ${calls} calls per case, medians in ms (copies included on wasm)`)
  for (const [W, H] of sizes) {
    const frame = hot(W, H, FRAME), one = hot(W, H, 1e-3)
    const c = copies(W, H), cTs = cold('ts', W, H), cWasm = cold('wasm', W, H)
    const N = W * H
    console.log(`  ${W}x${H} (${(N / 1e3).toFixed(0)}k cells)${frame.used ? '' : '  (kernel not used: the field is not wired to src/native/seismic.ts)'}`)
    console.log(`    frame ${FRAME.toFixed(1)} s (${frame.substeps.toFixed(1)} substeps): ts ${frame.ts.toFixed(3)}  wasm ${frame.wasm.toFixed(3)}  x${(frame.ts / frame.wasm).toFixed(2)}  identical ${frame.identical}`)
    console.log(`    one substep:          ts ${one.ts.toFixed(3)}  wasm ${one.wasm.toFixed(3)}  x${(one.ts / one.wasm).toFixed(2)}  (copies alone ${c.toFixed(3)})`)
    console.log(`    cold first call:      ts ${cTs.toFixed(2)}  wasm ${cWasm.toFixed(2)}  (fresh process, compile and instantiate included)`)
    console.log(`    memory: instance ${(seismicKernelStats().bytes / 2 ** 20).toFixed(2)} MiB shared (peak ${(seismicKernelStats().peakBytes / 2 ** 20).toFixed(2)}); field arrays ${(N * 8 / 2 ** 20).toFixed(2)} MiB`)
  }
  const p = planet()
  console.log(`  planetForces 512x256 step(1/30) with impact and quake: ts ${p.ts.toFixed(3)}  wasm ${p.wasm.toFixed(3)}  x${(p.ts / p.wasm).toFixed(2)}  shake identical ${p.same}, kernel calls ${p.used}`)
}
