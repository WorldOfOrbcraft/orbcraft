import {afterEach, describe, expect, test} from 'bun:test'
import {mulberry32} from '../fixtures/random'
import {advanceCollisions, collisionAccelerations, createCollisionStepper, predictTrajectory, type CollisionOptions, type OrbitalBody} from '../../src/simulation/collisions'
import {contactSweep} from '../../src/simulation/contactSweep'
import {orbitalStepLimitReference, stepLimitSlots} from '../../src/simulation/orbitalStep'
import {createTimeIndex} from '../../src/content/timeindex'

// 0.39 (docs/releases.md 0.39.0): the time index by buckets, the step limit and the separation passes by cells (bit
// for bit the loops they replace), and `activeGravity: {tree, symmetric: true}`. tools/perf/collisions-0390.ts compares
// the collision paths with the 0.38 source and measures momentum; tools/perf/library.ts checks the time index's hash.

const exact = (value: unknown) => JSON.stringify(value, (_, v) => typeof v === 'number' && Object.is(v, -0) ? '-0' : v)
const saved = {...contactSweep}
afterEach(() => Object.assign(contactSweep, saved))

describe('time index', () => {
  const brute = (spans: ({older: number, younger: number} | null)[], older: number, younger: number) => {
    const out: number[] = []
    if (!(older >= younger)) return out
    spans.forEach((s, i) => {if (s && s.older >= s.younger && s.younger <= older && s.older >= younger) out.push(i)})
    return out
  }
  test('every distribution and query gives the matching positions in input order', () => {
    const random = mulberry32(39)
    const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)]
    let checks = 0
    for (const kind of ['short', 'points', 'heavy', 'nested', 'infinite', 'tiny', 'same', 'huge']) for (const count of [0, 1, 7, 300, 2500]) {
      const spans = Array.from({length: count}, (_, i) => {
        if (random() < 0.03) return null
        if (random() < 0.02) return {older: NaN, younger: 0}
        const y = kind === 'tiny' ? random() * 1e-9 : kind === 'huge' ? (random() - 0.5) * 1e308 : kind === 'same' ? 5 : Math.floor(random() * 1e4)
        const length = kind === 'points' || kind === 'same' ? 0 : kind === 'heavy' ? (random() < 0.9 ? random() * 20 : random() * 5e4)
          : kind === 'nested' ? (count - i) * 7 : kind === 'tiny' ? random() * 1e-10 : kind === 'huge' ? random() * 1e307 : random() * random() * 300
        if (kind === 'infinite' && random() < 0.3) return random() < 0.5 ? {older: Infinity, younger: y} : {older: y, younger: -Infinity}
        return {older: y + length, younger: y}
      })
      const index = createTimeIndex(spans, s => s)
      const probes = [() => Math.floor(random() * 1.2e4) - 1000, () => random() * 1e-9, () => (random() - 0.5) * 1e308, () => 5,
        () => pick([Infinity, -Infinity, NaN, 0, -0, Number.MAX_VALUE])]
      for (let q = 0; q < 120; q++) {
        const younger = pick(probes)(), older = random() < 0.5 ? younger : random() < 0.5 ? younger + random() * 40 : pick(probes)()
        expect(index.overlappingIndices(older, younger)).toEqual(brute(spans, older, younger))
        expect(index.at(younger)).toEqual(brute(spans, younger, younger).map(i => spans[i]))
        checks++
      }
    }
    expect(checks).toBe(40 * 120)
  })
})

describe('step limit by cells', () => {
  test('stepLimitSlots by cells equals the loop and orbitalStepLimitReference, bit for bit', () => {
    const random = mulberry32(390)
    let lowered = 0
    for (let round = 0; round < 400; round++) {
      const three = round % 2 === 1, count = 2 + Math.floor(random() * (round % 8 === 0 ? 700 : 90)), cap = count + 3
      const a = {x: new Float64Array(cap), y: new Float64Array(cap), z: three ? new Float64Array(cap) : null, vx: new Float64Array(cap),
        vy: new Float64Array(cap), vz: three ? new Float64Array(cap) : null, m: new Float64Array(cap), r: new Float64Array(cap)}
      const width = [100, 1e5, 2000][round % 3], speed = round % 5 === 2 ? 1e4 : 50
      for (let i = 0; i < cap; i++) {
        a.x[i] = (random() - 0.5) * width; a.y[i] = round % 7 === 3 ? 0 : (random() - 0.5) * width
        if (a.z) a.z[i] = (random() - 0.5) * width * 0.3
        a.vx[i] = (random() - 0.5) * speed; a.vy[i] = (random() - 0.5) * speed
        if (a.vz) a.vz[i] = (random() - 0.5) * speed
        // A few heavy bodies (a star), equal masses, coincident pairs.
        a.m[i] = random() < 0.02 ? 1e4 * random() : round % 5 === 3 ? 1 : random() * random() + 1e-9
        a.r[i] = random() * (round % 3 === 0 ? 5 : 3)
        if (i && random() < 0.03) {a.x[i] = a.x[i - 1]; a.y[i] = a.y[i - 1]; if (a.z) a.z[i] = a.z[i - 1]}
      }
      const slots = Array.from({length: cap}, (_, i) => i).sort(() => random() - 0.5).slice(0, count)
      const passive = random() < 0.5 ? Uint8Array.from({length: cap}, () => random() < 0.4 ? 1 : 0) : null
      const gravity = [1, 800000, 1e-3, 6.674e-11][round % 4], softening = random() < 0.5 ? 0 : random() * 2, limit = [1, 1 / 120, 100][round % 3]
      const run = () => {try {return stepLimitSlots(a, slots, count, passive, gravity, softening, limit)} catch (e) {return String(e)}}
      Object.assign(contactSweep, {cells: Infinity})
      const loop = run()
      Object.assign(contactSweep, {cells: 2})
      const cells = run()
      expect(Object.is(cells, loop)).toBe(true)
      const bodies: OrbitalBody[] = slots.map(i => ({id: i + 1, x: a.x[i], y: a.y[i], vx: a.vx[i], vy: a.vy[i], mass: a.m[i], radius: a.r[i] || 1e-9,
        ...(three ? {z: a.z![i], vz: a.vz![i]} : {})}))
      if (bodies.every((b, k) => b.radius === a.r[slots[k]])) {
        const reference = orbitalStepLimitReference(bodies, {gravity, softening, passiveIds: passive ? slots.filter(i => passive[i]).map(i => i + 1) : undefined}, limit)
        expect(Object.is(cells, reference)).toBe(true)
      }
      if (typeof cells === 'number' && cells < limit) lowered++
    }
    expect(lowered).toBeGreaterThan(100)
  })
  test('a stepper run with the step limit is the same with and without cells', () => {
    for (const depth of [false, true]) {
      const random = mulberry32(depth ? 8 : 9), bodies: OrbitalBody[] = [{id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: 5000, radius: 30, ...(depth ? {z: 0, vz: 0} : {})}]
      for (let i = 1; i < 300; i++) {
        const a = 300 + 3000 * random(), phase = 2 * Math.PI * random(), v = Math.sqrt(4000 * 5000 / a)
        bodies.push({id: i + 1, x: a * Math.cos(phase), y: a * Math.sin(phase), vx: -v * Math.sin(phase), vy: v * Math.cos(phase), mass: 0.01 + random() * 0.1, radius: 2 + 3 * random(),
          ...(depth ? {z: (random() - 0.5) * 50, vz: (random() - 0.5) * 5} : {})})
      }
      const options: CollisionOptions = {gravity: 4000, splitSpeed: 400, maxFragments: 3, passiveIds: bodies.slice(200).map(b => b.id), passiveContact: 'merge'}
      const run = () => {
        const stepper = createCollisionStepper(bodies, options)
        return exact([stepper.run(2, {dt: 0.05}), stepper.run(1, {dt: 0.05, limit: 'solid'}), stepper.bodies()])
      }
      Object.assign(contactSweep, {cells: Infinity})
      const reference = run()
      Object.assign(contactSweep, {cells: 2})
      expect(run()).toBe(reference)
    }
  })
})

describe('separation by cells', () => {
  // A packed field: 40 % of the bodies placed overlapping an earlier one, a few large ones, some fixed.
  function packed(count: number, seed: number, depth: boolean): OrbitalBody[] {
    const random = mulberry32(seed), out: OrbitalBody[] = [], width = Math.sqrt(count) * 25
    for (let i = 0; i < count; i++) {
      const radius = i % 50 === 7 ? 40 : 3 + 6 * random()
      let x = (random() - 0.5) * width, y = (random() - 0.5) * width, z = (random() - 0.5) * width / 3
      if (i && random() < 0.4) {
        const o = out[Math.floor(random() * i)], angle = 2 * Math.PI * random(), d = (o.radius + radius) * (0.3 + 0.6 * random())
        x = o.x + d * Math.cos(angle); y = o.y + d * Math.sin(angle); z = (o.z ?? 0) + d * (random() - 0.5)
      }
      out.push({id: i + 1, x, y, vx: 30 * (random() - 0.5), vy: 30 * (random() - 0.5), mass: radius ** 3, radius, ...(depth ? {z, vz: 10 * (random() - 0.5)} : {})})
    }
    return out
  }
  test('the passes by cells move the same pairs the same way as the loop, planar and in three dimensions', () => {
    for (const depth of [false, true]) for (const [count, options] of [
      [120, {gravity: 0, splitSpeed: Infinity}], [400, {gravity: 20, splitSpeed: Infinity, fixedIds: [3, 9, 27, 81]}],
      [300, {gravity: 5, splitSpeed: 25, maxFragments: 4, fragments: 'keep'}], [250, {gravity: 0, merge: true, splitSpeed: Infinity}],
    ] as [number, CollisionOptions][]) {
      const bodies = packed(count, count + Number(depth), depth)
      const run = () => {
        const steps: unknown[] = []
        let state = bodies
        for (let k = 0; k < 3; k++) {const step = advanceCollisions(state, 1 / 60, options); state = step.bodies; steps.push(step)}
        const stepper = createCollisionStepper(bodies, options)
        return exact([steps, stepper.run(0.2, {dt: 1 / 60}), stepper.bodies(), predictTrajectory(bodies, bodies[1].id, 1 / 60, 20, options)])
      }
      Object.assign(contactSweep, {cells: Infinity})
      const reference = run()
      Object.assign(contactSweep, {cells: 2})
      expect(run()).toBe(reference)
    }
  })
})

describe('activeGravity {tree, symmetric}', () => {
  function scene(count: number, seed: number, depth: boolean, clusters: boolean): OrbitalBody[] {
    const random = mulberry32(seed), out: OrbitalBody[] = [], width = 400 * Math.sqrt(count)
    const centres = Array.from({length: 4}, () => [random() * width, random() * width * 0.6, random() * width * 0.2])
    for (let i = 0; i < count; i++) {
      const radius = 3 + 9 * random(), c = centres[i % 4], spread = clusters ? width / 30 : width
      const x = clusters ? c[0] + spread * (random() - 0.5) : random() * width, y = clusters ? c[1] + spread * (random() - 0.5) : random() * width * 0.6
      const body: OrbitalBody = {id: i + 1, x, y, vx: 200 * (random() - 0.5), vy: 200 * (random() - 0.5), mass: (radius / 5) ** 3 * (0.2 + random()), radius}
      if (depth) {body.z = clusters ? c[2] + spread * (random() - 0.5) : random() * width * 0.2; body.vz = 100 * (random() - 0.5)}
      out.push(body)
    }
    return out
  }
  const G = 2000
  test('the net force is rounding, the error stays within the bound, theta 0 is the pair sum', () => {
    for (const depth of [false, true]) for (const clusters of [false, true]) for (const softening of [0, 4]) {
      const bodies = scene(300, 3 + Number(depth) + 2 * Number(clusters), depth, clusters), options: CollisionOptions = {gravity: G, softening}
      const reference = collisionAccelerations(bodies, options)
      const scale = bodies.map(a => bodies.reduce((s, b) => a === b ? s : s + G * b.mass /
        (Math.max((b.x - a.x) ** 2 + (b.y - a.y) ** 2 + ((b.z ?? 0) - (a.z ?? 0)) ** 2, (a.radius + b.radius) ** 2) + softening ** 2), 0))
      for (const theta of [0, 0.3, 0.7, 1.5]) {
        const one = collisionAccelerations(bodies, {...options, activeGravity: {tree: theta}})
        const both = collisionAccelerations(bodies, {...options, activeGravity: {tree: theta, symmetric: true}})
        let nx = 0, ny = 0, nz = 0, sum = 0, oneNet = 0
        {
          let ox = 0, oy = 0, oz = 0
          for (let i = 0; i < bodies.length; i++) {const m = bodies[i].mass; ox += m * one.ax[i]; oy += m * one.ay[i]; oz += m * (one.az?.[i] ?? 0)}
          oneNet = Math.hypot(ox, oy, oz)
        }
        for (let i = 0; i < bodies.length; i++) {
          const m = bodies[i].mass, ax = both.ax[i], ay = both.ay[i], az = both.az?.[i] ?? 0
          nx += m * ax; ny += m * ay; nz += m * az; sum += m * Math.hypot(ax, ay, az)
          const error = Math.hypot(ax - reference.ax[i], ay - reference.ay[i], az - (reference.az?.[i] ?? 0))
          expect(error).toBeLessThanOrEqual(both.bound![i] + 1e-12 * scale[i])
          if (theta === 0) expect(both.bound![i]).toBe(0)
        }
        expect(Math.hypot(nx, ny, nz)).toBeLessThan(1e-13 * sum)
        if (theta >= 0.7) expect(oneNet).toBeGreaterThan(1e3 * Math.hypot(nx, ny, nz))
        if (theta === 0) expect(exact(both)).toBe(exact(one))
      }
    }
  })
  test('a stepper run keeps its momentum; symmetric is validated and off by default', () => {
    const bodies = scene(400, 12, true, true), options: CollisionOptions = {gravity: G, splitSpeed: Infinity}
    const momentum = (list: readonly OrbitalBody[]) => list.reduce((p, b) => [p[0] + b.mass * b.vx, p[1] + b.mass * b.vy, p[2] + b.mass * (b.vz ?? 0), p[3] + b.mass * Math.hypot(b.vx, b.vy, b.vz ?? 0)], [0, 0, 0, 0])
    const p0 = momentum(bodies)
    const drift = (activeGravity: CollisionOptions['activeGravity']) => {
      const stepper = createCollisionStepper(bodies, {...options, activeGravity})
      stepper.run(1, {dt: 1 / 60, limit: false})
      const p1 = momentum(stepper.bodies())
      return Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]) / p0[3]
    }
    const symmetric = drift({tree: 1, symmetric: true}), oneSided = drift({tree: 1})
    expect(symmetric).toBeLessThan(1e-13)
    expect(oneSided).toBeGreaterThan(1e3 * symmetric)
    expect(exact(collisionAccelerations(bodies, {...options, activeGravity: {tree: 0.5, symmetric: false}}))).toBe(exact(collisionAccelerations(bodies, {...options, activeGravity: {tree: 0.5}})))
    for (const bad of [{tree: 0.5, symmetric: 1}, {tree: 0.5, symmetric: 'yes'}] as never[]) expect(() => collisionAccelerations(bodies, {activeGravity: bad})).toThrow(RangeError)
    const a = exact(predictTrajectory(bodies, 1, 1 / 60, 30, {...options, activeGravity: {tree: 0.7, symmetric: true}}))
    expect(exact(predictTrajectory(bodies, 1, 1 / 60, 30, {...options, activeGravity: {tree: 0.7, symmetric: true}}))).toBe(a)
  })
})
