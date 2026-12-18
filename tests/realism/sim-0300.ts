import {resolve} from 'node:path'
import {pathToFileURL, fileURLToPath} from 'node:url'

// Before/after measurements of docs/sim-0300.md, sections 1-3 and 5. Same inputs through the 0.29 sources and this
// tree in one process, with bitwise comparisons of the outputs.
//
//   git archive 9edf00b src | tar -x -C .local/base-0290
//   bun tests/realism/sim-0300.ts [--base .local/base-0290/src] [--runs 400] [--only limit,gravity,sync,debris,default]
//     [--sizes 300,60,1000,3000] [--modes hill,tree,every]
const root = fileURLToPath(new URL('../../', import.meta.url))
const arg = (name: string, fallback: string) => {const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback}
const base = resolve(root, arg('--base', '.local/base-0290/src'))
const runs = Number(arg('--runs', '400'))
const only = new Set(arg('--only', 'limit,gravity,sync,debris,default').split(','))
const load = async <T>(dir: string, file: string): Promise<T> => import(pathToFileURL(resolve(dir, file)).href) as Promise<T>
type Collisions = typeof import('../../src/simulation/collisions')
type Step = typeof import('../../src/simulation/orbitalStep')
type Body = import('../../src/simulation/collisions').OrbitalBody
type Options = import('../../src/simulation/collisions').CollisionStepperOptions
const [oldC, newC, oldS, newS, random] = await Promise.all([
  load<Collisions>(base, 'simulation/collisions.ts'), load<Collisions>(resolve(root, 'src'), 'simulation/collisions.ts'),
  load<Step>(base, 'simulation/orbitalStep.ts'), load<Step>(resolve(root, 'src'), 'simulation/orbitalStep.ts'),
  load<typeof import('../../src/core/random')>(resolve(root, 'src'), 'core/random.ts'),
])

const G = 6.674e-11, ME = 5.972e24, RE = 6.371e6
const stats = (t: number[]) => {const s = [...t].sort((a, b) => a - b); return {median: s[Math.floor(s.length / 2)], p95: s[Math.floor(s.length * .95)]}}
const fmt = (t: number[], digits = 3) => {const {median, p95} = stats(t); return `${median.toFixed(digits)} ms (p95 ${p95.toFixed(digits)})`}
/** With the mean: a method that does its work every K-th step has a small median and its cost in the mean. */
const fmtMean = (t: number[]) => `${fmt(t)} mean ${(t.reduce((a, b) => a + b, 0) / t.length).toFixed(3)} ms`
function digest(list: readonly Body[]) {
  const f = new Float64Array(list.length * 8)
  list.forEach((b, i) => f.set([b.id, b.x, b.y, b.z ?? 0, b.vx, b.vy, b.vz ?? 0, b.mass], i * 8))
  let h = 2166136261
  for (const byte of new Uint8Array(f.buffer)) h = Math.imul(h ^ byte, 16777619)
  return (h >>> 0).toString(16)
}

/** Earth, the Moon and `count` passive pieces on bound orbits from 1.5 to 4 Earth radii (the cloud of sim-0290.ts). */
function ring(count: number, seed = 1): {bodies: Body[], passive: number[]} {
  const rand = random.mulberry32(seed)
  const bodies: Body[] = [{id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: ME, radius: RE},
    {id: 2, x: 3.844e8, y: 0, z: 0, vx: 0, vy: 1022, vz: 0, mass: 7.35e22, radius: 1.737e6}]
  for (let k = 0; k < count; k++) {
    const r = RE * (1.5 + 2.5 * rand()), a = 2 * Math.PI * rand(), v = Math.sqrt(G * ME / r) * (.85 + .3 * rand())
    bodies.push({id: 10 + k, x: r * Math.cos(a), y: r * Math.sin(a), z: (rand() - .5) * 2e5, vx: -v * Math.sin(a), vy: v * Math.cos(a), vz: (rand() - .5) * 50,
      mass: 1e17 * (1 + 9 * rand()), radius: 3e4 + 3e4 * rand()})
  }
  return {bodies, passive: bodies.slice(2).map(b => b.id)}
}

/**
 * The Doomsday debris cloud of its 0.29 adoption, §4: `count` passive pieces holding `fraction` of Earth's mass in a
 * clump of radius `spread` whose centre circles Earth at 18,500 km, with a velocity dispersion of 150 m/s. Pieces are
 * basalt spheres (3,000 kg/m³). With `spread` 6,500 km for 300 pieces at 3.2 % (3,900 km for 60 at 0.6 %) the mean
 * nearest-neighbour spacing is about 700 km and a piece's Hill radius about 600 km, as Doomsday measured.
 */
function clump(count: number, fraction: number, spread: number, seed = 7): {bodies: Body[], passive: number[]} {
  const rand = random.mulberry32(seed), a = 1.85e7, v = Math.sqrt(G * ME / a), m = fraction * ME / count
  const radius = Math.cbrt(3 * m / (4 * Math.PI * 3000))
  const bodies: Body[] = [{id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: ME, radius: RE}]
  for (let k = 0; k < count; k++) {
    let x = 0, y = 0, z = 0
    do {x = 2 * rand() - 1; y = 2 * rand() - 1; z = 2 * rand() - 1} while (x * x + y * y + z * z > 1)
    bodies.push({id: 10 + k, x: a + spread * x, y: spread * y, z: spread * z * .5, vx: 150 * (2 * rand() - 1), vy: v + 150 * (2 * rand() - 1), vz: 150 * (2 * rand() - 1),
      mass: m, radius})
  }
  return {bodies, passive: bodies.slice(1).map(b => b.id)}
}

// ---- 1. Step limit without passive-passive pairs ----
if (only.has('limit')) {
  console.log('## 1. orbitalStepLimit, ring cloud (Earth, Moon, passive pieces)')
  for (const count of [99, 299, 999]) {
    const {bodies, passive} = ring(count), physics = {gravity: G}, limit = 120
    const time = (f: () => number) => {
      const times: number[] = []
      let value = 0
      for (let n = 0; n < runs; n++) {const t = performance.now(); value = f(); times.push(performance.now() - t)}
      return {times, value}
    }
    for (let warm = 0; warm < 3; warm++) {time(() => oldS.orbitalStepLimit(bodies, physics, limit)); time(() => newS.orbitalStepLimit(bodies, {...physics, passiveIds: passive}, limit))}
    const before = time(() => oldS.orbitalStepLimit(bodies, physics, limit))
    const same = time(() => newS.orbitalStepLimit(bodies, physics, limit))
    const after = time(() => newS.orbitalStepLimit(bodies, {...physics, passiveIds: passive}, limit))
    const reference = newS.orbitalStepLimitReference(bodies, {...physics, passiveIds: passive}, limit)
    console.log(`${count + 2} bodies: 0.29 ${fmt(before.times)} -> ${before.value}; 0.30 default ${fmt(same.times)} -> ${same.value} (equal ${Object.is(before.value, same.value)}); ` +
      `0.30 passiveIds ${fmt(after.times, 4)} -> ${after.value} (reference ${reference}, equal ${Object.is(reference, after.value)})`)
  }
  // The clump: passive pairs touch, so their limits are the binding ones.
  const {bodies, passive} = clump(300, .032, 6.5e6)
  console.log(`clump 301: all pairs ${newS.orbitalStepLimit(bodies, {gravity: G}, 120).toFixed(3)} s, without passive pairs ${newS.orbitalStepLimit(bodies, {gravity: G, passiveIds: passive}, 120).toFixed(3)} s`)
}

// ---- 2. Passive-passive gravity: error and cost against 'full' ----
if (only.has('gravity')) {
  console.log('## 2. passive gravity on the Doomsday clump, 5 h at dt = 30 s (600 steps), stepper')
  const modes: [string, Options['passiveGravity']][] = [['full', 'full'], ['sources', 'sources'],
    ...[.5, 1, 2, 3, 5, 8].map(k => [`hill ${k}`, {hill: k}] as [string, Options['passiveGravity']]),
    ...[.3, .5, .7, 1, 1.5].map(t => [`tree ${t}`, {tree: t}] as [string, Options['passiveGravity']]),
    ...[2, 4, 8, 16, 32].map(k => [`every ${k}`, {every: k}] as [string, Options['passiveGravity']])]
  const select = arg('--modes', '')
  if (select) modes.splice(0, modes.length, ...modes.filter(([name]) => name === 'full' || select.split(',').some(p => name.startsWith(p))))
  const sizes = arg('--sizes', '300,60').split(',').map(Number)
  const scenes = ([[300, .032, 6.5e6], [60, .006, 3.9e6], [1000, .032, 9.7e6], [3000, .032, 14e6]] as const).filter(([count]) => sizes.includes(count))
  for (const [count, fraction, spread] of scenes) {
    const {bodies, passive} = clump(count, fraction, spread)
    const steps = 600, dt = 30
    const run = (C: Collisions, mode: Options['passiveGravity'], start = bodies) => {
      const s = C.createCollisionStepper(start, {gravity: G, passiveIds: passive, passiveGravity: mode as never}), times: number[] = []
      for (let n = 0; n < steps; n++) {const t = performance.now(); s.advance(dt); times.push(performance.now() - t)}
      return {times, end: s.bodies()}
    }
    const truth = run(newC, 'full').end
    const deviation = (end: Body[]) => {
      let sum = 0, worst = 0, k = 0
      for (let i = 1; i < end.length; i++) {const d = Math.hypot(end[i].x - truth[i].x, end[i].y - truth[i].y, (end[i].z ?? 0) - (truth[i].z ?? 0)) / 1000; sum += d; worst = Math.max(worst, d); k++}
      return {mean: sum / k, worst}
    }
    const momentum = (list: Body[]) => {let px = 0, py = 0, pz = 0, scale = 0; for (const b of list) {px += b.mass * b.vx; py += b.mass * b.vy; pz += b.mass * (b.vz ?? 0); scale += b.mass * Math.hypot(b.vx, b.vy, b.vz ?? 0)} return [px, py, pz, scale]}
    const p0 = momentum(bodies)
    // Chaos floor: 'full' from initial positions moved by 1e-9 relative.
    const nudged = bodies.map(b => ({...b, x: b.x * (1 + 1e-9)}))
    const floor = deviation(run(newC, 'full', nudged).end)
    const spacing = (() => {let s = 0; for (let i = 1; i < bodies.length; i++) {let d = Infinity; for (let j = 1; j < bodies.length; j++) if (j !== i) d = Math.min(d, Math.hypot(bodies[i].x - bodies[j].x, bodies[i].y - bodies[j].y, (bodies[i].z ?? 0) - (bodies[j].z ?? 0))); s += d} return s / (bodies.length - 1)})()
    const hill = 1.85e7 * Math.cbrt(bodies[1].mass / (3 * ME))
    console.log(`### ${count} pieces, ${(fraction * 100).toFixed(1)} % of Earth, nearest-neighbour spacing ${(spacing / 1000).toFixed(0)} km, Hill radius ${(hill / 1000).toFixed(0)} km; chaos floor (1e-9 nudge) ${floor.mean.toExponential(1)} km`)
    for (let warm = 0; warm < 1; warm++) {run(oldC, 'full'); run(newC, 'full')}
    const oldFull = run(oldC, 'full'), oldSources = run(oldC, 'sources')
    console.log(`0.29 full    ${fmtMean(oldFull.times)}  dev 0 (state equal to 0.30 full: ${digest(oldFull.end) === digest(truth)})`)
    console.log(`0.29 sources ${fmtMean(oldSources.times)}  mean dev ${deviation(oldSources.end).mean.toFixed(0)} km`)
    for (const [name, mode] of modes) {
      const r = run(newC, mode), dev = deviation(r.end), p = momentum(r.end)
      const drift = Math.hypot(p[0] - p0[0], p[1] - p0[1], p[2] - p0[2]) / p0[3]
      console.log(`0.30 ${name.padEnd(9)} ${fmtMean(r.times)}  mean dev ${dev.mean.toFixed(1)} km, worst ${dev.worst.toFixed(0)} km, momentum drift ${drift.toExponential(1)}`)
    }
  }
}

// ---- 3. Stepper kept across frames and synced with the host ----
if (only.has('sync')) {
  const {bodies, passive} = ring(299), frames = Math.max(40, runs / 8)
  for (const [gravity, sub] of [['full', 1], ['full', 12], ['sources', 1], ['sources', 12]] as const) {
    console.log(`## 3. ${frames} frames of ${sub} substep(s) of 30 s, ring cloud (301 bodies, passiveGravity '${gravity}'), host state passed every frame`)
    const options: Options = {gravity: G, passiveIds: passive, passiveGravity: gravity, passiveContact: 'merge', fragments: 'passive'}
    // A host edit every 10th frame (one piece moved by 1 m) when `edit` is set.
    const host = (C: Collisions, mode: 'rebuild' | 'sync', edit: boolean) => {
      let state = bodies, nextId = 1000
      const kept = C.createCollisionStepper(state, {...options, firstFragmentId: nextId}), times: number[] = []
      for (let f = 0; f < frames; f++) {
        if (edit && f % 10 === 5) state = state.map((b, i) => i === 7 ? {...b, x: b.x + 1} : b)
        const t = performance.now()
        if (mode === 'sync') {(kept as ReturnType<typeof newC.createCollisionStepper>).sync(state); for (let k = 0; k < sub; k++) kept.advance(30); state = kept.bodies()}
        else {const r = C.createCollisionStepper(state, {...options, firstFragmentId: nextId}); for (let k = 0; k < sub; k++) r.advance(30); state = r.bodies(); nextId = r.nextId}
        times.push(performance.now() - t)
      }
      return {times, end: digest(state), evaluations: kept.forceEvaluations}
    }
    for (let warm = 0; warm < 2; warm++) {host(oldC, 'rebuild', false); host(newC, 'sync', false)}
    // Five interleaved rounds, so that load drift on the machine hits all four alike.
    const join = (list: ReturnType<typeof host>[]) => ({times: list.flatMap(r => r.times), end: list[0].end, evaluations: list[0].evaluations})
    const rounds: ReturnType<typeof host>[][] = [[], [], [], []]
    for (let round = 0; round < 5; round++) {
      rounds[0].push(host(oldC, 'rebuild', false)); rounds[1].push(host(newC, 'sync', false))
      rounds[2].push(host(newC, 'rebuild', true)); rounds[3].push(host(newC, 'sync', true))
    }
    const [before, kept, editRebuild, editSync] = rounds.map(join)
    console.log(`0.29 rebuild every frame ${fmt(before.times)} state ${before.end}`)
    console.log(`0.30 sync every frame    ${fmt(kept.times)} state ${kept.end} equal ${kept.end === before.end}, force evaluations ${kept.evaluations} for ${frames * sub} steps`)
    console.log(`0.30 edits, rebuild      ${fmt(editRebuild.times)} state ${editRebuild.end}`)
    console.log(`0.30 edits, sync         ${fmt(editSync.times)} state ${editSync.end} equal ${editSync.end === editRebuild.end}`)
  }
}

// ---- 6. Reveal time and cooling of fragments ----
if (only.has('debris')) {
  type Motion = typeof import('../../src/simulation/impactMotion')
  const [oldM, newM] = await Promise.all([load<Motion>(base, 'simulation/impactMotion.ts'), load<Motion>(resolve(root, 'src'), 'simulation/impactMotion.ts')])
  // A Mars-sized body into Earth at 9 km/s, 45 degrees (the Doomsday opening), shattered into 24 pieces.
  const earth: Body = {id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: ME, radius: RE}
  const mars: Body = {id: 2, x: 7e6, y: 7e6, z: 0, vx: -9e3 / Math.SQRT2, vy: -9e3 / Math.SQRT2 + 3e3, vz: 0, mass: 6.42e23, radius: 3.39e6}
  const hit = newC.advanceCollisions([earth, mars], 1200, {gravity: 0, splitSpeed: 1e3, maxFragments: 24, captureContact: true}).impacts[0]
  const {radiativeCooling} = await load<typeof import('../../src/gpu/radiativeCooling')>(resolve(root, 'src'), 'gpu/radiativeCooling.ts')
  const before = oldM.createImpactDebris<Body>(), after = newM.createImpactDebris<Body>({cooling: {model: radiativeCooling, metresPerUnit: 1}})
  const t0 = performance.now(); after.add(hit, earth, mars, 1, 0); const addMs = performance.now() - t0
  before.add(hit, earth, mars, 1, 0)
  const reveal = hit.fragments.map(f => after.fragment(f.id)!.revealAt).sort((a, b) => a - b)
  console.log(`## 6. ${hit.fragments.length} fragments, radii ${(Math.min(...hit.fragments.map(f => f.radius)) / 1e3).toFixed(0)}-${(Math.max(...hit.fragments.map(f => f.radius)) / 1e3).toFixed(0)} km; add() with cooling ${addMs.toFixed(1)} ms (cold curves)`)
  console.log(`reveal after contact: first ${(reveal[0] / 60).toFixed(1)} min, median ${(reveal[reveal.length >> 1] / 60).toFixed(1)} min, last ${(reveal[reveal.length - 1] / 60).toFixed(1)} min`)
  const f = hit.fragments[reveal.length >> 1], at = after.fragment(f.id)!.revealAt
  for (const minutes of [0, 10, 30, 60, 120, 240]) {
    const t = at + minutes * 60
    before.sync(t); after.sync(t)
    const a = before.fragment(f.id), b = after.fragment(f.id)
    console.log(`reveal + ${String(minutes).padStart(3)} min: 0.29 heat ${a ? a.heat.toFixed(3) : 'expired'}, 0.30 heat ${b ? b.heat.toFixed(3) : 'expired'}${b?.surfaceK ? `, surface ${b.surfaceK.toFixed(0)} K` : ''}`)
  }
}

// ---- Default options: 0.29 and 0.30 agree bit for bit ----
if (only.has('default')) {
  console.log('## defaults: 0.29 = 0.30')
  const {bodies, passive} = ring(299)
  for (const extra of [{}, {passiveGravity: 'sources'}, {passiveContact: 'merge'}, {disruption: true, splitSpeed: 1e3}] as Options[]) {
    const o: Options = {gravity: G, passiveIds: passive, ...extra}
    let a = bodies, b = bodies
    for (let n = 0; n < 200; n++) {a = oldC.advanceCollisions(a, 30, o).bodies; b = newC.advanceCollisions(b, 30, o).bodies}
    const sa = oldC.createCollisionStepper(bodies, o), sb = newC.createCollisionStepper(bodies, o)
    for (let n = 0; n < 200; n++) {sa.advance(30); sb.advance(30)}
    console.log(`${JSON.stringify(extra)}: advanceCollisions ${digest(a)} ${digest(a) === digest(b)}, stepper ${digest(sa.bodies())} ${digest(sa.bodies()) === digest(sb.bodies())}`)
  }
}
