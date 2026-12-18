import {expect, test} from 'bun:test'
import {mulberry32} from '../../src/core/random'
import {advanceCollisions, predictTrajectories, predictTrajectory, type CollisionOptions, type OrbitalBody,
  type OrbitalImpact, type TrajectoryPrediction} from '../../src/simulation/collisions'

// Seeded game-like scene: a 1600 x 900 field, radii 40..92, mass (radius/50)^3, speeds 50..600 (as collisions-028).
function scene(count: number, seed: number, width = 1600, height = 900): OrbitalBody[] {
  const random = mulberry32(seed), out: OrbitalBody[] = []
  for (let tries = 0; out.length < count && tries < 10000; tries++) {
    const radius = 40 + 52 * random(), x = radius + random() * (width - 2 * radius), y = radius + random() * (height - 2 * radius)
    if (out.some(b => Math.hypot(b.x - x, b.y - y) < b.radius + radius + 4)) continue
    const speed = 50 + 550 * random(), angle = 2 * Math.PI * random()
    out.push({id: out.length + 1, x, y, vx: speed * Math.cos(angle), vy: speed * Math.sin(angle), mass: (radius / 50) ** 3, radius})
  }
  return out
}
const dt = 1 / 120

/** The stride-thinned form of a single prediction over `steps` steps, by the contract of predictTrajectories. */
function thin(p: TrajectoryPrediction, steps: number, stride: number): TrajectoryPrediction {
  const last = p.impact ? p.points.length - 1 : -1
  const points = p.points.filter((_, n) => n === 0 || n === last || n % stride === 0 || (!p.impact && n === steps))
  return p.impact ? {points, impact: p.impact} : {points}
}
function expectSameAsSingles(bodies: OrbitalBody[], ids: number[], steps: number, options: CollisionOptions, stride = 1, step = dt) {
  const batch = predictTrajectories(bodies, ids, step, steps, options, stride)
  expect([...batch.keys()]).toEqual([...new Set(ids)])
  for (const id of ids) expect(batch.get(id)).toEqual(thin(predictTrajectory(bodies, id, step, steps, options), steps, stride))
  return batch
}

test('one shared run equals each body predicted alone, at stride 1 and thinned', () => {
  const bodies = scene(12, 2026), options = {gravity: 800000, seed: 1}, ids = bodies.map(b => b.id)
  const batch = expectSameAsSingles(bodies, ids, 600, options)
  // The scene must exercise both outcomes, or the comparison proves little.
  expect([...batch.values()].some(p => p.impact)).toBe(true)
  for (const stride of [2, 7, 600, 1000]) expectSameAsSingles(bodies, ids, 600, options, stride)
  // Stride 7 over 600 steps: start, 85 multiples, the last step (600 is no multiple), or the contact instead.
  const free = [...predictTrajectories(bodies, ids, dt, 600, options, 7).values()].filter(p => !p.impact)
  for (const p of free) expect(p.points).toHaveLength(1 + 85 + 1)
})

test('predictions follow the actual chained advanceCollisions up to each first contact', () => {
  const bodies = scene(8, 99), options = {gravity: 800000, seed: 4, merge: true, splitSpeed: 400}, steps = 600
  const batch = predictTrajectories(bodies, bodies.map(b => b.id), dt, steps, options)
  let state = bodies, nextId = Math.max(...bodies.map(b => b.id)) + 1
  const seen = new Map<number, OrbitalImpact>()
  for (let n = 1; n <= steps; n++) {
    const out = advanceCollisions(state, dt, {...options, firstFragmentId: nextId})
    nextId = out.nextId
    for (const e of out.impacts) for (const id of [e.a, e.b]) if (!seen.has(id)) {
      seen.set(id, e)
      const p = batch.get(id)!
      expect(p.impact).toEqual(e)
      expect(p.points).toHaveLength(n + 1)
      expect(e.time).toBeGreaterThanOrEqual(0)
      expect(e.time).toBeLessThanOrEqual(dt)
    }
    state = out.bodies
    for (const b of state) if (!seen.has(b.id)) expect(batch.get(b.id)!.points[n]).toEqual([b.x, b.y])
  }
  for (const [id, p] of batch) expect(Boolean(p.impact)).toBe(seen.has(id))
  expect(seen.size).toBeGreaterThan(0)
})

test('several contacts in one step: each body keeps its own first contact and in-step time', () => {
  // A cradle with gravity off: 1 hits 2, then 2 hits 3, both within the first step.
  const bodies: OrbitalBody[] = [
    {id: 1, x: 0, y: 0, vx: 1e5, vy: 0, mass: 1, radius: 10},
    {id: 2, x: 100, y: 0, vx: 0, vy: 0, mass: 1, radius: 10},
    {id: 3, x: 200, y: 0, vx: 0, vy: 0, mass: 1, radius: 10},
    {id: 4, x: 0, y: 500, vx: 0, vy: 0, mass: 1, radius: 10},
  ]
  const options = {gravity: 0, restitution: 1, splitSpeed: Infinity}
  const batch = expectSameAsSingles(bodies, [3, 2, 1, 4], 5, options)
  const [i1, i2, i3] = [1, 2, 3].map(id => batch.get(id)!.impact!)
  expect(i1).toBe(i2)
  expect([i1.a, i1.b, i3.a, i3.b]).toEqual([1, 2, 2, 3])
  expect(i1.time).toBeCloseTo(80 / 1e5, 12)
  expect(i3.time).toBeCloseTo(160 / 1e5, 12)
  for (const id of [1, 2, 3]) expect(batch.get(id)!.points).toHaveLength(2)
  expect(batch.get(1)!.points[1][0]).toBeCloseTo(80, 9)
  expect(batch.get(2)!.points[1]).toEqual([100, 0])
  expect(batch.get(3)!.points[1]).toEqual([200, 0])
  // Body 4 never touches and runs the whole horizon even after the others stopped.
  expect(batch.get(4)).toEqual({points: Array.from({length: 6}, () => [0, 500])})
})

test('fixed stars and local force fields behave as in single predictions', () => {
  const star: OrbitalBody = {id: 100, x: 800, y: 450, vx: 30, vy: 0, mass: 200, radius: 60}
  const planets = scene(10, 7).map(b => ({...b, mass: b.mass / 10, radius: b.radius / 3}))
    .filter(b => Math.hypot(b.x - star.x, b.y - star.y) > star.radius + b.radius + 10)
  const bodies = [star, ...planets], ids = bodies.map(b => b.id)
  const fields = [{id: 1, kind: 'vortex' as const, x: 400, y: 300, radius: 500, strength: 40},
    {id: 2, kind: 'damping' as const, x: 1200, y: 600, radius: 400, strength: 0.2}]
  for (const options of [{gravity: 800000, fixedIds: [100]}, {gravity: 800000, fixedIds: [100], fields}, {gravity: 0, fields}]) {
    const batch = expectSameAsSingles(bodies, ids, 400, options)
    expectSameAsSingles(bodies, ids, 400, options, 9)
    if (options.fixedIds) {
      const anchored = batch.get(100)!
      const free = anchored.impact ? anchored.points.slice(0, -1) : anchored.points
      for (const point of free) expect(point).toEqual([star.x, star.y])
    }
  }
})

test('repeated ids, empty input, zero dt and zero steps', () => {
  const bodies = scene(5, 3), options = {gravity: 800000}
  const batch = predictTrajectories(bodies, [3, 1, 3, 3, 1], dt, 50, options, 4)
  expect([...batch.keys()]).toEqual([3, 1])
  expect(batch.get(3)).toEqual(predictTrajectories(bodies, [3], dt, 50, options, 4).get(3))
  expect(predictTrajectories(bodies, [], dt, 50, options).size).toBe(0)
  expect(predictTrajectories([], [], dt, 50).size).toBe(0)
  for (const [step, steps] of [[0, 50], [dt, 0]]) {
    const still = predictTrajectories(bodies, [2, 5], step, steps, options, 3)
    expect([...still.entries()]).toEqual([[2, {points: [[bodies[1].x, bodies[1].y]]}], [5, {points: [[bodies[4].x, bodies[4].y]]}]])
  }
})

test('inputs are never written and invalid arguments throw RangeError', () => {
  const bodies = scene(6, 11), copy = structuredClone(bodies), ids = [1, 2, 3]
  Object.freeze(bodies); bodies.forEach(b => Object.freeze(b)); Object.freeze(ids)
  predictTrajectories(bodies, ids, dt, 200, {gravity: 800000, seed: 2}, 5)
  expect(bodies).toEqual(copy)
  const bad: [unknown[], string][] = [
    [[bodies, [99], dt, 10], 'No body with id 99'], [[bodies, [1, 99], 0, 10], 'No body with id 99'],
    [[bodies, [1], dt, 10, {}, 0], 'stride'], [[bodies, [1], dt, 10, {}, 1.5], 'stride'], [[bodies, [1], dt, 10, {}, NaN], 'stride'],
    [[bodies, [1], dt, -1], 'steps'], [[bodies, [1], dt, 2.5], 'steps'], [[bodies, [1], NaN, 10], 'dt'], [[bodies, [1], -dt, 10], 'dt'],
    [[bodies, [], dt, 10, {gravity: -1}], 'gravity'], [[[bodies[0], bodies[0]], [], dt, 10], 'unique'],
  ]
  for (const [args, message] of bad) {
    const call = () => (predictTrajectories as (...a: unknown[]) => unknown)(...args)
    expect(call).toThrow(RangeError)
    expect(call).toThrow(message)
  }
})
