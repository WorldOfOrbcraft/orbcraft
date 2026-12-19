// rtk proxy bun tools/perf/gravity-0380.ts [path/to/previous/src] [--rounds N]
// 0.38: mutual gravity of the collision kernel. Scenes of collisions-0350 (planar, the field grows with the count) at
// 128, 512 and 2048 bodies, and the same in three dimensions (z over a third of the field's height). Each case runs a
// forecast, predictTrajectory of the first body (600 steps at 1/120 s; 150 at 2048 bodies), with the default
// `activeGravity: 'pairs'` and with `{tree: theta}`.
// With a previous source tree (`git archive <rev> src | tar -x -C .local/head`, then `.local/head/src`) the default
// runs in alternation with it and every result must be identical (JSON with -0 kept). "first" is the first call of each
// kind in this process (cold: not yet compiled by the JIT); "warm" the median over the rounds of the median of
// repeated calls. Milliseconds. Tree rows add, at the start state: the largest and median relative force error against
// the pair sum (|a_tree − a_pairs| / |a_pairs|), the largest error over the stated bound plus rounding
// (`collisionAccelerations` bound + 10⁻¹² of the sum of the pair terms' magnitudes; must stay ≤ 1, and it throws
// otherwise), and the forecast's end-point offset from the pair sum's in radii of the body.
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
const exact = (value: unknown) => JSON.stringify(value, (_, v) => typeof v === 'number' && Object.is(v, -0) ? '-0' : v)
const thetas = [0.3, 0.5, 0.7, 1]

for (const depth of [0, 1]) for (const [count, width, height, scale] of [[128, 6400, 3600, 0.5], [512, 12800, 7200, 0.25], [2048, 25600, 14400, 0.125]] as const) {
  const bodies = scene(count, 2026 + count, width, height, scale, depth ? height / 3 : 0), steps = count > 1000 ? 150 : 600
  const label = `${depth ? '3d' : '2d'} ${bodies.length}`, repeat = count > 1000 ? 1 : 3
  const forecast = (api: Api, o: Options) => api.predictTrajectory(bodies, bodies[0].id, dt, steps, o)
  const runs: {name: string, run: (api: Api) => unknown, previous: boolean, theta?: number}[] = [
    {name: `${label}: forecast ${steps} steps, pairs`, run: api => forecast(api, options), previous: true},
    ...thetas.map(theta => ({name: `${label}: forecast ${steps} steps, tree ${theta}`, run: (api: Api) => forecast(api, {...options, activeGravity: {tree: theta}}), previous: false, theta})),
  ]
  let pairsWarm = NaN
  // Rounding allowance of each body: 10⁻¹² of the sum of the magnitudes of its pair terms.
  const slack = bodies.map(a => 1e-12 * bodies.reduce((s, b) => a === b ? s : s + options.gravity! * b.mass /
    (Math.max((b.x - a.x) ** 2 + (b.y - a.y) ** 2 + ((b.z ?? 0) - (a.z ?? 0)) ** 2, (a.radius + b.radius) ** 2)), 0))
  for (const c of runs) {
    if (process.env.ONLY && !c.name.includes(process.env.ONLY)) continue
    const apis: [string, Api][] = [['now', current], ...(previous && c.previous ? [['before', previous] as [string, Api]] : [])]
    const first: Record<string, number> = {}, warm: Record<string, number[]> = {}, results: string[] = []
    for (const [tag, api] of apis) {const t = performance.now(); results.push(exact(c.run(api))); first[tag] = performance.now() - t; warm[tag] = []}
    if (results[1] !== undefined && results[0] !== results[1]) throw Error(`${c.name}: result differs from the previous source`)
    for (let round = 0; round < rounds; round++) for (const [tag, api] of apis) {
      const times: number[] = []
      for (let k = 0; k < repeat; k++) {const t = performance.now(); c.run(api); times.push(performance.now() - t)}
      warm[tag].push(median(times)!)
    }
    const now = median(warm.now)!
    const row: Record<string, unknown> = {name: c.name, first: +first.now.toFixed(2), warm: +now.toFixed(2)}
    if (c.theta === undefined) pairsWarm = now
    if (apis.length > 1) {
      const before = median(warm.before)!
      Object.assign(row, {firstBefore: +first.before.toFixed(2), warmBefore: +before.toFixed(2), speedup: +(before / now).toFixed(2), identical: true})
    }
    if (c.theta !== undefined) {
      const reference = current.collisionAccelerations(bodies, options), tree = current.collisionAccelerations(bodies, {...options, activeGravity: {tree: c.theta}})
      const rel: number[] = []
      let overBound = 0
      for (let i = 0; i < bodies.length; i++) {
        const error = Math.hypot(tree.ax[i] - reference.ax[i], tree.ay[i] - reference.ay[i], (tree.az?.[i] ?? 0) - (reference.az?.[i] ?? 0))
        rel.push(error / Math.hypot(reference.ax[i], reference.ay[i], reference.az?.[i] ?? 0))
        overBound = Math.max(overBound, error / (tree.bound![i] + slack[i]))
      }
      if (overBound > 1) throw Error(`${c.name}: a force error exceeds its bound`)
      type Path = {points: number[][], depths?: number[]}
      const pa: Path = forecast(current, options), pb = JSON.parse(results[0]) as Path, a = pa.points, b = pb.points
      const k = Math.min(a.length, b.length) - 1, dz = pa.depths && pb.depths ? pa.depths[k] - pb.depths[k] : 0
      Object.assign(row, {speedupVsPairs: +(pairsWarm / now).toFixed(2), maxRelError: +Math.max(...rel).toExponential(2), medianRelError: +median(rel)!.toExponential(2),
        errorOverBound: +overBound.toFixed(3), endOffsetRadii: +(Math.hypot(a[k][0] - b[k][0], a[k][1] - b[k][1], dz) / bodies[0].radius).toExponential(2), sameLength: a.length === b.length})
    }
    console.log(JSON.stringify(row))
  }
}
console.log(`gravity-0380: bun ${Bun.version}, ${process.platform}/${process.arch}, ${rounds} rounds${previous ? ', pairs identical to ' + previousRoot : ''}`)
