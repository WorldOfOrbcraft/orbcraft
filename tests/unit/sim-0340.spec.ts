import {platformDigest} from './platformDigest'
import {expect, test} from 'bun:test'
import {createHash} from 'node:crypto'
import {mulberry32} from '../fixtures/random'
import {createCollisionStepper, type CollisionRun, type CollisionStepperOptions, type CollisionWatch, type CollisionWatchHit,
  type OrbitalBody} from '../../src/simulation/collisions'
import {blanketLight, plumeLight, shockPlume, type ShockPlume, type ShockPlumeImpact} from '../../src/physics/shockPlume'
import {STEFAN_BOLTZMANN} from '../../src/physics/contract'

// 0.34 simulation line: Doomsday library needs of the 0.33 round (docs/releases.md, 0.34.0).
const G = 6.674e-11, ME = 5.972e24, RE = 6.371e6

const same = (a: readonly OrbitalBody[], b: readonly OrbitalBody[]) => {
  expect(a.length).toBe(b.length)
  for (let i = 0; i < a.length; i++) for (const key of ['id', 'x', 'y', 'z', 'vx', 'vy', 'vz', 'mass', 'radius'] as const)
    if (!Object.is(a[i][key], b[i][key])) throw new Error(`body ${i} (${a[i].id}) ${key}: ${a[i][key]} != ${b[i][key]}`)
}

/**
 * A planet with three moons on circular orbits well inside 3 Earth radii (they stay inside a 3 RE watch), `solids`
 * moons on crossing, eccentric orbits further out (they come and go, and merge on contact) and `pieces` passive pieces.
 */
function ringed(solids: number, pieces: number, seed: number, spatial: boolean): {bodies: OrbitalBody[], passive: number[]} {
  const rand = mulberry32(seed)
  const bodies: OrbitalBody[] = [{id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: ME, radius: RE, ...(spatial ? {z: 0, vz: 0} : {})}]
  for (let k = 0; k < 3; k++) {
    const a = RE * (1.6 + .35 * k), angle = 2 * Math.PI * rand(), v = Math.sqrt(G * ME / a)
    bodies.push({id: 100 + k, x: a * Math.cos(angle), y: a * Math.sin(angle), vx: -v * Math.sin(angle), vy: v * Math.cos(angle), mass: 1e19,
      radius: 1e5, ...(spatial ? {z: 0, vz: 0} : {})})
  }
  const passive: number[] = []
  for (let k = 0; k < solids + pieces; k++) {
    const a = RE * (3.5 + 6 * rand()), angle = 2 * Math.PI * rand(), v = Math.sqrt(G * ME / a) * (.6 + .5 * rand())
    const heavy = k < solids, m = heavy ? 1e21 * (1 + 20 * rand()) : 1e16 * (1 + rand())
    const id = 10 + k
    bodies.push({id, x: a * Math.cos(angle), y: a * Math.sin(angle), vx: -v * Math.sin(angle), vy: v * Math.cos(angle), mass: m,
      radius: Math.cbrt(3 * m / (4 * Math.PI * 3000)) * (heavy ? 4 : 1), ...(spatial ? {z: 3e5 * (rand() - .5), vz: 30 * (rand() - .5)} : {})})
    if (!heavy) passive.push(id)
  }
  return {bodies, passive}
}

/** Every watched pair inside its limit, written out in the watch's scan order (pairs, then each listed body). */
function naiveInside(s: ReturnType<typeof createCollisionStepper>, spec: CollisionWatch, limitOf: (a: OrbitalBody, b: OrbitalBody) => number) {
  const bodies = s.bodies(), byId = new Map(bodies.map(b => [b.id, b])), out: CollisionWatchHit[] = []
  const test = (a: OrbitalBody, b: OrbitalBody) => {
    const limit = limitOf(a, b)
    if (!(limit >= 0)) return
    const d = Math.hypot(b.x - a.x, b.y - a.y, (b.z ?? 0) - (a.z ?? 0))
    if (d <= limit) out.push({a: a.id, b: b.id, distance: d, limit})
  }
  for (const [a, b] of spec.pairs ?? []) if (byId.has(a) && byId.has(b)) test(byId.get(a)!, byId.get(b)!)
  const listed = new Set(spec.ids ?? [])
  for (const id of listed) {
    const a = byId.get(id)
    if (!a) continue
    for (const b of bodies) if (b.id !== id) {
      const both = listed.has(b.id)
      if (both ? b.id > id : spec.passive || !s.flags(b.id)!.passive) test(a, b)
    }
  }
  return out
}

const deepest = (pairs: CollisionWatchHit[]) => {
  let best: CollisionWatchHit | undefined, ratio = Infinity
  for (const p of pairs) {
    const r = p.limit > 0 ? p.distance / p.limit : p.distance > 0 ? Infinity : 0
    if (!best || r < ratio) {best = p; ratio = r}
  }
  return best
}

type Handed = [CollisionWatchHit[], number, number]

type Stop = (pairs: CollisionWatchHit[], dt: number) => boolean
const never = () => () => false

/** `run` with `watch.inside` against one-substep runs read with the written-out check. Each side gets its own `stopAt`. */
function compareInside(bodies: OrbitalBody[], options: CollisionStepperOptions, seconds: number, dt: number,
  spec: Omit<CollisionWatch, 'inside'>, makeStop: () => Stop, extra: {stopOnImpact?: boolean} = {}) {
  const fast = createCollisionStepper(bodies, options), slow = createCollisionStepper(bodies, options)
  const handed: Handed[] = [], fastStop = makeStop(), stopAt = makeStop()
  const got = fast.run(seconds, {dt, ...extra, watch: {...spec, inside: (pairs, h, start) => {handed.push([pairs, h, start]); return fastStop(pairs, h)}}})
  const limitOf = typeof spec.distance === 'number' ? () => spec.distance as number : spec.distance
  const expected: Handed[] = []
  let t = 0, steps = 0, lastDt = 0, last: CollisionWatchHit[] = [], stopped: CollisionRun['stopped'] = 'done'
  while (t < seconds) {
    const r = slow.run(seconds - t, {dt, maxSteps: 1})
    if (!r.steps) break
    const start = t
    steps++; lastDt = r.lastDt
    t = r.stopped === 'done' ? seconds : t + r.elapsed
    last = naiveInside(slow, spec as CollisionWatch, limitOf)
    const call = last.length > 0 || spec.call === 'every'
    if (call) expected.push([last, r.lastDt, start])
    if (r.impacts.length && extra.stopOnImpact) {stopped = t < seconds ? 'impact' : 'done'; break}
    if (call && stopAt(last, r.lastDt)) {stopped = t < seconds ? 'watch' : 'done'; break}
  }
  expect(handed).toEqual(expected)
  expect([got.steps, got.elapsed, got.lastDt, got.stopped]).toEqual([steps, t, lastDt, stopped])
  expect(got.watched).toEqual(deepest(last))
  same(fast.bodies(), slow.bodies())
  return {got, handed}
}

// ---- 1. Watched pairs to the host, per substep -----------------------------------------------------------------------------

test('watch.inside hands every pair inside to the host per substep, exactly as one-substep runs, and runs on', () => {
  for (const spatial of [false, true]) for (const seed of [1, 2]) {
    const {bodies, passive} = ringed(16, 30, seed, spatial)
    const options: CollisionStepperOptions = {gravity: G, passiveIds: passive, merge: true, splitSpeed: Infinity, passiveGravity: 'sources'}
    const moons = bodies.slice(1).filter(b => !passive.includes(b.id)).map(b => b.id)
    // Every moon against the planet within 3 RE (the three inner moons never leave), and each listed body against the rest.
    const spec = {pairs: moons.map(id => [id, 1] as [number, number]), ids: moons.slice(3, 9), passive: true, distance: 3 * RE}
    const {got, handed} = compareInside(bodies, options, 86400, 120, spec, never)
    // It ran the whole day with pairs inside at the end of every substep (the callback is called only then).
    expect(got.stopped).toBe('done')
    expect(handed.length).toBe(got.steps)
    expect(got.steps).toBeGreaterThan(700)
    expect(got.impacts.length).toBeGreaterThan(0)
    // A Roche-like limit function, asked when masses change (merges), and passive partners.
    const roche = (a: OrbitalBody, b: OrbitalBody) => {
      const [small, big] = a.mass < b.mass ? [a, b] : [b, a]
      return big.id === 1 ? 2.44 * 2e6 * Math.cbrt(big.mass / ME) * 1.2 : .5 * (a.radius + b.radius) * 8
    }
    compareInside(bodies, options, 86400, 120, {...spec, distance: roche}, never)
  }
})

test('watch.inside sums tidal damage per substep and stops the run where it reaches 1', () => {
  const {bodies, passive} = ringed(8, 10, 3, true)
  const options: CollisionStepperOptions = {gravity: G, passiveIds: passive, merge: true, splitSpeed: Infinity}
  const spec = {ids: [100, 101, 102], distance: (a: OrbitalBody, b: OrbitalBody) => b.id === 1 ? 2.2 * RE : -1}
  // Damage grows with the depth inside the limit, as a tide would: ((limit/d)³ − 1) per second, scaled.
  const ledgerOf = (): Stop => {
    const damage = new Map<number, number>()
    return (pairs, dt) => {
      for (const p of pairs) damage.set(p.a, (damage.get(p.a) ?? 0) + 2e-5 * ((p.limit / p.distance) ** 3 - 1) * dt)
      return [...damage.values()].some(v => v >= 1)
    }
  }
  const {got, handed} = compareInside(bodies, options, 86400 * 30, 300, spec, ledgerOf)
  // Each side kept its own ledger and stopped on the same substep; the run did not stop at the first pair inside.
  expect(got.stopped).toBe('watch')
  expect(got.steps).toBe(handed.length)
  expect(got.steps).toBeGreaterThan(50)
  expect(got.lastDt).toBe(handed.at(-1)![1])
  // A separate ledger summed from what was handed over reaches 1 only on the last substep.
  const ledger = new Map<number, number>()
  let first = -1
  handed.forEach(([pairs, dt], k) => {
    for (const p of pairs) ledger.set(p.a, (ledger.get(p.a) ?? 0) + 2e-5 * ((p.limit / p.distance) ** 3 - 1) * dt)
    if (first < 0 && [...ledger.values()].some(v => v >= 1)) first = k
  })
  expect(first).toBe(handed.length - 1)
})

test("watch.call 'every' offers each substep, stopOnImpact still ends the run, and the stepper is read-only in the callback", () => {
  const {bodies, passive} = ringed(16, 20, 4, false)
  const options: CollisionStepperOptions = {gravity: G, passiveIds: passive, merge: true, splitSpeed: Infinity}
  // A watch that holds no inner moon: some substeps have nothing inside, and every one is offered.
  const spec = {ids: [10, 11, 12], distance: 2.5 * RE, call: 'every' as const}
  const {got, handed} = compareInside(bodies, options, 86400, 120, spec, never)
  expect(handed.length).toBe(got.steps)
  expect(handed.some(([pairs]) => pairs.length === 0)).toBe(true)
  // stopOnImpact: the substep with contacts is offered, then the run stops on the impact.
  const hit = compareInside(bodies, options, 86400 * 4, 120, {pairs: [[100, 1]], distance: 3 * RE}, never, {stopOnImpact: true})
  expect(hit.got.stopped).toBe('impact')
  expect(hit.handed.at(-1)![2]).toBe(hit.got.events.at(-1)!.start)
  // Changing the stepper from the callback throws, and leaves it usable.
  const s = createCollisionStepper(bodies, options)
  for (const change of [() => s.set(100, {mass: 2e19}), () => s.advance(1), () => s.run(1, {dt: 1}), () => s.remove([10]),
    () => s.add([{id: 999, x: 9 * RE, y: 0, vx: 0, vy: 0, mass: 1, radius: 1}]), () => s.sync(s.bodies())])
    expect(() => s.run(240, {dt: 120, watch: {pairs: [[100, 1]], distance: 3 * RE, inside: () => {change()}}})).toThrow(/watch.inside/)
  let reads = 0
  const r = s.run(240, {dt: 120, watch: {pairs: [[100, 1]], distance: 3 * RE, inside: () => {reads += s.bodies().length + s.order().length + (s.get(100) ? 1 : 0)}}})
  expect([r.elapsed, r.stopped]).toEqual([240, 'done'])
  expect(reads).toBeGreaterThan(0)
  expect(s.set(100, {mass: 2e19})).toBe(true)
  // Validation.
  expect(() => s.run(60, {dt: 60, watch: {ids: [100], distance: RE, inside: 1 as never}})).toThrow(RangeError)
  expect(() => s.run(60, {dt: 60, watch: {ids: [100], distance: RE, inside: () => false, call: 'all' as never}})).toThrow(RangeError)
})

test('watch.inside with reuse continues over runs like one-substep runs; without it the run stops as in 0.33', () => {
  const {bodies, passive} = ringed(12, 20, 6, true)
  const options: CollisionStepperOptions = {gravity: G, passiveIds: passive, merge: true, splitSpeed: Infinity}
  let calls = 0
  const spec: CollisionWatch = {ids: [100, 101, 102, 10, 11], reuse: true, inside: () => false,
    distance: (a, b) => {calls++; return b.id === 1 || a.id === 1 ? 3 * RE : -1}}
  const fast = createCollisionStepper(bodies, options), slow = createCollisionStepper(bodies, options)
  const rand = mulberry32(9)
  for (let r = 0; r < 60; r++) {
    const seconds = 600 + 6000 * rand(), got = fast.run(seconds, {dt: 120, watch: spec})
    let t = 0, steps = 0
    while (t < seconds) {const one = slow.run(seconds - t, {dt: 120, maxSteps: 1}); steps++; t = one.stopped === 'done' ? seconds : t + one.elapsed}
    expect([got.steps, got.elapsed, got.stopped]).toEqual([steps, t, 'done'])
  }
  same(fast.bodies(), slow.bodies())
  // One limit per pair over all 60 runs (merges aside, which ask again for the merged body).
  expect(calls).toBeLessThan(200)
  // The 0.33 watch on the same state: the first substep ends inside, so the run stops there.
  const stop = createCollisionStepper(bodies, options).run(3600, {dt: 120, watch: {ids: [100], distance: 3 * RE}})
  expect([stop.steps, stop.stopped]).toEqual([1, 'watch'])
})

// ---- 2. Landed plume material and the ejecta blanket -------------------------------------------------------------------

/** Doomsday's opening impact (0.33 adoption round): the inputs `impactPlume` builds. */
const OPENING: ShockPlumeImpact = {energyJ: 1.9899008970727405e+31, speedMs: 8287.607953656245, densityKgM3: 3933.964387539544,
  gravityMs2: 9.81978566305014}

/** Digest of `at` over 405 times, `secondsTo(1500)`, the lifetimes and the mass, as recorded from 0.33.0 (98e7776). */
function digest(p: ShockPlume) {
  const times: number[] = []
  for (let i = 0; i <= 400; i++) times.push(10 ** (-3 + 12 * i / 400))
  times.push(0, 843.97, 844, 1e9, 2e9)
  const h = createHash('sha256')
  for (const t of times) h.update(JSON.stringify(p.at(t), (_k, v) => typeof v === 'number' ? Object.is(v, -0) ? '-0' : v.toString() : v))
  h.update(String(p.secondsTo(1500)) + p.lifetimeS + p.halfLifeS + p.massKg)
  return h.digest('hex').slice(0, 16)
}

test('the dome is bit for bit that of 0.33 with and without the new outputs', () => {
  const cases: [ShockPlumeImpact, string[]][] = [
    [OPENING, [platformDigest('7605a61b063fea96', 'cab6242b55f909e1'), platformDigest('c8ea250fd34786e4', 'ebf6b2ee74f4f5b6'), platformDigest('b3e61e7d79104f71', 'c59383e6fe2b8cf4')]],
    [{energyJ: 1e20, speedMs: 20000, gravityMs2: 9.8}, [platformDigest('3d3cb6bc6523e261', '45005745f6a35302'), platformDigest('3b46efff7e7dffca', '8a01b14d79bc1b77'), platformDigest('89121142585c4ae4', '0d5597d3e3850f1c')]],
    [{energyJ: 4e23, speedMs: 15000}, [platformDigest('4700a7416fb4096b', '099c530dda96d42d')]],
    [{energyJ: 1e18, speedMs: 5000, gravityMs2: 1.6, share: .3, expansion: .7}, [platformDigest('8f86ed2629e0ada6', '6b6e8635791fdd1f'), platformDigest('f83b476fe763e74b', 'd78788de1dfa7db2'), platformDigest('bf820ef65aa38036', '13d1a4c57deca739')]],
  ]
  for (const [impact, digests] of cases) [false, true, {mu: .41, minSpeed: .2}].slice(0, digests.length).forEach((fallback, k) => {
    expect(digest(shockPlume({...impact, fallback}))).toBe(digests[k])
    if (fallback) expect(digest(shockPlume({...impact, fallback, blanket: true}))).toBe(digests[k])
  })
})

/** Trapezoids over log-spaced times. */
const integral = (f: (t: number) => number, a: number, b: number, n = 20000) => {
  let sum = 0, prev = a, fp = f(a)
  for (let i = 1; i <= n; i++) {const t = a * (b / a) ** (i / n), ft = f(t); sum += .5 * (fp + ft) * (t - prev); prev = t; fp = ft}
  return sum
}

test('landedAt: the mass and enthalpy the fallback lands, closing the energy budget', () => {
  for (const impact of [OPENING, {energyJ: 1e20, speedMs: 20000, gravityMs2: 9.8}, {energyJ: 1e22, speedMs: 12000, gravityMs2: 3.7}]) {
    const p = shockPlume({...impact, fallback: true}), E0 = p.massKg * p.specificEnergy
    const first = 2 * .1 * p.expansionMs / impact.gravityMs2!
    expect(p.landedAt(.99 * first)).toMatchObject({massKg: 0, enthalpyJ: 0, rateKgS: 0})
    for (const share of [.2, .5, .9, .999, 1.5]) {
      const t = share * p.lifetimeS, l = p.landedAt(t), s = p.at(t)
      expect(l.massKg).toBe(p.massKg * (1 - p.aloftAt(t)))
      expect(l.enthalpyJ).toBeCloseTo(l.massKg * l.specificEnthalpy, -Math.log10(l.enthalpyJ) + 9)
      // Radiated by the dome + landed + still aloft = the starting enthalpy (the trapezoids within 0.2 %).
      const radiated = integral(x => p.at(x).luminosityW, 1e-3, t)
      expect(Math.abs((radiated + l.enthalpyJ + s.massAloftKg * l.landingEnthalpy) / E0 - 1)).toBeLessThan(2e-3)
      if (share < 1) {
        // The rate is −M d(aloft)/dt.
        const dt = 1e-4 * t, slope = p.massKg * (p.aloftAt(t - dt) - p.aloftAt(t + dt)) / (2 * dt)
        expect(l.rateKgS / slope).toBeCloseTo(1, 5)
      } else expect(l.rateKgS).toBe(0)
    }
  }
  // Nothing lands without fallback.
  expect(shockPlume(OPENING).landedAt(1e6)).toMatchObject({massKg: 0, enthalpyJ: 0, specificEnthalpy: 0, rateKgS: 0})
  expect(shockPlume(OPENING).blanket).toBeUndefined()
})

test('blanket: the landed layer keeps glowing past 2u/g and crusts over, with its energy budget closed', () => {
  const p = shockPlume({...OPENING, fallback: true, blanket: true}), b = p.blanket!, end = p.lifetimeS
  expect(b.radiusM).toBe(p.maxRadiusM)
  expect(b.at(.999 * b.startS).massKg).toBe(0)
  // Before the end the deposit buries the surface faster than a crust forms: fresh at the bulk temperature.
  const before = b.at(end - .5), after = b.at(end + .2)
  expect(before.surfaceK / before.bulkK).toBeGreaterThan(.9999)
  // The light (dome + blanket seen past it) drops at 2u/g to the bare blanket, which then crusts within seconds.
  const light = (t: number) => p.at(t).luminosityW + b.at(t).visibleLuminosityW
  const drop = light(end + 1e-3) / light(end - 1e-3)
  expect(drop).toBeGreaterThan(.4)
  expect(drop).toBeLessThan(.9)
  expect(after.surfaceK).toBeLessThan(after.bulkK)
  for (const [later, sooner] of [[end + 10, end + 1], [end + 600, end + 10], [end + 36000, end + 600]]) expect(light(later)).toBeLessThan(light(sooner))
  expect(light(end + 1800)).toBeGreaterThan(1e18)
  // Draper point after about 3.8 hours.
  const draper = b.secondsTo(798)
  expect(draper / 3600).toBeGreaterThan(3)
  expect(draper / 3600).toBeLessThan(5)
  expect(b.at(draper).surfaceK).toBeCloseTo(798, 3)
  // A point light with the visible luminosity.
  const light1 = blanketLight(p, end + 60, {x: 1, y: 2, z: 3}, 1000)!
  const watts = 4 * Math.PI * (light1.radius * 1000) ** 2 * light1.emissivity * STEFAN_BOLTZMANN * light1.temperatureK ** 4
  expect(watts / b.at(end + 60).visibleLuminosityW).toBeCloseTo(1, 9)
  expect([light1.x, light1.y, light1.z]).toEqual([1, 2, 3])
  expect(blanketLight(p, 10, {x: 0, y: 0}, 1)).toBeUndefined()
  expect(blanketLight(shockPlume({...OPENING, fallback: true}), end + 60, {x: 0, y: 0}, 1)).toBeUndefined()
  // The dome itself is dark from 2u/g, as in 0.33.
  expect(plumeLight(p, end + 60, {x: 0, y: 0}, {x: 1, y: 0}, 1)).toBeUndefined()
  // Energy: landed = radiated by the blanket + the bulk's enthalpy left, within 2 % (the table is interpolated across
  // the first landing, where a thin layer cools fast).
  for (const impact of [{energyJ: 1e22, speedMs: 12000, gravityMs2: 3.7}, {energyJ: 1e20, speedMs: 20000, gravityMs2: 9.8}]) {
    const q = shockPlume({...impact, fallback: true, blanket: true}), t = 30 * q.lifetimeS, s = q.blanket!.at(t)
    const radiated = integral(x => q.blanket!.at(x).luminosityW, q.blanket!.startS * (1 + 1e-9), t)
    expect(s.bulkK).toBeLessThan(2500)
    expect(Math.abs((radiated + s.massKg * 1200 * s.bulkK) / q.landedAt(t).enthalpyJ - 1)).toBeLessThan(.02)
  }
  // A smaller disc radiates less in all, and validation.
  const small = shockPlume({...OPENING, fallback: true, blanket: {radiusM: 3e6}}).blanket!.at(end + 600)
  expect(small.luminosityW).toBeLessThan(b.at(end + 600).luminosityW)
  expect(() => shockPlume({...OPENING, blanket: true})).toThrow(RangeError)
  expect(() => shockPlume({...OPENING, fallback: true, blanket: {radiusM: -1}})).toThrow(RangeError)
  expect(() => shockPlume({...OPENING, fallback: true, blanket: {material: {emissivity: 2}}})).toThrow(RangeError)
})

test('run({from}) shares one clock over runs: cut anywhere, the substeps of one-substep runs, slivers included', () => {
  for (const spatial of [false, true]) {
    const {bodies, passive} = ringed(6, 12, 8, spatial)
    // Debris gravity every 4 steps with align: the frame's last substeps are cut to the cycle, and 24 substeps of 1/120 s
    // sum to 0.19999999999999998, so each frame ends on substeps below the clock's resolution.
    const options: CollisionStepperOptions = {gravity: G, passiveIds: passive, merge: true, splitSpeed: Infinity, passiveGravity: {every: 4}}
    const run = {dt: 1 / 120, limit: false as const, align: true}
    const fast = createCollisionStepper(bodies, options), slow = createCollisionStepper(bodies, options)
    const rand = mulberry32(3)
    let slivers = 0, stalls = 0
    for (let frame = 0; frame < 40; frame++) {
      const seconds = .2
      // One-substep runs on the shared clock. (0.34 compared with the host summing `elapsed`; since 0.36 a run whose own
      // clock rounds to `seconds` on an align cut closes the cycle, which a summing host's runs never see.)
      let t = 0, guard = 0
      while (t < seconds && guard++ < 100) {
        const r = slow.run(seconds, {...run, maxSteps: 1, from: t})
        if (!r.steps) break
        if (r.lastDt < 1e-15) slivers++
        t = r.clock!
      }
      // Runs of a few substeps sharing the clock.
      let clock = 0
      while (clock < seconds) {
        const r = fast.run(seconds, {...run, from: clock, maxSteps: 1 + Math.floor(4 * rand())})
        if (r.stopped === 'stalled') stalls++
        if (!r.steps) break
        clock = r.stopped === 'done' ? seconds : r.clock!
      }
      expect(clock).toBe(t)
      same(fast.bodies(), slow.bodies())
      expect(fast.cycle).toEqual(slow.cycle)
      expect(fast.cycle!.phase).toBe(0)
    }
    expect(slivers).toBeGreaterThan(0)
    expect(stalls).toBe(0)
  }
  // Validation, and no `clock` without `from`.
  const s = createCollisionStepper(ringed(2, 0, 1, false).bodies, {gravity: G})
  for (const from of [-1, NaN, 120]) expect(() => s.run(60, {dt: 60, from})).toThrow(RangeError)
  expect(s.run(60, {dt: 60}).clock).toBeUndefined()
  expect(s.run(60, {dt: 30, from: 30})).toMatchObject({clock: 60, elapsed: 30, steps: 1})
})
