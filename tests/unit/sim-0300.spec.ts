import {expect, test} from 'bun:test'
import {mulberry32} from '../fixtures/random'
import {advanceCollisions, createCollisionStepper, type CollisionOptions, type CollisionStepperOptions, type OrbitalBody, type OrbitalImpact} from '../../src/simulation/collisions'
import {orbitalStepLimit, orbitalStepLimitReference} from '../../src/simulation/orbitalStep'
import {createImpactDebris, DRAPER_POINT_K, FRACTURE_FRONT} from '../../src/simulation/impactMotion'
import {coastalWave} from '../../src/simulation/coastalWave'
import type {CellBathymetry} from '../../src/terrain/cellBathymetry'
import {radiativeCooling} from '../../src/gpu/radiativeCooling'

// 0.30 simulation line, docs/sim-0300.md.
const G = 6.674e-11, ME = 5.972e24, RE = 6.371e6

const same = (a: readonly OrbitalBody[], b: readonly OrbitalBody[]) => {
  expect(a.length).toBe(b.length)
  for (let i = 0; i < a.length; i++) for (const key of ['id', 'x', 'y', 'z', 'vx', 'vy', 'vz', 'mass', 'radius'] as const)
    if (!Object.is(a[i][key], b[i][key])) throw new Error(`body ${i} (${a[i].id}) ${key}: ${a[i][key]} != ${b[i][key]}`)
}
const momentum = (bodies: readonly OrbitalBody[]) => bodies.reduce((p, b) => [p[0] + b.mass * b.vx, p[1] + b.mass * b.vy, p[2] + b.mass * (b.vz ?? 0)], [0, 0, 0])
const angular = (bodies: readonly OrbitalBody[]) => bodies.reduce((L, b) => {
  const z = b.z ?? 0, vz = b.vz ?? 0
  return [L[0] + b.mass * (b.y * vz - z * b.vy), L[1] + b.mass * (z * b.vx - b.x * vz), L[2] + b.mass * (b.x * b.vy - b.y * b.vx)]
}, [0, 0, 0])
const scale = (bodies: readonly OrbitalBody[]) => bodies.reduce((s, b) => s + b.mass * Math.hypot(b.vx, b.vy, b.vz ?? 0), 0)

/** Earth and `count` passive pieces in a clump circling at 18,500 km (the Doomsday debris cloud, scaled down). */
function clump(count: number, seed: number, spatial = true, fraction = .03, spread = 4e6): {bodies: OrbitalBody[], passive: number[]} {
  const rand = mulberry32(seed), a = 1.85e7, v = Math.sqrt(G * ME / a), m = fraction * ME / count, radius = Math.cbrt(3 * m / (4 * Math.PI * 3000))
  const bodies: OrbitalBody[] = [{id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: ME, radius: RE}]
  if (spatial) {bodies[0].z = 0; bodies[0].vz = 0}
  for (let k = 0; k < count; k++) {
    const b: OrbitalBody = {id: 10 + k, x: a + spread * (2 * rand() - 1), y: spread * (2 * rand() - 1), vx: 150 * (2 * rand() - 1), vy: v + 150 * (2 * rand() - 1), mass: m * (.5 + rand()), radius}
    if (spatial) {b.z = spread * (rand() - .5); b.vz = 150 * (2 * rand() - 1)}
    bodies.push(b)
  }
  return {bodies, passive: bodies.slice(1).map(b => b.id)}
}

// ---- 1. Step limit without passive pairs ---------------------------------------------------------------------------

test('orbitalStepLimit with passiveIds equals the reference with passiveIds, bit for bit', () => {
  let cases = 0, differ = 0
  for (let seed = 1; seed <= 120; seed++) {
    const rand = mulberry32(seed), n = 3 + Math.floor(rand() * 60), spatial = seed % 2 === 0
    const bodies: OrbitalBody[] = []
    for (let i = 0; i < n; i++) {
      const b: OrbitalBody = {id: 100 + i, x: (rand() - .5) * 1e4, y: (rand() - .5) * 1e4, vx: (rand() - .5) * 40, vy: (rand() - .5) * 40, mass: 10 ** (rand() * 6), radius: 1 + rand() * 30}
      if (spatial) {b.z = (rand() - .5) * 1e3; b.vz = (rand() - .5) * 10}
      // A few touching and coincident pairs.
      if (i > 0 && rand() < .1) {b.x = bodies[i - 1].x; b.y = bodies[i - 1].y; b.z = bodies[i - 1].z}
      bodies.push(b)
    }
    const passive = bodies.filter(() => rand() < .7).map(b => b.id)
    for (const softening of [0, 2]) for (const limit of [.5, 60, 1e4]) for (const gravity of [1, 6.674e-11]) {
      const physics = {gravity, softening, passiveIds: passive}
      const a = orbitalStepLimit(bodies, physics, limit), b = orbitalStepLimitReference(bodies, physics, limit)
      expect(Object.is(a, b)).toBe(true)
      // Without passiveIds both are the 0.29 limit.
      expect(Object.is(orbitalStepLimit(bodies, {gravity, softening}, limit), orbitalStepLimitReference(bodies, {gravity, softening}, limit))).toBe(true)
      if (!Object.is(a, orbitalStepLimit(bodies, {gravity, softening}, limit))) differ++
      cases++
    }
  }
  expect(cases).toBe(1440)
  // Skipping passive pairs does change the limit in some cases (they were binding).
  expect(differ).toBeGreaterThan(50)
})

test('orbitalStepLimit with passiveIds keeps solid-solid and solid-passive pairs and validates every body', () => {
  const bodies: OrbitalBody[] = [{id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: 1e6, radius: 1}, {id: 2, x: 5, y: 0, vx: 0, vy: 0, mass: 1, radius: 1},
    {id: 3, x: 1000, y: 0, vx: 0, vy: 0, mass: 1e6, radius: 1}, {id: 4, x: 1003, y: 0, vx: 0, vy: 0, mass: 1e6, radius: 1}]
  const all = orbitalStepLimit(bodies, {gravity: 1}, 100)
  expect(orbitalStepLimit(bodies, {gravity: 1, passiveIds: [2]}, 100)).toBe(all)
  // Bodies 3 and 4 are the binding pair; marking both passive lifts it.
  expect(orbitalStepLimit(bodies, {gravity: 1, passiveIds: [3, 4]}, 100)).toBeGreaterThan(all)
  expect(() => orbitalStepLimit([...bodies, {id: 9, x: NaN, y: 0, vx: 0, vy: 0, mass: 1, radius: 1}], {gravity: 1, passiveIds: [9]}, 100)).toThrow(RangeError)
})

// ---- 2. Passive gravity by Hill range or Barnes-Hut ----------------------------------------------------------------

test("hill with a vanishing range equals 'sources', and hill and tree keep defaults and determinism", () => {
  const {bodies, passive} = clump(40, 3)
  const run = (passiveGravity: CollisionOptions['passiveGravity']) => {
    const s = createCollisionStepper(bodies, {gravity: G, passiveIds: passive, passiveGravity})
    for (let n = 0; n < 50; n++) s.advance(30)
    return s.bodies()
  }
  same(run({hill: 1e-9}), run('sources'))
  same(run({hill: 3}), run({hill: 3}))
  same(run({tree: .5}), run({tree: .5}))
  expect(() => run({hill: 0})).toThrow(RangeError)
  expect(() => run({tree: -1})).toThrow(RangeError)
  expect(() => run('none' as never)).toThrow(RangeError)
})

test('tree with theta 0 and hill with an unbounded range are the exact sum in another order', () => {
  for (const spatial of [false, true]) {
    const {bodies, passive} = clump(60, 5, spatial)
    const end = (passiveGravity: CollisionOptions['passiveGravity']) => {
      const s = createCollisionStepper(bodies, {gravity: G, passiveIds: passive, passiveGravity})
      for (let n = 0; n < 40; n++) s.advance(30)
      return s.bodies()
    }
    const full = end('full')
    for (const mode of [{tree: 0}, {hill: 1e9}] as const) {
      const other = end(mode)
      let worst = 0
      for (let i = 0; i < full.length; i++) worst = Math.max(worst, Math.hypot(full[i].x - other[i].x, full[i].y - other[i].y, (full[i].z ?? 0) - (other[i].z ?? 0)))
      // Rounding only: metres after 20 minutes on an 18,500 km orbit.
      expect(worst).toBeLessThan(1e-3)
    }
  }
})

test('hill conserves momentum and angular momentum; tree errors shrink with theta', () => {
  const {bodies, passive} = clump(120, 9, true, .03, 6e6)
  const run = (passiveGravity: CollisionOptions['passiveGravity'], steps = 200) => {
    const s = createCollisionStepper(bodies, {gravity: G, passiveIds: passive, passiveGravity})
    for (let n = 0; n < steps; n++) s.advance(30)
    return s.bodies()
  }
  const p0 = momentum(bodies), L0 = angular(bodies), P = scale(bodies), Lscale = Math.hypot(...L0)
  const hill = run({hill: 3})
  const p = momentum(hill), L = angular(hill)
  expect(Math.hypot(p[0] - p0[0], p[1] - p0[1], p[2] - p0[2]) / P).toBeLessThan(1e-12)
  expect(Math.hypot(L[0] - L0[0], L[1] - L0[1], L[2] - L0[2]) / Lscale).toBeLessThan(1e-12)
  const full = run('full')
  const deviation = (end: OrbitalBody[]) => end.reduce((s, b, i) => s + Math.hypot(b.x - full[i].x, b.y - full[i].y, (b.z ?? 0) - (full[i].z ?? 0)), 0) / end.length
  const drift = (end: OrbitalBody[]) => {const q = momentum(end); return Math.hypot(q[0] - p0[0], q[1] - p0[1], q[2] - p0[2]) / P}
  const fine = run({tree: .3}), coarse = run({tree: 1}), sources = run('sources')
  expect(deviation(fine)).toBeLessThan(deviation(coarse))
  expect(deviation(coarse)).toBeLessThan(deviation(sources))
  // Measured 2e-6 and 5e-5 (one-sided cell forces); the bounds leave a factor of 10.
  expect(drift(fine)).toBeLessThan(2e-5)
  expect(drift(coarse)).toBeLessThan(5e-4)
})

test('every K steps: K = 1 is the full sum, cycles conserve momentum exactly and stay close to full', () => {
  const {bodies, passive} = clump(120, 9, true, .03, 6e6)
  const run = (passiveGravity: CollisionOptions['passiveGravity'], steps = 240) => {
    const s = createCollisionStepper(bodies, {gravity: G, passiveIds: passive, passiveGravity})
    for (let n = 0; n < steps; n++) s.advance(30)
    return s.bodies()
  }
  const full = run('full'), one = run({every: 1}), four = run({every: 4}), sources = run('sources')
  const deviation = (end: OrbitalBody[]) => end.reduce((s, b, i) => s + Math.hypot(b.x - full[i].x, b.y - full[i].y, (b.z ?? 0) - (full[i].z ?? 0)), 0) / end.length
  expect(deviation(one)).toBeLessThan(1e-3)
  // 240 steps is a whole number of cycles: velocities are synchronized.
  expect(deviation(four)).toBeLessThan(.01 * deviation(sources))
  const p0 = momentum(bodies), L0 = angular(bodies), q = momentum(four), L = angular(four)
  expect(Math.hypot(q[0] - p0[0], q[1] - p0[1], q[2] - p0[2]) / scale(bodies)).toBeLessThan(1e-12)
  expect(Math.hypot(L[0] - L0[0], L[1] - L0[1], L[2] - L0[2]) / Math.hypot(...L0)).toBeLessThan(1e-12)
  // advanceCollisions runs single cycles of K = 1, and an invalid K is refused.
  same(advanceCollisions(bodies, 30, {gravity: G, passiveIds: passive, passiveGravity: {every: 4}}).bodies,
    advanceCollisions(bodies, 30, {gravity: G, passiveIds: passive, passiveGravity: {every: 1}}).bodies)
  expect(() => run({every: 1.5})).toThrow(RangeError)
})

test('every K steps: frames of whole cycles synced each frame equal a stepper rebuilt each frame', () => {
  const {bodies, passive} = clump(50, 31, true, .03, 3e6)
  const options: CollisionStepperOptions = {gravity: G, passiveIds: passive, passiveGravity: {every: 4}}
  const kept = createCollisionStepper(bodies, options)
  let host = bodies
  for (let frame = 0; frame < 10; frame++) {
    if (frame === 6) host = host.map((b, i) => i === 3 ? {...b, vx: b.vx + 1} : b)
    kept.sync(host)
    const fresh = createCollisionStepper(host, options)
    for (let k = 0; k < 8; k++) {kept.advance(30); fresh.advance(30)}
    same(kept.bodies(), fresh.bodies())
    host = kept.bodies()
  }
})

// ---- 3. Stepper sync ------------------------------------------------------------------------------------------------

test('sync and set equal a rebuilt stepper bit for bit through edits, replays, additions and removals', () => {
  for (const spatial of [false, true]) {
    const {bodies, passive} = clump(70, 21, spatial, .03, 3e6)
    const options: CollisionStepperOptions = {gravity: G, passiveIds: passive, passiveGravity: 'sources', passiveContact: 'merge', fragments: 'passive', spatial}
    const stepper = createCollisionStepper(bodies, {...options, firstFragmentId: 5000})
    let host = bodies, hostPassive = new Set(passive), nextId = 5000
    const rand = mulberry32(99)
    let changes = 0, kept = 0
    for (let frame = 0; frame < 60; frame++) {
      // Host edits between frames.
      const roll = rand()
      if (roll < .2) {const i = 1 + Math.floor(rand() * (host.length - 1)); host = host.map((b, k) => k === i ? {...b, x: b.x + 1e3, vy: b.vy * 1.01} : b); changes++}
      else if (roll < .3) {host = host.filter((_, k) => k !== host.length - 1); changes++}
      else if (roll < .4) {const id = 9000 + frame; host = [...host, {...host[1], id, x: host[1].x + 5e5}]; hostPassive.add(id); changes++}
      else if (roll < .45) {host = [host[0], ...host.slice(1).reverse()]; changes++}
      else if (roll < .5) {const id = host[2].id; hostPassive.delete(id); changes++}
      const before = stepper.forceEvaluations
      stepper.sync(host, {passiveIds: [...hostPassive], nextId})
      const fresh = createCollisionStepper(host, {...options, passiveIds: [...hostPassive], firstFragmentId: nextId})
      for (let k = 0; k < 3; k++) {
        const a = stepper.step(30), b = fresh.step(30)
        same(a.bodies, b.bodies)
        expect(a.impacts.map(e => [e.a, e.b, e.kind, e.time])).toEqual(b.impacts.map(e => [e.a, e.b, e.kind, e.time]))
      }
      if (stepper.forceEvaluations - before === 3) kept++
      host = stepper.bodies(); nextId = stepper.nextId
      hostPassive = new Set(host.filter(b => stepper.flags(b.id)!.passive).map(b => b.id))
    }
    expect(changes).toBeGreaterThan(10)
    // Frames without an edit spend no extra force evaluation.
    expect(kept).toBeGreaterThan(20)
  }
})

test('set changes one body and equals sync with that body replaced', () => {
  const {bodies, passive} = clump(30, 4)
  const options: CollisionStepperOptions = {gravity: G, passiveIds: passive}
  const a = createCollisionStepper(bodies, options), b = createCollisionStepper(bodies, options)
  for (let n = 0; n < 5; n++) {a.advance(30); b.advance(30)}
  const evaluations = a.forceEvaluations
  expect(a.set(12, {vx: 10, passive: false})).toBe(true)
  expect(a.set(-1, {vx: 0})).toBe(false)
  const host = b.bodies().map(x => x.id === 12 ? {...x, vx: 10} : x)
  b.sync(host, {passiveIds: passive.filter(id => id !== 12)})
  expect(a.flags(12)).toEqual({passive: false, fixed: false})
  for (let n = 0; n < 20; n++) same(a.step(30).bodies, b.step(30).bodies)
  expect(a.forceEvaluations).toBe(evaluations + 21)
  // An unchanged set keeps the forces.
  const e = a.forceEvaluations
  a.set(12, {})
  a.advance(30)
  expect(a.forceEvaluations).toBe(e + 1)
  expect(() => createCollisionStepper(bodies.map(({z, vz, ...b}) => b), options).sync([{...bodies[0], z: 1}])).toThrow(RangeError)
})

// ---- 4. Passive merge rules ----------------------------------------------------------------------------------------

/** Earth with three pieces falling straight in at 2 km/s, arriving in the order 2, 4, 3; piece 3 has twice Earth's mass
 * (an edge case on purpose). */
function fall(): OrbitalBody[] {
  return [{id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: ME, radius: RE},
    {id: 2, x: 7e6, y: 0, vx: -2e3, vy: 0, mass: 1e20, radius: 1e5},
    {id: 3, x: 0, y: 7.5e6, vx: 0, vy: -2e3, mass: 2 * ME, radius: 1e5},
    {id: 4, x: -7.2e6, y: 0, vx: 2e3, vy: 0, mass: 1e20, radius: 1e5}]
}

test('passiveMerge: excluded ids pass through, heavier identity and impact fields', () => {
  const options: CollisionOptions = {gravity: 0, passiveIds: [2, 3, 4], passiveContact: 'merge'}
  const plain = advanceCollisions(fall(), 600, options)
  expect(plain.bodies.map(b => b.id)).toEqual([1])
  expect(plain.impacts.every(e => e.heavier === undefined && e.absorbed === undefined)).toBe(true)
  const pinned = advanceCollisions(fall(), 600, {...options, passiveMerge: {exclude: [4]}})
  expect(pinned.bodies.map(b => b.id)).toEqual([1, 4])
  const byTest = advanceCollisions(fall(), 600, {...options, passiveMerge: {exclude: id => id === 4}})
  same(byTest.bodies, pinned.bodies)
  // Excluding the solid stops every absorption.
  expect(advanceCollisions(fall(), 600, {...options, passiveMerge: {exclude: [1]}}).impacts).toHaveLength(0)
  const heavy = advanceCollisions(fall(), 600, {...options, passiveMerge: {identity: 'heavier'}})
  // Contacts in time order; 3 is heavier than the solid it meets and renames it.
  expect(heavy.impacts.map(e => [e.a, e.b, e.merged, e.heavier, e.absorbed])).toEqual([[1, 2, 1, 1, 2], [1, 4, 1, 1, 4], [1, 3, 3, 3, 3]])
  expect(heavy.bodies.map(b => b.id)).toEqual([3])
  // Mass and momentum are those of plain merging; only the id differs.
  expect(heavy.bodies[0].mass).toBe(plain.bodies[0].mass)
  expect(heavy.bodies[0].vx).toBe(plain.bodies[0].vx)
  const chosen = advanceCollisions(fall(), 600, {...options, passiveMerge: {identity: (solid, piece) => piece.mass > 1e21 ? solid.id : piece.id}})
  expect(chosen.impacts.map(e => e.merged)).toEqual([2, 4, 4])
  expect(() => advanceCollisions(fall(), 600, {...options, passiveMerge: {identity: () => 77}})).toThrow(RangeError)
})

test('passiveMerge identity keeps a stepper and sync consistent', () => {
  const options: CollisionStepperOptions = {gravity: 0, passiveIds: [2, 3, 4], passiveContact: 'merge', passiveMerge: {identity: 'heavier'}}
  const s = createCollisionStepper(fall(), options)
  s.advance(600)
  expect(s.bodies().map(b => b.id)).toEqual([3])
  expect(s.get(3)!.mass).toBe(ME + 1e20 + 1e20 + 2 * ME)
  expect(s.flags(3)).toEqual({passive: false, fixed: false})
  expect(s.get(1)).toBeUndefined()
})

// ---- 5. Largest remnant of a disruption ----------------------------------------------------------------------------

test('disruption.remnant reports the largest remnant, and a passive-fragment stepper keeps it solid', () => {
  const pair: OrbitalBody[] = [{id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: ME, radius: RE}, {id: 2, x: 1.3e7, y: 1e6, vx: -2e4, vy: 0, mass: .1 * ME, radius: 3.4e6}]
  const base: CollisionOptions = {gravity: G, splitSpeed: 1e3, maxFragments: 24, disruption: {density: 1000}}
  const plain = advanceCollisions(pair, 600, base).impacts.find(e => e.kind === 'shatter')!
  expect(plain.remnant).toBeUndefined()
  const marked = advanceCollisions(pair, 600, {...base, disruption: {density: 1000, remnant: true}}).impacts.find(e => e.kind === 'shatter')!
  expect(marked.fragments.map(f => [f.id, f.mass])).toEqual(plain.fragments.map(f => [f.id, f.mass]))
  expect(marked.remnant).toBe(marked.fragments[0].id)
  expect(marked.fragments[0].mass).toBeCloseTo(marked.disruption!.largestFraction * 1.1 * ME, -12)
  const s = createCollisionStepper(pair, {...base, disruption: {density: 1000, remnant: true}, fragments: 'passive'})
  const impacts = s.advance(600), hit = impacts.find(e => e.kind === 'shatter')!
  expect(s.flags(hit.remnant!)).toEqual({passive: false, fixed: false})
  for (const f of hit.fragments.slice(1)) expect(s.flags(f.id)?.passive ?? true).toBe(true)
})

test('disruption.escapeSpeed overrides the merge test', () => {
  const pair: OrbitalBody[] = [{id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: ME, radius: RE}, {id: 2, x: 1.2e7, y: 0, vx: -5e3, vy: 0, mass: .1 * ME, radius: 3.4e6}]
  const kind = (o: CollisionOptions) => advanceCollisions(pair, 600, {gravity: G, splitSpeed: 1e3, ...o}).impacts[0]
  const natural = kind({disruption: true})
  expect(natural.disruption!.regime).toBe('merge')
  const authored = kind({disruption: {escapeSpeed: 100}})
  expect(authored.disruption!.escapeSpeed).toBe(100)
  expect(authored.disruption!.regime).not.toBe('merge')
  expect(() => kind({disruption: {escapeSpeed: -1}})).toThrow(RangeError)
})

// ---- 6. Reveal time and cooling of fragments -----------------------------------------------------------------------

function shatterHit(): {hit: OrbitalImpact, a: OrbitalBody, b: OrbitalBody} {
  const a: OrbitalBody = {id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: 1e22, radius: 1e6}, b: OrbitalBody = {id: 2, x: 2.5e6, y: 0, vx: -3e3, vy: 0, mass: 1e22, radius: 1e6}
  const hit = advanceCollisions([a, b], 600, {gravity: 0, splitSpeed: 100, maxFragments: 12}).impacts[0]
  expect(hit.kind).toBe('shatter')
  return {hit, a, b}
}

test('fragment() reports the reveal time: the opacity rises right after it, never before', () => {
  const {hit, a, b} = shatterHit()
  const debris = createImpactDebris<OrbitalBody>()
  debris.add(hit, a, b, 1, 0)
  for (const f of hit.fragments) {
    const at = debris.fragment(f.id)!.revealAt
    expect(at).toBeGreaterThan(0)
    debris.sync(at * (1 - 1e-9)); expect(debris.fragment(f.id)!.opacity).toBe(0)
    debris.sync(at * (1 + 1e-6) + 1e-9); expect(debris.fragment(f.id)!.opacity).toBeGreaterThan(0)
    expect(debris.fragment(f.id)!.revealAt).toBe(at)
    debris.sync(0)
  }
  // The same records without cooling keep the 0.29 heat.
  debris.sync(100)
  const h = debris.fragment(hit.fragments[0].id)!
  expect(h.surfaceK).toBeUndefined()
  expect(h.heat).toBeGreaterThan(0)
  expect(FRACTURE_FRONT).toBe(3.9)
})

test('cooling: heat follows the radiative curve from the reveal and the record expires at the Draper point', () => {
  const {hit, a, b} = shatterHit()
  const cooling = {model: radiativeCooling, metresPerUnit: 1, temperatureK: 2000, meltFraction: 1}
  const debris = createImpactDebris<OrbitalBody>({cooling})
  debris.add(hit, a, b, .8, 0)
  const f = hit.fragments[0], at = debris.fragment(f.id)!.revealAt
  const curve = radiativeCooling({temperatureK: 2000, radiusM: 2 ** (Math.round(4 * Math.log2(f.radius)) / 4), meltFraction: 1, surface: 'crust'})
  debris.sync(at)
  expect(debris.fragment(f.id)!.heat).toBeCloseTo(.8, 9)
  debris.sync(at + 3600)
  const hour = debris.fragment(f.id)!
  expect(hour.surfaceK).toBe(curve.at(3600).surfaceK)
  expect(hour.heat).toBeGreaterThan(0)
  expect(hour.heat).toBeLessThan(.8)
  const end = curve.secondsTo(DRAPER_POINT_K)
  debris.sync(at + end * .999)
  expect(debris.fragment(f.id)).toBeDefined()
  expect(debris.fragment(f.id)!.heat).toBeLessThan(.01)
  debris.sync(at + end * 1.001)
  expect(debris.fragment(f.id)).toBeUndefined()
  // A custom curve replaces the default; a missing scale is refused.
  const custom = createImpactDebris<OrbitalBody>({cooling: {curve: () => ({at: t => ({surfaceK: 1500 - t}), secondsTo: k => 1500 - k})}})
  custom.add(hit, a, b, 1, 0)
  custom.sync(at + 100)
  expect(custom.fragment(f.id)!.surfaceK).toBe(1400)
  expect(() => createImpactDebris({cooling: {}})).toThrow(RangeError)
  // Since 0.31 the model defaults to radiativeCooling (docs/sim-0310.md §5): metresPerUnit alone is enough.
  expect(() => createImpactDebris({cooling: {metresPerUnit: 1}})).not.toThrow()
})

// ---- 7. Coastal wave estimate --------------------------------------------------------------------------------------

function strip(): {stats: CellBathymetry, elevation: Float32Array, amplitude: Float32Array} {
  // One row of 8 cells, 1° wide: ocean at 4000 m, then a cell holding shelf, then land.
  const W = 8, H = 1, f = (v: number[]) => Float32Array.from(v)
  const nan = NaN
  const stats: CellBathymetry = {width: W, height: H, bounds: [0, -.5, 8, .5], radiusM: 6371008.8, seaLevelM: 0, shelfBreakM: 200,
    knownFraction: f([1, 1, 1, 1, 1, 1, 1, 1]), wetFraction: f([1, 1, 1, 1, 1, .5, 0, 0]), shelfFraction: f([0, 0, 0, 0, 0, .3, 0, 0]),
    meanDepthM: f([4000, 4000, 4000, 4000, 4000, 1200, nan, nan]), shelfDepthM: f([nan, nan, nan, nan, nan, 80, nan, nan]),
    shallowestDepthM: f([4000, 4000, 4000, 4000, 4000, 5, nan, nan]), shelfCoastDistanceM: f([nan, nan, nan, nan, nan, 3e4, nan, nan]),
    shelfWidthM: f([nan, nan, nan, nan, nan, 6e4, nan, nan]), slopeToCoast: f([nan, nan, nan, nan, nan, 80 / 3e4, nan, nan])}
  const elevation = f([-4000, -4000, -4000, -4000, -4000, -600, 50, 50]), amplitude = f([2, 2, 2, 2, 2.5, 1.2, 0, 0])
  return {stats, elevation, amplitude}
}

test('coastalWave carries the deep amplitude to the shelf by Green and step transmission and keeps inputs', () => {
  const {stats, elevation, amplitude} = strip(), copy = [Array.from(amplitude), Array.from(elevation)]
  const c = coastalWave(amplitude, elevation, stats)
  expect(c.cells).toBe(1)
  // Deepest cell within 150 km (one ring, 111 km cells): cell 4 at 4000 m, amplitude 2.5.
  expect(c.source[5]).toBe(4)
  expect(c.greenM[5]).toBeCloseTo(2.5 * (4000 / 80) ** .25, 5)
  expect(c.stepM[5]).toBeCloseTo(2.5 * 2 / (1 + Math.sqrt(80 / 4000)), 5)
  expect(c.runupM[5]).toBeCloseTo(2.831 * 80 * Math.sqrt(3e4 / 80) * (c.greenM[5] / 80) ** 1.25, 2)
  expect(Number.isNaN(c.greenM[3])).toBe(true)
  // A running peak: divided by 1 + r, so the step estimate is the peak itself.
  const peak = coastalWave(amplitude, elevation, stats, {amplitude: 'peak'})
  expect(peak.stepM[5]).toBeCloseTo(2.5, 5)
  expect(peak.greenM[5]).toBeLessThan(c.greenM[5])
  const fixed = coastalWave(amplitude, elevation, stats, {reference: 10})
  expect(fixed.greenM[5]).toBeCloseTo(2.5 * (4000 / 10) ** .25, 5)
  expect(coastalWave(amplitude, elevation, stats, {reference: 'shallowest'}).targetDepthM[5]).toBe(5)
  expect(Array.from(amplitude)).toEqual(copy[0]); expect(Array.from(elevation)).toEqual(copy[1])
  expect(() => coastalWave(amplitude.subarray(1), elevation, stats)).toThrow(RangeError)
})
