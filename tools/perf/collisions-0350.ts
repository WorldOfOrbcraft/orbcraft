// rtk proxy bun tools/perf/collisions-0350.ts [path/to/previous/src] [--rounds N]
// 0.35: the start-of-step contact search of the collision kernel (a sweep over swept boxes from 32 solids up) and the
// squared-distance test in `separate`. Scenes of collisions-028 (planar, 8..512 solids on a field that grows with the
// count) and the same scenes in three dimensions (z spread over a third of the field's height, vz like vx): one
// advanceCollisions step after a second of play, a 600-step predictTrajectory and a 2-second stepper run (bounces only) at a fixed 1/120 s
// (`limit: false`).
// With a previous source tree (`git archive <rev> src | tar -x -C .local/head`, then `.local/head/src`) both run the
// same calls in alternation and every result (bodies, impacts, the path) must be identical, compared as JSON with
// -0 kept. "first" is the first call of each kind in this process (cold: not yet compiled by the JIT); "warm" the
// median over the rounds of a median of repeated calls. Milliseconds. ONLY=<text> runs the cases whose name has it.
import {join} from 'node:path'
import {mulberry32} from '../../src/core/random'
import {median} from '../../src/perf/stats'
type Api = typeof import('../../src/simulation/collisions')
type Body = import('../../src/simulation/collisions').OrbitalBody
const args = process.argv.slice(2)
const rounds = Number(args.includes('--rounds') ? args[args.indexOf('--rounds') + 1] : 0) || 7
const previousRoot = args.find(a => !a.startsWith('--') && !/^\d+$/.test(a))
const current: Api = await import('../../src/simulation/collisions')
const previous: Api | undefined = previousRoot ? await import(join(process.cwd(), previousRoot, 'simulation/collisions.ts')) : undefined
const options = {gravity: 800000, seed: 1}, dt = 1 / 120
// The stepper runs without shatters so the numbers stay comparable with 0.34/0.35, where fragments shattered one another
// without bound (8 bodies became 32000 within 70 steps); 0.36 bounds this with minFragmentMass.
const bounce = {...options, splitSpeed: Infinity}

function scene(count: number, seed: number, width: number, height: number, scale: number, depth = 0): Body[] {
  const random = mulberry32(seed), out: Body[] = []
  for (let tries = 0; out.length < count && tries < 100000; tries++) {
    const radius = (40 + 52 * random()) * scale, x = radius + random() * (width - 2 * radius), y = radius + random() * (height - 2 * radius)
    const z = depth ? random() * depth : 0
    if (out.some(b => Math.hypot(b.x - x, b.y - y, (b.z ?? 0) - z) < b.radius + radius + 2)) continue
    const speed = 50 + 550 * random(), angle = 2 * Math.PI * random()
    const body: Body = {id: out.length + 1, x, y, vx: speed * Math.cos(angle), vy: speed * Math.sin(angle), mass: (radius / 50) ** 3, radius}
    if (depth) {body.z = z; body.vz = speed * Math.sin(3 * angle) / 3}
    out.push(body)
  }
  return out
}
// JSON keeps -0 apart from 0 only through a replacer.
const exact = (value: unknown) => JSON.stringify(value, (_, v) => typeof v === 'number' && Object.is(v, -0) ? '-0' : v)

type Case = {name: string, run: (api: Api) => unknown, repeat: number}
const cases: Case[] = []
for (const depth of [0, 1]) for (const [count, width, height, scale] of [[8, 1600, 900, 1], [32, 3200, 1800, 1], [128, 6400, 3600, 0.5], [512, 12800, 7200, 0.25]] as const) {
  const bodies = scene(count, 2026 + count, width, height, scale, depth ? height / 3 : 0)
  let state = bodies
  for (let n = 0; n < 120; n++) state = current.advanceCollisions(state, dt, options).bodies
  const after = state, label = `${depth ? '3d' : '2d'} ${bodies.length}`
  cases.push({name: `${label}: step (${after.length} after 1 s)`, run: api => api.advanceCollisions(after, dt, options), repeat: count >= 128 ? 5 : 50})
  cases.push({name: `${label}: predict 600 steps`, run: api => api.predictTrajectory(bodies, bodies[0].id, dt, 600, options), repeat: 1})
  cases.push({name: `${label}: stepper run 2 s`, run: api => {
    const stepper = api.createCollisionStepper(bodies, bounce), out = stepper.run(2, {dt, limit: false})
    return [out, stepper.bodies()]
  }, repeat: 1})
}

const rows: Record<string, unknown>[] = []
for (const c of cases.filter(c => !process.env.ONLY || c.name.includes(process.env.ONLY))) {
  const apis: [string, Api][] = [['now', current], ...(previous ? [['before', previous] as [string, Api]] : [])]
  const first: Record<string, number> = {}, warm: Record<string, number[]> = {}, results: string[] = []
  for (const [tag, api] of apis) {const t = performance.now(); results.push(exact(c.run(api))); first[tag] = performance.now() - t; warm[tag] = []}
  if (results[1] !== undefined && results[0] !== results[1]) throw Error(`${c.name}: result differs from the previous source`)
  for (let round = 0; round < rounds; round++) for (const [tag, api] of apis) {
    const times: number[] = []
    for (let k = 0; k < c.repeat; k++) {const t = performance.now(); c.run(api); times.push(performance.now() - t)}
    warm[tag].push(median(times)!)
  }
  const row: Record<string, unknown> = {name: c.name, first: +first.now.toFixed(3), warm: +median(warm.now)!.toFixed(4)}
  if (previous) Object.assign(row, {firstBefore: +first.before.toFixed(3), warmBefore: +median(warm.before)!.toFixed(4), speedup: +(median(warm.before)! / median(warm.now)!).toFixed(2), identical: true})
  rows.push(row)
  console.log(JSON.stringify(row))
}
console.log(`collisions-0350: bun ${Bun.version}, ${process.platform}/${process.arch}, ${rounds} rounds${previous ? ', results identical to ' + previousRoot : ''}`)
