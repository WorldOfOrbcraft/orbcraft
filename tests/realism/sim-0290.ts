import {resolve} from 'node:path'
import {pathToFileURL, fileURLToPath} from 'node:url'

// Before/after measurements of docs/sim-0290.md, sections 1-3. Same inputs through the 0.28 sources and this tree,
// in one process, with a bitwise comparison of the outputs.
//
//   git archive 7fcc2c7 src | tar -x -C .local/base-0280
//   bun tests/realism/sim-0290.ts [--base .local/base-0280/src] [--runs 400]
const root = fileURLToPath(new URL('../../', import.meta.url))
const arg = (name: string, fallback: string) => {const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback}
const base = resolve(root, arg('--base', '.local/base-0280/src'))
const runs = Number(arg('--runs', '400'))
const load = async <T>(dir: string, file: string): Promise<T> => import(pathToFileURL(resolve(dir, file)).href) as Promise<T>
type Collisions = typeof import('../../src/simulation/collisions')
type Step = typeof import('../../src/simulation/orbitalStep')
type Body = import('../../src/simulation/collisions').OrbitalBody
const [oldC, newC, oldS, newS, random] = await Promise.all([
  load<Collisions>(base, 'simulation/collisions.ts'), load<Collisions>(resolve(root, 'src'), 'simulation/collisions.ts'),
  load<Step>(base, 'simulation/orbitalStep.ts'), load<Step>(resolve(root, 'src'), 'simulation/orbitalStep.ts'),
  load<typeof import('../../src/core/random')>(resolve(root, 'src'), 'core/random.ts'),
])

const G = 6.674e-11
/** Earth, the Moon and `count` passive debris pieces on bound orbits from 1.5 to 4 Earth radii (a Doomsday-like cloud). */
function scene(count: number, seed = 1): {bodies: Body[], passive: number[]} {
  const rand = random.mulberry32(seed)
  const bodies: Body[] = [{id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: 5.972e24, radius: 6.371e6},
    {id: 2, x: 3.844e8, y: 0, z: 0, vx: 0, vy: 1022, vz: 0, mass: 7.35e22, radius: 1.737e6}]
  for (let k = 0; k < count; k++) {
    const r = 6.371e6 * (1.5 + 2.5 * rand()), a = 2 * Math.PI * rand(), v = Math.sqrt(G * 5.972e24 / r) * (.85 + .3 * rand())
    bodies.push({id: 10 + k, x: r * Math.cos(a), y: r * Math.sin(a), z: (rand() - .5) * 2e5, vx: -v * Math.sin(a), vy: v * Math.cos(a), vz: (rand() - .5) * 50,
      mass: 1e17 * (1 + 9 * rand()), radius: 3e4 + 3e4 * rand()})
  }
  return {bodies: bodies.slice(0, count + 1), passive: bodies.slice(2, count + 1).map(b => b.id)}
}
const stats = (t: number[]) => {const s = [...t].sort((a, b) => a - b); return {median: s[Math.floor(s.length / 2)], p95: s[Math.floor(s.length * .95)]}}
const fmt = (t: number[]) => {const {median, p95} = stats(t); return `${median.toFixed(3)} ms (p95 ${p95.toFixed(3)})`}
function digest(list: readonly Body[]) {
  const f = new Float64Array(list.length * 8)
  list.forEach((b, i) => f.set([b.id, b.x, b.y, b.z ?? 0, b.vx, b.vy, b.vz ?? 0, b.mass], i * 8))
  let h = 2166136261
  for (const byte of new Uint8Array(f.buffer)) h = Math.imul(h ^ byte, 16777619)
  return (h >>> 0).toString(16)
}

// ---- 1, 2. One collision step on a 301-body cloud ----
const dt = 30
for (const count of [300]) {
  const {bodies, passive} = scene(count)
  const options = {gravity: G, passiveIds: passive}
  const chain = (C: Collisions, extra: object) => {
    let state = bodies, times: number[] = []
    for (let n = 0; n < runs; n++) {
      const t = performance.now()
      state = C.advanceCollisions(state, dt, {...options, ...extra}).bodies
      times.push(performance.now() - t)
    }
    return {times, digest: digest(state)}
  }
  const stepper = (extra: object) => {
    const s = newC.createCollisionStepper(bodies, {...options, ...extra}), times: number[] = []
    for (let n = 0; n < runs; n++) {const t = performance.now(); s.advance(dt); times.push(performance.now() - t)}
    return {times, digest: digest(s.bodies()), evaluations: s.forceEvaluations}
  }
  for (let warm = 0; warm < 2; warm++) {chain(oldC, {}); chain(newC, {}); stepper({})}
  const before = chain(oldC, {}), after = chain(newC, {}), kept = stepper({})
  const sources = stepper({passiveGravity: 'sources'}), merge = stepper({passiveGravity: 'sources', passiveContact: 'merge'})
  console.log(`# ${count + 1} bodies (${passive.length} passive), dt ${dt} s, ${runs} steps`)
  console.log(`0.28 advanceCollisions            ${fmt(before.times)}  state ${before.digest}`)
  console.log(`0.29 advanceCollisions (default)  ${fmt(after.times)}  state ${after.digest}`)
  console.log(`0.29 stepper                      ${fmt(kept.times)}  state ${kept.digest}  force evaluations ${kept.evaluations}`)
  console.log(`0.29 stepper, passiveGravity 'sources'           ${fmt(sources.times)}  state ${sources.digest}`)
  console.log(`0.29 stepper, 'sources' + passiveContact 'merge' ${fmt(merge.times)}  state ${merge.digest}`)
  console.log(`same state: 0.28 = 0.29 default ${before.digest === after.digest}, 0.28 = stepper ${before.digest === kept.digest}`)
}

// ---- 3. Step limit on the same cloud ----
for (const count of [100, 300, 1000]) {
  const {bodies} = scene(count)
  const physics = {gravity: G}
  const time = (fn: () => number) => {const out: number[] = []; let v = 0; for (let n = 0; n < runs; n++) {const t = performance.now(); v = fn(); out.push(performance.now() - t)} return {out, v}}
  for (let warm = 0; warm < 2; warm++) {time(() => oldS.orbitalStepLimit(bodies, physics, 3600)); time(() => newS.orbitalStepLimit(bodies, physics, 3600))}
  const before = time(() => oldS.orbitalStepLimit(bodies, physics, 3600)), after = time(() => newS.orbitalStepLimit(bodies, physics, 3600))
  console.log(`# step limit, ${count + 1} bodies: 0.28 ${fmt(before.out)}, 0.29 ${fmt(after.out)}, limit ${before.v} s / ${after.v} s, identical ${Object.is(before.v, after.v)}`)
}
