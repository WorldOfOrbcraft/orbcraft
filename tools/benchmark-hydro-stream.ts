import {strict as assert} from 'node:assert'
import {execFileSync} from 'node:child_process'
import {median} from '../src/perf/stats'
import {integrateHydro, type HydroState} from '../src/physics/impact/hydro'

// Compare the original generator, including its initial validation and every frame copy.
const source = execFileSync('rtk', ['proxy', 'git', 'show', '04404e0a:src/physics/impact/hydro.ts'], {encoding:'utf8'})
const resolved = source.replace(/from '(\.\/\w+)'/g, (_, path: string) =>
  "from '" + new URL('../src/physics/impact/' + path + '.ts', import.meta.url).href + "'")
const code = new Bun.Transpiler({loader:'ts'}).transformSync(resolved)
const baseline: typeof import('../src/physics/impact/hydro') =
  await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
const initial: HydroState = {
  timeS: 0, steps: 0, hM: 1.2, gravity: 0, viscosity: 1,
  materials: [{kind: 'ideal', gamma: 1.4}], particles: [],
}
for (let i = 0; i < 12; i++) for (let j = 0; j < 8; j++) for (let k = 0; k < 8; k++) {
  initial.particles.push({
    positionM: [i - 5.5, j - 3.5, k - 3.5], velocityMs: [i < 6 ? 1 : -1, 0, 0],
    energyJkg: 1, massKg: 1, material: 0,
  })
}
const dt = 1 / 256, end = 12 * dt
const reference = () => [...baseline.integrateHydro(initial, end, dt)]
const stream = () => [...integrateHydro(initial, end, dt)]
const expected = reference()
assert.deepStrictEqual(stream(), expected)
function time(run: typeof reference) {
  const start = performance.now()
  const frames = run()
  const elapsed = performance.now() - start
  assert.equal(frames.at(-1)?.timeS, end)
  return elapsed
}
const base: number[] = [], cached: number[] = []
for (let i = 0; i < 5; i++) {
  if (i % 2 === 0) base.push(time(reference))
  cached.push(time(stream))
  if (i % 2 === 1) base.push(time(reference))
}
const referenceMs = median(base)!, streamMs = median(cached)!
console.log({particles: initial.particles.length, frames: expected.length, referenceMs, streamMs, speedup: referenceMs / streamMs})
