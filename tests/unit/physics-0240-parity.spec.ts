import {expect, test} from 'bun:test'
import {BACKEND_TOLERANCE, massProperties, packWorld, runPhysics, solveLoads, stepThermal, type RigidWorld, type Vec3} from '../../src/physics'
import {edges, machine, slab, type Cell} from './physics-fixture'

// 0.24.0 lib-physics: the Rust kernel and the TypeScript fallback run one contract (src/physics/contract.ts). They are
// compared on the packed outputs with the tolerances of BACKEND_TOLERANCE, relative to the largest magnitude.
function agree(a: Float64Array, b: Float64Array, tolerance: number) {
  expect(a.length).toBe(b.length)
  let scale = 0, worst = 0
  for (let i = 0; i < a.length; i++) scale = Math.max(scale, Math.abs(a[i]))
  for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]))
  expect(worst).toBeLessThanOrEqual(tolerance * Math.max(1, scale))
  return worst
}
function scene(): RigidWorld {
  const cells: Cell[] = [[0, 0, 0, 'core'], [1, 0, 0, 'plate'], [-1, 0, 0, 'jet'], [0, 1, 0, 'helm'], [0, -1, 0, 'leg']]
  const a = machine(cells, [0, 0, 0], 0), b = machine(slab(9), [3.5, 0.5, 0], 1), c = machine([[0, 0, 0, 'fin']], [1.8, 0, 0], 2)
  const arena = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]].map(d => ({body: -1, type: 'box' as const, positionM: d.map(x => x * 8) as Vec3, halfExtentsM: [d[0] ? 1 : 9, d[1] ? 1 : 9, 9] as Vec3, restitution: 0.4}))
  return {
    bodies: [{...a.body, velocityMps: [3, -1, 0.5], angularVelocityRps: [0.4, 1.2, -0.3]}, {...b.body, velocityMps: [-2, 1, 0]}, {...c.body, positionM: [1.8, 0, 0]}],
    joints: [{bodyA: 0, bodyB: 2, anchorA: [1.4, 0, 0].map((x, k) => x - a.centre[k]) as Vec3, anchorB: [-0.4, 0, 0], axisA: [0, 1, 0], lowerRad: -0.6, upperRad: 0.6,
      motor: {targetRad: 0.9, stiffnessNmPerRad: 95, dampingNmsPerRad: 17, maxTorqueNm: 40}, maxSpeedRps: 6}],
    shapes: [...a.shapes, ...b.shapes, {body: 2, type: 'box', halfExtentsM: [0.34, 0.48, 0.34]}, {body: -1, type: 'sphere', positionM: [0, 6, 0], radiusM: 1.5}, ...arena],
    gravityMps2: [0, -3, 0],
  }
}

test('mass properties agree', () => {
  const parts = slab(300).map(([x, y, z], i) => ({massKg: 1 + (i % 7) * 0.3, positionM: [x, y, z + (i % 3) * 0.1] as Vec3, inertia: [0.1, 0.2, 0.3, 0.01, 0, 0.02] as [number, number, number, number, number, number]}))
  const ts = massProperties(parts, {backend: 'ts'}), wasm = massProperties(parts, {backend: 'wasm'})
  agree(Float64Array.from([ts.massKg, ...ts.centreM, ...ts.inertia]), Float64Array.from([wasm.massKg, ...wasm.centreM, ...wasm.inertia]), BACKEND_TOLERANCE.mass)
})

test('one step and a thousand steps agree, with joints, thrust and contacts', () => {
  const world = scene(), mounted = [{body: 0, mountM: [-1.2, 0, 0] as Vec3, forceN: [0, 0, 105] as Vec3}]
  const one = packWorld(world, {dtS: 1 / 90, mounted})
  agree(runPhysics(one, 'ts'), runPhysics(one, 'wasm'), BACKEND_TOLERANCE.stepOne)
  // Collisions are chaotic: a last-place difference (atan2 of the platform) grows without bound after a few hundred
  // steps, as between any two engines. The contact scene is compared over 120 steps (1.3 s), bodies and joints only.
  const head = world.bodies.length * 13 + 7
  const contact = packWorld(world, {dtS: 1 / 90, steps: 120, mounted})
  const ts = runPhysics(contact, 'ts'), wasm = runPhysics(contact, 'wasm')
  agree(ts.subarray(0, head), wasm.subarray(0, head), BACKEND_TOLERANCE.stepOne)
  expect(ts[head]).toBeGreaterThan(0)
  // Without contacts: a thousand steps of thrust, a motorised joint and the gyroscopic term.
  const free = packWorld({...world, shapes: []}, {dtS: 1 / 90, steps: 1000, mounted})
  agree(runPhysics(free, 'ts').subarray(0, head), runPhysics(free, 'wasm').subarray(0, head), BACKEND_TOLERANCE.stepThousand)
}, 60000)

test('structural loads and heat agree', () => {
  const cells = slab(200), e = edges(cells)
  const nodes = cells.map(([x, y, z], i) => ({massKg: 1.5, positionM: [x, y, z] as Vec3, forceN: (i % 17 === 0 ? [0, 0, 300] : [0, 0, 0]) as Vec3}))
  const problem = {nodes, edges: e.map((x, i) => ({...x, axialStiffnessNpm: 1e7 * (1 + i % 3), shearStiffnessNpm: 4e6, permanentOffsetM: (i % 11 ? [0, 0, 0] : [1e-4, 0, 0]) as Vec3})), root: 0,
    motion: {accelerationMps2: [0, 0, 2] as Vec3, angularVelocityRps: [0, 0.5, 0] as Vec3}}
  const ts = solveLoads(problem, {backend: 'ts'}), wasm = solveLoads(problem, {backend: 'wasm'})
  agree(Float64Array.from(ts.edges.flatMap(x => [x.axialN, ...x.shearN])), Float64Array.from(wasm.edges.flatMap(x => [x.axialN, ...x.shearN])), BACKEND_TOLERANCE.loads)
  const heat = {nodes: cells.map((_, i) => ({heatCapacityJpK: 500 + i, temperatureK: 280 + (i % 13) * 5, powerW: i % 5, convectionWpK: 0.1, emissivityAreaM2: 0.05})),
    links: e.map(x => ({...x, conductanceWpK: 3})), environmentK: 250, dtS: 0.5, steps: 20}
  const a = stepThermal(heat, {backend: 'ts'}), b = stepThermal(heat, {backend: 'wasm'})
  agree(Float64Array.from([...a.temperaturesK, a.heatToEnvironmentJ]), Float64Array.from([...b.temperaturesK, b.heatToEnvironmentJ]), BACKEND_TOLERANCE.thermal)
})
