// Impact rock field bake: TypeScript passes against the Rust/WASM kernel (native/compute/impact_rock.rs) on the
// same inputs, copies in and out included (every timing goes through the public rockField or the painter).
//   rtk proxy bun tools/perf/impact-rock-native.ts [runs]      JSC: warm, mixed materials, painter, memory
//   rtk proxy bun tools/perf/impact-rock-native.ts --cold      JSC: first bake in fresh processes
// V8: rtk proxy bun build tools/perf/impact-rock-native.ts --target=node --outfile=<scratch>/bench.mjs, then
//     rtk proxy node <scratch>/bench.mjs [runs] [--cold] from the checkout root.
// Every warm case first checks that both backends give bit-identical fields and pixels.
import {spawnSync} from 'node:child_process'
import {createImpactRockPainter, litPixels, rockField, rockLevel, rockLook, rockShape, type ImpactRockBody} from '../../src/simulation/impactRock'
import {impactRockKernelStats, setImpactRockBackend, type ImpactRockBackend} from '../../src/native/impactRock'

const args = process.argv.slice(2)
const runs = Number(args.find(a => /^\d+$/.test(a)) ?? 9)
const median = (xs: number[]) => xs.slice().sort((a, b) => a - b)[xs.length >> 1]
const time = (f: () => unknown) => {const t = performance.now(); f(); return performance.now() - t}
const KINDS = ['rock', 'lava', 'metal', 'ice', 'ocean']
const lookOf = (kind: string) => rockLook({material: kind, color: '#7a6a5a', accent: '#a09080', shadow: '#302820', atmosphere: .4})
const shapeOf = (seed: number, R: number) => rockShape(seed * 7919, 7, rockLevel(R))
const engine = typeof Bun === 'object' ? 'JSC' : 'V8'
const row = (cells: (string | number)[]) => console.log('| ' + cells.map(c => typeof c === 'number' ? (Number.isInteger(c) ? String(c) : c.toFixed(2)) : c).join(' | ') + ' |')
const head = (cells: string[]) => {row(cells); row(cells.map(() => '---'))}

// --cold-case=<R>:<backend> times the first field bake in this fresh process (compile included for wasm).
const coldCase = args.find(a => a.startsWith('--cold-case='))?.slice(12)
if (coldCase) {
  const [R, backend] = coldCase.split(':')
  setImpactRockBackend(backend as ImpactRockBackend)
  const look = lookOf('rock'), shape = shapeOf(4242, +R)
  const first = time(() => rockField(shape, look, 4242, +R))
  const second = time(() => rockField(shapeOf(4243, +R), look, 4243, +R))
  console.log(JSON.stringify({first, second, bytes: impactRockKernelStats().bytes}))
  process.exit(0)
}

if (args.includes('--cold')) {
  console.log(`\n${engine} cold: first and second field bake in a fresh process (7 processes each, median ms)\n`)
  head(['R', 'side', 'TS first', 'WASM first', 'auto first', 'TS second', 'WASM second'])
  const self = process.argv[1], exe = process.argv[0]
  for (const R of [6, 12, 19, 28, 38, 48, 64, 96, 220]) {
    const take = (backend: string) => {
      const out = Array.from({length: 7}, () => JSON.parse(spawnSync(exe, [self, `--cold-case=${R}:${backend}`], {encoding: 'utf8'}).stdout.trim().split('\n').pop()!))
      return {first: median(out.map(o => o.first)), second: median(out.map(o => o.second))}
    }
    const ts = take('ts'), wasm = take('wasm'), auto = take('auto')
    row([R, Math.ceil(R * 1.26 * 2), ts.first, wasm.first, auto.first, ts.second, wasm.second])
  }
  process.exit(0)
}

function check(R: number, kind: string) {
  const look = lookOf(kind), shape = shapeOf(4242, R)
  setImpactRockBackend('ts'); const a = rockField(shape, look, 4242, R), la = litPixels(a, -.48, -.62, .62)
  setImpactRockBackend('wasm'); const b = rockField(shape, look, 4242, R), lb = litPixels(b, -.48, -.62, .62)
  for (const key of ['cov', 'h', 'idx', 'nx', 'ny', 'nz', 'ar', 'ag', 'ab', 'ao', 'gloss', 'heat'] as const) {
    const x = a[key], y = b[key]
    if (x.length !== y.length) throw Error(`R${R} ${kind} ${key} length`)
    for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) throw Error(`R${R} ${kind} ${key}[${i}] ${x[i]} != ${y[i]}`)
  }
  for (let i = 0; i < la.length; i++) if (la[i] !== lb[i]) throw Error(`R${R} ${kind} pixel byte ${i}`)
}

console.log(`\n${engine} warm field bake, one material at a time (${runs} runs, median ms; bit-identical outputs checked)\n`)
head(['R', 'side', 'kind', 'TS', 'WASM', '×'])
for (const R of [6, 12, 19, 40, 60, 120, 220]) for (const kind of R === 220 ? KINDS : ['rock']) {
  check(R, kind)
  const look = lookOf(kind), shape = shapeOf(4242, R)
  const t: Record<string, number[]> = {ts: [], wasm: []}
  for (let r = 0; r < runs; r++) for (const backend of ['ts', 'wasm'] as const) {
    setImpactRockBackend(backend)
    t[backend].push(time(() => rockField(shape, look, 4242, R)))
  }
  row([R, Math.ceil(R * 1.26 * 2), kind, median(t.ts), median(t.wasm), median(t.ts) / median(t.wasm)])
}

console.log(`\n${engine} mixed materials at R220: each run bakes rock, lava, metal, ice and ocean in turn (ms per field)\n`)
{
  const t: Record<string, number[]> = {ts: [], wasm: []}
  for (let r = 0; r < Math.max(3, runs >> 1); r++) for (const backend of ['ts', 'wasm'] as const) {
    setImpactRockBackend(backend)
    for (const kind of KINDS) t[backend].push(time(() => rockField(shapeOf(4242 + r, 220), lookOf(kind), 4242 + r, 220)))
  }
  head(['backend', 'median', 'max'])
  for (const k of ['ts', 'wasm']) row([k, median(t[k]), Math.max(...t[k])])
}

// The real render path: createImpactRockPainter with pixel access and its default per-frame budget draws close-up
// rocks until every lit bearing and both heat layers are baked. Same frames on both backends (the job yields the
// same work); the main-thread time per frame is what changes.
console.log(`\n${engine} painter: default budget, light sweeping all bearings, until the sprites are complete\n`)
{
  const surface = () => {
    const ctx = new Proxy({}, {get: (_t, key) => key === 'getTransform' ? () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})
      : key === 'createImageData' ? (w: number, h: number) => ({data: new Uint8ClampedArray(w * h * 4)})
      : key === 'createLinearGradient' || key === 'createRadialGradient' ? () => ({addColorStop() {}})
      : key === 'globalAlpha' ? 1 : () => {}, set: () => true})
    return {width: 1, height: 1, getContext: () => ctx} as unknown as OffscreenCanvas
  }
  const target = surface().getContext('2d') as unknown as CanvasRenderingContext2D
  const groups: [string, [string, number][]][] = [['one rock R220', [['rock', 220]]], ['lava R160, ice R100, metal R60', [['lava', 160], ['ice', 100], ['metal', 60]]]]
  head(['scene', 'backend', 'frames', 'total ms', 'median frame ms', 'busiest frame ms', 'fields', 'sprites'])
  const rounds = 7
  for (const [name, group] of groups) {
  const seen: Record<string, {frames: number[], total: number[], mid: number[], busiest: number[], fields: number, bakes: number}> = {}
  for (let r = 0; r < rounds; r++) for (const backend of ['ts', 'wasm'] as const) {
    setImpactRockBackend(backend)
    let clock = 0
    const painter = createImpactRockPainter({createCanvas: () => surface(), now: () => clock})
    const bodies: [ImpactRockBody, number][] = group.map(([kind, R], q) => [{id: q, seed: 777 + q + r, material: kind, color: '#7a6a5a', accent: '#a09080', shadow: '#302820'}, R])
    const frameMs: number[] = []
    for (let frame = 0; frame < 600; frame++) {
      painter.beginFrame()
      const t = performance.now()
      for (const [q, [b, R]] of bodies.entries()) {
        const a = frame * .37 + q
        painter.draw(target, b, 0, 0, R, {angle: 0, heat: .6, light: {x: Math.cos(a), y: Math.sin(a), z: .62}})
      }
      frameMs.push(performance.now() - t)
      clock += 16.7
      if (!painter.pending && frame > 24) break
    }
    // Round 0 includes tier-up (and the compile for wasm); medians over the later rounds, new seeds each round.
    if (r === 0) continue
    const o = seen[backend] ??= {frames: [], total: [], mid: [], busiest: [], fields: 0, bakes: 0}
    o.frames.push(frameMs.length); o.total.push(frameMs.reduce((a, b) => a + b, 0)); o.mid.push(median(frameMs)); o.busiest.push(Math.max(...frameMs))
    o.fields = painter.stats.fields; o.bakes = painter.stats.bakes
  }
  for (const [backend, o] of Object.entries(seen)) row([name, backend, median(o.frames), median(o.total), median(o.mid), median(o.busiest), o.fields, o.bakes])
  }
}

const s = impactRockKernelStats()
console.log(`\n${engine} kernel instance: ${(s.peakBytes / 2 ** 20).toFixed(2)} MiB peak linear memory, ${s.calls} calls, ${s.dropped} dropped`)
