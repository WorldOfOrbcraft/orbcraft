import {expect, test} from 'bun:test'
import {lcg, mulberry32} from '../fixtures/random'
import {advanceCollisions, createCollisionStepper, type CollisionOptions, type OrbitalBody} from '../../src/simulation/collisions'
import {orbitalStepLimit, orbitalStepLimitReference} from '../../src/simulation/orbitalStep'

// 0.29 simulation line, sections 1-4 of docs/sim-0290.md.

function cloud(count: number, seed: number, spatial: boolean): OrbitalBody[] {
  const random = mulberry32(seed), out: OrbitalBody[] = []
  for (let tries = 0; out.length < count && tries < 20000; tries++) {
    const radius = 6 + 10 * random(), x = (random() - .5) * 1600, y = (random() - .5) * 900, z = spatial ? (random() - .5) * 60 : 0
    if (out.some(b => Math.hypot(b.x - x, b.y - y, (b.z ?? 0) - z) < b.radius + radius + 2)) continue
    const speed = 20 + 200 * random(), angle = 2 * Math.PI * random()
    const body: OrbitalBody = {id: out.length + 1, x, y, vx: speed * Math.cos(angle), vy: speed * Math.sin(angle), mass: (radius / 10) ** 3, radius}
    if (spatial) {body.z = z; body.vz = (random() - .5) * 60}
    out.push(body)
  }
  return out
}
const same = (a: readonly OrbitalBody[], b: readonly OrbitalBody[]) => {
  expect(a.length).toBe(b.length)
  for (let i = 0; i < a.length; i++) for (const key of ['id', 'x', 'y', 'z', 'vx', 'vy', 'vz', 'mass', 'radius'] as const)
    if (!Object.is(a[i][key], b[i][key])) throw new Error(`body ${i} ${key}: ${a[i][key]} != ${b[i][key]}`)
}
const momentum = (bodies: readonly OrbitalBody[]) => bodies.reduce((p, b) => [p[0] + b.mass * b.vx, p[1] + b.mass * b.vy, p[2] + b.mass * (b.vz ?? 0)], [0, 0, 0])
const mass = (bodies: readonly OrbitalBody[]) => bodies.reduce((m, b) => m + b.mass, 0)

// ---- 1. Persistent stepper ----------------------------------------------------------------------------------------

for (const spatial of [false, true]) test(`stepper equals chained advanceCollisions bit for bit (${spatial ? '3D' : '2D'}, fragments dropped)`, () => {
  const options: CollisionOptions = {gravity: 4000, seed: 7, merge: true, splitSpeed: 260, softening: 1}
  let chain = cloud(90, 11, spatial), nextId = 1000, contacts = 0
  const stepper = createCollisionStepper(chain, {...options, firstFragmentId: nextId, fragments: 'drop'})
  for (let n = 0; n < 400; n++) {
    const a = advanceCollisions(chain, 1 / 60, {...options, firstFragmentId: nextId})
    const b = stepper.step(1 / 60)
    same(b.bodies, a.bodies)
    expect(b.nextId).toBe(a.nextId)
    expect(b.impacts.map(e => [e.a, e.b, e.kind, e.time])).toEqual(a.impacts.map(e => [e.a, e.b, e.kind, e.time]))
    contacts += a.impacts.length
    chain = a.bodies; nextId = a.nextId
  }
  expect(contacts).toBeGreaterThanOrEqual(8)
  // One evaluation per step: no body was added, so only the first step loaded forces twice.
  expect(stepper.forceEvaluations).toBe(401)
})

test('kept fragments equal feeding survivors and fragments back, and compaction changes nothing', () => {
  // Without the 0.36 fragment floor: fed-back fragments are plain bodies to advanceCollisions, while the stepper's carry
  // their floors and part from them at the first re-shatter the floor holds back (tests/unit/sim-0360.spec.ts).
  const options: CollisionOptions = {gravity: 4000, seed: 3, splitSpeed: 120, maxFragments: 6, minFragmentMass: 0}
  let chain = cloud(120, 5, true), nextId = 500, shatters = 0
  const stepper = createCollisionStepper(chain, {...options, firstFragmentId: nextId})
  for (let n = 0; n < 300; n++) {
    const a = advanceCollisions(chain, 1 / 60, {...options, firstFragmentId: nextId})
    const b = stepper.step(1 / 60)
    const fragments = a.impacts.flatMap(e => e.fragments)
    shatters += a.impacts.filter(e => e.kind === 'shatter').length
    chain = [...a.bodies, ...fragments]; nextId = a.nextId
    same(b.bodies, chain)
  }
  expect(shatters).toBeGreaterThan(3)
})

test('stepper add, remove and refusals', () => {
  const planet: OrbitalBody = {id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: 100, radius: 10}
  const moon: OrbitalBody = {id: 2, x: 100, y: 0, vx: 0, vy: 1, mass: 1, radius: 2}
  const stepper = createCollisionStepper([planet], {gravity: 1})
  stepper.step(.1)
  stepper.add([moon])
  expect(stepper.size).toBe(2)
  expect(stepper.nextId).toBe(3)
  expect(() => stepper.add([{...moon}])).toThrow('unique')
  expect(() => stepper.add([{...moon, id: 3, z: 1}])).toThrow('planar')
  // After an add the forces are evaluated again: same result as a fresh call on the same state.
  const before = stepper.bodies(), next = stepper.step(.1)
  same(next.bodies, advanceCollisions(before, .1, {gravity: 1}).bodies)
  expect(stepper.remove([2, 99])).toBe(1)
  expect(stepper.get(2)).toBeUndefined()
  expect(stepper.size).toBe(1)
  expect(createCollisionStepper([planet], {spatial: true}).spatial).toBe(true)
  expect(() => createCollisionStepper([planet], {fragments: 'x' as never})).toThrow()
})

// ---- 2. passiveGravity 'sources' ------------------------------------------------------------------------------------

test("passiveGravity 'sources' equals 'full' bit for bit without passive bodies, and 'full' is the default", () => {
  const bodies = cloud(40, 2, true)
  for (const passiveGravity of ['full', 'sources'] as const) {
    same(advanceCollisions(bodies, .05, {gravity: 900, passiveGravity}).bodies, advanceCollisions(bodies, .05, {gravity: 900}).bodies)
  }
  same(advanceCollisions(bodies, .05, {gravity: 900, passiveIds: [3, 4]}).bodies,
    advanceCollisions(bodies, .05, {gravity: 900, passiveIds: [3, 4], passiveGravity: 'full'}).bodies)
})

test("passiveGravity 'sources': passive bodies ignore each other, conserve momentum, angular momentum and the reduced energy", () => {
  // Two passive grains alone do not attract.
  const grains: OrbitalBody[] = [{id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: 1, radius: 1}, {id: 2, x: 10, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: 1, radius: 1}]
  const alone = advanceCollisions(grains, 1, {gravity: 1, passiveIds: [1, 2], passiveGravity: 'sources'}).bodies
  expect(alone.map(b => b.x)).toEqual([0, 10])
  // A planet and a ring of 60 passive debris pieces, 2000 steps.
  const G = 1, random = mulberry32(4)
  const bodies: OrbitalBody[] = [{id: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: 1000, radius: 5}]
  for (let k = 1; k <= 60; k++) {
    const r = 40 + 30 * random(), a = 2 * Math.PI * random(), v = Math.sqrt(G * 1000 / r) * (.9 + .2 * random())
    bodies.push({id: k, x: r * Math.cos(a), y: r * Math.sin(a), z: (random() - .5) * 4, vx: -v * Math.sin(a), vy: v * Math.cos(a), vz: (random() - .5) * .3, mass: .1 + random(), radius: .2})
  }
  const passive = bodies.slice(1).map(b => b.id)
  const energy = (list: readonly OrbitalBody[]) => {
    let e = 0
    for (const b of list) e += b.mass * (b.vx ** 2 + b.vy ** 2 + (b.vz ?? 0) ** 2) / 2
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      if (passive.includes(list[i].id) && passive.includes(list[j].id)) continue
      const d = Math.max(Math.hypot(list[i].x - list[j].x, list[i].y - list[j].y, (list[i].z ?? 0) - (list[j].z ?? 0)), list[i].radius + list[j].radius)
      e -= G * list[i].mass * list[j].mass / d
    }
    return e
  }
  const spin = (list: readonly OrbitalBody[]) => list.reduce((L, b) => L + b.mass * (b.x * b.vy - b.y * b.vx), 0)
  const stepper = createCollisionStepper(bodies, {gravity: G, passiveIds: passive, passiveGravity: 'sources'})
  const p0 = momentum(bodies), e0 = energy(bodies), l0 = spin(bodies)
  let worst = 0
  for (let n = 0; n < 2000; n++) {
    stepper.advance(.02)
    if (n % 200 === 199) worst = Math.max(worst, Math.abs(energy(stepper.bodies()) / e0 - 1))
  }
  const end = stepper.bodies(), p1 = momentum(end)
  const scale = bodies.reduce((s, b) => s + b.mass * Math.hypot(b.vx, b.vy), 0)
  for (let k = 0; k < 3; k++) expect(Math.abs(p1[k] - p0[k])).toBeLessThan(1e-12 * scale)
  expect(Math.abs(spin(end) / l0 - 1)).toBeLessThan(1e-12)
  // Velocity Verlet: bounded oscillation of the reduced Hamiltonian, no drift.
  expect(worst).toBeLessThan(2e-4)
})

// ---- 3. Screened step limit ----------------------------------------------------------------------------------------

function debris(seed: number, n: number, spread: number, closing: number): OrbitalBody[] {
  const rand = lcg(seed)
  return Array.from({length: n}, (_, id) => {
    const radius = .2 + rand() * (id === 0 ? 60 : 4)
    return {id, x: (rand() - .5) * spread, y: (rand() - .5) * spread, z: (rand() - .5) * spread * .1,
      vx: (rand() - .5) * closing, vy: (rand() - .5) * closing, vz: (rand() - .5) * closing * .2, radius, mass: id === 0 ? 1 : radius ** 3 * 1e-6}
  })
}

test('the screened step limit equals the all-pairs limit bit for bit (2,160 cases from Doomsday 6629886)', () => {
  let cases = 0, limited = 0
  for (let seed = 1; seed <= 240; seed++) {
    const n = 3 + seed % 57, bodies = debris(seed, n, 10 ** (1 + seed % 4), 10 ** (seed % 5 - 1))
    if (seed % 5 === 0) {bodies[1].x = bodies[2].x + bodies[1].radius + bodies[2].radius; bodies[1].y = bodies[2].y; bodies[1].z = bodies[2].z}
    if (seed % 7 === 0) {bodies[2].x = bodies[3].x; bodies[2].y = bodies[3].y; bodies[2].z = bodies[3].z}
    for (const softening of [0, .5, 80]) for (const limit of [1 / 120, .5, 3600]) {
      const physics = {gravity: seed % 3 ? 6.674e-11 : 1, softening}
      const expected = orbitalStepLimitReference(bodies, physics, limit), actual = orbitalStepLimit(bodies, physics, limit)
      expect(Object.is(actual, expected)).toBe(true)
      cases++
      if (actual < limit) limited++
    }
  }
  expect(cases).toBe(2160)
  expect(limited).toBeGreaterThan(cases / 4)
})

test('the screened step limit keeps guards, extremes and errors', () => {
  const bodies = debris(9, 6, 100, 1)
  expect(orbitalStepLimit(bodies, {gravity: 0}, .5)).toBe(.5)
  expect(orbitalStepLimit(bodies, {gravity: 1}, 0)).toBe(0)
  expect(() => orbitalStepLimit(bodies, {gravity: -1}, 1)).toThrow('Expected finite non-negative gravity')
  const broken = bodies.map(b => ({...b})); broken[4].mass = 0
  expect(() => orbitalStepLimit(broken, {gravity: 1}, .5)).toThrow('Expected finite orbits and positive masses and radii')
  broken[4].mass = 1; broken[5].vz = NaN
  expect(() => orbitalStepLimit(broken, {gravity: 1}, .5)).toThrow('Expected finite orbits and positive masses and radii')
  // Overflow and underflow of the squared screen fall back to the exact pair.
  for (const scale of [1e-120, 1e-60, 1, 1e60, 1e120, 1e150]) {
    const big = bodies.map(b => ({...b, x: b.x * scale, y: b.y * scale, z: (b.z ?? 0) * scale, radius: b.radius * scale, vx: b.vx * scale, vy: b.vy * scale}))
    for (const gravity of [1e-200, 1, 1e200]) for (const limit of [1e-100, 1, 1e100])
      expect(Object.is(orbitalStepLimit(big, {gravity}, limit), orbitalStepLimitReference(big, {gravity}, limit))).toBe(true)
  }
})

// ---- 4. passiveContact 'merge' -------------------------------------------------------------------------------------

const earth = (): OrbitalBody => ({id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: 5.972e24, radius: 6.371e6})
const G = 6.674e-11

test("passiveContact 'merge': a fragment crossing the planet within one step is absorbed at the swept contact", () => {
  // 300 km/s: one 60 s step carries the fragment 18,000 km, from 9,000 km on one side to 9,000 km on the other.
  const shard: OrbitalBody = {id: 2, x: -9e6, y: 1e6, z: 0, vx: 3e5, vy: 0, vz: 0, mass: 1e18, radius: 1e4}
  const options: CollisionOptions = {gravity: G, passiveIds: [2]}
  const through = advanceCollisions([earth(), shard], 60, options)
  expect(through.bodies.length).toBe(2)
  expect(through.bodies[1].x).toBeGreaterThan(8e6)
  const out = advanceCollisions([earth(), shard], 60, {...options, passiveContact: 'merge'})
  expect(out.bodies.map(b => b.id)).toEqual([1])
  const hit = out.impacts[0]
  expect(hit.kind).toBe('merge'); expect(hit.merged).toBe(1)
  // Contact on the swept path: the surface is reached after (9e6 - sqrt(r^2 - 1e6^2)) / 3e5 s.
  const touch = (9e6 - Math.sqrt((6.371e6 + 1e4) ** 2 - 1e12)) / 3e5
  expect(Math.abs(hit.time - touch)).toBeLessThan(.05)
  const before = [earth(), shard], after = out.bodies
  expect(mass(after)).toBe(mass(before))
  // Momentum of the absorbed pair is kept, up to the gravity kicks of the step (equal and opposite, so the sum is kept).
  const p0 = momentum(before), p1 = momentum(after)
  expect(Math.abs(p1[0] - p0[0]) / (shard.mass * 3e5)).toBeLessThan(1e-12)
  expect(after[0].radius).toBeCloseTo(Math.cbrt(6.371e6 ** 3 + 1e4 ** 3), 3)
})

test("passiveContact 'merge': overlap at the start is absorbed, passive pairs never touch, fixed solids stay put, 'none' is the default", () => {
  const inside: OrbitalBody = {id: 2, x: 1e6, y: 0, z: 0, vx: 2e3, vy: 0, vz: 0, mass: 1e15, radius: 5e3}
  const other: OrbitalBody = {id: 3, x: 1e6 + 4e3, y: 0, z: 0, vx: -2e3, vy: 0, vz: 0, mass: 1e15, radius: 5e3}
  const out = advanceCollisions([earth(), inside, other], 1, {gravity: G, passiveIds: [2, 3], passiveContact: 'merge'})
  expect(out.bodies.map(b => b.id)).toEqual([1])
  expect(out.impacts.map(e => [e.a, e.b, e.time])).toEqual([[1, 2, 0], [1, 3, 0]])
  // Passive-passive overlap outside any solid: no contact.
  const far = [inside, other].map(b => ({...b, x: b.x + 2e7}))
  expect(advanceCollisions([earth(), ...far], 1, {gravity: G, passiveIds: [2, 3], passiveContact: 'merge'}).impacts).toEqual([])
  const fixed = advanceCollisions([earth(), inside], 1, {gravity: G, passiveIds: [2], passiveContact: 'merge', fixedIds: [1]}).bodies
  expect([fixed[0].x, fixed[0].vx, fixed[0].mass]).toEqual([0, 0, 5.972e24 + 1e15])
  same(advanceCollisions([earth(), inside], 1, {gravity: G, passiveIds: [2]}).bodies,
    advanceCollisions([earth(), inside], 1, {gravity: G, passiveIds: [2], passiveContact: 'none'}).bodies)
})

test("passiveContact 'merge': a tidal debris stream never travels inside the planet", () => {
  // Earth and a stream of 200 passive pieces on a grazing hyperbolic pass at up to 40 km/s, 30 s steps.
  const random = mulberry32(17), pieces: OrbitalBody[] = []
  for (let k = 0; k < 200; k++) pieces.push({id: 10 + k, x: -4e7 - 2e6 * random(), y: (random() - .5) * 1.2e7, z: (random() - .5) * 2e6,
    vx: 1e4 + 3e4 * random(), vy: (random() - .5) * 2e3, vz: 0, mass: 1e16 * (1 + random()), radius: 2e4})
  const ids = pieces.map(p => p.id)
  const inside = (list: readonly OrbitalBody[]) => {
    const planet = list.find(b => b.id === 1)!
    return list.filter(b => b.id !== 1 && Math.hypot(b.x - planet.x, b.y - planet.y, (b.z ?? 0) - (planet.z ?? 0)) < planet.radius).length
  }
  const run = (passiveContact: 'none' | 'merge') => {
    const stepper = createCollisionStepper([earth(), ...pieces], {gravity: G, passiveIds: ids, passiveGravity: 'sources', passiveContact})
    let frames = 0, absorbed = 0
    for (let n = 0; n < 400; n++) {
      absorbed += stepper.advance(30).length
      frames += inside(stepper.bodies())
    }
    return {frames, absorbed, bodies: stepper.bodies()}
  }
  const none = run('none'), merge = run('merge')
  expect(none.frames).toBeGreaterThan(100)
  expect(merge.frames).toBe(0)
  expect(merge.absorbed).toBeGreaterThan(20)
  const total = mass([earth(), ...pieces])
  expect(Math.abs(mass(merge.bodies) / total - 1)).toBeLessThan(1e-15)
})
