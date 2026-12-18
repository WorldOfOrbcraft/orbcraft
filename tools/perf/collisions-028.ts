#!/usr/bin/env bun
// Benchmarks of the planar collision kernel (docs/collisions.md): one advanceCollisions step at 1/120 s and a
// 600-step predictTrajectory, on seeded scenes of a 1600 x 900 field (radii 40..92, mass (radius/50)^3,
// speeds 50..600, gravity 800000, splitSpeed 75).
//
//   bun tools/perf/collisions-028.ts [--rounds N]
//
// Each figure is the median over the rounds of a median of repeated runs, in milliseconds. The checksum sums the
// positions of the final bodies and the fragment count, so equal checksums mean equal work.
import {mulberry32} from '../../src/core/random'
import {median as medianOf} from '../../src/perf/stats'
import {advanceCollisions, predictTrajectory, type OrbitalBody} from '../../src/simulation/collisions'

const args = process.argv.slice(2)
const rounds = Number(args.includes('--rounds') ? args[args.indexOf('--rounds') + 1] : 0) || 7
const median = (xs: number[]) => medianOf(xs)!
const options = {gravity: 800000, seed: 1}, dt = 1 / 120

function scene(count: number, seed: number, width = 1600, height = 900, scale = 1): OrbitalBody[] {
  const random = mulberry32(seed), out: OrbitalBody[] = []
  for (let tries = 0; out.length < count && tries < 100000; tries++) {
    const radius = (40 + 52 * random()) * scale, x = radius + random() * (width - 2 * radius), y = radius + random() * (height - 2 * radius)
    if (out.some(b => Math.hypot(b.x - x, b.y - y) < b.radius + radius + 2)) continue
    const speed = 50 + 550 * random(), angle = 2 * Math.PI * random()
    out.push({id: out.length + 1, x, y, vx: speed * Math.cos(angle), vy: speed * Math.sin(angle), mass: (radius / 50) ** 3, radius})
  }
  return out
}
function time(fn: () => unknown, runs = 15) {
  fn()
  const out: number[] = []
  for (let i = 0; i < runs; i++) {const t = performance.now(); fn(); out.push(performance.now() - t)}
  return median(out)
}

const rows: {name: string, ms: number, checksum: number}[] = []
for (const [count, width, height, scale] of [[8, 1600, 900, 1], [32, 3200, 1800, 1], [128, 6400, 3600, 0.5], [512, 12800, 7200, 0.25]] as const) {
  const bodies = scene(count, 2026 + count, width, height, scale)
  // Measure a step taken after a second of play, so contacts and shatters are part of the state.
  let state = bodies, fragments = 0
  for (let n = 0; n < 120; n++) {const out = advanceCollisions(state, dt, options); state = out.bodies; fragments += out.impacts.reduce((s, e) => s + e.fragments.length, 0)}
  const step = state, sum = step.reduce((s, b) => s + b.x + b.y, 0) + fragments
  rows.push({name: `step, ${bodies.length} bodies (${step.length} after 1 s)`, ms: median(Array.from({length: rounds}, () => time(() => advanceCollisions(step, dt, options)))), checksum: sum})
  const path = predictTrajectory(bodies, bodies[0].id, dt, 600, options)
  rows.push({name: `predict 600 steps, ${bodies.length} bodies`, ms: median(Array.from({length: rounds}, () => time(() => predictTrajectory(bodies, bodies[0].id, dt, 600, options), 5))),
    checksum: path.points.length + (path.impact ? path.impact.time : 0)})
}
console.log(`collisions-028: bun ${Bun.version}, ${process.platform}/${process.arch}, ${rounds} rounds`)
for (const r of rows) console.log(`${r.name.padEnd(42)} ${r.ms.toFixed(4).padStart(10)} ms   checksum ${r.checksum.toFixed(6)}`)
