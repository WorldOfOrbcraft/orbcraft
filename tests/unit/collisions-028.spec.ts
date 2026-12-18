import {expect, test} from 'bun:test'
import {mulberry32} from '../../src/core/random'
import {advanceGravity} from '../../src/simulation/gravity'
import {advanceCollisions, predictTrajectory, type OrbitalBody, type OrbitalImpact} from '../../src/simulation/collisions'

// A game-like scene in the caller's units: a 1600 x 900 field, radii 40..92, mass (radius/50)^3, speeds 50..600.
function scene(count: number, seed: number): OrbitalBody[] {
  const random = mulberry32(seed), out: OrbitalBody[] = []
  for (let tries = 0; out.length < count && tries < 10000; tries++) {
    const radius = 40 + 52 * random(), x = radius + random() * (1600 - 2 * radius), y = radius + random() * (900 - 2 * radius)
    if (out.some(b => Math.hypot(b.x - x, b.y - y) < b.radius + radius + 4)) continue
    const speed = 50 + 550 * random(), angle = 2 * Math.PI * random()
    out.push({id: out.length + 1, x, y, vx: speed * Math.cos(angle), vy: speed * Math.sin(angle), mass: (radius / 50) ** 3, radius})
  }
  return out
}
const momentum = (bodies: readonly OrbitalBody[]) => bodies.reduce(([px, py], b) => [px + b.mass * b.vx, py + b.mass * b.vy], [0, 0])
const kinetic = (bodies: readonly OrbitalBody[]) => bodies.reduce((e, b) => e + b.mass * (b.vx ** 2 + b.vy ** 2) / 2, 0)
const finite = (bodies: readonly OrbitalBody[]) => bodies.every(b => Object.values(b).every(Number.isFinite))
const dt = 1 / 120

test('without contacts the kernel is the velocity Verlet of advanceGravity in the plane', () => {
  const G = 800000
  const bodies: OrbitalBody[] = [
    {id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: 8, radius: 20},
    {id: 2, x: 400, y: 0, vx: 0, vy: 160, mass: 1, radius: 10},
    {id: 3, x: -700, y: 50, vx: 10, vy: -110, mass: 0.5, radius: 10},
  ]
  let state = bodies
  for (let n = 0; n < 240; n++) {
    const next = advanceCollisions(state, dt, {gravity: G})
    expect(next.impacts).toEqual([])
    state = next.bodies
  }
  const reference = advanceGravity(bodies.map(b => ({mu: G * b.mass, positionM: [b.x, b.y, 0], velocityMps: [b.vx, b.vy, 0]})), dt, 240)
  state.forEach((b, i) => {
    expect(Math.abs(b.x - reference[i].positionM[0])).toBeLessThan(1e-7)
    expect(Math.abs(b.y - reference[i].positionM[1])).toBeLessThan(1e-7)
    expect(Math.abs(b.vx - reference[i].velocityMps[0])).toBeLessThan(1e-8)
    expect(Math.abs(b.vy - reference[i].velocityMps[1])).toBeLessThan(1e-8)
  })
})

test('inputs are never written and outputs are fresh objects', () => {
  const bodies = scene(10, 7), copy = structuredClone(bodies)
  Object.freeze(bodies); bodies.forEach(b => Object.freeze(b))
  const out = advanceCollisions(bodies, 0.5, {gravity: 800000, seed: 3})
  predictTrajectory(bodies, 1, dt, 300, {gravity: 800000})
  expect(bodies).toEqual(copy)
  expect(out.bodies.some(b => bodies.includes(b))).toBe(false)
})

test('a body faster than its own size per step still hits instead of tunnelling', () => {
  // 1e6 units/s covers 8333 per step: the target (radius 40) is far smaller than one step of travel.
  const bodies: OrbitalBody[] = [
    {id: 10, x: 0, y: 0, vx: 1e6, vy: 0, mass: 1, radius: 10},
    {id: 20, x: 3000, y: 5, vx: 0, vy: 0, mass: 1, radius: 40},
  ]
  const {bodies: left, impacts} = advanceCollisions(bodies, dt, {gravity: 0})
  expect(impacts).toHaveLength(1)
  const [hit] = impacts
  expect([hit.a, hit.b, hit.kind]).toEqual([10, 20, 'shatter'])
  expect(left).toEqual([])
  const contactX = 3000 - Math.sqrt(50 ** 2 - 5 ** 2)
  expect(hit.time).toBeCloseTo(contactX / 1e6, 12)
  expect(hit.x).toBeCloseTo(contactX + 10 * (3000 - contactX) / 50, 6)
  expect(hit.speed).toBe(1e6)
  expect(hit.energy).toBeCloseTo(0.25 * 1e12, 0)
  // Without splitting, the elastic bounce sends the bullet back, still on the near side.
  const bounce = advanceCollisions(bodies, dt, {gravity: 0, splitSpeed: Infinity, restitution: 1})
  expect(bounce.impacts.map(e => e.kind)).toEqual(['bounce'])
  const [bullet, target] = bounce.bodies
  expect(bullet.x).toBeLessThan(target.x)
  expect(Math.hypot(target.x - bullet.x, target.y - bullet.y)).toBeGreaterThanOrEqual(50 - 1e-9)
})

test('slow contacts bounce, keep both ids and conserve momentum; elastic ones conserve energy', () => {
  const bodies: OrbitalBody[] = [
    {id: 1, x: 0, y: 0, vx: 30, vy: 4, mass: 2, radius: 50},
    {id: 2, x: 120, y: 30, vx: -20, vy: 0, mass: 1, radius: 40},
  ]
  for (const restitution of [0, 0.5, 1]) {
    let state = bodies, impacts: OrbitalImpact[] = []
    for (let n = 0; n < 120; n++) {const out = advanceCollisions(state, dt, {gravity: 0, restitution}); state = out.bodies; impacts.push(...out.impacts)}
    expect(state.map(b => b.id)).toEqual([1, 2])
    expect(impacts.length).toBeGreaterThan(0)
    expect(impacts[0].kind).toBe('bounce')
    expect(impacts[0].speed).toBeLessThan(75)
    const [p0, p1] = [momentum(bodies), momentum(state)]
    expect(Math.abs(p1[0] - p0[0]) + Math.abs(p1[1] - p0[1])).toBeLessThan(1e-9)
    expect(Math.hypot(state[1].x - state[0].x, state[1].y - state[0].y)).toBeGreaterThanOrEqual(90 - 1e-6)
    if (restitution === 1) expect(Math.abs(kinetic(state) - kinetic(bodies))).toBeLessThan(1e-9 * kinetic(bodies))
    else expect(kinetic(state)).toBeLessThan(kinetic(bodies))
  }
})

test('fast contacts shatter into 5..12 seeded fragments that conserve mass, volume, centre of mass and momentum', () => {
  const bodies: OrbitalBody[] = [
    {id: 4, x: 0, y: 0, vx: 200, vy: 10, mass: (60 / 50) ** 3, radius: 60},
    {id: 9, x: 140, y: 20, vx: -150, vy: 0, mass: (45 / 50) ** 3, radius: 45},
    {id: 2, x: 1000, y: 800, vx: 0, vy: 0, mass: 1, radius: 50},
  ]
  const counts = new Set<number>()
  for (let seed = 0; seed < 40; seed++) {
    const out = advanceCollisions(bodies, 0.2, {gravity: 0, seed})
    expect(out.bodies.map(b => b.id)).toEqual([2])
    const [hit] = out.impacts, f = hit.fragments
    expect(hit.kind).toBe('shatter')
    expect(f.length).toBeGreaterThanOrEqual(5); expect(f.length).toBeLessThanOrEqual(12)
    counts.add(f.length)
    expect(f.map(x => x.id)).toEqual(f.map((_, k) => 10 + k))
    expect(out.nextId).toBe(10 + f.length)
    expect(finite(f)).toBe(true)
    const M = bodies[0].mass + bodies[1].mass
    expect(Math.abs(f.reduce((s, x) => s + x.mass, 0) - M)).toBeLessThan(1e-12)
    expect(Math.abs(f.reduce((s, x) => s + x.radius ** 3, 0) - (60 ** 3 + 45 ** 3))).toBeLessThan(1e-6)
    const p = momentum(f), p0 = momentum(bodies.slice(0, 2))
    expect(Math.abs(p[0] - p0[0]) + Math.abs(p[1] - p0[1])).toBeLessThan(1e-9)
    // Fragments start clear of one another.
    for (let i = 0; i < f.length; i++) for (let j = i + 1; j < f.length; j++)
      expect(Math.hypot(f[i].x - f[j].x, f[i].y - f[j].y)).toBeGreaterThan(f[i].radius + f[j].radius)
    // The fragments' motion about their centre of mass carries `ejecta` (0.5) of the impact energy.
    const vx = p[0] / M, vy = p[1] / M
    const internal = f.reduce((e, x) => e + x.mass * ((x.vx - vx) ** 2 + (x.vy - vy) ** 2) / 2, 0)
    expect(internal / hit.energy).toBeCloseTo(0.5, 9)
  }
  expect(counts.size).toBeGreaterThan(4)
  const a = advanceCollisions(bodies, 0.2, {gravity: 0, seed: 5}), b = advanceCollisions(bodies, 0.2, {gravity: 0, seed: 5})
  expect(a).toEqual(b)
  expect(advanceCollisions(bodies, 0.2, {gravity: 0, seed: 6}).impacts[0].fragments).not.toEqual(a.impacts[0].fragments)
  expect(advanceCollisions(bodies, 0.2, {gravity: 0, maxFragments: 3}).impacts[0].fragments).toHaveLength(3)
  expect(advanceCollisions(bodies, 0.2, {gravity: 0, firstFragmentId: 500}).impacts[0].fragments[0].id).toBe(500)
})

test('the optional merge keeps the heavier id and conserves mass, volume and momentum', () => {
  const bodies: OrbitalBody[] = [
    {id: 7, x: 0, y: 0, vx: 20, vy: 0, mass: 1, radius: 50},
    {id: 3, x: 100, y: 0, vx: -20, vy: 5, mass: 1, radius: 50},
    {id: 8, x: 200, y: 0, vx: -60, vy: 0, mass: 3, radius: 20},
  ]
  const out = advanceCollisions(bodies, 2, {gravity: 0, merge: true})
  expect(out.impacts.map(e => [e.kind, e.merged])).toEqual([['merge', 3], ['merge', 8]])
  expect(out.bodies).toHaveLength(1)
  const [body] = out.bodies
  expect(body.id).toBe(8)
  expect(body.mass).toBe(5)
  expect(body.radius ** 3).toBeCloseTo(2 * 50 ** 3 + 20 ** 3, 6)
  const p = momentum(out.bodies), p0 = momentum(bodies)
  expect(Math.abs(p[0] - p0[0]) + Math.abs(p[1] - p0[1])).toBeLessThan(1e-12)
})

test('a seeded game scene stays finite, separated and conserves total momentum including fragments', () => {
  const options = {gravity: 800000, seed: 11}
  let state = scene(12, 2026), carried: [number, number] = [0, 0], shattered = 0
  const start = momentum(state)
  for (let n = 0; n < 1200; n++) {
    const out = advanceCollisions(state, dt, options)
    for (const hit of out.impacts) if (hit.kind === 'shatter') {
      shattered++
      expect(hit.fragments.length).toBeGreaterThanOrEqual(5)
      const p = momentum(hit.fragments); carried = [carried[0] + p[0], carried[1] + p[1]]
    }
    state = out.bodies
    expect(finite(state)).toBe(true)
    for (let i = 0; i < state.length; i++) for (let j = i + 1; j < state.length; j++)
      expect(Math.hypot(state[i].x - state[j].x, state[i].y - state[j].y)).toBeGreaterThan((state[i].radius + state[j].radius) * (1 - 1e-6))
    const p = momentum(state)
    expect(Math.abs(p[0] + carried[0] - start[0]) + Math.abs(p[1] + carried[1] - start[1])).toBeLessThan(1e-6 * (1 + Math.hypot(...start)))
  }
  expect(shattered).toBeGreaterThan(0)
  // Same inputs, same run.
  let again = scene(12, 2026)
  for (let n = 0; n < 1200; n++) again = advanceCollisions(again, dt, options).bodies
  expect(again).toEqual(state)
})

test('predictTrajectory follows the kernel step for step and stops at the first contact of the body', () => {
  const bodies = scene(6, 99), options = {gravity: 800000, seed: 1}
  for (const target of bodies) {
    const prediction = predictTrajectory(bodies, target.id, dt, 900, options)
    let state = bodies, hit: OrbitalImpact | undefined
    expect(prediction.points[0]).toEqual([target.x, target.y])
    for (let n = 1; n < prediction.points.length; n++) {
      const out = advanceCollisions(state, dt, {...options, firstFragmentId: 1000 * n})
      hit = out.impacts.find(e => e.a === target.id || e.b === target.id)
      if (hit) break
      state = out.bodies
      const body = state.find(b => b.id === target.id)!
      expect(prediction.points[n]).toEqual([body.x, body.y])
    }
    if (prediction.impact) {
      expect(hit && [hit.a, hit.b, hit.kind, hit.time, hit.speed]).toEqual([prediction.impact.a, prediction.impact.b, prediction.impact.kind, prediction.impact.time, prediction.impact.speed])
      const other = bodies.find(b => b.id === (prediction.impact!.a === target.id ? prediction.impact!.b : prediction.impact!.a))!
      const [x, y] = prediction.points.at(-1)!
      expect(Math.hypot(prediction.impact.x - x, prediction.impact.y - y)).toBeCloseTo(target.radius, 6)
      expect(other).toBeDefined()
    } else expect(prediction.points).toHaveLength(901)
  }
  expect(predictTrajectory(bodies, bodies[0].id, dt, 0, options).points).toHaveLength(1)
})

test('edge cases: empty, zero step, coincident or overlapping bodies and invalid input', () => {
  expect(advanceCollisions([], dt)).toEqual({bodies: [], impacts: [], nextId: 0})
  const one: OrbitalBody = {id: 5, x: 1, y: 2, vx: 3, vy: 4, mass: 1, radius: 1}
  expect(advanceCollisions([one], 0).bodies).toEqual([one])
  expect(advanceCollisions([one], 2).bodies[0]).toEqual({...one, x: 7, y: 10})
  // Coincident centres at rest: no NaN, pushed apart along a fixed axis, momentum unchanged.
  const twin = advanceCollisions([{...one, vx: 0, vy: 0}, {...one, id: 6, vx: 0, vy: 0}], dt, {gravity: 800000})
  expect(finite(twin.bodies)).toBe(true)
  expect(Math.abs(twin.bodies[1].x - twin.bodies[0].x)).toBeGreaterThanOrEqual(2 - 1e-9)
  expect(Math.abs(momentum(twin.bodies)[0])).toBeLessThan(1e-9)
  // Overlapping and approaching at the start: a contact at time 0.
  const overlap = advanceCollisions([{...one, x: 0, y: 0, vx: 1, vy: 0}, {...one, id: 6, x: 1, y: 0, vx: -1, vy: 0}], dt, {gravity: 0})
  expect(overlap.impacts[0].time).toBe(0)
  // Softening and huge but finite values stay finite.
  const far = advanceCollisions([{...one, x: -1e12, vx: 1e8}, {...one, id: 6, x: 1e12}], 1, {gravity: 1e20, softening: 10})
  expect(finite(far.bodies)).toBe(true)
  for (const bad of [{...one, mass: 0}, {...one, radius: -1}, {...one, x: NaN}, {...one, vx: Infinity}, {...one, id: 1.5}])
    expect(() => advanceCollisions([bad], dt)).toThrow(RangeError)
  expect(() => advanceCollisions([one, one], dt)).toThrow(RangeError)
  expect(() => advanceCollisions([one], -1)).toThrow(RangeError)
  expect(() => advanceCollisions([one], NaN)).toThrow(RangeError)
  for (const options of [{gravity: -1}, {restitution: 2}, {splitSpeed: NaN}, {maxFragments: 0}, {maxFragments: 2.5}, {seed: Infinity}, {ejecta: 3}, {softening: -1}])
    expect(() => advanceCollisions([one], dt, options)).toThrow(RangeError)
  expect(() => predictTrajectory([one], 99, dt, 10)).toThrow(RangeError)
  expect(() => predictTrajectory([one], 5, dt, -1)).toThrow(RangeError)
})
