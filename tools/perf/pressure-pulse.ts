// Benchmark and equivalence check of the spherical Lamb pulse (src/simulation/planetForces/pulse.ts).
//
//   bun tools/perf/pressure-pulse.ts [--ref path/to/reference.ts] [--out file.jsonl] [--steps 40] [--only name]
//     [--repeat 5] [--grids 256,512,1024]
//
// With --ref the reference module runs the same scenarios first and every step of the candidate is compared to it
// bit for bit (f32 output). Timing: cold = add() plus the first step on a fresh simulation, hot = median step after
// warm-up. Model time per step is 300 s, which moves the front by about 0.8 degrees on an Earth-sized body.
import {writeFileSync, appendFileSync} from 'node:fs'
import {createForceGrid, type ForceGrid} from '../../src/simulation/planetForces/grid'
import {RAD} from '../../src/core/angles'
import * as candidate from '../../src/simulation/planetForces/pulse'

type Factory = (g: ForceGrid, speed: number) => {
  add(lat: number, lon: number, radius: number, strength: number): void
  step(seconds: number, e: Float32Array, n: Float32Array): boolean
  snapshot(): () => void
  reset(): void
  readonly active: boolean
}
interface Source {lat: number; lon: number; radius: number; strength: number; at: number}
interface Scenario {name: string; sources: Source[]}

const args = process.argv.slice(2)
const opt = (k: string, d?: string) => {const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d}
const STEPS = Number(opt('--steps', '40')), DT = 300, SPEED = 310, R = 6371e3
const out = opt('--out'), only = opt('--only'), refPath = opt('--ref')

const narrow = 0, wide = 6 * RAD
const scenarios: Scenario[] = [
  {name: 'single-w6', sources: [{lat: 12, lon: 33, radius: wide, strength: 1, at: 0}]},
  {name: 'single-narrow', sources: [{lat: 12, lon: 33, radius: narrow, strength: 1, at: 0}]},
  {name: 'same-site-x4', sources: [0, 3, 6, 9].map(at => ({lat: 12, lon: 33, radius: narrow, strength: .8, at}))},
  {name: 'other-site-x4', sources: [[12, 33], [-40, 179.9], [89.5, -60], [-12, -147]].map(([lat, lon], k) => ({lat, lon, radius: narrow, strength: .8, at: 2 * k}))},
  {name: 'mixed-x12', sources: Array.from({length: 12}, (_, k) => ({
    lat: k % 3 === 0 ? 12 : -70 + 13 * k, lon: k % 3 === 0 ? 33 : -175 + 31 * k,
    radius: k % 4 === 1 ? wide : narrow, strength: .5 + .05 * k, at: k}))},
  // A source exactly at a pole and on the antimeridian; the antipode of the first lies on a grid row.
  {name: 'pole-antimeridian', sources: [{lat: 90, lon: 0, radius: narrow, strength: 1, at: 0}, {lat: 0, lon: 180, radius: narrow, strength: 1, at: 0}]},
].filter(s => !only || s.name === only)
const grids = (opt('--grids', '256,512,1024') as string).split(',').map(w => [+w, +w / 2] as [number, number])

async function load(path: string): Promise<Factory> {
  const m = await import(path.startsWith('.') || /^[A-Za-z]:/.test(path) ? new URL(path, `file:///${process.cwd().replace(/\\/g, '/')}/`).href : path)
  return m.createPressurePulses
}

interface Trace {frames: Float32Array[]; cold: number; hot: number[]; heap: number}
function run(make: Factory, g: ForceGrid, sc: Scenario, keep: boolean): Trace {
  const e = new Float32Array(g.N), n = new Float32Array(g.N)
  const frames: Float32Array[] = [], hot: number[] = []
  const t0 = performance.now()
  const p = make(g, SPEED)
  let cold = 0
  const heap0 = process.memoryUsage().heapUsed
  for (let s = 0; s < STEPS; s++) {
    e.fill(.25); n.fill(-.5) // ambient wind, so the += path is exercised
    const a = performance.now()
    for (const src of sc.sources) if (src.at === s) p.add(src.lat, src.lon, src.radius, src.strength)
    p.step(DT, e, n)
    const b = performance.now()
    if (s === 0) cold = b - t0
    else if (s > 2) hot.push(b - a)
    if (keep) {const f = new Float32Array(2 * g.N); f.set(e); f.set(n, g.N); frames.push(f)}
  }
  const heap = process.memoryUsage().heapUsed - heap0
  return {frames, cold, hot, heap}
}

const median = (a: number[]) => {const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] ?? 0}
const bitsOf = (x: number) => {const f = new Float32Array([x]); return new Int32Array(f.buffer)[0]}
function compare(a: Float32Array[], b: Float32Array[]) {
  let differ = 0, maxUlp = 0, maxAbs = 0, maxRel = 0, peak = 0
  for (let s = 0; s < a.length; s++) for (let i = 0; i < a[s].length; i++) {
    const x = a[s][i], y = b[s][i]
    peak = Math.max(peak, Math.abs(x))
    if (Object.is(x, y)) continue
    differ++
    const d = Math.abs(x - y)
    maxAbs = Math.max(maxAbs, d); maxRel = Math.max(maxRel, d / Math.max(Math.abs(x), 1e-30))
    maxUlp = Math.max(maxUlp, Math.abs(bitsOf(x) - bitsOf(y)))
  }
  return {differ, maxUlp, maxAbs, maxRel, peak}
}

const ref = refPath ? await load(refPath) : undefined
const REPEAT = Number(opt('--repeat', '5'))
const gc = () => (globalThis as {Bun?: {gc(force: boolean): void}}).Bun?.gc(true)
if (out) writeFileSync(out, '')
for (const [W, H] of grids) {
  const g = createForceGrid(W, H, R)
  for (const sc of scenarios) {
    // Alternate the implementations on fresh simulations so that JIT and thermal drift hit both alike.
    const cand: Trace[] = [], base: Trace[] = []
    for (let k = 0; k < REPEAT; k++) {
      gc(); cand.push(run(candidate.createPressurePulses, g, sc, false))
      if (ref) {gc(); base.push(run(ref, g, sc, false))}
    }
    const stat = (t: Trace[]) => ({cold: median(t.slice(1).map(x => x.cold)), hot: median(t.slice(1).flatMap(x => x.hot)), heap: median(t.slice(1).map(x => x.heap))})
    const c = stat(cand)
    let row: Record<string, unknown> = {grid: `${W}x${H}`, scenario: sc.name, steps: STEPS,
      coldMs: +c.cold.toFixed(3), hotMs: +c.hot.toFixed(3), heapKB: Math.round(c.heap / 1024)}
    if (ref) {
      const r = stat(base)
      const eq = compare(run(ref, g, sc, true).frames, run(candidate.createPressurePulses, g, sc, true).frames)
      row = {...row, refColdMs: +r.cold.toFixed(3), refHotMs: +r.hot.toFixed(3), speedup: +(r.hot / c.hot).toFixed(2), ...eq}
    }
    console.log(JSON.stringify(row))
    if (out) appendFileSync(out, JSON.stringify(row) + '\n')
  }
}
