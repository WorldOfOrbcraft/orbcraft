import {expect, test} from 'bun:test'
import {mulberry32} from '../fixtures/random'
import {advanceCollisions, createCollisionStepper, largestRemnantFraction, type CollisionCycle, type CollisionRunOptions, type CollisionStepper,
  type CollisionStepperOptions, type OrbitalBody, type OrbitalImpact} from '../../src/simulation/collisions'
import {debrisShares, disruptionOutcome} from '../../src/simulation/disruption'
import {orbitalStepLimit} from '../../src/simulation/orbitalStep'
import {createImpactDebris, DRAPER_POINT_K, FRACTURE_FRONT} from '../../src/simulation/impactMotion'
import * as gpuCooling from '../../src/gpu/radiativeCooling'
import * as gpu from '../../src/gpu'
import * as surface from '../../src/gpu/physicalSurface'
import * as physics from '../../src/physics'
import {exposedSurfaceK, radiativeCooling} from '../../src/physics/radiativeCooling'
import {elasticLoveNumbers, equilibriumTide, LOVE_H2, ROCHE_FLUID} from '../../src/physics/tide'
import {equilibriumElongation, prolateTide} from '../../src/gpu/tide'
import {createPointLights} from '../../src/gpu/pointLights'

// 0.31 simulation line, docs/sim-0310.md.
const G = 6.674e-11, ME = 5.972e24, RE = 6.371e6

const same = (a: readonly OrbitalBody[], b: readonly OrbitalBody[]) => {
  expect(a.length).toBe(b.length)
  for (let i = 0; i < a.length; i++) for (const key of ['id', 'x', 'y', 'z', 'vx', 'vy', 'vz', 'mass', 'radius'] as const)
    if (!Object.is(a[i][key], b[i][key])) throw new Error(`body ${i} (${a[i].id}) ${key}: ${a[i][key]} != ${b[i][key]}`)
}
const sameImpacts = (a: readonly OrbitalImpact[], b: readonly OrbitalImpact[]) => {
  expect(a.length).toBe(b.length)
  for (let i = 0; i < a.length; i++) {
    for (const key of ['a', 'b', 'kind', 'x', 'y', 'z', 'speed', 'time', 'merged', 'remnant'] as const) expect(Object.is(a[i][key], b[i][key])).toBe(true)
    same(a[i].fragments, b[i].fragments)
  }
}
const momentum = (bodies: readonly OrbitalBody[]) => bodies.reduce((p, b) => [p[0] + b.mass * b.vx, p[1] + b.mass * b.vy, p[2] + b.mass * (b.vz ?? 0)], [0, 0, 0])
const scale = (bodies: readonly OrbitalBody[]) => bodies.reduce((s, b) => s + b.mass * Math.hypot(b.vx, b.vy, b.vz ?? 0), 0)

/** Earth and `count` passive pieces in a clump circling at 18,500 km, plus `solids` solid moonlets on crossing paths. */
function clump(count: number, seed: number, spatial = true, solids = 0): {bodies: OrbitalBody[], passive: number[]} {
  const rand = mulberry32(seed), a = 1.85e7, v = Math.sqrt(G * ME / a), m = .03 * ME / count, radius = Math.cbrt(3 * m / (4 * Math.PI * 3000)), spread = 4e6
  const bodies: OrbitalBody[] = [{id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: ME, radius: RE}]
  if (spatial) {bodies[0].z = 0; bodies[0].vz = 0}
  for (let k = 0; k < count; k++) {
    const b: OrbitalBody = {id: 10 + k, x: a + spread * (2 * rand() - 1), y: spread * (2 * rand() - 1), vx: 150 * (2 * rand() - 1), vy: v + 150 * (2 * rand() - 1), mass: m * (.5 + rand()), radius}
    if (spatial) {b.z = spread * (rand() - .5); b.vz = 150 * (2 * rand() - 1)}
    bodies.push(b)
  }
  const passive = bodies.slice(1).map(b => b.id)
  for (let k = 0; k < solids; k++) {
    // Moonlets falling through the clump toward Earth: they shatter on Earth and hit pieces on the way.
    const b: OrbitalBody = {id: 5000 + k, x: a * (.6 + .3 * rand()), y: spread * (rand() - .5), vx: -4e3 - 2e3 * rand(), vy: 500 * (rand() - .5), mass: 1e21 * (1 + rand()), radius: 4e5}
    if (spatial) {b.z = 0; b.vz = 0}
    bodies.push(b)
  }
  return {bodies, passive}
}

// ---- 1. run: a whole interval inside the stepper ----------------------------------------------------------------------

/** The documented host loop of `run`, through the public stepper API and orbitalStepLimit on copied bodies. */
function hostRun(stepper: CollisionStepper, seconds: number, o: CollisionRunOptions, physics: {gravity: number, softening?: number}, cycleLength: number) {
  const {dt, maxSteps = 10000, limit = 'all', align = false} = o
  let t = 0, steps = 0
  const impacts: OrbitalImpact[] = []
  while (t < seconds && steps < maxSteps) {
    const remaining = seconds - t
    let h = Math.min(dt, remaining)
    if (limit) {
      const bodies = stepper.bodies()
      h = orbitalStepLimit(bodies, limit === 'solid' ? {...physics, passiveIds: bodies.filter(b => stepper.flags(b.id)!.passive).map(b => b.id)} : physics, h)
    }
    // 0.32: align needs a movable passive-passive pair.
    const passive = stepper.order().map(id => stepper.flags(id)!).filter(f => f.passive)
    if (align && cycleLength > 1 && passive.length >= 2 && passive.some(f => !f.fixed)) h = Math.min(h, remaining / (cycleLength - stepper.cycle!.phase))
    impacts.push(...stepper.advance(h))
    steps++
    t = h === remaining ? seconds : t + h
  }
  return {elapsed: t, steps, impacts}
}

test('run equals the host loop of advance and orbitalStepLimit bit for bit', () => {
  let compared = 0, hits = 0
  for (const spatial of [false, true]) for (const gravityMode of ['full', {every: 4}, {every: 3}] as const) for (const limit of ['all', 'solid', false] as const) {
    const {bodies, passive} = clump(40, spatial ? 3 : 4, spatial, 3)
    const options: CollisionStepperOptions = {gravity: G, softening: 1e3, passiveIds: passive, passiveGravity: gravityMode as never, passiveContact: 'merge',
      fragments: 'passive', splitSpeed: 2e3, maxFragments: 6, disruption: {remnant: true}}
    const K = typeof gravityMode === 'object' ? gravityMode.every : 1
    for (const align of K > 1 ? [false, true] : [false]) {
      const a = createCollisionStepper(bodies, options), b = createCollisionStepper(bodies, options)
      for (let frame = 0; frame < 6; frame++) {
        const seconds = 97 + 61 * frame, o: CollisionRunOptions = {dt: 30, limit, align}
        const ran = a.run(seconds, o), host = hostRun(b, seconds, o, {gravity: G, softening: 1e3}, K)
        expect(ran.elapsed).toBe(host.elapsed)
        expect(ran.elapsed).toBe(seconds)
        expect(ran.steps).toBe(host.steps)
        sameImpacts(ran.impacts, host.impacts)
        expect(ran.events.flatMap(e => e.impacts)).toEqual(ran.impacts)
        same(a.bodies(), b.bodies())
        expect(a.nextId).toBe(b.nextId)
        expect(a.cycle).toEqual(b.cycle)
        hits += ran.impacts.length
        compared++
      }
      // Aligned runs that the limit does not cut end on a cycle boundary.
      if (align && limit === false) expect(a.cycle!.phase).toBe(0)
    }
  }
  expect(compared).toBe(2 * (6 + 12 + 12) * 3)
  expect(hits).toBeGreaterThan(20)
})

test('run reports substep starts, stops on maxSteps and on the first impact, and validates', () => {
  const {bodies, passive} = clump(20, 11, true, 2)
  const s = createCollisionStepper(bodies, {gravity: G, passiveIds: passive, fragments: 'drop', splitSpeed: 2e3})
  const capped = s.run(3600, {dt: 30, maxSteps: 5, limit: false})
  expect(capped).toMatchObject({steps: 5, elapsed: 150, stopped: 'maxSteps'})
  const t = createCollisionStepper(bodies, {gravity: G, passiveIds: passive, fragments: 'drop', splitSpeed: 2e3})
  const first = t.run(20000, {dt: 30, stopOnImpact: true})
  expect(first.stopped).toBe('impact')
  expect(first.events.length).toBe(1)
  const e = first.events[0]
  expect(e.start + e.dt).toBe(first.elapsed)
  expect(e.impacts[0].time).toBeLessThanOrEqual(e.dt)
  expect(s.run(0, {dt: 30})).toMatchObject({steps: 0, elapsed: 0, stopped: 'done'})
  for (const bad of [{dt: 0}, {dt: NaN}, {dt: 1, maxSteps: -1}, {dt: 1, limit: 'some' as never}]) expect(() => s.run(10, bad)).toThrow(RangeError)
  expect(() => s.run(-1, {dt: 1})).toThrow(RangeError)
})

test('run with every K conserves momentum to rounding and is deterministic', () => {
  const {bodies, passive} = clump(120, 21, true)
  const go = () => {
    const s = createCollisionStepper(bodies, {gravity: G, passiveIds: passive, passiveGravity: {every: 4}})
    for (let f = 0; f < 20; f++) s.run(450, {dt: 30, limit: 'solid'})
    return s.bodies()
  }
  const end = go()
  same(end, go())
  const p0 = momentum(bodies), p1 = momentum(end), ref = scale(bodies)
  expect(Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]) / ref).toBeLessThan(1e-12)
})

// ---- 2. The open slow cycle as state ------------------------------------------------------------------------------------

test('every K: a save at any step continues bit for bit through sync({cycle}) and a stepper created with it', () => {
  for (const spatial of [false, true]) for (const K of [2, 4, 5]) {
    const {bodies, passive} = clump(60, 30 + K, spatial, 2)
    const options: CollisionStepperOptions = {gravity: G, passiveIds: passive, passiveGravity: {every: K}, passiveContact: 'merge', fragments: 'passive', splitSpeed: 2e3, maxFragments: 5}
    const truth = createCollisionStepper(bodies, options)
    const rand = mulberry32(K)
    for (let step = 0; step < 60; step++) {
      truth.advance(20 + 25 * rand())
      if (step % 7 !== 3) continue
      // A save mid-cycle: bodies, flags, id counter and the cycle, through JSON.
      const save = JSON.parse(JSON.stringify({bodies: truth.bodies(), cycle: truth.cycle, nextId: truth.nextId,
        passive: truth.bodies().filter(b => truth.flags(b.id)!.passive).map(b => b.id)})) as {bodies: OrbitalBody[], cycle: CollisionCycle, nextId: number, passive: number[]}
      const loaded = createCollisionStepper([], {...options, spatial})
      loaded.sync(save.bodies, {passiveIds: save.passive, fixedIds: [], nextId: save.nextId, cycle: save.cycle})
      const created = createCollisionStepper(save.bodies, {...options, spatial, passiveIds: save.passive, firstFragmentId: save.nextId, cycle: save.cycle})
      // The truth itself synced with its own state keeps everything.
      const evaluations = truth.forceEvaluations
      truth.sync(save.bodies, {cycle: save.cycle})
      expect(truth.forceEvaluations).toBe(evaluations)
      const probe = createCollisionStepper(truth.bodies(), {...options, spatial, passiveIds: save.passive, firstFragmentId: save.nextId, cycle: save.cycle})
      for (let k = 0; k < 2 * K + 1; k++) {
        const dt = 20 + 25 * mulberry32(step * 31 + k)()
        const want = probe.advance(dt)
        sameImpacts(loaded.advance(dt), want); sameImpacts(created.advance(dt), want)
        expect(loaded.cycle).toEqual(probe.cycle)
      }
      same(loaded.bodies(), probe.bodies()); same(created.bodies(), probe.bodies())
    }
  }
})

test('every K: without the cycle a mid-cycle sync restarts it (the 0.30 behaviour), and cycles are validated', () => {
  const {bodies, passive} = clump(60, 41, true)
  const options: CollisionStepperOptions = {gravity: G, passiveIds: passive, passiveGravity: {every: 4}}
  const truth = createCollisionStepper(bodies, options)
  truth.advance(30); truth.advance(30)
  expect(truth.cycle).toMatchObject({phase: 2, elapsed: 60, opened: 60})
  const save = truth.bodies(), cycle = truth.cycle!
  const restarted = createCollisionStepper(save, options), resumed = createCollisionStepper(save, {...options, cycle})
  for (let k = 0; k < 6; k++) {truth.advance(30); restarted.advance(30); resumed.advance(30)}
  same(resumed.bodies(), truth.bodies())
  expect(() => same(restarted.bodies(), truth.bodies())).toThrow()
  // A pending change of the body set reports the cycle that will apply: a new one.
  resumed.remove([passive[0]])
  expect(resumed.cycle).toMatchObject({phase: 0, elapsed: 0, opened: 0})
  expect(createCollisionStepper(save, {gravity: G}).cycle).toBeUndefined()
  for (const bad of [{phase: 4, elapsed: 1, opened: 1}, {phase: 1.5, elapsed: 1, opened: 1}, {phase: 0, elapsed: 1, opened: 0}, {phase: 1, elapsed: -1, opened: 0}])
    expect(() => createCollisionStepper(save, {...options, cycle: bad})).toThrow(RangeError)
  expect(() => createCollisionStepper(save, {gravity: G, cycle: {phase: 1, elapsed: 1, opened: 1}})).toThrow(RangeError)
})

// ---- 3. disruption: the law gives only the masses ---------------------------------------------------------------------

/** A Mars-sized body hitting Earth obliquely at 9 km/s (the Doomsday opening), planar, SI. */
function opening(): OrbitalBody[] {
  const mm = .107 * ME, rm = 3.39e6, d = RE + rm, angle = Math.PI / 5
  return [{id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: ME, radius: RE},
    {id: 2, x: d * 1.0001 * Math.cos(angle) + 9e3, y: d * 1.0001 * Math.sin(angle), vx: -9e3, vy: 0, mass: mm, radius: rm}]
}

test("disruption.outcome 'speed': the speed rules decide, the law gives the masses", () => {
  const bodies = opening(), base = {gravity: G, maxFragments: 12, splitSpeed: 5e3}
  // The law alone merges this contact (as Doomsday measured).
  const law = advanceCollisions(bodies, 10, {...base, disruption: true})
  expect(law.impacts[0].kind).toBe('merge')
  expect(law.impacts[0].disruption!.regime).toBe('merge')
  const speed = advanceCollisions(bodies, 10, {...base, disruption: {outcome: 'speed', remnant: true}})
  const hit = speed.impacts[0], plain = advanceCollisions(bodies, 10, base).impacts[0]
  expect(hit.kind).toBe('shatter')
  const out = disruptionOutcome(G, ME, RE, bodies[1].mass, bodies[1].radius, hit.speed, hit.normalSpeed)
  const lr = largestRemnantFraction(out.specificEnergy, out.threshold)
  expect(lr).toBeGreaterThan(.9); expect(lr).toBeLessThan(1)
  expect(hit.disruption).toEqual({...out, largestFraction: lr})
  const M = ME + bodies[1].mass, shares = debrisShares(lr, 12)
  expect(hit.fragments.length).toBe(shares.length)
  hit.fragments.forEach((f, k) => expect(f.mass).toBeCloseTo(M * shares[k], -12))
  expect(hit.fragments[0].mass / M).toBeCloseTo(lr, 12)
  expect(hit.remnant).toBe(hit.fragments[0].id)
  // Fragment speeds keep the ejecta energy of the plain shatter: the internal kinetic energy is the same.
  const internal = (list: OrbitalBody[]) => {
    const total = list.reduce((s, f) => s + f.mass, 0), [px, py] = momentum(list)
    return list.reduce((s, f) => s + f.mass * ((f.vx - px / total) ** 2 + (f.vy - py / total) ** 2) / 2, 0)
  }
  expect(internal(hit.fragments) / internal(plain.fragments)).toBeCloseTo(1, 9)
  // Mass and momentum of the pair are kept.
  const pIn = momentum(bodies), pOut = momentum(hit.fragments)
  expect(Math.abs(pOut[0] - pIn[0]) + Math.abs(pOut[1] - pIn[1])).toBeLessThan(1e-12 * scale(bodies))
  expect(Math.abs(hit.fragments.reduce((s, f) => s + f.mass, 0) - M) / M).toBeLessThan(1e-14)
  // Below splitSpeed the speed rules bounce (or merge with `merge`), whatever the law says.
  const slow = advanceCollisions(bodies, 10, {...base, splitSpeed: 2e4, disruption: {outcome: 'speed'}}).impacts[0]
  expect(slow.kind).toBe('bounce')
  expect(advanceCollisions(bodies, 10, {...base, splitSpeed: 2e4, merge: true, disruption: {outcome: 'speed'}}).impacts[0].kind).toBe('merge')
  // 'law' is the default, bit for bit.
  const explicit = advanceCollisions(bodies, 10, {...base, disruption: {outcome: 'law'}})
  same(explicit.bodies, law.bodies); expect(explicit.impacts[0].disruption).toEqual(law.impacts[0].disruption)
  expect(() => advanceCollisions(bodies, 10, {...base, disruption: {outcome: 'x' as never}})).toThrow(RangeError)
  expect(largestRemnantFraction(0, 1)).toBe(1)
  expect(largestRemnantFraction(1.8, 1)).toBeCloseTo(.1, 12)
  expect(largestRemnantFraction(18, 1)).toBeCloseTo(.1 * 10 ** -1.5, 12)
})

test("disruption.outcome 'speed' in a passive-fragment stepper keeps the remnant solid", () => {
  const s = createCollisionStepper(opening(), {gravity: G, splitSpeed: 5e3, fragments: 'passive', disruption: {outcome: 'speed', remnant: true}})
  const hit = s.advance(10)[0]
  expect(s.flags(hit.remnant!)).toEqual({passive: false, fixed: false})
  for (const f of hit.fragments.slice(1)) expect(s.flags(f.id)!.passive).toBe(true)
})

// ---- 4 and 5. Cooling in clock units, from orbcraft/physics -----------------------------------------------------------

function shatterHit(): {hit: OrbitalImpact, a: OrbitalBody, b: OrbitalBody} {
  const a: OrbitalBody = {id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: 1e22, radius: 1e6}, b: OrbitalBody = {id: 2, x: 2.5e6, y: 0, vx: -3e3, vy: 0, mass: 1e22, radius: 1e6}
  const hit = advanceCollisions([a, b], 600, {gravity: 0, splitSpeed: 100, maxFragments: 12}).impacts[0]
  expect(hit.kind).toBe('shatter')
  return {hit, a, b}
}

test('cooling.secondsPerUnit reads the curve in seconds on a clock of other units; the default model is radiativeCooling', () => {
  const {hit, a, b} = shatterHit(), unit = 1800
  // Lengths in km, clock in units of 30 min: the clock-unit life is the one in seconds over 1800.
  const km = (o: OrbitalBody) => ({...o, x: o.x / 1e3, y: o.y / 1e3, radius: o.radius / 1e3, vx: o.vx / 1e3 * unit, vy: o.vy / 1e3 * unit})
  const hitKm = {...hit, x: hit.x / 1e3, y: hit.y / 1e3, speed: hit.speed / 1e3 * unit, normalSpeed: hit.normalSpeed / 1e3 * unit,
    fragments: hit.fragments.map(km)}
  const debris = createImpactDebris<OrbitalBody>({cooling: {metresPerUnit: 1e3, secondsPerUnit: unit}})
  const seconds = createImpactDebris<OrbitalBody>({cooling: {model: radiativeCooling, metresPerUnit: 1}})
  debris.add(hitKm, km(a), km(b), .8, 0); seconds.add(hit, a, b, .8, 0)
  const f = hit.fragments[0], atUnits = debris.fragment(f.id)!.revealAt, atSeconds = seconds.fragment(f.id)!.revealAt
  expect(atUnits * unit).toBeCloseTo(atSeconds, 6)
  for (const hours of [.1, .25, .5, 1]) {
    debris.sync(atUnits + hours * 3600 / unit); seconds.sync(atSeconds + hours * 3600)
    expect(debris.fragment(f.id)!.surfaceK!).toBeCloseTo(seconds.fragment(f.id)!.surfaceK!, 6)
  }
  const end = radiativeCooling({temperatureK: 2000, radiusM: 2 ** (Math.round(4 * Math.log2(f.radius)) / 4), meltFraction: 1, surface: 'crust'}).secondsTo(DRAPER_POINT_K)
  debris.sync(atUnits + end / unit * .999); expect(debris.fragment(f.id)).toBeDefined()
  debris.sync(atUnits + end / unit * 1.001); expect(debris.fragment(f.id)).toBeUndefined()
  // The default of 1 is the 0.30 reading, and a custom curve is read in seconds too.
  const curve = {at: (t: number) => ({surfaceK: 1500 - t}), secondsTo: (k: number) => 1500 - k}
  const custom = createImpactDebris<OrbitalBody>({cooling: {curve: () => curve, secondsPerUnit: 10}})
  custom.add(hit, a, b, 1, 0)
  custom.sync(atSeconds + 10)
  expect(custom.fragment(f.id)!.surfaceK).toBe(1400)
  for (const bad of [0, -1, NaN, Infinity]) expect(() => createImpactDebris({cooling: {metresPerUnit: 1, secondsPerUnit: bad}})).toThrow(RangeError)
  expect(() => createImpactDebris({cooling: {}})).toThrow(RangeError)
})

test('radiativeCooling lives in orbcraft/physics; the gpu path re-exports the same functions', () => {
  expect(gpuCooling.radiativeCooling).toBe(radiativeCooling)
  expect(gpu.radiativeCooling).toBe(physics.radiativeCooling)
  expect(gpu.thermalRadiance).toBe(physics.thermalRadiance)
  expect(gpu.BASALT_COOLING).toBe(physics.BASALT_COOLING)
  expect(gpuCooling.STEFAN_BOLTZMANN).toBe(physics.STEFAN_BOLTZMANN)
  expect(surface.THERMAL_WAVELENGTHS).toBe(physics.THERMAL_WAVELENGTHS)
  expect(surface.thermalRadiance).toBe(physics.thermalRadiance)
  // exposedSurfaceK is the crust balance of the curve: equal, bit for bit, for the curve's own bulk temperature.
  const curve = radiativeCooling({temperatureK: 2000, radiusM: 5e5, meltFraction: 1, surface: 'crust'})
  for (const t of [1, 60, 3600, 86400]) {
    const s = curve.at(t)
    expect(exposedSurfaceK(s.bulkK, t)).toBe(s.surfaceK)
    // A body this large keeps its interior: the curve is the exposed surface of a constant interior to 1e-6.
    expect(Math.abs(exposedSurfaceK(2000, t) - s.surfaceK) / s.surfaceK).toBeLessThan(1e-6)
  }
  expect(exposedSurfaceK(1800, 0)).toBe(1800)
  expect(() => exposedSurfaceK(0, 1)).toThrow(RangeError)
})

// ---- 6. Equilibrium tide with h2 -----------------------------------------------------------------------------------------

test('equilibriumTide: fluid figure of gpu/tide, measured Love numbers, Roche regime and cap', () => {
  const MM = 7.342e22, RM = 1.7374e6, D = 3.844e8
  // Fluid h2 = 5/2 is gpu/tide's (15/4)(M/m)(R/d)³ and its prolate figure.
  const fluid = equilibriumTide({x: 0, y: 0, mass: MM, radius: RM}, {x: D, y: 0, mass: ME})
  expect(fluid.linearElongation).toBeCloseTo(equilibriumElongation(ME / MM, D / RM), 15)
  expect(fluid.ratios[1]).toBeCloseTo(prolateTide(fluid.elongation).ratios[1], 14)
  expect(fluid.axis).toEqual([1, 0, 0])
  expect(fluid.regime).toBe('linear')
  // Earth's body tide from the Moon with the IERS h2: about 0.22 m under the Moon (Agnew 2015, Treatise on Geophysics 3.06).
  const earth = equilibriumTide({x: 1, y: 2, z: 3, mass: ME, radius: RE}, {x: 1, y: 2 + D * .6, z: 3 + D * .8, mass: MM}, {h2: LOVE_H2.earth})
  expect(earth.bulge).toBeGreaterThan(.2); expect(earth.bulge).toBeLessThan(.25)
  expect(earth.axis[1]).toBeCloseTo(.6, 15); expect(earth.axis[2]).toBeCloseTo(.8, 15)
  expect((earth.semiaxes[0] - earth.semiaxes[2]) / (1.5 * earth.bulge)).toBeCloseTo(1, 7)
  // Volume kept to first order: a b c / R³ - 1 is of order ε².
  expect(Math.abs(earth.semiaxes[0] * earth.semiaxes[1] * earth.semiaxes[2] / RE ** 3 - 1)).toBeLessThan(earth.elongation ** 2)
  // Elastic sphere: rigidity lowers h2 from the fluid 5/2 (Kelvin); zero rigidity is fluid.
  expect(elasticLoveNumbers(0, 3340, RM).h2).toBe(2.5)
  const rigid = elasticLoveNumbers(6.5e10, 3340, RM)
  expect(rigid.h2).toBeCloseTo(2.5 / (1 + 19 * 6.5e10 / (2 * 3340 * G * 3340 * 4 / 3 * Math.PI * RM * RM)), 12)
  expect(rigid.k2 / rigid.h2).toBeCloseTo(.6, 15)
  // Inside the fluid Roche limit; the cap holds the figure at its Roche value.
  const near = {x: 2.2 * RE, y: 0, mass: ME}, moon = {x: 0, y: 0, mass: MM, radius: RM}
  const inside = equilibriumTide(moon, near), capped = equilibriumTide(moon, near, {capAtRoche: true})
  expect(inside.rocheDistance).toBeCloseTo(ROCHE_FLUID * RM * Math.cbrt(ME / MM), 3)
  expect(inside.regime).toBe('inside-roche')
  expect(capped.elongation).toBeCloseTo(3.75 / ROCHE_FLUID ** 3, 14)
  expect(capped.linearElongation).toBe(inside.linearElongation)
  expect(() => equilibriumTide(moon, {x: RM / 2, y: 0, mass: ME})).toThrow(RangeError)
  expect(() => equilibriumTide(moon, near, {h2: -1})).toThrow(RangeError)
})

// ---- 7. Fireballs of breaking shells ----------------------------------------------------------------------------------

test('fireballs: the opening grows from the contact at the interior temperature and cools behind the front', () => {
  const {hit, a, b} = shatterHit()
  const debris = createImpactDebris<OrbitalBody>()
  debris.add(hit, a, b, 1, 0)
  expect(debris.fireballs()).toEqual([])
  const life = 3.9 * 1e6 / Math.max(hit.normalSpeed, 1)
  let lastChord = 0
  const temps: number[] = []
  for (const p of [.02, .1, .3, .5, .6, .8, .95]) {
    debris.sync(p * life * 1.0001)
    const lights = debris.fireballs()
    expect(lights.length).toBeGreaterThan(0)
    for (const light of lights) {
      const R = (light.id === a.id ? a : b).radius
      expect(light.chord).toBeGreaterThanOrEqual(lastChord)
      expect(light.chord).toBeLessThanOrEqual(2)
      expect(light.area).toBeCloseTo(Math.PI * (light.chord * R) ** 2, -6)
      expect(light.temperatureK).toBeLessThanOrEqual(2000)
      expect(light.emissivity).toBe(.95)
      // Centred on the axis between the body's centre and its surface; a small opening sits at the surface.
      expect(Math.hypot(...light.axis)).toBeCloseTo(1, 12)
    }
    lastChord = lights[0].chord
    temps.push(lights[0].temperatureK)
  }
  // Fresh lava skins over within seconds (the crust balance), so even the first light is below the 2000 K interior;
  // once the front has passed the antipode (progress 2 / 3.9) only cooling remains.
  expect(temps[0]).toBeGreaterThan(1400)
  expect(Math.max(...temps)).toBe(temps[0])
  for (let k = 4; k < temps.length; k++) expect(temps[k]).toBeLessThanOrEqual(temps[k - 1])
  // A slower clock (more seconds per unit) gives a cooler opening at the same progress.
  const slow = createImpactDebris<OrbitalBody>({cooling: {metresPerUnit: 1, secondsPerUnit: 60}})
  slow.add(hit, a, b, 1, 0); slow.sync(.3 * life); debris.sync(.3 * life)
  expect(slow.fireballs()[0].temperatureK).toBeLessThan(debris.fireballs()[0].temperatureK)
  expect(debris.fireballs({temperatureK: 1800})[0].temperatureK).toBeLessThan(1800)
  // Read on a clock that hardly ages the skin, the opening is the interior temperature.
  expect(debris.fireballs({secondsPerUnit: 1e-12})[0].temperatureK).toBeCloseTo(2000, 0)
  // The light is a PointLightSource for a receiver at the origin.
  const light = debris.fireballs()[0]
  const field = createPointLights(1e7, [{x: light.x - 3e7, y: light.y, z: light.z, radius: light.radius, temperatureK: light.temperatureK, emissivity: light.emissivity}])
  expect(field?.count).toBe(1)
  // After the shells end there is no light.
  debris.sync(2 * life); expect(debris.fireballs()).toEqual([])
  expect(FRACTURE_FRONT).toBe(3.9)
})

test('fireballs: a two-ended tear lights both ends symmetrically, each up to chord √2', () => {
  const debris = createImpactDebris<OrbitalBody>()
  const body: OrbitalBody = {id: 7, x: 1e7, y: 0, vx: 0, vy: 0, mass: 1e22, radius: 1e6}
  debris.tear(body, [0, 1, 0], 1, {time: 0, life: 1000})
  debris.sync(300)
  const [top, bottom] = debris.fireballs()
  expect(top.end).toBe(1); expect(bottom.end).toBe(-1)
  expect(top.chord).toBe(Math.min(.3 * 3.9, Math.SQRT2))
  expect(top.y).toBeCloseTo(-bottom.y, 6); expect(top.x).toBe(bottom.x)
  expect(top.y).toBeGreaterThan(0); expect(top.y).toBeLessThanOrEqual(1e6)
  debris.sync(900)
  expect(debris.fireballs()[0].chord).toBe(Math.SQRT2)
  expect(() => debris.fireballs({rings: 0})).toThrow(RangeError)
})
