import {expect, test} from 'bun:test'
import {
  angularClosure, bodyInertia, contactFrame, impactLattice, impactLoad, impactPulse, partitionBody, separateFromCores, splitQuota,
  voxelImpact, type ImpactBody, type ImpactFragment, type Vec3, type VoxelImpactOptions,
} from '../../src/physics/impact/voxelImpact'

const body = (id: number, x: number, over: Partial<ImpactBody> = {}): ImpactBody =>
  ({id, mass: 1, radius: 10, position: [x, 0, 0], velocity: [0, 0, 0], angle: 0.3, spin: 0.2, strength: 1, ...over})
const ids = [3, 4, 5, 6, 7, 8, 9, 10]
const options: VoxelImpactOptions = {splitSpeed: 75, gravity: 0, spatial: true, seed: 23}
const run = (a: ImpactBody, b: ImpactBody, over: Partial<VoxelImpactOptions> = {}) => voxelImpact(a, b, ids, {...options, ...over})
const moving = (b: ImpactBody, velocity: Vec3): ImpactBody => ({...b, velocity})
const sumOf = (parts: readonly ImpactFragment[], f: (p: ImpactFragment) => number) => parts.reduce((s, p) => s + f(p), 0)

test('brushing contact retains both bodies and tangential motion, direct impact breaks them', () => {
  const a = body(1, -10), b = body(2, 10)
  const grazing = run(a, moving(b, [-2, 200, 0]))
  expect(grazing.filter(c => c.core)).toHaveLength(2)
  expect(grazing[1].velocity[1]).toBeCloseTo(200, 10)
  const violent = run(a, moving(b, [-200, 0, 0]))
  expect(violent.some(c => c.core)).toBe(false)
  expect(violent).toEqual(run(a, moving(b, [-200, 0, 0])))
  expect(new Set(violent.map(c => c.mass)).size).toBeGreaterThan(2)
})

test('a weaker body loses more material than a stronger one at identical loading', () => {
  const b = moving(body(2, 10), [-85, 0, 0])
  const largest = (strength: number) => Math.max(...run(body(1, -10, {strength}), b).filter(c => c.parent === 1).map(c => c.mass))
  expect(largest(0.55)).toBeLessThan(largest(1.65))
})

test('a small fast projectile cannot erase the target or fabricate target fragments', () => {
  const a = body(1, -10), b = body(2, 11, {mass: 0.001, radius: 1, velocity: [-500, 0, 0]})
  const chunks = run(a, b)
  expect(chunks.filter(c => c.core).map(c => c.parent)).toEqual([1])
  expect(chunks.filter(c => !c.core).every(c => c.parent === 2)).toBe(true)
  const core = chunks.find(c => c.core)!
  for (const p of chunks) if (!p.core)
    expect(Math.hypot(p.position[0] - core.position[0], p.position[1] - core.position[1], p.position[2] - core.position[2])).toBeGreaterThanOrEqual(core.radius + p.radius)
})

const a3 = body(1, 0, {position: [0, 0, -10], velocity: [13, -7, 150]})
const b3 = body(2, 0, {position: [0, 0, 10], mass: 2, velocity: [22, 5, -100]})
const pairEnergy = (a: ImpactBody, b: ImpactBody) => {
  const mu = a.mass * b.mass / (a.mass + b.mass), dv = [0, 1, 2].map(i => b.velocity[i] - a.velocity[i])
  return 0.5 * mu * (dv[0] ** 2 + dv[1] ** 2 + dv[2] ** 2)
}
const energyAbout = (parts: readonly ImpactFragment[], mean: Vec3) =>
  sumOf(parts, p => 0.5 * p.mass * ((p.velocity[0] - mean[0]) ** 2 + (p.velocity[1] - mean[1]) ** 2 + (p.velocity[2] - mean[2]) ** 2))

test('3D fracture preserves each mass budget, volume, barycentre, momentum and the translational energy allocation', () => {
  const chunks = run(a3, b3)
  for (const source of [a3, b3]) {
    const parts = chunks.filter(c => c.parent === source.id)
    expect(sumOf(parts, c => c.mass)).toBeCloseTo(source.mass, 12)
    expect(sumOf(parts, c => c.radius ** 3)).toBeCloseTo(source.radius ** 3, 9)
  }
  for (let k = 0; k < 3; k++) {
    expect(sumOf(chunks, c => c.mass * c.position[k])).toBeCloseTo(a3.position[k] + 2 * b3.position[k], 10)
    expect(sumOf(chunks, c => c.mass * c.velocity[k])).toBeCloseTo(a3.velocity[k] + 2 * b3.velocity[k], 10)
  }
  expect(energyAbout(chunks, [19, 1, -50 / 3])).toBeCloseTo((9 ** 2 + 12 ** 2 + 250 ** 2) / 6, 8)
  expect(angularClosure(a3, b3, chunks)).toBeLessThan(1e-8)
})

test('ejectaShare is the fraction of relative kinetic energy given to fragment motion', () => {
  for (const share of [0, 0.2, 1]) {
    const chunks = run(a3, b3, {ejectaShare: share})
    expect(energyAbout(chunks, [19, 1, -50 / 3])).toBeCloseTo(share * pairEnergy(a3, b3), 6)
    for (let k = 0; k < 3; k++) expect(sumOf(chunks, c => c.mass * c.velocity[k])).toBeCloseTo(a3.velocity[k] + 2 * b3.velocity[k], 9)
  }
  const none = run(a3, b3, {ejectaShare: 0})
  for (const c of none) expect(c.velocity[0]).toBeCloseTo(19, 12)
})

for (const strength of [0.55, 1, 1.65])
  for (const ratio of [1, 0.1, 0.001])
    for (const angle of [0, 50, 89])
      test(`impact matrix: strength ${strength}, mass ratio ${ratio}, ${angle}° from normal`, () => {
        const theta = angle * Math.PI / 180
        const a = body(1, -10, {velocity: [7, -5, 2]})
        const b = body(2, 10 * Math.cbrt(ratio), {radius: 10 * Math.cbrt(ratio), mass: ratio, strength,
          velocity: [7 - 260 * Math.cos(theta), -5 + 208 * Math.sin(theta), 2 + 156 * Math.sin(theta)]})
        const solve = () => voxelImpact(a, b, ids, {splitSpeed: 75, gravity: 100, seed: 211})
        const chunks = solve()
        expect(chunks).toEqual(solve())
        expect(chunks.length).toBeLessThanOrEqual(ids.length)
        expect(new Set(chunks.map(p => p.id)).size).toBe(chunks.length)
        for (const parent of [a, b]) {
          const family = chunks.filter(c => c.parent === parent.id)
          expect(sumOf(family, c => c.mass)).toBeCloseTo(parent.mass, 11)
          expect(sumOf(family, c => c.radius ** 3)).toBeCloseTo(parent.radius ** 3, 8)
        }
        expect(angularClosure(a, b, chunks)).toBeLessThan(1e-8)
        for (let k = 0; k < 3; k++) expect(sumOf(chunks, c => c.mass * c.velocity[k])).toBeCloseTo(a.velocity[k] + ratio * b.velocity[k], 8)
      })

test('inputs are never mutated and results carry no shared references to them', () => {
  const a = body(1, -10, {scars: [0.5, 0, 0, 0, 0, 0]}), b = moving(body(2, 10), [-200, 0, 0])
  const frozen = (x: ImpactBody) => { Object.freeze(x); Object.freeze(x.position); Object.freeze(x.velocity); Object.freeze(x.scars); return x }
  const copy = structuredClone([a, b])
  frozen(a); frozen(b); Object.freeze(ids)
  const chunks = voxelImpact(a, b, ids, options)
  expect([a, b]).toEqual(copy as ImpactBody[])
  for (const c of chunks) { expect(c.position).not.toBe(a.position); expect(c.position).not.toBe(b.position) }
})

test('planar mode discards z and conserves in the plane', () => {
  const a = body(1, -10, {position: [-10, 0, 4], velocity: [0, 0, 9]}), b = body(2, 10, {position: [10, 0, -3], velocity: [-200, 20, 5]})
  const chunks = run(a, b, {spatial: false})
  for (const c of chunks) { expect(c.position[2]).toBe(0); expect(c.velocity[2]).toBe(0) }
  expect(sumOf(chunks, c => c.mass * c.velocity[0])).toBeCloseTo(-200, 9)
  expect(angularClosure({...a, position: [-10, 0, 0], velocity: [0, 0, 0]}, {...b, position: [10, 0, 0], velocity: [-200, 20, 0]}, chunks)).toBeLessThan(1e-8)
})

test('scars: a surviving core accumulates damage, rubble starts uniformly weakened, input scars stay put', () => {
  const scars = [0.5, 0, 0, 0, 0, 0]
  const a = body(1, -10, {scars, angle: 0}), b = body(2, 20, {mass: 0.001, radius: 1, velocity: [-500, 0, 0], position: [11, 0, 0]})
  const chunks = run(a, b)
  const core = chunks.find(c => c.core && c.parent === 1)!
  expect(core.scars!.some((v, i) => v > scars[i])).toBe(true)
  expect(scars).toEqual([0.5, 0, 0, 0, 0, 0])
  const rubble = chunks.filter(c => !c.core)
  expect(rubble.length).toBeGreaterThan(0)
  for (const r of rubble) expect(new Set(r.scars).size).toBe(1)
})

test('resolution refines the lattice and conserves at every setting', () => {
  const a = body(1, -10), b = moving(body(2, 10), [-200, 0, 0])
  for (const resolution of [5, 8, 11, 15]) {
    const chunks = run(a, b, {resolution})
    expect(sumOf(chunks, c => c.mass)).toBeCloseTo(2, 12)
    expect(angularClosure(a, b, chunks)).toBeLessThan(1e-8)
  }
  expect(run(a, b, {resolution: 5}).length).not.toBe(0)
})

test('invalid input is refused, never silently coerced', () => {
  const a = body(1, -10), b = body(2, 10)
  expect(() => run({...a, mass: 0}, b)).toThrow(RangeError)
  expect(() => run(a, {...b, strength: -1})).toThrow(RangeError)
  expect(() => run(a, {...b, position: [NaN, 0, 0]})).toThrow(RangeError)
  expect(() => run(a, b, {ejectaShare: 1.5})).toThrow(RangeError)
  expect(() => run(a, b, {splitSpeed: 0})).toThrow(RangeError)
  expect(() => run(a, b, {resolution: 2})).toThrow(RangeError)
  expect(() => voxelImpact(a, b, [1], options)).toThrow(RangeError)
  expect(() => voxelImpact(a, b, [3, 3], options)).toThrow(RangeError)
})

test('bodyInertia is 0.4·m·r² for a sphere and grows with elongation at fixed volume', () => {
  expect(bodyInertia({mass: 2, radius: 3})).toBeCloseTo(0.4 * 2 * 9, 12)
  expect(bodyInertia({mass: 2, radius: 3, aspect: 2})).toBeGreaterThan(bodyInertia({mass: 2, radius: 3}))
})

test('angularClosure reports a spin error and is zero when nothing changes', () => {
  const a = body(1, -10, {velocity: [0, 3, 0]}), b = body(2, 10, {velocity: [0, -1, 0], spin: -0.4})
  expect(angularClosure(a, b, [a, b])).toBeCloseTo(0, 12)
  expect(angularClosure(a, b, [{...a, spin: 5}, b])).toBeGreaterThan(0.1)
})

test('impactLattice is an equal-volume, symmetric, cached sphere quadrature', () => {
  for (const n of [11, 16, 21]) {
    const cells = impactLattice(n)
    expect(impactLattice(n)).toBe(cells)
    expect(Math.abs(cells.length * (2 / n) ** 3 / (4 * Math.PI / 3) - 1)).toBeLessThan(0.1)
    expect(cells.every(p => p[0] ** 2 + p[1] ** 2 + p[2] ** 2 <= 1)).toBe(true)
    const mean = [0, 1, 2].map(k => sumOfCells(cells, k) / cells.length)
    for (const m of mean) expect(Math.abs(m)).toBeLessThan(1e-12)
  }
  expect(() => impactLattice(2.5)).toThrow(RangeError)
})
const sumOfCells = (cells: readonly Vec3[], k: number) => cells.reduce((s, p) => s + p[k], 0)

test('contactFrame is orthonormal, with fallbacks for coincident centres and no slip', () => {
  const f = contactFrame({position: [0, 0, 0], velocity: [0, 0, 0]}, {position: [3, 4, 0], velocity: [-1, 7, 2]})
  const dots = (u: Vec3, v: Vec3) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2]
  expect(dots(f.normal, f.normal)).toBeCloseTo(1, 12)
  expect(dots(f.tangent, f.tangent)).toBeCloseTo(1, 12)
  expect(dots(f.normal, f.tangent)).toBeCloseTo(0, 12)
  expect(dots(f.binormal, f.normal)).toBeCloseTo(0, 12)
  expect(f.normalSpeed).toBeCloseTo(0.6 * -1 + 0.8 * 7, 12)
  const head = contactFrame({position: [0, 0, 0], velocity: [0, 0, 0]}, {position: [0, 0, 0], velocity: [-2, 0, 0]})
  expect(head.normal.map(v => v + 0)).toEqual([1, 0, 0])
  const flat = contactFrame({position: [0, 0, 0], velocity: [0, 0, 0]}, {position: [1, 0, 5], velocity: [0, 0, 9]}, false)
  expect(flat.delta[2]).toBe(0)
  expect(flat.speed).toBe(0)
})

test('impactPulse loads normal motion fully and tangential motion only through a vanishing coupling', () => {
  const head = impactPulse(1, 1, {speed: 10, normalSpeed: -10, slip: [0, 0, 0]})
  expect(head.pulse).toBeCloseTo(head.energy, 12)
  const tangent = impactPulse(1, 1, {speed: 10, normalSpeed: 0, slip: [0, 10, 0]})
  expect(tangent.pulse).toBe(0)
  const oblique = impactPulse(1, 1, {speed: 10, normalSpeed: -2, slip: [0, 9.8, 0]})
  expect(oblique.pulse).toBeLessThan(oblique.energy)
  expect(oblique.reducedMass).toBe(0.5)
})

test('impactLoad rises with pulse, falls with strength, and gravitational binding survives damage', () => {
  const m = {mass: 1, radius: 1, strength: 1}
  expect(impactLoad(m, 2, 10)).toBeGreaterThan(impactLoad(m, 1, 10))
  expect(impactLoad({...m, strength: 2}, 1, 10)).toBeLessThan(impactLoad(m, 1, 10))
  expect(impactLoad(m, 1, 10, 0, 1)).toBeGreaterThan(impactLoad(m, 1, 10, 0, 0))
  // With cohesion fully dominated by gravity, fatigue changes the load by under 1%.
  const big = {mass: 1e6, radius: 1, strength: 1e-9}
  expect(impactLoad(big, 1, 1, 1, 1) / impactLoad(big, 1, 1, 1, 0)).toBeLessThan(1.01)
})

test('splitQuota gives each body at least one slot and tracks the loads', () => {
  for (const budget of [2, 3, 8, 21]) for (const [l, r] of [[0, 1], [1, 0], [1, 1], [4, 0.1], [9, 9]]) {
    const q = splitQuota(budget, l, r)
    expect(q).toBeGreaterThanOrEqual(1)
    expect(q).toBeLessThanOrEqual(budget - 1)
  }
  expect(splitQuota(8, 1, 1)).toBe(4)
  expect(splitQuota(8, 4, 0.01)).toBeGreaterThan(splitQuota(8, 0.01, 4))
})

test('partitionBody shares sum to one, respect the budget and the contact-plane aspect bounds', () => {
  const cells = impactLattice(11)
  const frame = {normal: [1, 0, 0] as Vec3, tangent: [0, 1, 0] as Vec3, binormal: [0, 0, 1] as Vec3}
  expect(partitionBody(cells, 0, 8, 1, true, frame, 1)).toEqual([{share: 1, centre: [0, 0, 0], core: true, aspect: 1, angle: 0}])
  const pieces = partitionBody(cells, 3, 6, 1, true, frame, 1)
  expect(pieces.length).toBeGreaterThan(1)
  expect(pieces.length).toBeLessThanOrEqual(6)
  expect(pieces.reduce((s, p) => s + p.share, 0)).toBeCloseTo(1, 12)
  for (const p of pieces) { expect(p.aspect).toBeGreaterThanOrEqual(1); expect(p.aspect).toBeLessThanOrEqual(2) }
  expect(partitionBody(cells, 3, 1, 1, true, frame, 1)).toHaveLength(1)
})

test('separateFromCores slides a fragment just clear of the cores along its axis', () => {
  const core = {position: [0, 0, 0] as Vec3, radius: 5}
  expect(separateFromCores([20, 0, 0], 1, [1, 0, 0], [core])).toBe(0)
  const travel = separateFromCores([3, 0, 0], 1, [1, 0, 0], [core])
  expect(travel).toBeCloseTo(6 * 1.01 - 3, 10)
  expect(separateFromCores([3, 0, 0], 1, [1, 0, 0], [])).toBe(0)
})
