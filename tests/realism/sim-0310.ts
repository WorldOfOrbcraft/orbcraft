import {resolve} from 'node:path'
import {pathToFileURL, fileURLToPath} from 'node:url'

// Before/after measurements of docs/sim-0310.md. Same inputs through the 0.30 sources and this tree in one process,
// with bitwise comparisons of the outputs.
//
//   git archive c430b43 src | tar -x -C .local && mv .local/src .local/base-0300-src
//   bun tests/realism/sim-0310.ts [--base .local/base-0300-src] [--frames 200] [--only run,cycle,disruption,cooling,move,tide,fireball,default]
const root = fileURLToPath(new URL('../../', import.meta.url))
const arg = (name: string, fallback: string) => {const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback}
const base = resolve(root, arg('--base', '.local/base-0300-src')), here = resolve(root, 'src')
const frames = Number(arg('--frames', '200'))
const only = new Set(arg('--only', 'run,cycle,disruption,cooling,move,tide,fireball,default').split(','))
const load = async <T>(dir: string, file: string): Promise<T> => import(pathToFileURL(resolve(dir, file)).href) as Promise<T>
type Collisions = typeof import('../../src/simulation/collisions')
type Step = typeof import('../../src/simulation/orbitalStep')
type Motion = typeof import('../../src/simulation/impactMotion')
type Body = import('../../src/simulation/collisions').OrbitalBody
type Options = import('../../src/simulation/collisions').CollisionStepperOptions
type Stepper = import('../../src/simulation/collisions').CollisionStepper
const [oldC, newC, oldS, newS, oldM, newM, random] = await Promise.all([
  load<Collisions>(base, 'simulation/collisions.ts'), load<Collisions>(here, 'simulation/collisions.ts'),
  load<Step>(base, 'simulation/orbitalStep.ts'), load<Step>(here, 'simulation/orbitalStep.ts'),
  load<Motion>(base, 'simulation/impactMotion.ts'), load<Motion>(here, 'simulation/impactMotion.ts'),
  load<typeof import('../../src/core/random')>(here, 'core/random.ts'),
])

const G = 6.674e-11, ME = 5.972e24, RE = 6.371e6
const stats = (t: number[]) => {const s = [...t].sort((a, b) => a - b); return {median: s[Math.floor(s.length / 2)], p95: s[Math.floor(s.length * .95)]}}
const fmt = (t: number[], digits = 3) => {const {median, p95} = stats(t); return `${median.toFixed(digits)} ms (p95 ${p95.toFixed(digits)})`}
const mean = (t: number[]) => t.reduce((a, b) => a + b, 0) / t.length
function digest(list: readonly Body[]) {
  const f = new Float64Array(list.length * 8)
  list.forEach((b, i) => f.set([b.id, b.x, b.y, b.z ?? 0, b.vx, b.vy, b.vz ?? 0, b.mass], i * 8))
  let h = 2166136261
  for (const byte of new Uint8Array(f.buffer)) h = Math.imul(h ^ byte, 16777619)
  return (h >>> 0).toString(16)
}

/** The Doomsday debris cloud (sim-0300.ts): Earth and `count` passive basalt pieces in a clump circling at 18,500 km. */
function clump(count: number, fraction = .032, spread = 6.5e6, seed = 7): {bodies: Body[], passive: number[]} {
  const rand = random.mulberry32(seed), a = 1.85e7, v = Math.sqrt(G * ME / a), m = fraction * ME / count
  const radius = Math.cbrt(3 * m / (4 * Math.PI * 3000))
  const bodies: Body[] = [{id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: ME, radius: RE}]
  for (let k = 0; k < count; k++) {
    let x = 0, y = 0, z = 0
    do {x = 2 * rand() - 1; y = 2 * rand() - 1; z = 2 * rand() - 1} while (x * x + y * y + z * z > 1)
    bodies.push({id: 10 + k, x: a + spread * x, y: spread * y, z: spread * z * .5, vx: 150 * (2 * rand() - 1), vy: v + 150 * (2 * rand() - 1), vz: 150 * (2 * rand() - 1),
      mass: m, radius})
  }
  return {bodies, passive: bodies.slice(1).map(b => b.id)}
}
/** Earth, the Moon and `count` passive pieces from 1.5 to 4 Earth radii (the ring of sim-0300.ts). */
function ring(count: number, seed = 1): {bodies: Body[], passive: number[]} {
  const rand = random.mulberry32(seed)
  const bodies: Body[] = [{id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: ME, radius: RE},
    {id: 2, x: 3.844e8, y: 0, z: 0, vx: 0, vy: 1022, vz: 0, mass: 7.35e22, radius: 1.737e6}]
  for (let k = 0; k < count; k++) {
    const r = RE * (1.5 + 2.5 * rand()), a = 2 * Math.PI * rand(), v = Math.sqrt(G * ME / r) * (.85 + .3 * rand())
    bodies.push({id: 10 + k, x: r * Math.cos(a), y: r * Math.sin(a), z: (rand() - .5) * 2e5, vx: -v * Math.sin(a), vy: v * Math.cos(a), vz: (rand() - .5) * 50,
      mass: 1e17 * (1 + 9 * rand()), radius: 3e4 + 3e4 * rand()})
  }
  return {bodies, passive: bodies.slice(2).map(b => b.id)}
}
/** Interleaved rounds, so that load drift on the machine hits every variant alike. */
function rounds<T extends {times: number[]}>(variants: (() => T)[], count = 5): T[] {
  for (const v of variants) v()
  const all: T[][] = variants.map(() => [])
  for (let r = 0; r < count; r++) variants.forEach((v, k) => all[k].push(v()))
  return all.map(list => ({...list[0], times: list.flatMap(x => x.times)}))
}

// ---- 1. run: the whole frame inside the stepper ----
if (only.has('run')) {
  const {bodies, passive} = clump(300)
  const options: Options = {gravity: G, passiveIds: passive, passiveGravity: {every: 4}}
  for (const [label, seconds] of [['1x', 30], ['12x', 360]] as const) {
    console.log(`## 1. ${frames} frames of ${seconds} s in substeps of at most 15 s, Doomsday clump (301 bodies, every 4), limit without passive pairs`)
    // 0.30 host loop (Doomsday's): per substep the bodies out for the limit, step() and a write-back into the save.
    const hostLoop = () => {
      const s = oldC.createCollisionStepper(bodies, options), save = new Map<number, Body>(), times: number[] = []
      for (let f = 0; f < frames; f++) {
        const t0 = performance.now()
        let t = 0
        while (t < seconds) {
          const remaining = seconds - t
          const h = oldS.orbitalStepLimit(s.bodies(), {gravity: G, passiveIds: passive}, Math.min(15, remaining))
          for (const b of s.step(h).bodies) save.set(b.id, b)
          t = h === remaining ? seconds : t + h
        }
        times.push(performance.now() - t0)
      }
      return {times, end: digest(s.bodies())}
    }
    // 0.30 lean host loop: advance() and only the limit's copy per substep.
    const leanLoop = () => {
      const s = oldC.createCollisionStepper(bodies, options), save = new Map<number, Body>(), times: number[] = []
      for (let f = 0; f < frames; f++) {
        const t0 = performance.now()
        let t = 0
        while (t < seconds) {
          const remaining = seconds - t
          const h = oldS.orbitalStepLimit(s.bodies(), {gravity: G, passiveIds: passive}, Math.min(15, remaining))
          s.advance(h)
          t = h === remaining ? seconds : t + h
        }
        for (const b of s.bodies()) save.set(b.id, b)
        times.push(performance.now() - t0)
      }
      return {times, end: digest(s.bodies())}
    }
    const runLoop = () => {
      const s = newC.createCollisionStepper(bodies, options), save = new Map<number, Body>(), times: number[] = []
      let steps = 0
      for (let f = 0; f < frames; f++) {
        const t0 = performance.now()
        steps += s.run(seconds, {dt: 15, limit: 'solid'}).steps
        for (const b of s.bodies()) save.set(b.id, b)
        times.push(performance.now() - t0)
      }
      return {times, end: digest(s.bodies()), steps}
    }
    const [host, lean, run] = rounds<{times: number[], end: string, steps?: number}>([hostLoop, leanLoop, runLoop])
    console.log(`0.30 host loop, step() + write-back per substep ${fmt(host.times)} mean ${mean(host.times).toFixed(3)} state ${host.end}`)
    console.log(`0.30 host loop, advance() per substep           ${fmt(lean.times)} mean ${mean(lean.times).toFixed(3)} state ${lean.end} equal ${lean.end === host.end}`)
    console.log(`0.31 run(), one write-back per frame            ${fmt(run.times)} mean ${mean(run.times).toFixed(3)} state ${run.end} equal ${run.end === host.end}, ${(run.steps! / frames).toFixed(1)} substeps per frame (${label})`)
  }
}

// ---- 2. The open cycle as state: every K at 1x without whole-cycle runs ----
if (only.has('cycle')) {
  const {bodies, passive} = clump(300), count = 600
  console.log(`## 2. 1x frames of 30 s for 5 h (${count} frames), Doomsday clump (301 bodies), the save passed back every frame`)
  const full = {gravity: G, passiveIds: passive}, every = {...full, passiveGravity: {every: 4}} as Options
  // Each variant syncs the host's save every frame, as Doomsday does.
  const play = (C: Collisions, o: Options, sub: number, withCycle: boolean) => () => {
    const s = C.createCollisionStepper(bodies, o) as Stepper, times: number[] = []
    let state: Body[] = bodies, cycle = withCycle ? s.cycle : undefined
    for (let f = 0; f < count; f++) {
      const t0 = performance.now()
      s.sync(state, withCycle ? {cycle} : {})
      for (let k = 0; k < sub; k++) s.advance(30 / sub)
      state = s.bodies()
      if (withCycle) cycle = s.cycle
      times.push(performance.now() - t0)
    }
    return {times, end: state}
  }
  const [fullRun, wholeCycles, midCycle] = rounds<{times: number[], end: Body[]}>([
    play(oldC, full, 2, false), play(oldC, every, 4, false), play(newC, every, 2, true)], 3)
  // The same every-4 run without any save round trip.
  const plain = newC.createCollisionStepper(bodies, every)
  for (let f = 0; f < count; f++) {plain.advance(15); plain.advance(15)}
  const truth = fullRun.end
  const dev = (end: Body[]) => {let s = 0; for (let i = 1; i < end.length; i++) s += Math.hypot(end[i].x - truth[i].x, end[i].y - truth[i].y, (end[i].z ?? 0) - (truth[i].z ?? 0)); return s / (end.length - 1) / 1e3}
  console.log(`0.30 full, 2 x 15 s (Doomsday at 1x)               ${fmt(fullRun.times)} mean ${mean(fullRun.times).toFixed(3)}`)
  console.log(`0.30 every 4 in whole cycles, 4 x 7.5 s           ${fmt(wholeCycles.times)} mean ${mean(wholeCycles.times).toFixed(3)} mean dev ${dev(wholeCycles.end).toFixed(1)} km`)
  console.log(`0.31 every 4, 2 x 15 s, cycle saved and synced    ${fmt(midCycle.times)} mean ${mean(midCycle.times).toFixed(3)} mean dev ${dev(midCycle.end).toFixed(1)} km; ` +
    `equal to the run without saves ${digest(midCycle.end) === digest(plain.bodies())}`)
  // A fresh stepper loaded from the save every frame (a load, not a kept stepper).
  const loaded = (() => {
    let state: Body[] = bodies, cycle = newC.createCollisionStepper(bodies, every).cycle, nextId = 0
    for (let f = 0; f < 60; f++) {
      const s = newC.createCollisionStepper(state, {...every, cycle, ...(nextId ? {firstFragmentId: nextId} : {})})
      s.advance(15); s.advance(15); s.advance(15)
      state = s.bodies(); cycle = s.cycle; nextId = s.nextId
    }
    const ref = newC.createCollisionStepper(bodies, every)
    for (let k = 0; k < 180; k++) ref.advance(15)
    return digest(state) === digest(ref.bodies())
  })()
  console.log(`0.31 a new stepper from each save (3 substeps per frame, never on a boundary), 60 frames: equal ${loaded}`)
}

// ---- 3. disruption: the law gives only the masses ----
if (only.has('disruption')) {
  console.log('## 3. Doomsday opening: a Mars-sized body into Earth at 9 km/s, 45 degrees, splitSpeed 5 km/s, 12 pieces at most')
  const earth: Body = {id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: ME, radius: RE}
  const mars: Body = {id: 2, x: 7e6, y: 7e6, z: 0, vx: -9e3 / Math.SQRT2, vy: -9e3 / Math.SQRT2 + 3e3, vz: 0, mass: 6.42e23, radius: 3.39e6}
  const describe = (label: string, C: Collisions, o: Options) => {
    const hit = C.advanceCollisions([earth, mars], 1200, {gravity: G, splitSpeed: 5e3, maxFragments: 12, ...o}).impacts[0]
    const total = ME + mars.mass, top = hit.fragments.map(f => f.mass / total).sort((a, b) => b - a)
    console.log(`${label}: ${hit.kind}${hit.disruption ? `, regime ${hit.disruption.regime}, Q/Q* ${(hit.disruption.specificEnergy / hit.disruption.threshold).toExponential(2)}, largest ${hit.disruption.largestFraction.toFixed(4)}` : ''}` +
      `${hit.fragments.length ? `, ${hit.fragments.length} pieces, shares ${top.slice(0, 3).map(x => x.toFixed(4)).join(' / ')}${hit.remnant !== undefined ? `, remnant #${hit.remnant}` : ''}` : ''}`)
  }
  describe('0.30 speed rules (splitSpeed)', oldC, {})
  describe('0.30 disruption: true', oldC, {disruption: true})
  describe('0.30 disruption {escapeSpeed: 0}', oldC, {disruption: {escapeSpeed: 0}})
  describe("0.31 disruption {outcome: 'speed', remnant: true}", newC, {disruption: {outcome: 'speed', remnant: true}})
  // At 8.3 km/s (Doomsday's measured contact speed) the law merges.
  mars.vx = -8.3e3 / Math.SQRT2; mars.vy = -8.3e3 / Math.SQRT2 + 3e3
  console.log('at 8.3 km/s:')
  describe('0.30 disruption: true', oldC, {disruption: true})
  describe("0.31 disruption {outcome: 'speed', remnant: true}", newC, {disruption: {outcome: 'speed', remnant: true}})
}

// ---- 4. Cooling on a clock of game units ----
if (only.has('cooling')) {
  const unit = 1800, km = 1e3
  console.log(`## 4. createImpactDebris on a clock of ${unit} s units and km lengths: Doomsday's wrapper (0.30) against secondsPerUnit (0.31)`)
  const {radiativeCooling} = await load<typeof import('../../src/physics/radiativeCooling')>(here, 'physics/radiativeCooling.ts')
  const earth: Body = {id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: ME, radius: RE / km}
  const mars: Body = {id: 2, x: 7e3, y: 7e3, z: 0, vx: -9 * unit / Math.SQRT2, vy: (-9 / Math.SQRT2 + 3) * unit, vz: 0, mass: 6.42e23, radius: 3390}
  const hit = newC.advanceCollisions([earth, mars], 1, {gravity: 0, splitSpeed: 1, maxFragments: 24, captureContact: true}).impacts[0]
  // Doomsday's src/art/cooling.ts: one curve per quarter octave of the radius in metres, read in seconds.
  const cache = new Map<number, ReturnType<typeof radiativeCooling>>()
  const wrapped = (f: {radius?: number}) => {
    const bucket = Math.round(4 * Math.log2(f.radius! * km))
    let c = cache.get(bucket)
    if (!c) cache.set(bucket, c = radiativeCooling({temperatureK: 2000, radiusM: 2 ** (bucket / 4), meltFraction: 1, surface: 'crust'}))
    return {at: (t: number) => c!.at(t * unit), secondsTo: (k: number) => c!.secondsTo(k) / unit}
  }
  let worst = 0, n = 0
  const tb: number[] = [], ta: number[] = []
  for (const f of hit.fragments) {
    // A pair per fragment: records that expire on the way forward do not come back.
    const before = oldM.createImpactDebris<Body>({cooling: {curve: wrapped}}), after = newM.createImpactDebris<Body>({cooling: {metresPerUnit: km, secondsPerUnit: unit}})
    before.add(hit, earth, mars, 1, 0); after.add(hit, earth, mars, 1, 0)
    const at = after.fragment(f.id)!.revealAt
    for (const minutes of [0, 10, 30, 60, 90]) {
      const t = at + minutes * 60 / unit
      before.sync(t); after.sync(t)
      const a = before.fragment(f.id), b = after.fragment(f.id)
      if (!a || !b) {if (a || b) worst = Infinity; continue}
      worst = Math.max(worst, Math.abs(a.surfaceK! - b.surfaceK!), Math.abs(a.heat - b.heat)); n++
      let t0 = performance.now(); for (let k = 0; k < 200; k++) before.fragment(f.id); tb.push((performance.now() - t0) / 200)
      t0 = performance.now(); for (let k = 0; k < 200; k++) after.fragment(f.id); ta.push((performance.now() - t0) / 200)
    }
  }
  console.log(`${hit.fragments.length} fragments, ${n} reads: largest difference in surface K or heat ${worst}; fragment() wrapper ${fmt(tb, 5)}, secondsPerUnit ${fmt(ta, 5)}`)
}

// ---- 5. radiativeCooling moved to orbcraft/physics ----
if (only.has('move')) {
  const [oldGpu, newGpu, phys] = await Promise.all([load<typeof import('../../src/gpu/radiativeCooling')>(base, 'gpu/radiativeCooling.ts'),
    load<typeof import('../../src/gpu/radiativeCooling')>(here, 'gpu/radiativeCooling.ts'), load<typeof import('../../src/physics')>(here, 'physics/index.ts')])
  const [oldSurface, newSurface] = await Promise.all([load<typeof import('../../src/gpu/physicalSurface')>(base, 'gpu/physicalSurface.ts'), load<typeof import('../../src/gpu/physicalSurface')>(here, 'gpu/physicalSurface.ts')])
  let equal = true, reads = 0
  for (const radiusM of [.05, 3, 4e3, 3.6e6]) for (const surface of ['lumped', 'crust'] as const) {
    const a = oldGpu.radiativeCooling({temperatureK: 2000, radiusM, meltFraction: 1, surface}), b = phys.radiativeCooling({temperatureK: 2000, radiusM, meltFraction: 1, surface})
    for (let t = 1e-3; t < 1e12; t *= 3.7) {const x = a.at(t), y = b.at(t); equal &&= Object.is(x.surfaceK, y.surfaceK) && Object.is(x.bulkK, y.bulkK); reads++}
    equal &&= Object.is(a.secondsTo(900), b.secondsTo(900))
  }
  for (let k = 100; k < 1e5; k *= 1.3) {const x = oldSurface.thermalRadiance(k), y = phys.thermalRadiance(k); equal &&= x.every((v, i) => Object.is(v, y[i])); reads++}
  console.log(`## 5. radiativeCooling and thermalRadiance, 0.30 gpu against 0.31 physics: ${reads} reads equal ${equal}; GLSL equal ${oldSurface.surfaceResponseGLSL === newSurface.surfaceResponseGLSL}; ` +
    `gpu path is the physics function ${newGpu.radiativeCooling === phys.radiativeCooling}`)
}

// ---- 6. Equilibrium tide ----
if (only.has('tide')) {
  const {equilibriumTide, LOVE_H2, elasticLoveNumbers} = await load<typeof import('../../src/physics/tide')>(here, 'physics/tide.ts')
  const MM = 7.342e22, RM = 1.7374e6
  console.log('## 6. Tide on the Moon raised by Earth (Doomsday: fluid 3.75 q capped at 3.75 / 2.44^3)')
  const moonElastic = elasticLoveNumbers(6.5e10, 3344, RM).h2
  for (const dRE of [60.3, 20, 10, 5, 3.5, 2.5]) {
    const d = dRE * RE, q = ME / MM * (RM / d) ** 3, doomsday = Math.min(3.75 * q, 3.75 / 2.44 ** 3)
    const fluid = equilibriumTide({x: 0, y: 0, mass: MM, radius: RM}, {x: d, y: 0, mass: ME}, {capAtRoche: true})
    const moon = equilibriumTide({x: 0, y: 0, mass: MM, radius: RM}, {x: d, y: 0, mass: ME}, {h2: LOVE_H2.moon})
    const elastic = equilibriumTide({x: 0, y: 0, mass: MM, radius: RM}, {x: d, y: 0, mass: ME}, {h2: moonElastic})
    console.log(`${dRE} R_E: Doomsday ${doomsday.toExponential(3)}; fluid capped ${fluid.elongation.toExponential(3)} (${fluid.regime}); h2 = 0.0371 ${moon.elongation.toExponential(3)}, bulge ${moon.bulge.toFixed(1)} m; ` +
      `elastic h2 = ${moonElastic.toFixed(3)} ${elastic.elongation.toExponential(3)}; c/a fluid ${fluid.ratios[1].toFixed(3)}`)
  }
  const earth = equilibriumTide({x: 0, y: 0, mass: ME, radius: RE}, {x: 3.844e8, y: 0, mass: MM}, {h2: LOVE_H2.earth})
  console.log(`Earth from the Moon, h2 = 0.6078: bulge ${earth.bulge.toFixed(3)} m, (a - c) = ${(earth.semiaxes[0] - earth.semiaxes[2]).toFixed(3)} m`)
}

// ---- 7. Fireballs ----
if (only.has('fireball')) {
  console.log('## 7. fireballs() of the Doomsday opening (Mars-sized body into Earth at 9 km/s, 45 degrees), seconds clock')
  const earth: Body = {id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: ME, radius: RE}
  const mars: Body = {id: 2, x: 7e6, y: 7e6, z: 0, vx: -9e3 / Math.SQRT2, vy: -9e3 / Math.SQRT2 + 3e3, vz: 0, mass: 6.42e23, radius: 3.39e6}
  const hit = newC.advanceCollisions([earth, mars], 1200, {gravity: 0, splitSpeed: 1e3, maxFragments: 24, captureContact: true}).impacts[0]
  const debris = newM.createImpactDebris<Body>()
  debris.add(hit, earth, mars, 1, 0)
  const life = newM.fractureLife(RE, hit.normalSpeed, newM.fragmentSeparation(hit.fragments), hit.speed)
  console.log(`Earth shell life ${(life / 60).toFixed(1)} min`)
  const times: number[] = []
  for (const p of [.01, .05, .1, .2, .3, .5, .7, .9]) {
    debris.sync(p * life)
    const t0 = performance.now(); for (let k = 0; k < 100; k++) debris.fireballs(); times.push((performance.now() - t0) / 100)
    const light = debris.fireballs().find(l => l.id === 1)
    if (!light) {console.log(`progress ${p}: none`); continue}
    // The shell drifts with the pair's centre of mass from Earth's contact position.
    const drift = newM.impactDrift(hit.incoming![0], hit.incoming![1])!, t = p * life
    const along = Math.hypot(light.x - hit.incoming![0].x - drift.x * t, light.y - hit.incoming![0].y - drift.y * t, light.z - (hit.incoming![0].z ?? 0) - drift.z * t)
    console.log(`progress ${p} (${(p * life / 60).toFixed(1)} min): chord ${light.chord.toFixed(2)} R, area ${(light.area / 1e12).toFixed(2)} Mm^2, light radius ${(light.radius / 1e3).toFixed(0)} km, ` +
      `${light.temperatureK.toFixed(0)} K, ${(along / 1e3).toFixed(0)} km from the shell centre`)
  }
  console.log(`fireballs() with ${debris.fireballs().length} lights: ${fmt(times, 4)}`)
}

// ---- Defaults: 0.30 and 0.31 agree bit for bit ----
if (only.has('default')) {
  console.log('## defaults: 0.30 = 0.31')
  const {bodies, passive} = ring(299)
  for (const extra of [{}, {passiveGravity: 'sources'}, {passiveContact: 'merge'}, {disruption: true, splitSpeed: 1e3}, {passiveGravity: {every: 4}},
    {disruption: {remnant: true}, fragments: 'passive', splitSpeed: 1e3}] as Options[]) {
    const o: Options = {gravity: G, passiveIds: passive, ...extra}
    let a = bodies, b = bodies
    for (let n = 0; n < 200; n++) {a = oldC.advanceCollisions(a, 30, o).bodies; b = newC.advanceCollisions(b, 30, o).bodies}
    const sa = oldC.createCollisionStepper(bodies, o), sb = newC.createCollisionStepper(bodies, o)
    for (let n = 0; n < 200; n++) {sa.advance(30); sb.advance(30); if (n % 50 === 7) {sa.sync(sa.bodies()); sb.sync(sb.bodies())}}
    console.log(`${JSON.stringify(extra)}: advanceCollisions ${digest(a)} ${digest(a) === digest(b)}, stepper ${digest(sa.bodies())} ${digest(sa.bodies()) === digest(sb.bodies())}`)
  }
  // Debris with a cooling model and no secondsPerUnit.
  const {radiativeCooling} = await load<typeof import('../../src/gpu/radiativeCooling')>(base, 'gpu/radiativeCooling.ts')
  const earth: Body = {id: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, mass: ME, radius: RE}
  const mars: Body = {id: 2, x: 7e6, y: 7e6, z: 0, vx: -9e3 / Math.SQRT2, vy: -9e3 / Math.SQRT2 + 3e3, vz: 0, mass: 6.42e23, radius: 3.39e6}
  const hit = newC.advanceCollisions([earth, mars], 1200, {gravity: 0, splitSpeed: 1e3, maxFragments: 24}).impacts[0]
  const pairs = [[oldM.createImpactDebris<Body>({cooling: {model: radiativeCooling, metresPerUnit: 1}}), newM.createImpactDebris<Body>({cooling: {model: radiativeCooling, metresPerUnit: 1}})],
    [oldM.createImpactDebris<Body>(), newM.createImpactDebris<Body>()]]
  let equal = true
  for (const [a, b] of pairs) {
    a.add(hit, earth, mars, 1, 0); b.add(hit, earth, mars, 1, 0)
    for (let t = 0; t < 2e4; t += 137) {
      a.sync(t); b.sync(t)
      for (const f of hit.fragments) equal &&= JSON.stringify(a.fragment(f.id)) === JSON.stringify(b.fragment(f.id))
      const poses: string[][] = [[], []]
      a.draw(v => v, p => poses[0].push(JSON.stringify(p))); b.draw(v => v, p => poses[1].push(JSON.stringify(p)))
      equal &&= poses[0].join() === poses[1].join()
    }
  }
  console.log(`createImpactDebris fragment() and draw(), with and without cooling, 146 times x ${hit.fragments.length} fragments: equal ${equal}`)
}
