import {expect, test} from 'bun:test'
import {mulberry32} from '../../src/core/random'
import {advanceGravity} from '../../src/simulation/gravity'
import {
  advanceCollisions, orbitalField, orbitalField3, predictTrajectories, predictTrajectory,
  type CollisionOptions, type OrbitalBody, type OrbitalImpact,
} from '../../src/simulation/collisions'

// Three-dimensional mode of the collision kernel (docs/spatial-orbits.md).
const G = 6.674e-11
const momentum = (bodies: readonly OrbitalBody[]) => bodies.reduce(([px, py, pz], b) =>
  [px + b.mass * b.vx, py + b.mass * b.vy, pz + b.mass * (b.vz ?? 0)], [0, 0, 0])
const centre = (bodies: readonly OrbitalBody[]) => {
  const M = bodies.reduce((s, b) => s + b.mass, 0)
  return bodies.reduce(([x, y, z], b) => [x + b.mass * b.x / M, y + b.mass * b.y / M, z + b.mass * (b.z ?? 0) / M], [0, 0, 0])
}
const kinetic = (bodies: readonly OrbitalBody[]) => bodies.reduce((e, b) => e + b.mass * (b.vx ** 2 + b.vy ** 2 + (b.vz ?? 0) ** 2) / 2, 0)
const gap = (a: OrbitalBody, b: OrbitalBody) => Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0))
const near = (a: readonly number[], b: readonly number[], tol: number) => a.every((v, k) => Math.abs(v - b[k]) <= tol)

// A seeded cloud of spheres in a 1600^3 box, the 3D twin of the collisions-028 game scene.
function cloud(count: number, seed: number, side = 1600): OrbitalBody[] {
  const random = mulberry32(seed), out: OrbitalBody[] = []
  for (let tries = 0; out.length < count && tries < 100000; tries++) {
    const radius = 40 + 52 * random(), x = radius + random() * (side - 2 * radius), y = radius + random() * (side - 2 * radius), z = radius + random() * (side - 2 * radius)
    if (out.some(b => Math.hypot(b.x - x, b.y - y, b.z! - z) < b.radius + radius + 4)) continue
    const speed = 50 + 550 * random(), u = 2 * random() - 1, phi = 2 * Math.PI * random(), s = Math.sqrt(1 - u * u)
    out.push({id: out.length + 1, x, y, z, vx: speed * s * Math.cos(phi), vy: speed * s * Math.sin(phi), vz: speed * u, mass: (radius / 50) ** 3, radius})
  }
  return out
}

test('without contacts the 3D kernel is the velocity Verlet of advanceGravity (Earth, inclined Moon, probe, SI)', () => {
  const bodies: OrbitalBody[] = [
    {id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: 5.972e24, radius: 6.371e6},
    // Moon on a 5.1° inclined orbit at 384400 km.
    {id: 2, x: 3.844e8, y: 0, z: 0, vx: 0, vy: 1022 * Math.cos(0.089), vz: 1022 * Math.sin(0.089), mass: 7.342e22, radius: 1.7374e6},
    {id: 3, x: -2e7, y: 1e6, z: 5e6, vx: 100, vy: -3800, vz: 1500, mass: 1000, radius: 10},
  ]
  const dt = 60, steps = 1440
  let state = bodies
  for (let n = 0; n < steps; n++) {
    const out = advanceCollisions(state, dt, {gravity: G})
    expect(out.impacts).toEqual([])
    state = out.bodies
  }
  const ref = advanceGravity(bodies.map(b => ({mu: G * b.mass, positionM: [b.x, b.y, b.z!], velocityMps: [b.vx, b.vy, b.vz!]})), dt, steps)
  state.forEach((b, i) => {
    const r = ref[i]
    const scale = 1 + Math.hypot(...r.positionM)
    expect(Math.hypot(b.x - r.positionM[0], b.y - r.positionM[1], b.z! - r.positionM[2]) / scale).toBeLessThan(1e-11)
    expect(Math.hypot(b.vx - r.velocityMps[0], b.vy - r.velocityMps[1], b.vz! - r.velocityMps[2])).toBeLessThan(1e-7)
  })
  // The probe really left the plane.
  expect(Math.abs(state[2].z!)).toBeGreaterThan(1e6)
  // The probe field agrees with the force law the kernel integrates.
  const [ax, ay] = orbitalField(bodies.slice(0, 2), 1e7, 2e6, {gravity: G})
  const [bx, by, bz] = orbitalField3(bodies.slice(0, 2), 1e7, 2e6, 0, {gravity: G})
  expect(near([ax, ay, 0], [bx, by, bz], 1e-15)).toBe(true)
})

test('any body with z or vz switches the call to 3D; a flat 3D scene agrees with the plane', () => {
  const flat: OrbitalBody[] = [
    {id: 1, x: 0, y: 0, vx: 30, vy: 4, mass: 2, radius: 50},
    {id: 2, x: 120, y: 30, vx: -20, vy: 0, mass: 1, radius: 40},
    {id: 3, x: 600, y: -300, vx: -50, vy: 60, mass: 1.5, radius: 45},
  ]
  const options: CollisionOptions = {gravity: 800000, splitSpeed: Infinity, restitution: 0.7}
  let a = flat, b: OrbitalBody[] = flat.map((x, i) => i === 1 ? {...x, vz: 0} : x), hits = 0
  for (let n = 0; n < 240; n++) {
    const ra = advanceCollisions(a, 1 / 120, options), rb = advanceCollisions(b, 1 / 120, options)
    expect(ra.bodies.every(x => !('z' in x) && !('vz' in x))).toBe(true)
    expect(rb.bodies.every(x => x.z === 0 && x.vz === 0)).toBe(true)
    expect(rb.impacts.map(e => [e.a, e.b, e.kind])).toEqual(ra.impacts.map(e => [e.a, e.b, e.kind]))
    for (const e of rb.impacts) expect(e.z).toBe(0)
    for (const e of ra.impacts) expect('z' in e).toBe(false)
    hits += ra.impacts.length
    ra.bodies.forEach((x, i) => expect(near([x.x, x.y, x.vx, x.vy], [rb.bodies[i].x, rb.bodies[i].y, rb.bodies[i].vx, rb.bodies[i].vy], 1e-8)).toBe(true))
    a = ra.bodies; b = rb.bodies
  }
  expect(hits).toBeGreaterThan(0)
  expect(() => advanceCollisions([{...flat[0], z: NaN}], 1)).toThrow(RangeError)
  expect(() => advanceCollisions([{...flat[0], vz: Infinity}], 1)).toThrow(RangeError)
})

test('a sphere faster than its size per step hits along z instead of tunnelling, and the contact point is on a', () => {
  const bodies: OrbitalBody[] = [
    {id: 10, x: 3, y: 4, z: 0, vx: 0, vy: 0, vz: 1e6, mass: 1, radius: 10},
    {id: 20, x: 0, y: 0, z: 3000, vx: 0, vy: 0, vz: 0, mass: 1, radius: 40},
  ]
  const {bodies: left, impacts} = advanceCollisions(bodies, 1 / 120, {gravity: 0})
  expect(impacts.map(e => [e.a, e.b, e.kind])).toEqual([[10, 20, 'shatter']])
  expect(left).toEqual([])
  const [hit] = impacts, contactZ = 3000 - Math.sqrt(50 ** 2 - 5 ** 2)
  expect(hit.time).toBeCloseTo(contactZ / 1e6, 12)
  expect(Math.hypot(hit.x - 3, hit.y - 4, hit.z! - contactZ)).toBeCloseTo(10, 6)
  expect(Math.hypot(hit.x, hit.y, hit.z! - 3000)).toBeCloseTo(40, 6)
  const bounce = advanceCollisions(bodies, 1 / 120, {gravity: 0, splitSpeed: Infinity, restitution: 1})
  const [bullet, target] = bounce.bodies
  expect(bullet.z!).toBeLessThan(target.z!)
  expect(gap(bullet, target)).toBeGreaterThanOrEqual(50 - 1e-9)
})

test('oblique 3D bounces conserve momentum; elastic ones conserve energy; bodies stay apart', () => {
  const bodies: OrbitalBody[] = [
    {id: 1, x: 0, y: 0, z: 0, vx: 30, vy: 4, vz: 10, mass: 2, radius: 50},
    {id: 2, x: 120, y: 20, z: 35, vx: -20, vy: 0, vz: -15, mass: 1, radius: 40},
  ]
  for (const restitution of [0, 0.5, 1]) {
    let state = bodies, impacts: OrbitalImpact[] = []
    for (let n = 0; n < 240; n++) {const out = advanceCollisions(state, 1 / 120, {gravity: 0, restitution}); state = out.bodies; impacts.push(...out.impacts)}
    expect(impacts.length).toBeGreaterThan(0)
    expect(impacts[0].kind).toBe('bounce')
    expect(impacts[0].normalSpeed).toBeGreaterThan(0)
    expect(near(momentum(state), momentum(bodies), 1e-9)).toBe(true)
    expect(gap(state[0], state[1])).toBeGreaterThanOrEqual(90 - 1e-6)
    if (restitution === 1) expect(Math.abs(kinetic(state) - kinetic(bodies))).toBeLessThan(1e-9 * kinetic(bodies))
    else expect(kinetic(state)).toBeLessThan(kinetic(bodies))
  }
})

test('3D shatters conserve mass, volume, centre of mass and momentum, spread in z, start clear and are seeded', () => {
  const bodies: OrbitalBody[] = [
    {id: 4, x: 0, y: 0, z: 0, vx: 200, vy: 10, vz: 30, mass: (60 / 50) ** 3, radius: 60},
    {id: 9, x: 140, y: 20, z: 10, vx: -150, vy: 0, vz: -20, mass: (45 / 50) ** 3, radius: 45},
    {id: 2, x: 1000, y: 800, z: -500, vx: 0, vy: 0, vz: 0, mass: 1, radius: 50},
  ]
  const counts = new Set<number>()
  for (let seed = 0; seed < 40; seed++) {
    const out = advanceCollisions(bodies, 0.2, {gravity: 0, seed})
    expect(out.bodies.map(b => b.id)).toEqual([2])
    const [hit] = out.impacts, f = hit.fragments
    expect(hit.kind).toBe('shatter')
    expect(typeof hit.z).toBe('number')
    expect(f.length).toBeGreaterThanOrEqual(5); expect(f.length).toBeLessThanOrEqual(12)
    counts.add(f.length)
    expect(f.map(x => x.id)).toEqual(f.map((_, k) => 10 + k))
    expect(f.every(x => Number.isFinite(x.z) && Number.isFinite(x.vz))).toBe(true)
    const pair = bodies.slice(0, 2), M = pair[0].mass + pair[1].mass
    // Parents at the contact time, moved on straight lines (no gravity).
    const atContact = pair.map(b => ({...b, x: b.x + b.vx * hit.time, y: b.y + b.vy * hit.time, z: b.z! + b.vz! * hit.time}))
    expect(Math.abs(f.reduce((s, x) => s + x.mass, 0) - M)).toBeLessThan(1e-12)
    expect(Math.abs(f.reduce((s, x) => s + x.radius ** 3, 0) - (60 ** 3 + 45 ** 3))).toBeLessThan(1e-6)
    expect(near(momentum(f), momentum(pair), 1e-9)).toBe(true)
    // Fragments are reported at the contact time, so their centre of mass equals the parents' then.
    expect(near(centre(f), centre(atContact), 1e-9)).toBe(true)
    for (let i = 0; i < f.length; i++) for (let j = i + 1; j < f.length; j++) expect(gap(f[i], f[j])).toBeGreaterThan(f[i].radius + f[j].radius)
    const [px, py, pz] = momentum(f), vx = px / M, vy = py / M, vz = pz / M
    const internal = f.reduce((e, x) => e + x.mass * ((x.vx - vx) ** 2 + (x.vy - vy) ** 2 + (x.vz! - vz) ** 2) / 2, 0)
    expect(internal / hit.energy).toBeCloseTo(0.5, 9)
    // The burst leaves the plane of the line of centres: z spread and z velocity spread.
    expect(Math.max(...f.map(x => x.z!)) - Math.min(...f.map(x => x.z!))).toBeGreaterThan(60)
    expect(Math.max(...f.map(x => x.vz! - vz)) - Math.min(...f.map(x => x.vz! - vz))).toBeGreaterThan(10)
  }
  expect(counts.size).toBeGreaterThan(4)
  const a = advanceCollisions(bodies, 0.2, {gravity: 0, seed: 5})
  expect(advanceCollisions(bodies, 0.2, {gravity: 0, seed: 5})).toEqual(a)
  expect(advanceCollisions(bodies, 0.2, {gravity: 0, seed: 6}).impacts[0].fragments).not.toEqual(a.impacts[0].fragments)
  for (const maxFragments of [1, 2, 3, 64, 256]) {
    const f = advanceCollisions(bodies, 0.2, {gravity: 0, maxFragments, seed: 3}).impacts[0].fragments
    expect(f.length).toBeLessThanOrEqual(maxFragments)
    for (let i = 0; i < f.length; i++) for (let j = i + 1; j < f.length; j++) expect(gap(f[i], f[j])).toBeGreaterThan(f[i].radius + f[j].radius)
    expect(near(momentum(f), momentum(bodies.slice(0, 2)), 1e-9)).toBe(true)
  }
})

test('3D merges keep the heavier id and conserve mass, volume, centre of mass and momentum', () => {
  const bodies: OrbitalBody[] = [
    {id: 7, x: 0, y: 0, z: 0, vx: 20, vy: 0, vz: 5, mass: 1, radius: 50},
    {id: 3, x: 100, y: 0, z: 20, vx: -20, vy: 5, vz: -5, mass: 1, radius: 50},
    {id: 8, x: 200, y: 0, z: -30, vx: -60, vy: 0, vz: 10, mass: 3, radius: 20},
  ]
  const out = advanceCollisions(bodies, 2, {gravity: 0, merge: true})
  expect(out.impacts.map(e => [e.kind, e.merged])).toEqual([['merge', 3], ['merge', 8]])
  const [body] = out.bodies
  expect([out.bodies.length, body.id, body.mass]).toEqual([1, 8, 5])
  expect(body.radius ** 3).toBeCloseTo(2 * 50 ** 3 + 20 ** 3, 6)
  expect(near(momentum(out.bodies), momentum(bodies), 1e-12)).toBe(true)
  const drift = momentum(bodies).map(p => p / 5 * 2)
  expect(near(centre(out.bodies), centre(bodies).map((c, k) => c + drift[k]), 1e-9)).toBe(true)
})

test('fixed anchors stay put in 3D and reflect bodies; fields act in XY only', () => {
  const anchor: OrbitalBody = {id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: 100, radius: 100}
  const ball: OrbitalBody = {id: 2, x: 0, y: 0, z: 300, vx: 0, vy: 0, vz: -50, mass: 1, radius: 10}
  let state = [anchor, ball], kinds: string[] = []
  for (let n = 0; n < 600; n++) {const out = advanceCollisions(state, 1 / 60, {gravity: 0, fixedIds: [1], restitution: 1}); state = out.bodies; kinds.push(...out.impacts.map(e => e.kind))}
  expect(kinds).toEqual(['bounce'])
  expect(state[0]).toEqual(anchor)
  expect(state[1].vz).toBeCloseTo(50, 9)
  // A vortex and damping field turn and slow the XY velocity; vz is left to gravity alone (none here).
  const fields = [{id: 1, kind: 'vortex' as const, x: 0, y: 0, radius: 1000, strength: 500}, {id: 2, kind: 'damping' as const, x: 0, y: 0, radius: 1000, strength: 3}]
  const mover: OrbitalBody = {id: 5, x: 200, y: 0, z: 40, vx: 0, vy: 30, vz: 7, mass: 1, radius: 1}
  const out = advanceCollisions([mover], 0.1, {gravity: 0, fields}).bodies[0]
  const flat = advanceCollisions([{id: 5, x: 200, y: 0, vx: 0, vy: 30, mass: 1, radius: 1}], 0.1, {gravity: 0, fields}).bodies[0]
  expect(out.vz).toBe(7)
  expect(out.z).toBeCloseTo(40 + 0.7, 12)
  expect(near([out.x, out.y, out.vx, out.vy], [flat.x, flat.y, flat.vx, flat.vy], 1e-12)).toBe(true)
})

test('passive bodies pass through everything, keep full mutual gravity and inertia, and never shatter again', () => {
  for (const three of [false, true]) {
    const z = (v: number) => three ? {z: v, vz: 0} : {}
    const planet: OrbitalBody = {id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: 1000, radius: 100, ...z(0)}
    // A fragment headed straight through the planet much faster than splitSpeed.
    const shard: OrbitalBody = {id: 2, x: -400, y: 0, vx: 900, vy: 0, mass: 1, radius: 5, ...z(0)}
    const other: OrbitalBody = {id: 3, x: -420, y: 2, vx: 880, vy: 0, mass: 1, radius: 5, ...z(0)}
    const options: CollisionOptions = {gravity: 50, passiveIds: [2, 3]}
    let state = [planet, shard, other], impacts = 0
    const p0 = momentum(state)
    for (let n = 0; n < 120; n++) {const out = advanceCollisions(state, 1 / 120, options); state = out.bodies; impacts += out.impacts.length}
    expect(impacts).toBe(0)
    expect(state.map(b => b.id)).toEqual([1, 2, 3])
    expect(state[1].x).toBeGreaterThan(200)
    expect(near(momentum(state), p0, 1e-9)).toBe(true)
    // Gravity is the same as without passiveIds while the bodies are apart.
    const solo = advanceCollisions([planet, shard, other], 1 / 120, {gravity: 50}).bodies
    const pass = advanceCollisions([planet, shard, other], 1 / 120, options).bodies
    expect(pass).toEqual(solo)
    // With no gravity and no fields a passive body moves in a straight line: no drag of any kind.
    const free = advanceCollisions([planet, shard], 1, {gravity: 0, passiveIds: [2]}).bodies[1]
    expect([free.x, free.vx]).toEqual([500, 900])
  }
  // Fragments fed back as passive bodies in a dense 3D cloud never cause another impact, while solids still collide.
  let state = cloud(16, 4), passive: number[] = [], nextId = 100, shatters = 0
  for (let n = 0; n < 600; n++) {
    const out = advanceCollisions(state, 1 / 120, {gravity: 800000, seed: 2, passiveIds: passive, firstFragmentId: nextId})
    nextId = out.nextId
    for (const e of out.impacts) {
      expect(passive.includes(e.a) || passive.includes(e.b)).toBe(false)
      if (e.kind === 'shatter') {shatters++; passive = [...passive, ...e.fragments.map(f => f.id)]}
    }
    state = [...out.bodies, ...out.impacts.flatMap(e => e.fragments)]
    expect(state.every(b => [b.x, b.y, b.z!, b.vx, b.vy, b.vz!].every(Number.isFinite))).toBe(true)
  }
  expect(shatters).toBeGreaterThan(0)
  expect(passive.length).toBeGreaterThan(4)
})

test('3D predictions give depths in step with points and match the kernel; batches equal singles', () => {
  const bodies = cloud(8, 99), options: CollisionOptions = {gravity: 800000, seed: 1, passiveIds: [8]}, dt = 1 / 120
  const batch = predictTrajectories(bodies, bodies.map(b => b.id), dt, 600, options)
  for (const target of bodies) {
    const p = predictTrajectory(bodies, target.id, dt, 600, options)
    expect(batch.get(target.id)).toEqual(p)
    expect(p.depths!.length).toBe(p.points.length)
    expect([...p.points[0], p.depths![0]]).toEqual([target.x, target.y, target.z!])
    let state = bodies
    for (let n = 1; n < p.points.length; n++) {
      const out = advanceCollisions(state, dt, {...options, firstFragmentId: 1000 * n})
      const hit = out.impacts.find(e => e.a === target.id || e.b === target.id)
      if (hit) {
        expect([hit.a, hit.b, hit.kind, hit.time, hit.z]).toEqual([p.impact!.a, p.impact!.b, p.impact!.kind, p.impact!.time, p.impact!.z])
        const [x, y] = p.points.at(-1)!
        expect(Math.hypot(hit.x - x, hit.y - y, hit.z! - p.depths!.at(-1)!)).toBeCloseTo(target.radius, 6)
        break
      }
      state = out.bodies
      const body = state.find(b => b.id === target.id)!
      expect([...p.points[n], p.depths![n]]).toEqual([body.x, body.y, body.z!])
    }
  }
  const thin = predictTrajectories(bodies, [bodies[0].id], dt, 600, options, 10).get(bodies[0].id)!
  expect(thin.depths!.length).toBe(thin.points.length)
  // Planar predictions carry no depths.
  expect('depths' in predictTrajectory(bodies.map(({z, vz, ...b}) => b), 1, dt, 10)).toBe(false)
})

test('inputs are never written and 3D outputs are fresh objects', () => {
  const bodies = cloud(10, 7), copy = structuredClone(bodies)
  Object.freeze(bodies); bodies.forEach(b => Object.freeze(b))
  const out = advanceCollisions(bodies, 0.5, {gravity: 800000, seed: 3, passiveIds: [1]})
  predictTrajectories(bodies, [1, 2], 1 / 120, 300, {gravity: 800000, fixedIds: [3]})
  expect(bodies).toEqual(copy)
  expect(out.bodies.some(b => bodies.includes(b))).toBe(false)
})

test('Doomsday-scale impact in SI: a 500 km body at 20 km/s strikes Earth out of the ecliptic', () => {
  const earth: OrbitalBody = {id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: 5.972e24, radius: 6.371e6}
  const moon: OrbitalBody = {id: 2, x: 3.844e8, y: 0, z: 0, vx: 0, vy: 1022, vz: 0, mass: 7.342e22, radius: 1.7374e6}
  // 2600 kg/m^3 rock of radius 500 km, coming down at 30° from the ecliptic.
  const r = 5e5, mass = 2600 * 4 / 3 * Math.PI * r ** 3, start = 4e7, angle = Math.PI / 6
  const impactor: OrbitalBody = {id: 3, x: start * Math.cos(angle), y: 1e6, z: start * Math.sin(angle),
    vx: -2e4 * Math.cos(angle), vy: 0, vz: -2e4 * Math.sin(angle), mass, radius: r}
  const options: CollisionOptions = {gravity: G, splitSpeed: 5000, seed: 2026, maxFragments: 24}
  const both = predictTrajectories([earth, moon, impactor], [1, 3], 10, 1000, options), p = both.get(3)!, e = both.get(1)!
  expect(e.impact).toBe(p.impact)
  expect(p.impact?.kind).toBe('shatter')
  expect(p.depths!.length).toBe(p.points.length)
  let state = [earth, moon, impactor], hit: OrbitalImpact | undefined, n = 0
  const p0 = momentum(state)
  while (!hit && n++ < 1000) {const out = advanceCollisions(state, 10, options); hit = out.impacts[0]; state = out.bodies}
  expect(hit).toBeDefined()
  expect([hit!.a, hit!.b, hit!.time]).toEqual([p.impact!.a, p.impact!.b, p.impact!.time])
  // Contact point on Earth's surface, in the impactor's hemisphere, faster than the 20 km/s start (gravity adds speed).
  // Earth itself drifts a few hundred metres under the Moon and the impactor, so measure from its centre at contact.
  const [ex, ey] = e.points.at(-1)!, ez = e.depths!.at(-1)!
  expect(Math.abs(Math.hypot(hit!.x - ex, hit!.y - ey, hit!.z! - ez) / earth.radius - 1)).toBeLessThan(1e-12)
  expect(Math.hypot(ex, ey, ez)).toBeGreaterThan(1)
  expect(hit!.z!).toBeGreaterThan(0)
  expect(hit!.speed).toBeGreaterThan(2e4)
  const f = hit!.fragments
  expect(Math.abs(f.reduce((s, x) => s + x.mass, 0) / (earth.mass + mass) - 1)).toBeLessThan(1e-12)
  const total = momentum([...state, ...f])
  expect(Math.hypot(total[0] - p0[0], total[1] - p0[1], total[2] - p0[2]) / (mass * 2e4)).toBeLessThan(1e-9)
})
