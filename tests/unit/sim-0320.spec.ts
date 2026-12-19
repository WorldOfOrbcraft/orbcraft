import {expect, test} from 'bun:test'
import {mulberry32} from '../fixtures/random'
import {createCollisionStepper, type CollisionCycle, type CollisionStepperOptions, type OrbitalBody} from '../../src/simulation/collisions'
import {plumeLight, shockPlume, SILICATE_PLUME} from '../../src/physics/shockPlume'
import * as physics from '../../src/physics'

// 0.32 simulation line: Doomsday library needs of the 0.31 round (docs/releases.md, 0.32.0).
const G = 6.674e-11, ME = 5.972e24, RE = 6.371e6

const same = (a: readonly OrbitalBody[], b: readonly OrbitalBody[]) => {
  expect(a.length).toBe(b.length)
  for (let i = 0; i < a.length; i++) for (const key of ['id', 'x', 'y', 'z', 'vx', 'vy', 'vz', 'mass', 'radius'] as const)
    if (!Object.is(a[i][key], b[i][key])) throw new Error(`body ${i} (${a[i].id}) ${key}: ${a[i][key]} != ${b[i][key]}`)
}
const gap = (a: OrbitalBody, b: OrbitalBody) => Math.hypot(b.x - a.x, b.y - a.y, (b.z ?? 0) - (a.z ?? 0))

/** Earth, a Moon-mass body on a slow approach and `count` passive pieces around Earth. */
function approach(count: number, seed: number): {bodies: OrbitalBody[], passive: number[]} {
  const rand = mulberry32(seed), a = 2.2e7, v = Math.sqrt(G * ME / a)
  const bodies: OrbitalBody[] = [{id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: ME, radius: RE},
    {id: 2, x: 1.2e8, y: 1.5e7, z: 0, vx: -2.5e3, vy: 0, vz: 0, mass: 7.35e22, radius: 1.737e6}]
  for (let k = 0; k < count; k++) {
    const m = 1e18 * (1 + rand()), r = Math.cbrt(3 * m / (4 * Math.PI * 3000))
    bodies.push({id: 10 + k, x: a + 3e6 * (rand() - .5), y: 3e6 * (rand() - .5), z: 1e6 * (rand() - .5), vx: 100 * (rand() - .5), vy: v + 100 * (rand() - .5), vz: 50 * (rand() - .5), mass: m, radius: r})
  }
  return {bodies, passive: bodies.slice(2).map(b => b.id)}
}

// ---- 1. run stops on approach --------------------------------------------------------------------------------------------

test('watch: run stops after the first substep that ends inside the limit, bit for bit with the host loop', () => {
  const {bodies, passive} = approach(30, 1)
  const options: CollisionStepperOptions = {gravity: G, passiveIds: passive, passiveGravity: {every: 3}}
  const limit = 6e7
  const a = createCollisionStepper(bodies, options), b = createCollisionStepper(bodies, options)
  const ran = a.run(86400, {dt: 60, watch: {pairs: [[1, 2]], distance: limit}})
  expect(ran.stopped).toBe('watch')
  expect(ran.watched).toMatchObject({a: 1, b: 2, limit})
  expect(ran.elapsed).toBeLessThan(86400)
  // The documented loop over the same stepper API: the previous substep ended outside, this one inside.
  let t = 0, steps = 0, before = Infinity
  for (;;) {
    const remaining = 86400 - t
    const h = Math.min(60, remaining)
    before = gap(b.get(1)!, b.get(2)!)
    b.advance(h); steps++; t = h === remaining ? 86400 : t + h
    if (gap(b.get(1)!, b.get(2)!) <= limit) break
  }
  expect(before).toBeGreaterThan(limit)
  expect(ran.steps).toBe(steps)
  expect(ran.elapsed).toBe(t)
  same(a.bodies(), b.bodies())
  expect(ran.watched!.distance).toBe(gap(a.get(1)!, a.get(2)!))
  // Inside the limit every run is one substep, and a run without the watch continues the same simulation.
  const next = a.run(3600, {dt: 60, watch: {pairs: [[2, 1]], distance: limit}})
  expect(next).toMatchObject({steps: 1, elapsed: 60, stopped: 'watch'})
  b.run(60, {dt: 60})
  same(a.bodies(), b.bodies())
})

test('watch: a limit function is called per pair and again only when a mass or radius changes', () => {
  const {bodies, passive} = approach(10, 2)
  const s = createCollisionStepper(bodies, {gravity: G, passiveIds: passive})
  let calls = 0
  const roche = (p: OrbitalBody, q: OrbitalBody) => {calls++; return 2.455 * p.radius * Math.cbrt(q.mass / p.mass)}
  const first = s.run(600, {dt: 60, watch: {pairs: [[2, 1]], distance: roche}})
  expect(first.stopped).toBe('done')
  expect(first.watched).toBeUndefined()
  expect(calls).toBe(1)
  s.set(2, {radius: 1.8e6})
  s.run(600, {dt: 60, watch: {pairs: [[2, 1]], distance: roche}})
  // A new run starts a new cache; within the run the changed radius is seen once.
  expect(calls).toBe(2)
  // Unknown ids and pairs with an invalid answer are skipped.
  const skipped = s.run(600, {dt: 60, watch: {pairs: [[2, 999]], ids: [998], distance: () => NaN}})
  expect(skipped.stopped).toBe('done')
  for (const bad of [{distance: -1}, {distance: NaN}, {distance: 'far' as never}, {pairs: [[1, 1]] as [number, number][], distance: 1}, {ids: [1.5], distance: 1}])
    expect(() => s.run(60, {dt: 60, watch: bad})).toThrow(RangeError)
})

test('watch: ids watch every other solid body, not passive ones, and report the pair deepest inside', () => {
  const {bodies, passive} = approach(10, 3)
  const s = createCollisionStepper(bodies, {gravity: G, passiveIds: passive})
  // Every passive piece is within 3e7 of Earth; with ids only the solid Moon counts.
  const far = s.run(60, {dt: 60, watch: {ids: [1], distance: 3e7}})
  expect(far.stopped).toBe('done')
  expect(far.watched).toBeUndefined()
  // Listing a passive piece watches it against the solids and the other listed bodies.
  const near = s.run(600, {dt: 60, watch: {ids: [1, passive[0]], distance: 3e7}})
  expect(near).toMatchObject({stopped: 'watch', steps: 1, watched: {a: 1, b: passive[0]}})
  const both = createCollisionStepper(bodies, {gravity: G, passiveIds: passive})
  const deepest = both.run(600, {dt: 60, watch: {pairs: [[1, passive[0]], [1, passive[1]]], distance: 3e7}})
  const d0 = gap(both.get(1)!, both.get(passive[0])!), d1 = gap(both.get(1)!, both.get(passive[1])!)
  expect(deepest.watched!.b).toBe(d0 <= d1 ? passive[0] : passive[1])
  // A watch on the last substep still reports the pair.
  const last = createCollisionStepper(bodies, {gravity: G, passiveIds: passive}).run(60, {dt: 60, watch: {pairs: [[1, passive[0]]], distance: 3e7}})
  expect(last.stopped).toBe('done')
  expect(last.watched?.b).toBe(passive[0])
})

// ---- 2. Cycle state checked by the library -------------------------------------------------------------------------------

test('cycle.state: an unedited save resumes, an edited or reordered one starts a new cycle', () => {
  const {bodies, passive} = approach(40, 4)
  const options: CollisionStepperOptions = {gravity: G, passiveIds: passive, passiveGravity: {every: 4}}
  const truth = createCollisionStepper(bodies, options)
  truth.advance(30); truth.advance(30)
  const save = JSON.parse(JSON.stringify({bodies: truth.bodies(), cycle: truth.cycle})) as {bodies: OrbitalBody[], cycle: CollisionCycle}
  expect(save.cycle).toMatchObject({phase: 2, elapsed: 60, opened: 60})
  expect(save.cycle.state).toMatch(/^[0-9a-f]{16}$/)
  expect(truth.order()).toEqual(save.bodies.map(b => b.id))
  // The same state gives the same digest in a fresh stepper; any bit of any field changes it.
  const fresh = createCollisionStepper(save.bodies, options)
  expect(fresh.cycle!.state).toBe(save.cycle.state)
  const nudged = save.bodies.map(b => b.id === passive[3] ? {...b, vx: b.vx * (1 + Number.EPSILON)} : b)
  expect(createCollisionStepper(nudged, options).cycle!.state).not.toBe(save.cycle.state)
  expect(createCollisionStepper(save.bodies, {...options, passiveIds: passive.slice(1)}).cycle!.state).not.toBe(save.cycle.state)

  const run = (s: ReturnType<typeof createCollisionStepper>) => {for (let k = 0; k < 6; k++) s.advance(30); return s.bodies()}
  // Unedited: resumed, equal to the truth.
  const resumed = createCollisionStepper([], {...options, spatial: true})
  resumed.sync(save.bodies, {passiveIds: passive, cycle: save.cycle})
  expect(resumed.cycle).toEqual(save.cycle)
  // Edited: the old cycle is ignored; the stepper equals one synced without a cycle.
  const edited = createCollisionStepper([], {...options, spatial: true}), plain = createCollisionStepper([], {...options, spatial: true})
  edited.sync(nudged, {passiveIds: passive, cycle: save.cycle}); plain.sync(nudged, {passiveIds: passive})
  expect(edited.cycle!.phase).toBe(0)
  expect(edited.cycle!.state).not.toBe(save.cycle.state)
  // Reordered: also a different state (the slot order is part of it).
  const reordered = createCollisionStepper([], {...options, spatial: true})
  reordered.sync([...save.bodies].reverse(), {passiveIds: passive, cycle: save.cycle})
  expect(reordered.cycle!.phase).toBe(0)
  // The cycle option of a new stepper follows the same rule.
  const created = createCollisionStepper(nudged, {...options, cycle: save.cycle})
  expect(created.cycle!.phase).toBe(0)
  same(run(resumed), run(truth))
  same(run(edited), run(plain))
  same(run(created), plain.bodies())
  // A 0.31 cycle without state is resumed unchecked, and a malformed state is refused.
  const legacy = createCollisionStepper(nudged, {...options, cycle: {phase: 2, elapsed: 60, opened: 60}})
  expect(legacy.cycle!.phase).toBe(2)
  for (const state of ['xyz', 'ABCDEF0123456789', 12 as never]) expect(() => createCollisionStepper(save.bodies, {...options, cycle: {...save.cycle, state}})).toThrow(RangeError)
})

test('cycle.state on an unchanged stepper: a foreign cycle is ignored and the live one kept', () => {
  const {bodies, passive} = approach(20, 5)
  const options: CollisionStepperOptions = {gravity: G, passiveIds: passive, passiveGravity: {every: 5}}
  const s = createCollisionStepper(bodies, options)
  s.advance(30); s.advance(30); s.advance(30)
  const own = s.cycle!, evaluations = s.forceEvaluations
  s.sync(s.bodies(), {cycle: {phase: 1, elapsed: 30, opened: 75, state: '0123456789abcdef'}})
  expect(s.cycle).toEqual(own)
  expect(s.forceEvaluations).toBe(evaluations)
  // The digest follows every state change and is cached between them.
  s.advance(30)
  expect(s.cycle!.state).not.toBe(own.state)
  expect(s.cycle!.state).toBe(s.cycle!.state)
})

// ---- 3. align without passive bodies --------------------------------------------------------------------------------------

test('align does nothing without a movable passive-passive pair', () => {
  // A planetary system without debris, run with every K: align used to cut the substeps.
  const sun: OrbitalBody = {id: 0, x: 0, y: 0, vx: 0, vy: 0, mass: 1.989e30, radius: 6.96e8}
  const planets: OrbitalBody[] = [1, 1.5, 5.2].map((au, k) => {
    const r = au * 1.496e11
    return {id: k + 1, x: r, y: 0, vx: 0, vy: Math.sqrt(G * sun.mass / r), mass: [ME, .107 * ME, 317.8 * ME][k], radius: [RE, 3.39e6, 6.99e7][k]}
  })
  for (const passiveIds of [[], [3], [0, 3]] as number[][]) {
    const options: CollisionStepperOptions = {gravity: G, passiveGravity: {every: 4}, passiveIds, fixedIds: passiveIds.length === 2 ? passiveIds : []}
    const a = createCollisionStepper([sun, ...planets], options), b = createCollisionStepper([sun, ...planets], options)
    for (let f = 0; f < 5; f++) {
      const ra = a.run(86400 * 5, {dt: 86400, align: true, limit: false}), rb = b.run(86400 * 5, {dt: 86400, limit: false})
      expect(ra.steps).toBe(rb.steps)
      same(a.bodies(), b.bodies())
    }
  }
  // With a movable pair it still aligns.
  const options: CollisionStepperOptions = {gravity: G, passiveGravity: {every: 4}, passiveIds: [2, 3]}
  const a = createCollisionStepper([sun, ...planets], options), b = createCollisionStepper([sun, ...planets], options)
  const ra = a.run(86400 * 5, {dt: 86400, align: true, limit: false}), rb = b.run(86400 * 5, {dt: 86400, limit: false})
  expect(ra.steps).toBeGreaterThan(rb.steps)
  expect(a.cycle!.phase).toBe(0)
})

// ---- 4. Shock plume glow ------------------------------------------------------------------------------------------------

test('shockPlume: Hugoniot start, phases, ballistic radius and energy radiated equal to enthalpy lost', () => {
  const mu = .0967 * ME, v = 9e3, E = .5 * mu * v * v
  const p = shockPlume({energyJ: E, speedMs: v, gravityMs2: 9.8})
  expect(p.specificEnergy).toBe(v * v / 8)
  expect(p.massKg).toBeCloseTo(4 * .1 * mu, -10)
  expect(p.initialRadiusM).toBeCloseTo(Math.cbrt(3 * mu / (4 * Math.PI * 3000)), 3)
  expect(p.expansionMs).toBe(v / 2)
  expect(p.maxRadiusM).toBeCloseTo(p.initialRadiusM + (v / 2) ** 2 / (2 * 9.8), 3)
  expect(p.at(1e4).radiusM).toBe(p.maxRadiusM)
  // Below about 15 km/s the plume starts partly condensed, on the plateau; a 20 km/s impact starts as vapor.
  const start = p.at(0)
  expect(start.phase).toBe('condensing')
  expect(start.temperatureK).toBe(SILICATE_PLUME.condensationK)
  expect(start.vaporFraction).toBeGreaterThan(0)
  expect(start.vaporFraction).toBeLessThan(1)
  const fast = shockPlume({energyJ: .5 * 1.4e12 * 4e8, speedMs: 2e4})
  expect(fast.at(0).phase).toBe('vapor')
  // Temperature never rises; the light has the dome's luminosity.
  for (const q of [p, fast]) {
    let last = Infinity
    for (let k = -3; k <= 8; k += .25) {
      const s = q.at(10 ** k)
      expect(s.temperatureK).toBeLessThanOrEqual(last)
      last = s.temperatureK
      expect(Math.abs(4 * Math.PI * s.lightRadiusM ** 2 * s.emissivity * physics.STEFAN_BOLTZMANN * s.temperatureK ** 4 / s.luminosityW - 1)).toBeLessThan(1e-12)
    }
  }
  // ∫ L dt (log trapezoid) = M (e0 − H(t)), H rebuilt from the reported state.
  const {heatCapacity: c, condensationK: Tc, latentHeat: L} = SILICATE_PLUME
  const enthalpy = (s: ReturnType<typeof fast.at>) => s.phase === 'condensed' ? c * s.temperatureK : s.phase === 'condensing' ? c * Tc + L * s.vaporFraction : c * Tc + L + c * (s.temperatureK - Tc)
  let radiated = 0, prev = fast.at(0)
  for (let k = -5; k <= 2; k += .002) {
    const s = fast.at(10 ** k)
    radiated += .5 * (s.luminosityW + prev.luminosityW) * (s.seconds - prev.seconds)
    prev = s
  }
  const lost = fast.massKg * (fast.specificEnergy - enthalpy(prev))
  expect(Math.abs(radiated - lost) / lost).toBeLessThan(.03)
  expect(fast.secondsTo(2000)).toBeGreaterThan(0)
  expect(fast.at(fast.secondsTo(2000)).temperatureK).toBeLessThanOrEqual(2000 + 1e-6)
  expect(p.secondsTo(2000)).toBe(Infinity)
})

test('plumeLight places the light at the dome centroid in caller units and validates', () => {
  const p = shockPlume({energyJ: 1e24, speedMs: 1.2e4, gravityMs2: 9.8})
  const s = p.at(60), unitM = 1e3
  const light = plumeLight(p, 60, {x: 6371, y: 0, z: 0}, {x: 2, y: 0}, unitM)!
  expect(light.x).toBeCloseTo(6371 + .375 * s.radiusM / unitM, 9)
  expect(light.y).toBe(0)
  expect(light.radius).toBeCloseTo(s.radiusM / Math.SQRT2 / unitM, 9)
  expect(light).toMatchObject({temperatureK: s.temperatureK, emissivity: s.emissivity})
  expect(() => plumeLight(p, 60, {x: 0, y: 0}, {x: 0, y: 0}, 1)).toThrow(RangeError)
  expect(() => plumeLight(p, 60, {x: 0, y: 0}, {x: 1, y: 0}, 0)).toThrow(RangeError)
  for (const bad of [{energyJ: 0, speedMs: 1}, {energyJ: 1, speedMs: -1}, {energyJ: 1, speedMs: 1, share: 2}, {energyJ: 1, speedMs: 1, gravityMs2: -1},
    {energyJ: 1, speedMs: 1, material: {emissivity: 0}}]) expect(() => shockPlume(bad)).toThrow(RangeError)
  expect(physics.shockPlume).toBe(shockPlume)
})

// ---- 5. Packaging ---------------------------------------------------------------------------------------------------------

test('./physics/tide, ./physics/radiative-cooling and ./physics/shock-plume are entries that load without the kernel', async () => {
  const pkg = await Bun.file(new URL('../../package.json', import.meta.url)).json() as {exports: Record<string, {types: string, import: string}>}
  for (const [path, file] of [['./physics/tide', 'tide'], ['./physics/radiative-cooling', 'radiativeCooling'], ['./physics/shock-plume', 'shockPlume']]) {
    expect(pkg.exports[path]?.types).toBe(`./dist/types/physics/${file}.d.ts`)
    // Only light siblings: the radiation law and the constants, never the kernel or its WebAssembly. Since 0.34 the
    // shock plume's blanket uses the crust of radiative cooling, itself checked here.
    const source = await Bun.file(new URL(`../../src/physics/${file}.ts`, import.meta.url)).text()
    for (const [, from] of source.matchAll(/^import[^'"]*['"]([^'"]+)['"]/gm)) expect(['./radiation', './contract', './radiativeCooling']).toContain(from)
  }
})
