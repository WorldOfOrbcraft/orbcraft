// rtk proxy bun tools/perf/collisions-0390.ts [path/to/previous/src] [--rounds N]
// 0.39: the two O(N²) pieces left in the collision kernel's default path, and momentum under `activeGravity: {tree}`.
// - "limit": a stepper run of 1 s at dt 1/120 with the default step limit (`limit: 'all'`, stepLimitSlots before every
//   substep), bounces only, on the scenes of collisions-0350 (planar, the field grows with the count) at 512, 2048 and
//   8192 bodies (0.25 s) and the same in three dimensions; and an orbital scene (a star, 2047 small bodies on circular orbits).
// - "separate": one advanceCollisions step without gravity of a packed field (30 % of the bodies placed overlapping an
//   earlier one, as after a breakup), whose separation runs all 4 passes.
// With a previous source tree (`git archive <rev> src | tar -x -C .local/head`, then `.local/head/src`) both run in
// alternation and every result must be identical (JSON with -0 kept). "first" is the first call of each kind in this
// process (cold), "warm" the median over the rounds of the median of repeated calls. Milliseconds.
// - "momentum": a stepper run of 2 s (240 substeps of 1/120 s, bounces conserve momentum) under `activeGravity:
//   {tree: theta}` and `{tree: theta, symmetric: true}`, and the pair sum. `drift` is |P(2 s) − P(0)| / Σ m |v(0)|;
//   `net` is |Σ m a| / Σ m |a| of collisionAccelerations at the start; `maxRel` and `medianRel` the force error against
//   the pair sum, `overBound` the largest error over the stated bound plus 10⁻¹² of the sum of the pair terms'
//   magnitudes (must stay ≤ 1, and it throws otherwise); `warm` a 600-step forecast (150 at 2048 bodies).
// ONLY=<text> runs the cases whose name has it.
import {join} from 'node:path'
import {mulberry32} from '../../src/core/random'
import {median} from '../../src/perf/stats'
type Api = typeof import('../../src/simulation/collisions')
type Body = import('../../src/simulation/collisions').OrbitalBody
type Options = import('../../src/simulation/collisions').CollisionOptions
const args = process.argv.slice(2)
const rounds = Number(args.includes('--rounds') ? args[args.indexOf('--rounds') + 1] : 0) || 5
const previousRoot = args.find(a => !a.startsWith('--') && !/^\d+$/.test(a))
const current: Api = await import('../../src/simulation/collisions')
const previous: Api | undefined = previousRoot ? await import(join(process.cwd(), previousRoot, 'simulation/collisions.ts')) : undefined
const options: Options = {gravity: 800000, seed: 1}, dt = 1 / 120
const bounce: Options = {...options, splitSpeed: Infinity}
const exact = (value: unknown) => JSON.stringify(value, (_, v) => typeof v === 'number' && Object.is(v, -0) ? '-0' : v)
const only = (name: string) => !process.env.ONLY || name.includes(process.env.ONLY)

function scene(count: number, seed: number, width: number, height: number, scale: number, depth = 0): Body[] {
  const random = mulberry32(seed), out: Body[] = []
  // Rejection on a coarse grid of cells (the scenes of collisions-0350, placed in O(N) instead of O(N²)).
  const cell = 200 * scale, grid = new Map<string, Body[]>()
  for (let tries = 0; out.length < count && tries < 100000; tries++) {
    const radius = (40 + 52 * random()) * scale, x = radius + random() * (width - 2 * radius), y = radius + random() * (height - 2 * radius)
    const z = depth ? random() * depth : 0
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell)
    let clash = false
    for (let gx = cx - 1; gx <= cx + 1 && !clash; gx++) for (let gy = cy - 1; gy <= cy + 1 && !clash; gy++)
      clash = (grid.get(gx + ',' + gy) ?? []).some(b => Math.hypot(b.x - x, b.y - y, (b.z ?? 0) - z) < b.radius + radius + 2)
    if (clash) continue
    const speed = 50 + 550 * random(), angle = 2 * Math.PI * random()
    const body: Body = {id: out.length + 1, x, y, vx: speed * Math.cos(angle), vy: speed * Math.sin(angle), mass: (radius / 50) ** 3, radius}
    if (depth) {body.z = z; body.vz = speed * Math.sin(3 * angle) / 3}
    out.push(body)
    const key = cx + ',' + cy
    grid.set(key, [...grid.get(key) ?? [], body])
  }
  return out
}

function orbital(count: number, depth: boolean): Body[] {
  const random = mulberry32(77), G = options.gravity!, star = 2e4
  const out: Body[] = [{id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: star, radius: 300, ...(depth ? {z: 0, vz: 0} : {})}]
  for (let i = 1; i < count; i++) {
    const a = 2000 + 18000 * random(), phase = 2 * Math.PI * random(), v = Math.sqrt(G * star / a)
    const b: Body = {id: i + 1, x: a * Math.cos(phase), y: a * Math.sin(phase), vx: -v * Math.sin(phase), vy: v * Math.cos(phase), mass: 1e-3 * (1 + random()), radius: 4 + 4 * random()}
    if (depth) {b.z = (random() - .5) * 400; b.vz = (random() - .5) * 20}
    out.push(b)
  }
  return out
}

function packed(count: number, depth: boolean): Body[] {
  const random = mulberry32(4), out: Body[] = [], width = Math.sqrt(count) * 30
  for (let i = 0; i < count; i++) {
    const radius = 3 + 6 * random()
    let x = (random() - .5) * width, y = (random() - .5) * width, z = (random() - .5) * width / 3
    if (i && random() < .3) {
      const o = out[Math.floor(random() * i)], angle = 2 * Math.PI * random(), d = (o.radius + radius) * (.6 + .3 * random())
      x = o.x + d * Math.cos(angle); y = o.y + d * Math.sin(angle); z = o.z ?? 0
    }
    const b: Body = {id: i + 1, x, y, vx: 0, vy: 0, mass: radius ** 3, radius}
    if (depth) {b.z = z; b.vz = 0}
    out.push(b)
  }
  return out
}

function timed(name: string, run: (api: Api) => unknown, repeat: number) {
  if (!only(name)) return
  const apis: [string, Api][] = [['now', current], ...(previous ? [['before', previous] as [string, Api]] : [])]
  const first: Record<string, number> = {}, warm: Record<string, number[]> = {}, results: string[] = []
  for (const [tag, api] of apis) {const t = performance.now(); results.push(exact(run(api))); first[tag] = performance.now() - t; warm[tag] = []}
  if (results[1] !== undefined && results[0] !== results[1]) throw Error(`${name}: result differs from the previous source`)
  for (let round = 0; round < rounds; round++) for (const [tag, api] of apis) {
    const times: number[] = []
    for (let k = 0; k < repeat; k++) {const t = performance.now(); run(api); times.push(performance.now() - t)}
    warm[tag].push(median(times)!)
  }
  const now = median(warm.now)!, row: Record<string, unknown> = {name, first: +first.now.toFixed(2), warm: +now.toFixed(2)}
  if (previous) {
    const before = median(warm.before)!
    Object.assign(row, {firstBefore: +first.before.toFixed(2), warmBefore: +before.toFixed(2), speedup: +(before / now).toFixed(2), identical: true})
  }
  console.log(JSON.stringify(row))
}

const fields = [[512, 12800, 7200, 0.25], [2048, 25600, 14400, 0.125], [8192, 51200, 28800, 0.0625]] as const
for (const depth of [0, 1]) for (const [count, width, height, scale] of fields) {
  const bodies = scene(count, 2026 + count, width, height, scale, depth ? height / 3 : 0), label = `${depth ? '3d' : '2d'} ${bodies.length}`
  const seconds = count > 4000 ? 0.25 : 1
  timed(`limit ${label}: stepper run ${seconds} s`, api => {
    const stepper = api.createCollisionStepper(bodies, bounce), out = stepper.run(seconds, {dt})
    return [out.steps, out.lastDt, out.impacts.length, stepper.bodies()]
  }, 1)
}
for (const depth of [false, true]) {
  const bodies = orbital(2048, depth)
  timed(`limit ${depth ? '3d' : '2d'} orbital 2048: stepper run 1 s`, api => {
    const stepper = api.createCollisionStepper(bodies, bounce), out = stepper.run(1, {dt: 0.05})
    return [out.steps, out.lastDt, stepper.bodies()]
  }, 1)
}
for (const depth of [false, true]) for (const count of [512, 2048, 8192]) {
  const bodies = packed(count, depth)
  timed(`separate ${depth ? '3d' : '2d'} ${count} packed: one step`, api => api.advanceCollisions(bodies, 1e-6, {gravity: 0, splitSpeed: Infinity}).bodies, count > 4000 ? 1 : 3)
}

// Momentum under the tree.
const thetas = [0.5, 1]
for (const depth of [0, 1]) for (const [count, width, height, scale] of fields.slice(0, 2)) {
  const bodies = scene(count, 2026 + count, width, height, scale, depth ? height / 3 : 0), label = `${depth ? '3d' : '2d'} ${bodies.length}`
  const steps = count > 1000 ? 150 : 600
  const slack = bodies.map(a => 1e-12 * bodies.reduce((s, b) => a === b ? s : s + options.gravity! * b.mass /
    (Math.max((b.x - a.x) ** 2 + (b.y - a.y) ** 2 + ((b.z ?? 0) - (a.z ?? 0)) ** 2, (a.radius + b.radius) ** 2)), 0))
  const momentum = (list: readonly Body[]) => {
    let px = 0, py = 0, pz = 0, scale = 0
    for (const b of list) {px += b.mass * b.vx; py += b.mass * b.vy; pz += b.mass * (b.vz ?? 0); scale += b.mass * Math.hypot(b.vx, b.vy, b.vz ?? 0)}
    return {px, py, pz, scale}
  }
  const p0 = momentum(bodies), reference = current.collisionAccelerations(bodies, options)
  for (const gravity of ['pairs', ...thetas.flatMap(theta => [{tree: theta}, {tree: theta, symmetric: true}])] as Options['activeGravity'][]) {
    const name = `momentum ${label}: ${typeof gravity === 'string' ? gravity : `tree ${gravity!.tree}${gravity!.symmetric ? ' symmetric' : ''}`}`
    if (!only(name)) continue
    const o: Options = {...bounce, activeGravity: gravity}
    const stepper = current.createCollisionStepper(bodies, o)
    stepper.run(2, {dt, limit: false})
    const p1 = momentum(stepper.bodies()), drift = Math.hypot(p1.px - p0.px, p1.py - p0.py, p1.pz - p0.pz) / p0.scale
    const a = current.collisionAccelerations(bodies, o)
    let nx = 0, ny = 0, nz = 0, sum = 0, overBound = 0
    const rel: number[] = []
    for (let i = 0; i < bodies.length; i++) {
      const m = bodies[i].mass, ax = a.ax[i], ay = a.ay[i], az = a.az?.[i] ?? 0
      nx += m * ax; ny += m * ay; nz += m * az; sum += m * Math.hypot(ax, ay, az)
      const error = Math.hypot(ax - reference.ax[i], ay - reference.ay[i], az - (reference.az?.[i] ?? 0))
      rel.push(error / Math.hypot(reference.ax[i], reference.ay[i], reference.az?.[i] ?? 0))
      if (a.bound) overBound = Math.max(overBound, error / (a.bound[i] + slack[i]))
    }
    if (overBound > 1) throw Error(`${name}: a force error exceeds its bound`)
    const times: number[] = []
    current.predictTrajectory(bodies, bodies[0].id, dt, steps, o)
    for (let round = 0; round < rounds; round++) {const t = performance.now(); current.predictTrajectory(bodies, bodies[0].id, dt, steps, o); times.push(performance.now() - t)}
    console.log(JSON.stringify({name, drift: +drift.toExponential(2), net: +(Math.hypot(nx, ny, nz) / sum).toExponential(2),
      maxRel: +Math.max(...rel).toExponential(2), medianRel: +median(rel)!.toExponential(2), overBound: +overBound.toFixed(3), warm: +median(times)!.toFixed(2)}))
  }
}
console.log(`collisions-0390: bun ${Bun.version}, ${process.platform}/${process.arch}, ${rounds} rounds${previous ? ', identical to ' + previousRoot : ''}`)
