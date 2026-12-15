import {expect, test} from 'bun:test'
import {
  aeroForces, allocateField, allocatePower, angularMomentum, boxInertia, components, connectionStiffness, cyclesToFailure,
  detectContacts, freshConnection, getMaterial, kineticEnergy, linearMomentum, massProperties, nozzleDirection, parallelAxis,
  permanentShape, physicsCapabilities, principalAxes, registerFieldModel, registerMaterial, rotateInertia, solveLoads,
  splitBody, stepRigid, stepThermal, thermalEnergy, thrusterForces, updateConnections, worldPoint, wrench, connectionDemand,
  listMaterials, type HingeJoint, type RigidBody, type RigidWorld, type Vec3, type ConnectionLoad, type ConnectionState,
} from '../../src/physics'
import {edges, machine, parts, slab, type Cell} from './physics-fixture'

// 0.24.0 lib-physics (docs/physics-0240.md). The DriftRelay groups are marked [DR n] after the order of its verify.mjs.
const dt = 1 / 90
const backends = ['ts', 'wasm'] as const
const near = (a: number, b: number, tol: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol)
const nearV = (a: readonly number[], b: readonly number[], tol: number) => a.forEach((x, i) => near(x, b[i], tol))
const rest = (over: Partial<RigidBody> = {}): RigidBody => ({massKg: 1, inertia: boxInertia(1, [0.5, 0.5, 0.5]), positionM: [0, 0, 0], orientation: [0, 0, 0, 1], velocityMps: [0, 0, 0], angularVelocityRps: [0, 0, 0], ...over})
const run = (world: RigidWorld, steps: number, options: Parameters<typeof stepRigid>[1]) => {
  let w = world
  const all = []
  for (let i = 0; i < steps; i++) {const r = stepRigid(w, options); w = {...w, bodies: r.bodies}; all.push(r)}
  return {world: w, results: all}
}

test('parallel axis theorem and principal axes', () => {
  const box = boxInertia(3, [0.5, 0.2, 0.1])
  for (const backend of backends) {
    const mp = massProperties([{massKg: 3, positionM: [2, -1, 0.5], inertia: box}, {massKg: 1, positionM: [-1, 0, 0]}], {backend})
    near(mp.massKg, 4, 0)
    nearV(mp.centreM, [1.25, -0.75, 0.375], 1e-15)
    // By hand: each part's own inertia plus m(|r|²E − r rᵀ) about the common centre.
    const a = parallelAxis(box, 3, [0.75, -0.25, 0.125]), b = parallelAxis([0, 0, 0, 0, 0, 0], 1, [-2.25, 0.75, -0.375])
    nearV(mp.inertia, a.map((x, i) => x + b[i]), 1e-12)
  }
  // A rotated tensor has the same principal moments.
  const q: [number, number, number, number] = [0.2, -0.3, 0.1, 0.927]
  const m = Math.hypot(...q), r = rotateInertia(box, q.map(x => x / m) as typeof q)
  nearV(principalAxes(r).moments, [...box.slice(0, 3)].sort((x, y) => x - y), 1e-12)
  expect(() => massProperties([{massKg: -1, positionM: [0, 0, 0]}])).toThrow(RangeError)
})

test('[DR 1] redundant supports keep the structure connected and share the load', () => {
  const square: Cell[] = [[0, 0, 0, 'core'], [1, 0, 0, 'beam'], [0, 1, 0, 'beam'], [1, 1, 0, 'beam']]
  const e = edges(square)
  expect(e.length).toBe(4)
  expect(new Set(components(4, e, (_, i) => i !== 0)).size).toBe(1)
  // One strut against two equal struts: the second path halves the stretch and the load in each.
  const k = {axialStiffnessNpm: 1e6, shearStiffnessNpm: 5e5}
  const nodes = [{massKg: 0, positionM: [0, 0, 0] as Vec3}, {massKg: 0, positionM: [0, 1, 0] as Vec3, forceN: [0, 1000, 0] as Vec3}]
  const one = solveLoads({nodes, edges: [{a: 0, b: 1, ...k}], root: 0})
  const two = solveLoads({nodes, edges: [{a: 0, b: 1, ...k}, {a: 0, b: 1, ...k}], root: 0})
  near(one.edges[0].axialN, 1000, 1e-6)
  near(two.edges[0].axialN, 500, 1e-6); near(two.edges[1].axialN, 500, 1e-6)
  near(two.displacementsM[1][1], one.displacementsM[1][1] / 2, 1e-12)
  expect(() => solveLoads({nodes, edges: [{a: 0, b: 0, ...k}]})).toThrow(RangeError)
})

test('loads: inertial loads balance, a braced cantilever splits its load by stiffness', () => {
  // A beam of three nodes accelerating with 10 m/s² by a force at the root: tension falls along the beam.
  const nodes = [0, 1, 2].map(x => ({massKg: 2, positionM: [x, 0, 0] as Vec3}))
  for (const backend of backends) {
    const r = solveLoads({nodes, edges: [{a: 0, b: 1, axialStiffnessNpm: 1e7, shearStiffnessNpm: 1e7}, {a: 1, b: 2, axialStiffnessNpm: 1e7, shearStiffnessNpm: 1e7}],
      root: 0, motion: {accelerationMps2: [-10, 0, 0], centreM: [1, 0, 0]}}, {backend})
    near(r.edges[0].axialN, 40, 1e-7); near(r.edges[1].axialN, 20, 1e-7)
    expect(r.residual).toBeLessThan(1e-9)
  }
  // Spinning: centripetal load m ω² r on the tip.
  const spin = solveLoads({nodes: [{massKg: 0, positionM: [0, 0, 0]}, {massKg: 3, positionM: [2, 0, 0]}], edges: [{a: 0, b: 1, axialStiffnessNpm: 1e8, shearStiffnessNpm: 1e8}],
    root: 0, motion: {angularVelocityRps: [0, 0, 4]}})
  near(spin.edges[0].axialN, 3 * 16 * 2, 1e-6)
})

test('[DR 2] the stabilisation field changes loads and damage, never the trajectory', () => {
  const cells: Cell[] = [[0, 0, 0, 'core'], [1, 0, 0, 'beam'], [2, 0, 0, 'jet'], [-1, 0, 0, 'beam'], [-2, 0, 0, 'plate']]
  const m = machine(cells), e = edges(cells)
  const mat = getMaterial('damping-polymer'), area = 1.4e-6, stiff = connectionStiffness(mat, area, 1)
  const outcome = (fieldOn: boolean) => {
    let world: RigidWorld = {bodies: [m.body]}
    let states: ConnectionState[] = e.map(freshConnection), energy = 50, absorbed = 0
    const trail: number[] = []
    for (let i = 0; i < 54; i++) {
      const mounted = thrusterForces([{body: 0, mountM: m.parts[2].positionM, direction: [0, 0, 1], maxForceN: 105}], [i % 9 < 5 ? 1 : 0])
      const before = world.bodies[0], r = stepRigid(world, {dtS: dt, mounted, backend: 'wasm'}), after = r.bodies[0]
      world = {bodies: r.bodies}
      trail.push(...after.positionM, ...after.velocityMps, ...after.angularVelocityRps)
      // Loads in the body frame from the step's accelerations.
      const acc = after.velocityMps.map((v, k) => (v - before.velocityMps[k]) / dt) as Vec3
      const alpha = after.angularVelocityRps.map((w, k) => (w - before.angularVelocityRps[k]) / dt) as Vec3
      const nodes = m.parts.map((p, k) => ({massKg: p.massKg, positionM: p.positionM, forceN: k === 2 ? mounted[0].forceN : undefined}))
      const loads = solveLoads({nodes, edges: e.map(x => ({...x, ...stiff})), root: 0, motion: {accelerationMps2: acc, angularAccelerationRps2: alpha, angularVelocityRps: after.angularVelocityRps}})
      const conn: ConnectionLoad[] = e.map((x, k) => ({load: loads.edges[k], areaM2: area, material: mat, axis: [1, 0, 0], ...stiff}))
      const field = allocateField(conn.map(c => ({demand: connectionDemand(c), capacity: 0.8})), energy, {enabled: fieldOn})
      energy -= field.energyJ; absorbed += field.energyJ
      states = updateConnections(states, conn, {relief: field.relief}).states
    }
    return {trail, states, absorbed}
  }
  const on = outcome(true), off = outcome(false)
  expect(on.trail).toEqual(off.trail)
  expect(on.absorbed).toBeGreaterThan(0)
  const damage = (s: ConnectionState[]) => s.reduce((sum, c) => sum + (1 - c.health), 0)
  expect(damage(on.states)).toBeLessThan(damage(off.states))
})

test('[DR 3] field energy saturates evenly across simultaneous loads; the design table', () => {
  const r = allocateField(Array.from({length: 4}, () => ({demand: 12, capacity: 5, unitCostJ: 1.05})), 2.1)
  near(r.relief.reduce((a, b) => a + b, 0), 2, 1e-12)
  near(r.energyJ, 2.1, 1e-12)
  expect(new Set(r.relief).size).toBe(1)
  // Physics-selection note §3.1: D = 1.6, C = 0.8.
  const req = [{demand: 1.6, capacity: 0.8}]
  near(1.6 - allocateField(req, 10).relief[0], 0.8, 1e-12)
  near(1.6 - allocateField(req, 0.4).relief[0], 1.2, 1e-12)
  near(1.6 - allocateField(req, 10, {enabled: false}).relief[0], 1.6, 0)
  registerFieldModel('none', reqs => ({relief: reqs.map(() => 0), requested: reqs.map(() => 0), energyJ: 0}))
  expect(allocateField(req, 10, {model: 'none'}).relief[0]).toBe(0)
})

test('[DR 4] splitting conserves mass, linear and angular momentum; the lost piece stays rigid', () => {
  const cells: Cell[] = [[0, 0, 0, 'core'], [1, 0, 0, 'beam'], [2, 0, 0, 'jet'], [3, 0, 0, 'cell']]
  const m = machine(cells), body: RigidBody = {...m.body, velocityMps: [2, -4, 8], angularVelocityRps: [0.5, 1.8, -0.9], orientation: [0.1, 0.3, -0.2, 0.927]}
  const q = Math.hypot(...body.orientation); body.orientation = body.orientation.map(x => x / q) as RigidBody['orientation']
  const e = edges(cells), label = components(cells.length, e, x => !(x.a === 0 && x.b === 1))
  const pieces = splitBody(body, m.parts, label)
  expect(pieces.length).toBe(2)
  expect(pieces[1].parts).toEqual([1, 2, 3])
  near(pieces.reduce((s, p) => s + p.body.massKg, 0), body.massKg, 1e-12)
  nearV(linearMomentum(pieces.map(p => p.body)), linearMomentum([body]), 1e-12)
  nearV(angularMomentum(pieces.map(p => p.body), [1, 2, 3]), angularMomentum([body], [1, 2, 3]), 1e-11)
  // Every part stays where it was.
  for (const piece of pieces) for (const i of piece.parts) {
    const local = m.parts[i].positionM.map((x, k) => x - piece.shiftM[k]) as Vec3
    nearV(worldPoint(piece.body, local), worldPoint(body, m.parts[i].positionM), 1e-12)
  }
})

test('[DR 5, 10] off-centre thrust turns the body, left and right thrust turn it oppositely, symmetric thrust cancels', () => {
  const one = machine([[0, 0, 0, 'core'], [1, 0, 0, 'beam'], [2, 0, 0, 'jet']])
  const two = machine([[0, 0, 0, 'core'], [1, 0, 0, 'beam'], [2, 0, 0, 'jet'], [-1, 0, 0, 'beam'], [-2, 0, 0, 'jet']])
  for (const backend of backends) {
    const jet = (m: typeof one, i: number) => ({body: 0, mountM: m.parts[i].positionM, forceN: [0, 0, 105] as Vec3})
    const a = stepRigid({bodies: [one.body]}, {dtS: dt, mounted: [jet(one, 2)], backend}).bodies[0]
    expect(Math.abs(a.angularVelocityRps[1])).toBeGreaterThan(0.001)
    const b = stepRigid({bodies: [two.body]}, {dtS: dt, mounted: [jet(two, 2), jet(two, 4)], backend}).bodies[0]
    expect(Math.abs(b.angularVelocityRps[1])).toBeLessThan(1e-12)
    const left = run({bodies: [two.body]}, 20, {dtS: dt, mounted: [jet(two, 2)], backend}).world.bodies[0]
    const right = run({bodies: [two.body]}, 20, {dtS: dt, mounted: [jet(two, 4)], backend}).world.bodies[0]
    expect(left.angularVelocityRps[1] * right.angularVelocityRps[1]).toBeLessThan(-0.01)
    // No input, no motion.
    const idle = run({bodies: [two.body]}, 10, {dtS: dt, backend}).world.bodies[0]
    expect(idle.velocityMps).toEqual([0, 0, 0])
    expect(idle.angularVelocityRps).toEqual([0, 0, 0])
  }
  const w = wrench([{pointM: [1, 0, 0], forceN: [0, 0, 2]}, {pointM: [-1, 0, 0], forceN: [0, 0, 2]}])
  expect(w.forceN).toEqual([0, 0, 4]); expect(w.torqueNm).toEqual([0, 0, 0])
})

test('[DR 6] hinged fins stay within limits; contacts with a wall push back and report impulses', () => {
  for (const backend of backends) {
    const fin: HingeJoint = {bodyA: 0, bodyB: 1, anchorA: [0.5, 0, 0], anchorB: [-0.3, 0, 0], axisA: [0, 0, 1], lowerRad: -0.4, upperRad: 0.4,
      motor: {targetRad: 1.2, stiffnessNmPerRad: 95, dampingNmsPerRad: 17, maxTorqueNm: 60}}
    const world: RigidWorld = {bodies: [rest({massKg: 4}), rest({massKg: 0.65, inertia: boxInertia(0.65, [0.3, 0.05, 0.3]), positionM: [0.8, 0, 0]})], joints: [fin]}
    const {results, world: end} = run(world, 180, {dtS: dt, backend})
    const angle = results.at(-1)!.joints[0].angleRad
    expect(angle).toBeGreaterThan(0.3); expect(angle).toBeLessThan(0.45)
    // The anchors stay together.
    nearV(worldPoint(end.bodies[0], [0.5, 0, 0]), worldPoint(end.bodies[1], [-0.3, 0, 0]), 2e-3)
    // A block flying into a fixed wall bounces back.
    const wall: RigidWorld = {bodies: [rest({velocityMps: [6, 0, 0]})], shapes: [{body: 0, type: 'box', halfExtentsM: [0.5, 0.5, 0.5], restitution: 0.5},
      {body: -1, type: 'box', positionM: [3, 0, 0], halfExtentsM: [1, 3, 3], restitution: 0.5}]}
    const hit = run(wall, 60, {dtS: dt, backend})
    const impulses = hit.results.flatMap(r => r.contacts).map(c => c.normalImpulseNs)
    expect(impulses.some(j => j > 1)).toBe(true)
    expect(hit.world.bodies[0].velocityMps[0]).toBeLessThan(-1)
  }
})

test('[DR 7, 14] limited braking force; capabilities follow the circuits, never the mass', () => {
  // A capped brake can only take F dt / m off the speed in one step.
  const b = rest({massKg: 10, velocityMps: [10, 0, 0]})
  const after = stepRigid({bodies: [b]}, {dtS: dt, forces: [{body: 0, forceN: [-200, 0, 0]}]}).bodies[0]
  near(after.velocityMps[0], 10 - 200 * dt / 10, 1e-12)
  // Legs (load at node 2) fed through node 1 from a cell (node 0); breaking link 1–2 cuts them off.
  const circuits = [{a: 0, b: 1}, {a: 1, b: 2}]
  const problem = {nodeCount: 3, circuits, sources: [{node: 0, storedJ: 50, capacityJ: 100, maxPowerW: 500}], loads: [{node: 2, demandW: 60}], dtS: dt}
  near(allocatePower(problem).suppliedW[0], 60, 1e-12)
  expect(allocatePower({...problem, circuits: [circuits[0]]}).suppliedW[0]).toBe(0)
  // Switching a cell off changes what it supplies, not the mass of the machine.
  const cells: Cell[] = [[0, 0, 0, 'core'], [1, 0, 0, 'cell']]
  const before = massProperties(parts(cells))
  expect(allocatePower({...problem, sources: [{...problem.sources[0], enabled: false}]}).suppliedW[0]).toBe(0)
  expect(massProperties(parts(cells))).toEqual(before)
})

test('[DR 8] fixed steps replay bit for bit', () => {
  const m = machine(slab(12))
  const world: RigidWorld = {bodies: [{...m.body, angularVelocityRps: [0.2, 1, 0.1]}, rest({positionM: [0, -4, 0]})], shapes: [...m.shapes, {body: 1, type: 'sphere', radiusM: 0.8}, {body: -1, type: 'plane', positionM: [0, -6, 0]}], gravityMps2: [0, -9.81, 0]}
  for (const backend of backends) {
    const a = run(world, 90, {dtS: dt, backend}).world, b = run(world, 90, {dtS: dt, backend}).world
    expect(a.bodies).toEqual(b.bodies)
  }
})

test('[DR 9] the largest build: 44 parts, mass properties and a sustained run', () => {
  const cells = slab(44), m = machine(cells)
  expect(cells.length).toBe(44)
  near(m.body.massKg, 4 + 43 * 1.5, 1e-12)
  const jets = [3, 9, 15, 21].map(i => ({body: 0, mountM: m.parts[i].positionM, direction: [0, 0, 1] as Vec3, maxForceN: 105}))
  let world: RigidWorld = {bodies: [m.body]}
  for (let i = 0; i < 270; i++) world = {bodies: stepRigid(world, {dtS: dt, mounted: thrusterForces(jets, jets.map((_, k) => (i + k) % 4 ? 1 : 0)), backend: 'wasm'}).bodies}
  expect([...world.bodies[0].positionM, ...world.bodies[0].orientation].every(Number.isFinite)).toBe(true)
})

test('[DR 11] a motorised joint carries its downstream parts; nested branches; detaching one actuator', () => {
  for (const backend of backends) {
    const shoulder: HingeJoint = {bodyA: 0, bodyB: 1, anchorA: [0.5, 0, 0], anchorB: [-0.5, 0, 0], axisA: [1, 0, 0], lowerRad: -Math.PI / 2, upperRad: Math.PI / 2,
      motor: {targetRad: -78 * Math.PI / 180, stiffnessNmPerRad: 126, dampingNmsPerRad: 19, maxTorqueNm: 200}}
    const elbow: HingeJoint = {bodyA: 1, bodyB: 2, anchorA: [0, -0.5, 0], anchorB: [0, 0.5, 0], axisA: [1, 0, 0], lowerRad: -0.1, upperRad: 0.1}
    const other: HingeJoint = {bodyA: 0, bodyB: 3, anchorA: [-0.5, 0, 0], anchorB: [0.5, 0, 0], axisA: [1, 0, 0], lowerRad: -Math.PI / 2, upperRad: Math.PI / 2}
    const bodies = [rest({massKg: 0}), rest({massKg: 1.5, positionM: [1, 0, 0]}), rest({massKg: 1.15, positionM: [1, -1, 0]}), rest({massKg: 1.5, positionM: [-1, 0, 0]})]
    const world: RigidWorld = {bodies, joints: [shoulder, elbow, other]}
    const start = bodies[2].positionM
    const {world: end, results} = run(world, 90, {dtS: dt, backend})
    expect(Math.hypot(...end.bodies[2].positionM.map((x, k) => x - start[k]))).toBeGreaterThan(0.65)
    near(results.at(-1)!.joints[2].angleRad, 0, 1e-6)
    // Detach the shoulder: the forearm stops following, the other arm's joint still holds.
    const loose = run({...end, joints: [elbow, other]}, 120, {dtS: dt, backend}).world
    nearV(worldPoint(loose.bodies[0], [-0.5, 0, 0]), worldPoint(loose.bodies[3], [0.5, 0, 0]), 1e-3)
  }
})

test('[DR 12] nozzle directions: two jets on one key push sideways without drift along z', () => {
  nearV(nozzleDirection(Math.PI / 2, 0), [-1, 0, 0], 1e-15)
  nearV(nozzleDirection(0, Math.PI / 2), [0, 1, 0], 1e-15)
  const m = machine([[0, 0, 0, 'core'], [1, 0, 0, 'jet'], [-1, 0, 0, 'jet']])
  const dir = nozzleDirection(-Math.PI / 2, 0)
  const jets = [1, 2].map(i => ({body: 0, mountM: m.parts[i].positionM, direction: dir, maxForceN: 105}))
  const b = stepRigid({bodies: [m.body]}, {dtS: dt, mounted: thrusterForces(jets, [0.4, 0.5])}).bodies[0]
  expect(b.velocityMps[0]).toBeGreaterThan(0)
  near(b.velocityMps[2], 0, 1e-15)
})

test('[DR 13] turning does not redirect the drift; an impulse at a point', () => {
  for (const backend of backends) {
    const b = rest({velocityMps: [8, 0, 0], inertia: boxInertia(1, [0.5, 0.5, 0.5])})
    const end = run({bodies: [b]}, 30, {dtS: dt, forces: [{body: 0, torqueNm: [0, -2, 0]}], backend}).world.bodies[0]
    expect(end.angularVelocityRps[1]).toBeLessThan(-0.25)
    near(end.velocityMps[0], 8, 1e-12)
    near(end.positionM[0], 8 * 30 * dt, 1e-9)
  }
})

test('[DR 15] a long contact-rich run stays finite, energy is bounded and stored power stays in range', () => {
  const m = machine([[0, 0, 0, 'core'], [1, 0, 0, 'plate'], [-1, 0, 0, 'plate'], [0, 1, 0, 'helm']], [0, 0, 0], 0)
  const n = machine([[0, 0, 0, 'core'], [0, -1, 0, 'leg']], [3, 0, 0], 1)
  const arena = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map(d => ({body: -1, type: 'box' as const, positionM: d.map(x => x * 9) as Vec3, halfExtentsM: [d[0] ? 1 : 10, d[1] ? 1 : 10, d[2] ? 1 : 10] as Vec3, restitution: 0.5}))
  let world: RigidWorld = {bodies: [{...m.body, velocityMps: [5, 1, -2], angularVelocityRps: [0.3, 1, 0]}, {...n.body, velocityMps: [-4, 2, 3]}], shapes: [...m.shapes, ...n.shapes, ...arena]}
  const e0 = world.bodies.reduce((s, b) => s + kineticEnergy(b), 0)
  let stored = 100, contacts = 0
  for (let i = 0; i < 8100; i++) {
    const r = stepRigid(world, {dtS: dt, backend: 'wasm'})
    world = {...world, bodies: r.bodies}
    contacts += r.contacts.length
    const p = allocatePower({nodeCount: 1, circuits: [], sources: [{node: 0, storedJ: stored, capacityJ: 124, maxPowerW: 400, rechargeW: 15.5}], loads: [{node: 0, demandW: i % 7 ? 2 : 200}], dtS: dt})
    stored = p.storedJ[0]
    expect(stored).toBeGreaterThanOrEqual(-1e-9); expect(stored).toBeLessThanOrEqual(124 + 1e-9)
  }
  expect(contacts).toBeGreaterThan(0)
  expect(world.bodies.every(b => [...b.positionM, ...b.velocityMps, ...b.orientation].every(Number.isFinite))).toBe(true)
  expect(world.bodies.every(b => Math.max(...b.positionM.map(Math.abs)) < 9)).toBe(true)
  expect(world.bodies.reduce((s, b) => s + kineticEnergy(b), 0)).toBeLessThanOrEqual(e0 * 1.001)
}, 60000)

test('energy is bounded and momentum exact without external forces', () => {
  for (const backend of backends) {
    const b = rest({massKg: 2, inertia: boxInertia(2, [0.5, 0.2, 0.1]), velocityMps: [1, 2, 3], angularVelocityRps: [0.3, 5, 0.1]})
    const e0 = kineticEnergy(b)
    let world: RigidWorld = {bodies: [b]}, peak = 0
    for (let i = 0; i < 20; i++) {
      world = {bodies: stepRigid(world, {dtS: dt, steps: 50, backend}).bodies}
      peak = Math.max(peak, kineticEnergy(world.bodies[0]))
    }
    expect(peak).toBeLessThanOrEqual(e0 * (1 + 1e-12))
    expect(kineticEnergy(world.bodies[0])).toBeGreaterThan(0.9 * e0)
    expect(world.bodies[0].velocityMps).toEqual([1, 2, 3])
    // Spin about a principal axis keeps its energy and angular momentum.
    const s = rest({inertia: [1, 2, 3, 0, 0, 0], angularVelocityRps: [0, 0, 4]}), after = stepRigid({bodies: [s]}, {dtS: dt, steps: 900, backend}).bodies[0]
    near(kineticEnergy(after), kineticEnergy(s), 1e-12)
  }
  // Two spheres collide without gravity: total momentum is unchanged.
  for (const backend of backends) {
    const world: RigidWorld = {bodies: [rest({massKg: 2, velocityMps: [3, 0.2, 0]}), rest({massKg: 5, positionM: [2, 0.3, 0], velocityMps: [-1, 0, 0]})],
      shapes: [{body: 0, type: 'sphere', radiusM: 0.5, restitution: 0.8, friction: 0.4}, {body: 1, type: 'sphere', radiusM: 0.5, restitution: 0.8, friction: 0.4}]}
    const p0 = linearMomentum(world.bodies), l0 = angularMomentum(world.bodies)
    const {world: end, results} = run(world, 90, {dtS: dt, backend})
    expect(results.some(r => r.contacts.length > 0)).toBe(true)
    nearV(linearMomentum(end.bodies), p0, 1e-12)
    nearV(angularMomentum(end.bodies), l0, 1e-9)
  }
})

test('contacts: box on a plane, sphere in a box, filters and the capability list', () => {
  const box = rest({positionM: [0, 0.4, 0]})
  const world: RigidWorld = {bodies: [box], shapes: [{body: 0, type: 'box', halfExtentsM: [0.5, 0.5, 0.5]}, {body: -1, type: 'plane'}]}
  for (const backend of backends) {
    const c = detectContacts(world, {backend})
    expect(c.length).toBe(4)
    c.forEach(x => {nearV(x.normal, [0, -1, 0], 0); near(x.depthM, 0.1, 1e-12)})
    expect(detectContacts({...world, shapes: [{...world.shapes![0], group: 2}, {...world.shapes![1], mask: 1}]}, {backend}).length).toBe(0)
    const ball = detectContacts({bodies: [rest({positionM: [0.6, 0, 0]})], shapes: [{body: 0, type: 'sphere', radiusM: 0.25}, {body: -1, type: 'box', halfExtentsM: [0.5, 0.5, 0.5]}]}, {backend})
    expect(ball.length).toBe(1); near(ball[0].depthM, 0.15, 1e-12); nearV(ball[0].normal, [-1, 0, 0], 1e-15)
  }
  // A box resting on a box comes to rest.
  const stack: RigidWorld = {bodies: [rest({positionM: [0, 1.2, 0]})], shapes: [{body: 0, type: 'box', halfExtentsM: [0.5, 0.5, 0.5]}, {body: -1, type: 'box', halfExtentsM: [2, 0.5, 2]}], gravityMps2: [0, -9.81, 0]}
  const settled = run(stack, 180, {dtS: dt, backend: 'wasm'}).world.bodies[0]
  near(settled.positionM[1], 1, 0.01)
  expect(Math.hypot(...settled.velocityMps)).toBeLessThan(0.05)
  expect(physicsCapabilities.collision.continuous).toBe(false)
  expect(physicsCapabilities.collision.shapes).toEqual(['sphere', 'box', 'plane (static)'])
})

test('damage: yield leaves a permanent shape, the ultimate stress breaks, cycles fatigue', () => {
  const mat = getMaterial('lattice-alloy'), area = 1e-5, stiff = connectionStiffness(mat, area, 1)
  const nodes = [{massKg: 0, positionM: [0, 0, 0] as Vec3}, {massKg: 0, positionM: [1, 0, 0] as Vec3}]
  const pull = (forceN: number, offset: Vec3 = [0, 0, 0]) => solveLoads({nodes: [nodes[0], {...nodes[1], forceN: [forceN, 0, 0]}], edges: [{a: 0, b: 1, ...stiff, permanentOffsetM: offset}], root: 0})
  const load = (forceN: number, state = freshConnection()): ConnectionLoad => ({load: pull(forceN, state.plasticOffsetM).edges[0], areaM2: area, material: mat, axis: [1, 0, 0], ...stiff})
  // 1.1 × yield: yields, keeps a permanent stretch and loses health.
  const over = updateConnections([freshConnection()], [load(1.1 * mat.yieldStrengthPa * area)])
  expect(over.events.map(e => e.kind)).toEqual(['yield'])
  const set = over.states[0].plasticOffsetM[0]
  expect(set).toBeGreaterThan(0)
  near(set, (1.1 * mat.yieldStrengthPa * area / stiff.axialStiffnessNpm) * (1 - 1 / 1.1) * mat.plasticity, 1e-15)
  expect(over.states[0].health).toBeLessThan(1)
  // Unloaded, the structure keeps that stretch: the permanent shape.
  const shape = permanentShape(nodes, [{a: 0, b: 1, ...stiff, permanentOffsetM: over.states[0].plasticOffsetM}], {root: 0})
  near(shape[1][0] - 1, set, 1e-15)
  // At the ultimate stress it breaks.
  expect(updateConnections([freshConnection()], [load(mat.ultimateStrengthPa * area)]).events.at(-1)!.kind).toBe('break')
  // Fully reversed cycles at amplitude Sa fail after about N(Sa) cycles.
  const amplitude = 0.75 * mat.yieldStrengthPa, n = cyclesToFailure(mat, amplitude)
  let states: ConnectionState[] = [freshConnection()], cycles = 0
  while (!states[0].broken && cycles < 2 * n) {
    for (const s of [1, -1]) states = updateConnections(states, [load(s * amplitude * area)]).states
    cycles++
  }
  expect(states[0].broken).toBe(true)
  expect(Math.abs(cycles - n) / n).toBeLessThan(0.02)
  // Heat softens: the same load is a larger demand when hot.
  expect(connectionDemand({...load(0.5 * mat.yieldStrengthPa * area), temperatureK: 900})).toBeGreaterThan(connectionDemand(load(0.5 * mat.yieldStrengthPa * area)))
})

test('materials: registry, validation, authored layer', () => {
  expect(listMaterials().every(m => m.layer === 'authored')).toBe(true)
  const mine = registerMaterial({...getMaterial('lattice-alloy'), id: 'test-steel', layer: 'authored', yieldStrengthPa: 250e6, ultimateStrengthPa: 400e6})
  expect(getMaterial('test-steel')).toBe(mine)
  expect(() => registerMaterial({...mine, id: 'bad', ultimateStrengthPa: 1})).toThrow(RangeError)
  expect(() => getMaterial('nope')).toThrow(RangeError)
})

test('heat: conduction conserves energy, losses match the environment, fixed nodes hold', () => {
  for (const backend of backends) {
    const nodes = [{heatCapacityJpK: 100, temperatureK: 400}, {heatCapacityJpK: 300, temperatureK: 300}, {heatCapacityJpK: 50, temperatureK: 350}]
    const links = [{a: 0, b: 1, conductanceWpK: 2}, {a: 1, b: 2, conductanceWpK: 1}]
    const closed = stepThermal({nodes, links, environmentK: 300, dtS: 0.5, steps: 400}, {backend})
    near(thermalEnergy(nodes, closed.temperaturesK), thermalEnergy(nodes, nodes.map(n => n.temperatureK)), 1e-8)
    const equilibrium = (100 * 400 + 300 * 300 + 50 * 350) / 450
    closed.temperaturesK.forEach(t => near(t, equilibrium, 0.5))
    const open = stepThermal({nodes: nodes.map(n => ({...n, convectionWpK: 0.3, emissivityAreaM2: 0.2, powerW: 5})), links, environmentK: 280, dtS: 0.5, steps: 400}, {backend})
    const input = 3 * 5 * 0.5 * 400
    near(thermalEnergy(nodes, open.temperaturesK) - thermalEnergy(nodes, nodes.map(n => n.temperatureK)), input - open.heatToEnvironmentJ, 1e-6)
    const sink = stepThermal({nodes: [{heatCapacityJpK: 10, temperatureK: 500}, {heatCapacityJpK: 1, temperatureK: 300, fixed: true}], links: [{a: 0, b: 1, conductanceWpK: 1}], environmentK: 300, dtS: 1, steps: 200}, {backend})
    expect(sink.temperaturesK[1]).toBe(300)
    near(sink.temperaturesK[0], 300, 1)
  }
})

test('power: independent circuits, priorities, energy accounting', () => {
  const r = allocatePower({nodeCount: 4, circuits: [{a: 0, b: 1}, {a: 2, b: 3}], dtS: 1,
    sources: [{node: 0, storedJ: 10, capacityJ: 10, maxPowerW: 100}, {node: 2, storedJ: 100, capacityJ: 100, maxPowerW: 100}],
    loads: [{node: 1, demandW: 8, priority: 1}, {node: 1, demandW: 8}, {node: 3, demandW: 50}]})
  expect(r.suppliedW).toEqual([8, 2, 50])
  expect(r.storedJ).toEqual([0, 50])
  expect(r.network[0]).not.toBe(r.network[2])
})

test('aerodynamics (illustrative): drag opposes the airflow, a tilted plate lifts, wind counts', () => {
  const b = rest({velocityMps: [10, 0, 0]})
  const [drag] = aeroForces([b], [{body: 0, mountM: [0, 0, 0], areaM2: 1, dragCoefficient: 1}], {airDensityKgpm3: 1.2})
  nearV(drag.forceN, [-60, 0, 0], 1e-12)
  const tilt = Math.sin(0.1), [lift] = aeroForces([b], [{body: 0, mountM: [0, 0, 0], areaM2: 1, dragCoefficient: 0, normal: [-tilt, Math.cos(0.1), 0]}], {airDensityKgpm3: 1.2})
  expect(lift.forceN[1]).toBeGreaterThan(0)
  expect(aeroForces([b], [{body: 0, mountM: [0, 0, 0], areaM2: 1, dragCoefficient: 1}], {airDensityKgpm3: 1.2, windMps: [10, 0, 0]})).toEqual([])
  // Off-centre drag gives a torque.
  expect(aeroForces([b], [{body: 0, mountM: [0, 1, 0], areaM2: 1, dragCoefficient: 1}], {airDensityKgpm3: 1.2})[0].torqueNm[2]).toBeGreaterThan(0)
})
