#!/usr/bin/env bun
// Batched trajectory prediction (docs/orbital-batch.md): predictTrajectories over every body of a seeded scene against
// one predictTrajectory per body, 600 steps at 1/120 s, on the scenes of collisions-028 (radii 40..92, mass
// (radius/50)^3, speeds 50..600, gravity 800000, splitSpeed 75), 8, 32, 64 and 128 bodies.
//
//   bun tools/perf/orbital-batch.ts [--rounds N] [--steps N]
//
// Times are the median over the rounds, in milliseconds. `same` says the batch at stride 1 deep-equals the singles and
// the thinned batch equals the thinned singles. Memory is the retained heap of the result after a forced collection
// (Bun.gc(true)), next to the stored point count; it varies with the runtime and is reported, never asserted.
import {deepEquals} from 'bun'
import {mulberry32} from '../../src/core/random'
import {median as medianOf} from '../../src/perf/stats'
import {predictTrajectories, predictTrajectory, type OrbitalBody, type TrajectoryPrediction} from '../../src/simulation/collisions'

const args = process.argv.slice(2)
const flag = (name: string, fallback: number) => Number(args.includes(name) ? args[args.indexOf(name) + 1] : 0) || fallback
const rounds = flag('--rounds', 3), steps = flag('--steps', 600), stride = 10
const options = {gravity: 800000, seed: 1}, dt = 1 / 120

function scene(count: number, seed: number, width: number, height: number, scale: number): OrbitalBody[] {
  const random = mulberry32(seed), out: OrbitalBody[] = []
  for (let tries = 0; out.length < count && tries < 100000; tries++) {
    const radius = (40 + 52 * random()) * scale, x = radius + random() * (width - 2 * radius), y = radius + random() * (height - 2 * radius)
    if (out.some(b => Math.hypot(b.x - x, b.y - y) < b.radius + radius + 2)) continue
    const speed = 50 + 550 * random(), angle = 2 * Math.PI * random()
    out.push({id: out.length + 1, x, y, vx: speed * Math.cos(angle), vy: speed * Math.sin(angle), mass: (radius / 50) ** 3, radius})
  }
  return out
}
function time(fn: () => unknown) {
  fn()
  const out: number[] = []
  for (let i = 0; i < rounds; i++) {const t = performance.now(); fn(); out.push(performance.now() - t)}
  return medianOf(out)!
}
function retained(make: () => unknown) {
  Bun.gc(true)
  const before = process.memoryUsage().heapUsed, keep = make()
  Bun.gc(true)
  const bytes = process.memoryUsage().heapUsed - before
  return keep ? Math.max(0, bytes) : 0
}
const thin = (p: TrajectoryPrediction): TrajectoryPrediction => {
  const last = p.impact ? p.points.length - 1 : -1
  const points = p.points.filter((_, n) => n === 0 || n === last || n % stride === 0 || (!p.impact && n === steps))
  return p.impact ? {points, impact: p.impact} : {points}
}
const count = (ps: Iterable<TrajectoryPrediction>) => [...ps].reduce((s, p) => s + p.points.length, 0)

console.log(`orbital-batch: bun ${Bun.version}, ${process.platform}/${process.arch}, ${rounds} rounds, ${steps} steps, stride ${stride}`)
console.log(`bodies  singles ms   batch ms  speed-up  batch/${stride} ms  contacts  same   points 1/${stride}   heap KiB 1/${stride}`)
for (const [n, width, height, scale] of [[8, 1600, 900, 1], [32, 3200, 1800, 1], [64, 4800, 2700, 0.75], [128, 6400, 3600, 0.5]] as const) {
  const bodies = scene(n, 2026 + n, width, height, scale), ids = bodies.map(b => b.id)
  const singles = ids.map(id => predictTrajectory(bodies, id, dt, steps, options))
  const batch = predictTrajectories(bodies, ids, dt, steps, options), sparse = predictTrajectories(bodies, ids, dt, steps, options, stride)
  const same = ids.every((id, i) => deepEquals(batch.get(id), singles[i], true) && deepEquals(sparse.get(id), thin(singles[i]), true))
  const singleMs = time(() => ids.map(id => predictTrajectory(bodies, id, dt, steps, options)))
  const batchMs = time(() => predictTrajectories(bodies, ids, dt, steps, options))
  const sparseMs = time(() => predictTrajectories(bodies, ids, dt, steps, options, stride))
  const heap1 = retained(() => predictTrajectories(bodies, ids, dt, steps, options))
  const heapS = retained(() => predictTrajectories(bodies, ids, dt, steps, options, stride))
  const contacts = singles.filter(p => p.impact).length
  console.log([String(bodies.length).padStart(6), singleMs.toFixed(2).padStart(11), batchMs.toFixed(2).padStart(10),
    `${(singleMs / batchMs).toFixed(1)}x`.padStart(9), sparseMs.toFixed(2).padStart(13), String(contacts).padStart(9),
    String(same).padStart(5), `${count(batch.values())}/${count(sparse.values())}`.padStart(15),
    `${(heap1 / 1024).toFixed(0)}/${(heapS / 1024).toFixed(0)}`.padStart(17)].join(' '))
}
