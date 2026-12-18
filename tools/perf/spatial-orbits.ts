#!/usr/bin/env bun
// Three-dimensional mode of the collision kernel (docs/spatial-orbits.md) next to the planar mode on matching scenes.
// Planar scenes are those of collisions-028 (field 1600 x 900 scaled with the count); spatial scenes put the same number
// of spheres in a cube of the same volume per body. Gravity 800000, splitSpeed 75, dt 1/120 s.
// "debris" scenes hold 16 solid bodies and the rest as passiveIds, the state after a large shatter.
//
//   bun tools/perf/spatial-orbits.ts [--rounds N]
//
// Each figure is the median over the rounds of a median of repeated runs, in milliseconds. The checksum sums the final
// coordinates and fragment counts of the warm-up second, so equal checksums mean equal work across runs.
import {mulberry32} from '../../src/core/random'
import {median as medianOf} from '../../src/perf/stats'
import {advanceCollisions, predictTrajectories, type CollisionOptions, type OrbitalBody} from '../../src/simulation/collisions'

const args = process.argv.slice(2)
const rounds = Number(args.includes('--rounds') ? args[args.indexOf('--rounds') + 1] : 0) || 5
const median = (xs: number[]) => medianOf(xs)!
const dt = 1 / 120

function scene(count: number, seed: number, three: boolean): OrbitalBody[] {
  const random = mulberry32(seed), out: OrbitalBody[] = [], scale = count > 64 ? Math.sqrt(64 / count) : 1
  const area = 1600 * 900 * count / 8, w = Math.sqrt(area * 16 / 9), h = area / w, side = Math.cbrt(area * 900)
  for (let tries = 0; out.length < count && tries < 200000; tries++) {
    const radius = (40 + 52 * random()) * scale
    const x = radius + random() * ((three ? side : w) - 2 * radius), y = radius + random() * ((three ? side : h) - 2 * radius)
    const z = three ? radius + random() * (side - 2 * radius) : 0
    if (out.some(b => Math.hypot(b.x - x, b.y - y, (b.z ?? 0) - z) < b.radius + radius + 2)) continue
    const speed = 50 + 550 * random(), u = three ? 2 * random() - 1 : 0, phi = 2 * Math.PI * random(), s = Math.sqrt(1 - u * u)
    const body: OrbitalBody = {id: out.length + 1, x, y, vx: speed * s * Math.cos(phi), vy: speed * s * Math.sin(phi), mass: (radius / 50) ** 3, radius}
    if (three) {body.z = z; body.vz = speed * u}
    out.push(body)
  }
  return out
}
function time(fn: () => unknown, runs: number) {
  fn()
  const out: number[] = []
  for (let i = 0; i < runs; i++) {const t = performance.now(); fn(); out.push(performance.now() - t)}
  return median(out)
}

const rows: {name: string, step: number, predict: number, checksum: number}[] = []
for (const count of [8, 32, 128, 512]) for (const kind of ['2D', '3D', '3D debris'] as const) {
  if (kind === '3D debris' && count < 128) continue
  const bodies = scene(count, 2026 + count, kind !== '2D')
  const options: CollisionOptions = {gravity: 800000, seed: 1, passiveIds: kind === '3D debris' ? bodies.slice(16).map(b => b.id) : undefined}
  let state = bodies, fragments = 0
  for (let n = 0; n < 120; n++) {const out = advanceCollisions(state, dt, options); state = out.bodies; fragments += out.impacts.reduce((s, e) => s + e.fragments.length, 0)}
  const warm = state
  const checksum = warm.reduce((s, b) => s + b.x + b.y + (b.z ?? 0), 0) + fragments
  const step = median(Array.from({length: rounds}, () => time(() => advanceCollisions(warm, dt, options), 15)))
  const ids = [bodies[0].id]
  const predict = median(Array.from({length: rounds}, () => time(() => predictTrajectories(bodies, ids, dt, 600, options), count > 128 ? 1 : 5)))
  rows.push({name: `${kind}, ${count} bodies (${warm.length} after 1 s)`, step, predict, checksum})
}
console.log(`spatial-orbits: bun ${Bun.version}, ${process.platform}/${process.arch}, ${rounds} rounds`)
console.log(`${'scene'.padEnd(36)} ${'step ms'.padStart(10)} ${'predict 600 ms'.padStart(15)}   checksum`)
for (const r of rows) console.log(`${r.name.padEnd(36)} ${r.step.toFixed(4).padStart(10)} ${r.predict.toFixed(2).padStart(15)}   ${r.checksum.toFixed(6)}`)
