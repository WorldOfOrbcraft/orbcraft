import {afterEach, expect, test} from 'bun:test'
import {mulberry32} from '../fixtures/random'
import {collisionAccelerations, createCollisionStepper, predictTrajectory, type CollisionOptions, type OrbitalBody} from '../../src/simulation/collisions'
import {contactSweep} from '../../src/simulation/contactSweep'

// 0.38 (docs/releases.md 0.38.0, docs/guides/dynamics.md): `activeGravity: {tree}` and its error bound, and the
// bit-for-bit shortcuts of the default path (the separate sweep, the kept sweep order). tools/perf/gravity-0380.ts
// measures both and compares the default with the 0.37 source.

const exact = (value: unknown) => JSON.stringify(value, (_, v) => typeof v === 'number' && Object.is(v, -0) ? '-0' : v)
const saved = {...contactSweep}
afterEach(() => Object.assign(contactSweep, saved))

type Shape = 'uniform' | 'clusters' | 'touching'
function scene(count: number, seed: number, shape: Shape, depth: boolean): OrbitalBody[] {
  const random = mulberry32(seed), out: OrbitalBody[] = []
  const width = 400 * Math.sqrt(count), height = 0.6 * width
  const centres = Array.from({length: 5}, () => [random() * width, random() * height, random() * height / 3])
  for (let i = 0; i < count; i++) {
    const radius = 3 + 9 * random()
    let x = random() * width, y = random() * height, z = random() * height / 3
    if (shape === 'clusters') {
      const c = centres[i % 5], spread = width / 40
      x = c[0] + spread * (random() - 0.5); y = c[1] + spread * (random() - 0.5); z = c[2] + spread * (random() - 0.5)
    } else if (shape === 'touching' && out.length && random() < 0.3) {
      const other = out[Math.floor(random() * out.length)], angle = 2 * Math.PI * random(), d = (other.radius + radius) * (0.6 + 0.4 * random())
      x = other.x + d * Math.cos(angle); y = other.y + d * Math.sin(angle); z = (other.z ?? 0) + d * (random() - 0.5)
    }
    const body: OrbitalBody = {id: i + 1, x, y, vx: 200 * (random() - 0.5), vy: 200 * (random() - 0.5), mass: (radius / 5) ** 3 * (0.2 + random()), radius}
    if (depth) {body.z = z; body.vz = 100 * (random() - 0.5)}
    out.push(body)
  }
  return out
}

/** Sum of the magnitudes of the pair terms on each body (the size that rounding scales with). */
function termScale(bodies: readonly OrbitalBody[], G: number, softening: number) {
  return bodies.map(a => bodies.reduce((s, b) => {
    if (a === b) return s
    const d2 = Math.max((b.x - a.x) ** 2 + (b.y - a.y) ** 2 + ((b.z ?? 0) - (a.z ?? 0)) ** 2, (a.radius + b.radius) ** 2) + softening ** 2
    return s + G * b.mass / d2
  }, 0))
}

function errors(bodies: readonly OrbitalBody[], options: CollisionOptions, theta: number) {
  const reference = collisionAccelerations(bodies, options), tree = collisionAccelerations(bodies, {...options, activeGravity: {tree: theta}})
  const slack = termScale(bodies, options.gravity ?? 1, options.softening ?? 0).map(s => 1e-12 * s)
  return bodies.map((_, i) => ({
    error: Math.hypot(tree.ax[i] - reference.ax[i], tree.ay[i] - reference.ay[i], (tree.az?.[i] ?? 0) - (reference.az?.[i] ?? 0)),
    bound: tree.bound![i], slack: slack[i], size: Math.hypot(reference.ax[i], reference.ay[i], reference.az?.[i] ?? 0),
  }))
}

test('the tree stays within its stated error bound, planar and in three dimensions', () => {
  let checked = 0, accepted = 0, tightest = 0
  for (const depth of [false, true]) for (const shape of ['uniform', 'clusters', 'touching'] as const)
    for (const [count, softening] of [[60, 0], [300, 0], [300, 6]] as const) {
      const bodies = scene(count, count * 7 + shape.length + (depth ? 1 : 0), shape, depth)
      for (const theta of [0.3, 0.5, 0.8, 1.2, 2]) for (const e of errors(bodies, {gravity: 2500, softening}, theta)) {
        expect(e.error).toBeLessThanOrEqual(e.bound + e.slack)
        checked++
        if (e.bound > 0) {accepted++; tightest = Math.max(tightest, e.error / e.bound)}
      }
    }
  expect(checked).toBe(2 * 3 * 660 * 5)
  // Cells were accepted, and the bound is not vacuous: somewhere the error reaches a fair share of it.
  expect(accepted).toBeGreaterThan(checked / 2)
  expect(tightest).toBeGreaterThan(0.2)
})

test('theta 0 opens every cell: the exact sum in another order, with a zero bound', () => {
  for (const depth of [false, true]) {
    const bodies = scene(200, 11 + Number(depth), 'touching', depth)
    for (const e of errors(bodies, {gravity: 900, softening: 1}, 0)) {
      expect(e.bound).toBe(0)
      expect(e.error).toBeLessThanOrEqual(e.slack)
    }
  }
})

test('the bound shrinks with theta and bounds the momentum drift', () => {
  const bodies = scene(400, 5, 'uniform', true)
  let previous = Infinity
  for (const theta of [1.5, 1, 0.6, 0.3]) {
    const tree = collisionAccelerations(bodies, {gravity: 1, activeGravity: {tree: theta}}), mean = tree.bound!.reduce((s, b) => s + b, 0) / bodies.length
    expect(mean).toBeLessThan(previous)
    previous = mean
    // The exact forces are equal and opposite, so the net force of the tree is its error.
    const net = [0, 0, 0], allowed = bodies.reduce((s, b, i) => s + b.mass * tree.bound![i], 0)
    bodies.forEach((b, i) => {net[0] += b.mass * tree.ax[i]; net[1] += b.mass * tree.ay[i]; net[2] += b.mass * tree.az![i]})
    expect(Math.hypot(...net)).toBeLessThanOrEqual(allowed * (1 + 1e-9) + 1e-12)
  }
})

test('passive bodies: the whole set under full, exact solid-passive pairs under the other modes', () => {
  const bodies = scene(240, 3, 'clusters', true), passiveIds = bodies.filter((_, i) => i % 4 === 0).map(b => b.id)
  for (const passiveGravity of ['full', 'sources', {every: 3}, {tree: 0.6}] as const) {
    const options: CollisionOptions = {gravity: 1500, passiveIds, passiveGravity}
    const reference = collisionAccelerations(bodies, options), tree = collisionAccelerations(bodies, {...options, activeGravity: {tree: 0.7}})
    const slack = termScale(bodies, 1500, 0)
    let inTree = 0
    bodies.forEach((b, i) => {
      const error = Math.hypot(tree.ax[i] - reference.ax[i], tree.ay[i] - reference.ay[i], tree.az![i] - reference.az![i])
      const passive = passiveIds.includes(b.id)
      if (passive && passiveGravity !== 'full') {
        // Outside the tree: solid-passive pairs exact, passive-passive pairs as passiveGravity says (with its own
        // tree, the same walk as without activeGravity).
        expect(tree.bound![i]).toBe(0)
        expect(error).toBeLessThanOrEqual(1e-12 * slack[i])
      } else {
        expect(error).toBeLessThanOrEqual(tree.bound![i] + 1e-12 * slack[i])
        if (tree.bound![i] > 0) inTree++
      }
    })
    expect(inTree).toBeGreaterThan(0)
  }
})

test('the tree path is deterministic in steppers and predictions, and tracks the pair sum', () => {
  for (const depth of [false, true]) {
    const bodies = scene(150, 21 + Number(depth), 'uniform', depth), options: CollisionOptions = {gravity: 3000, splitSpeed: 300, activeGravity: {tree: 0.5}}
    const run = () => {
      const stepper = createCollisionStepper(bodies, options)
      return exact([stepper.run(0.5, {dt: 1 / 120}), stepper.bodies(), predictTrajectory(bodies, bodies[3].id, 1 / 120, 120, options)])
    }
    expect(run()).toBe(run())
    // Over a short horizon the forecast stays close to the pair sum's.
    const a = predictTrajectory(bodies, bodies[3].id, 1 / 120, 60, {...options, activeGravity: 'pairs'}), b = predictTrajectory(bodies, bodies[3].id, 1 / 120, 60, options)
    const n = Math.min(a.points.length, b.points.length)
    for (let k = 0; k < n; k++) expect(Math.hypot(a.points[k][0] - b.points[k][0], a.points[k][1] - b.points[k][1])).toBeLessThan(1e-2 * bodies[3].radius)
  }
})

test('activeGravity is validated', () => {
  const bodies = scene(4, 1, 'uniform', false)
  for (const bad of [{tree: -1}, {tree: NaN}, {tree: Infinity}, 'tree', {every: 2}] as never[])
    expect(() => collisionAccelerations(bodies, {activeGravity: bad})).toThrow(RangeError)
  expect(exact(collisionAccelerations(bodies, {activeGravity: 'pairs'}))).toBe(exact(collisionAccelerations(bodies)))
})

test('the separate sweep and the kept sweep order give the pairwise results across a stepper run', () => {
  for (const depth of [false, true]) for (const options of [
    {gravity: 4000, splitSpeed: 60, maxFragments: 5, fragments: 'keep'}, {gravity: 9000, merge: true, splitSpeed: 1e9, fixedIds: [2, 3]},
  ] as const) {
    const bodies = scene(90, 40 + Number(depth), 'touching', depth)
    const run = () => {
      const stepper = createCollisionStepper(bodies, options)
      const runs = Array.from({length: 4}, () => stepper.run(0.25, {dt: 1 / 120}))
      return exact([runs, stepper.bodies()])
    }
    Object.assign(contactSweep, {min: Infinity, square: false})
    const reference = run()
    Object.assign(contactSweep, {min: 2, square: true})
    expect(run()).toBe(reference)
  }
})
