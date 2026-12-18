// Main-thread frame time of the real createImpactRockPainter.draw while close-up hard rock bakes under the per-frame
// budget: several fragments per frame (rock and magma, R220 and R360), explicit beginFrame frames or the rolling
// timer, the first scene of the process (cold) and a later one with fresh seeds (warm). Reports the busiest frame,
// frames above 8 / 16 ms, frames until nothing is pending (every bearing and heat layer drawn sharp) and the
// cache contents, so runs with different options can be compared on identical inputs.
//   rtk proxy bun tools/perf/impact-budget.ts [rounds] [--auto] [--opt=json] [--base=path]
// --base loads createImpactRockPainter from another module (the pre-change copy in .local/impact-budget/base).
// --opt passes extra painter options, e.g. --opt='{"bakeTime":Infinity}' to measure the unit budget alone.
// The pixel surfaces are a mock with real ImageData buffers: putImageData and drawImage cost nothing here, so the
// numbers are the painter's JavaScript (and WebAssembly) work, not the browser's upload of finished sprites.
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {createImpactRockPainter as live, type ImpactRockBody, type ImpactRockOptions} from '../../src/simulation/impactRock'

const args = process.argv.slice(2)
const rounds = Number(args.find(a => /^\d+$/.test(a)) ?? 3)
const auto = args.includes('--auto')
const extra = JSON.parse((args.find(a => a.startsWith('--opt='))?.slice(6) ?? '{}').replace(/Infinity/g, '1e999')) as ImpactRockOptions
const basePath = args.find(a => a.startsWith('--base='))?.slice(7)
const createImpactRockPainter: typeof live = basePath ? (await import(pathToFileURL(resolve(basePath)).href)).createImpactRockPainter : live
const engine = typeof (globalThis as {Bun?: unknown}).Bun === 'object' ? 'JSC' : 'V8'
const median = (xs: number[]) => xs.slice().sort((a, b) => a - b)[xs.length >> 1]
const f1 = (x: number) => x.toFixed(1)

const surface = () => {
  const ctx = new Proxy({}, {get: (_t, key) => key === 'getTransform' ? () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})
    : key === 'createImageData' ? (w: number, h: number) => ({data: new Uint8ClampedArray(w * h * 4)})
    : key === 'createLinearGradient' || key === 'createRadialGradient' ? () => ({addColorStop() {}})
    : key === 'globalAlpha' ? 1 : () => {}, set: () => true})
  return {width: 1, height: 1, getContext: () => ctx} as unknown as OffscreenCanvas
}
const target = surface().getContext('2d') as unknown as CanvasRenderingContext2D

type Scene = [string, [string, number][]]
const SCENES: Scene[] = [
  ['rock R220', [['rock', 220]]],
  ['magma R220', [['magma', 220]]],
  ['magma R360', [['magma', 360]]],
  ['rock+magma R220 ×2', [['rock', 220], ['magma', 220]]],
  ['mixed ×6 (R60–R360)', [['rock', 360], ['magma', 220], ['ice', 160], ['metal', 120], ['rock', 90], ['magma', 60]]],
]

interface Result {frames: number, busiest: number, p95: number, over8: number, over16: number, total: number, firstFrame: number, sharpAt: number, deferred: number, previews: number}
function run(scene: Scene, seed: number): Result {
  // The painter's default clock (performance.now): its time bound measures real work.
  const opts: ImpactRockOptions = {createCanvas: () => surface(), maxSpriteRadius: 360, ...extra}
  const painter = createImpactRockPainter(opts)
  const bodies: [ImpactRockBody, number][] = scene[1].map(([kind, R], q) => [{id: q, seed: seed + q, material: kind, color: '#7a6a5a', accent: '#a09080', shadow: '#302820'}, R])
  const ms: number[] = []
  let sharpAt = -1
  for (let frame = 0; frame < 2000; frame++) {
    if (!auto) painter.beginFrame()
    const t = performance.now()
    for (const [q, [b, R]] of bodies.entries()) {
      const a = frame * .11 + q
      painter.draw(target, b, 0, 0, R, {angle: 0, heat: .6, light: {x: Math.cos(a), y: Math.sin(a), z: .62}})
    }
    ms.push(performance.now() - t)
    // Rolling timer: hold each frame to a 16.7 ms vsync (at least 2 ms idle) so the 12 ms window sees real frames.
    if (auto) { const until = Math.max(t + 16.7, performance.now() + 2); while (performance.now() < until); }
    // Sharp: every bearing and both heat layers of every fragment are baked (the light sweeps through all of them).
    const want = bodies.length * 10
    if (painter.stats.bakes >= want && sharpAt < 0) sharpAt = frame
    if (sharpAt >= 0 && frame > sharpAt + 2) break
  }
  const sorted = ms.slice().sort((a, b) => a - b)
  return {frames: ms.length, busiest: sorted[sorted.length - 1], p95: sorted[Math.floor(sorted.length * .95)], over8: ms.filter(x => x > 8).length,
    over16: ms.filter(x => x > 16).length, total: ms.reduce((a, b) => a + b, 0), firstFrame: ms[0], sharpAt, deferred: painter.stats.deferred, previews: painter.stats.previews}
}

console.log(`${engine} ${basePath ? 'BASE ' + basePath + ' ' : ''}${auto ? 'rolling timer (no beginFrame, real clock, 16.7 ms vsync)' : 'beginFrame per frame'} ${JSON.stringify(extra)}`)
console.log('| scene | state | first frame ms | busiest ms | p95 ms | frames >8 / >16 ms | sharp at frame | total ms | deferred | previews |')
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
for (const scene of SCENES) {
  const cold = run(scene, 101)
  const warm: Result[] = []
  for (let r = 0; r < rounds; r++) warm.push(run(scene, 1000 + 17 * r))
  const pick = (k: keyof Result) => median(warm.map(w => w[k]))
  const row = (state: string, o: Record<string, number>) => console.log(`| ${scene[0]} | ${state} | ${f1(o.firstFrame)} | ${f1(o.busiest)} | ${f1(o.p95)} | ${o.over8} / ${o.over16} | ${o.sharpAt} | ${f1(o.total)} | ${o.deferred} | ${o.previews} |`)
  row('cold', cold as unknown as Record<string, number>)
  row(`warm (median of ${rounds})`, Object.fromEntries((Object.keys(cold) as (keyof Result)[]).map(k => [k, pick(k)])))
}
