#!/usr/bin/env bun
// Benchmarks of lib-physics-0240 (docs/physics-0240.md): one step of orbcraft/physics at DriftRelay's largest build
// (44 parts) and at a few hundred parts, Rust/WASM against the TypeScript fallback, and against DriftRelay's own
// JavaScript where it computes the same thing (parts.mjs: stats, graph, connected).
//
//   bun tools/perf/physics-0240.ts [--rounds N] [--driftrelay <folder with parts.mjs>] [--rapier <folder with node_modules>]
//
// Backends run alternately; each figure is the median over the rounds of a median of repeated runs, in milliseconds.
// --rapier: a folder where `@dimforge/rapier3d-compat` is installed, to time Rapier's world.step on the same scene
// (the engine DriftRelay uses; one collider per part on one compound body, CCD off).
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {median as medianOf} from '../../src/perf/stats'
import {
  allocateField, components, massProperties, solveLoads, splitBody, stepRigid, type RigidWorld, type Vec3,
} from '../../src/physics'
import {edges, machine, parts, slab, type Cell} from '../../tests/unit/physics-fixture'

const args = process.argv.slice(2)
const option = (name: string) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
const rounds = Number(option('--rounds')) || 7
const median = (xs: number[]) => medianOf(xs)!
function time(fn: () => unknown, runs = 9) {
  fn()
  const out: number[] = []
  for (let i = 0; i < runs; i++) {const t = performance.now(); fn(); out.push(performance.now() - t)}
  return median(out)
}
type Case = {name: string; runs: Record<string, () => unknown>}
const cases: Case[] = []

for (const n of [44, 300]) {
  const cells = slab(n), e = edges(cells), p = parts(cells)
  // The step: two flat machines of n parts each (one compound body, a box per part), one resting on a floor and the
  // other dropped onto it with a small tilt, gravity on.
  const flat: Cell[] = cells.map(([x, y, , k]) => [x, 0, y, k])
  const a = machine(flat, [0, 0, 0], 0), b = machine(flat, [0.3, 1.2, 0.2], 1)
  const floor = {body: -1, type: 'plane' as const, positionM: [0, -0.48, 0] as Vec3}
  const tilt: [number, number, number, number] = [0.02, 0, 0.01, 1], m = Math.hypot(...tilt)
  const world: RigidWorld = {bodies: [a.body, {...b.body, orientation: tilt.map(x => x / m) as typeof tilt, velocityMps: [0, -1, 0]}],
    shapes: [...a.shapes, ...b.shapes, floor], gravityMps2: [0, -9.81, 0]}
  // Advance until the machines touch, then time one step there.
  let touching = world
  for (let i = 0; i < 20; i++) touching = {...touching, bodies: stepRigid(touching, {dtS: 1 / 90, backend: 'wasm'}).bodies}
  const contacts = stepRigid(touching, {dtS: 1 / 90}).contacts.length
  cases.push({name: `step, 2 × ${n} parts, ${contacts} contacts`, runs: {wasm: () => stepRigid(touching, {dtS: 1 / 90, backend: 'wasm'}), ts: () => stepRigid(touching, {dtS: 1 / 90, backend: 'ts'})}})
  cases.push({name: `mass properties, ${n} parts`, runs: {wasm: () => massProperties(p, {backend: 'wasm'}), ts: () => massProperties(p, {backend: 'ts'})}})
  const loadProblem = {nodes: p.map((q, i) => ({massKg: q.massKg, positionM: q.positionM, forceN: (i % 11 ? [0, 0, 0] : [0, 0, 400]) as Vec3})),
    edges: e.map(x => ({...x, axialStiffnessNpm: 2e7, shearStiffnessNpm: 8e6})), root: 0, motion: {accelerationMps2: [0, 0, 3] as Vec3, angularVelocityRps: [0, 1, 0] as Vec3}}
  cases.push({name: `structural loads, ${n} nodes, ${e.length} connections`, runs: {wasm: () => solveLoads(loadProblem, {backend: 'wasm'}), ts: () => solveLoads(loadProblem, {backend: 'ts'})}})
  const cut = (x: {a: number; b: number}) => !(x.a === 0 && x.b === 1)
  cases.push({name: `split, ${n} parts`, runs: {ts: () => splitBody(a.body, a.parts, components(n, e, cut))}})
  const requests = e.map((_, i) => ({demand: (i % 9) / 4, capacity: 0.8, unitCostJ: 1.05}))
  cases.push({name: `field allocation, ${e.length} connections`, runs: {ts: () => allocateField(requests, 40)}})
}

const driftrelay = option('--driftrelay')
if (driftrelay) {
  const dr = await import(pathToFileURL(join(resolve(driftrelay), 'parts.mjs')).href)
  for (const n of [44, 300]) {
    const cells = slab(n), plan = cells.map(([x, y, z, k]) => [x, y, z, k])
    const e = edges(cells), p = parts(cells)
    const name = (s: string) => cases.find(c => c.name.startsWith(s))!
    name(`mass properties, ${n}`).runs.driftrelay = () => dr.stats(plan)
    // graph() builds the connection graph and its joint tree; connected() walks it from the core.
    const g = dr.graph(plan)
    name(`split, ${n}`).runs.driftrelay = () => dr.connected(plan[0], g.edges)
    cases.push({name: `connection graph, ${n} parts`, runs: {driftrelay: () => dr.graph(plan), ts: () => components(n, edges(cells))}})
    void e; void p
  }
}

const rapierRoot = option('--rapier')
if (rapierRoot) {
  const R = (await import(pathToFileURL(join(resolve(rapierRoot), 'node_modules/@dimforge/rapier3d-compat/rapier.mjs')).href)).default
  await R.init()
  for (const n of [44, 300]) {
    const cells: Cell[] = slab(n)
    const world = new R.World({x: 0, y: -9.81, z: 0})
    world.timestep = 1 / 90
    world.numSolverIterations = 8
    world.createCollider(R.ColliderDesc.cuboid(50, 0.5, 50).setTranslation(0, -0.98, 0))
    for (const [y, vy, at] of [[0, 0, [0, 0]], [1.2, -1, [0.3, 0.2]]] as const) {
      const body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(at[0], y, at[1]).setLinvel(0, vy, 0))
      for (const [x, , z, k] of cells.map(([x, yy, , k]) => [x, 0, yy, k] as Cell)) world.createCollider(R.ColliderDesc.cuboid(0.478, 0.48, 0.478).setTranslation(x, 0, z).setMass(k === 'core' ? 4 : 1.5), body)
    }
    for (let i = 0; i < 20; i++) world.step()
    const name = cases.find(c => c.name.startsWith(`step, 2 × ${n}`))!
    name.runs.rapier = () => world.step()
  }
}

const results = cases.map(c => ({name: c.name, times: Object.fromEntries(Object.keys(c.runs).map(k => [k, [] as number[]]))}))
for (let r = 0; r < rounds; r++) cases.forEach((c, i) => {
  const keys = Object.keys(c.runs)
  for (const k of r % 2 ? keys.reverse() : keys) results[i].times[k].push(time(c.runs[k]))
})
const columns = [...new Set(results.flatMap(r => Object.keys(r.times)))]
console.log(['case', ...columns].join(' | '))
for (const r of results) console.log([r.name, ...columns.map(k => r.times[k] ? median(r.times[k]).toFixed(4) : '—')].join(' | '))
