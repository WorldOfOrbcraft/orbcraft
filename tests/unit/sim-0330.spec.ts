import {expect, test} from 'bun:test'
import {createHash} from 'node:crypto'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mulberry32} from '../fixtures/random'
import {createCollisionStepper, type CollisionRunOptions, type CollisionStepperOptions, type CollisionWatch, type CollisionWatchHit,
  type OrbitalBody} from '../../src/simulation/collisions'
import {shockPlume, SILICATE_PLUME} from '../../src/physics/shockPlume'
import * as physics from '../../src/physics'
import {bundleNotices} from '../../tools/packs/bundle-notices.mjs'
import {stageAtlasPacks} from '../../tools/packs/stage-atlas.mjs'

// 0.33 simulation line: Doomsday library needs of the 0.32 round (docs/releases.md, 0.33.0).
const G = 6.674e-11, ME = 5.972e24, RE = 6.371e6

const same = (a: readonly OrbitalBody[], b: readonly OrbitalBody[]) => {
  expect(a.length).toBe(b.length)
  for (let i = 0; i < a.length; i++) for (const key of ['id', 'x', 'y', 'z', 'vx', 'vy', 'vz', 'mass', 'radius'] as const)
    if (!Object.is(a[i][key], b[i][key])) throw new Error(`body ${i} (${a[i].id}) ${key}: ${a[i][key]} != ${b[i][key]}`)
}

/** A planet, `solids` moons on crossing, eccentric orbits (they merge on contact) and `pieces` passive pieces. */
function swarm(solids: number, pieces: number, seed: number, spatial: boolean): {bodies: OrbitalBody[], passive: number[]} {
  const rand = mulberry32(seed)
  const bodies: OrbitalBody[] = [{id: 1, x: 0, y: 0, vx: 0, vy: 0, mass: ME, radius: RE, ...(spatial ? {z: 0, vz: 0} : {})}]
  const passive: number[] = []
  for (let k = 0; k < solids + pieces; k++) {
    const a = RE * (2.5 + 6 * rand()), angle = 2 * Math.PI * rand(), v = Math.sqrt(G * ME / a) * (.75 + .5 * rand())
    const heavy = k < solids, m = heavy ? 1e21 * (1 + 20 * rand()) : 1e16 * (1 + rand())
    const id = 10 + k
    bodies.push({id, x: a * Math.cos(angle), y: a * Math.sin(angle), vx: -v * Math.sin(angle), vy: v * Math.cos(angle), mass: m,
      radius: Math.cbrt(3 * m / (4 * Math.PI * 3000)) * (heavy ? 4 : 1), ...(spatial ? {z: 3e5 * (rand() - .5), vz: 30 * (rand() - .5)} : {})})
    if (!heavy) passive.push(id)
  }
  return {bodies, passive}
}

/** The 0.32 watch, written out: every listed pair, then each listed body against the slots in order. */
function naiveWatch(s: ReturnType<typeof createCollisionStepper>, spec: CollisionWatch, limitOf: (a: OrbitalBody, b: OrbitalBody) => number) {
  const bodies = s.bodies(), byId = new Map(bodies.map(b => [b.id, b]))
  let best: CollisionWatchHit | undefined, ratio = Infinity
  const test = (a: OrbitalBody, b: OrbitalBody) => {
    const limit = limitOf(a, b)
    if (!(limit >= 0)) return
    const d = Math.hypot(b.x - a.x, b.y - a.y, (b.z ?? 0) - (a.z ?? 0))
    if (!(d <= limit)) return
    const r = limit > 0 ? d / limit : d > 0 ? Infinity : 0
    if (!best || r < ratio) {best = {a: a.id, b: b.id, distance: d, limit}; ratio = r}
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
  return best
}

/** `run` with `watch` against one-substep runs and the written-out check, with the same limit cache semantics. */
function compareWatch(bodies: OrbitalBody[], options: CollisionStepperOptions, seconds: number, run: Omit<CollisionRunOptions, 'watch'>,
  spec: Omit<CollisionWatch, 'distance'>, distance: CollisionWatch['distance']) {
  let calls = 0, naiveCalls = 0
  const counted = typeof distance === 'number' ? distance : (a: OrbitalBody, b: OrbitalBody) => {calls++; return distance(a, b)}
  const fast = createCollisionStepper(bodies, options), slow = createCollisionStepper(bodies, options)
  const got = fast.run(seconds, {...run, watch: {...spec, distance: counted}})
  const cache = new Map<string, {key: string, limit: number}>()
  const limitOf = (a: OrbitalBody, b: OrbitalBody) => {
    if (typeof distance === 'number') return distance
    const key = [a.mass, a.radius, b.mass, b.radius].join(), id = a.id + ':' + b.id, e = cache.get(id)
    if (e && e.key === key) return e.limit
    naiveCalls++
    const v = distance(a, b), limit = Number.isFinite(v) && v >= 0 ? v : -1
    cache.set(id, {key, limit})
    return limit
  }
  let t = 0, steps = 0, impacts = 0, lastDt = 0, watched: CollisionWatchHit | undefined
  while (t < seconds && steps < (run.maxSteps ?? 10000)) {
    const r = slow.run(seconds - t, {...run, maxSteps: 1})
    if (!r.steps) break
    steps++; impacts += r.impacts.length; lastDt = r.lastDt
    t = r.stopped === 'done' ? seconds : t + r.elapsed
    watched = naiveWatch(slow, spec as CollisionWatch, limitOf)
    if (watched || r.impacts.length && run.stopOnImpact) break
  }
  expect(got.steps).toBe(steps)
  expect(got.elapsed).toBe(t)
  expect(got.impacts.length).toBe(impacts)
  expect(got.lastDt).toBe(lastDt)
  expect(got.watched).toEqual(watched)
  same(fast.bodies(), slow.bodies())
  return {got, calls, naiveCalls}
}

const roche = (a: OrbitalBody, b: OrbitalBody) => {
  const [small, big] = a.mass < b.mass ? [a, b] : [b, a]
  return 2.44 * small.radius * Math.cbrt(big.mass / small.mass)
}

// ---- 1. Cheaper watch, exact at substep ends -----------------------------------------------------------------------------

test('watch skips unreachable pairs and stops, reports and calls the limit exactly as measuring every pair', () => {
  for (const spatial of [false, true]) for (const seed of [1, 2, 3]) {
    const {bodies, passive} = swarm(24, 40, seed, spatial)
    const options: CollisionStepperOptions = {gravity: G, passiveIds: passive, merge: true, splitSpeed: Infinity, passiveGravity: 'sources'}
    const solid = bodies.filter(b => !passive.includes(b.id)).map(b => b.id)
    const pairs = solid.slice(1).map(id => [id, 1] as [number, number])
    // A long run with merges (the pair list is rebuilt after them), watched far below any approach.
    const quiet = compareWatch(bodies, options, 86400 * 2, {dt: 120}, {pairs, ids: solid.slice(0, 6)}, (a, b) => 1e-3 * roche(a, b))
    expect(quiet.got.impacts.length).toBeGreaterThan(0)
    expect(quiet.calls).toBe(quiet.naiveCalls)
    // Roche limits: the run stops on the same substep and pair.
    const near = compareWatch(bodies, options, 86400 * 2, {dt: 120}, {pairs, ids: solid.slice(0, 6), passive: true}, roche)
    expect(near.got.stopped).toBe('watch')
    expect(near.calls).toBe(near.naiveCalls)
    // One distance for all pairs, and runs that stop on contact.
    compareWatch(bodies, options, 86400, {dt: 300, stopOnImpact: true}, {ids: solid}, 3 * RE)
      .got.impacts.forEach(e => expect(e.kind).toBe('merge'))
  }
})

test('watch.maxDistance defers the limit function to near pairs without changing the result', () => {
  const {bodies, passive} = swarm(24, 40, 5, true)
  const options: CollisionStepperOptions = {gravity: G, passiveIds: passive, merge: true, splitSpeed: Infinity, passiveGravity: 'sources'}
  const solid = bodies.filter(b => !passive.includes(b.id)).map(b => b.id)
  const spec = {ids: solid, passive: true}
  // A tenth of each Roche limit; the largest is that of a body in the planet, so the bound is that one with a margin.
  const near = (a: OrbitalBody, b: OrbitalBody) => .1 * roche(a, b)
  const bound = 1.01 * Math.max(...bodies.slice(1).map(b => near(b, bodies[0])))
  const base = compareWatch(bodies, options, 86400, {dt: 120}, spec, near)
  const lazy = compareWatch(bodies, options, 86400, {dt: 120}, {...spec, maxDistance: bound}, near)
  expect(lazy.got).toEqual(base.got)
  expect(lazy.calls).toBeLessThan(base.calls / 2)
  // A limit above the declared bound is refused, and the bound is validated.
  const s = createCollisionStepper(bodies, options)
  expect(() => s.run(86400, {dt: 120, watch: {ids: solid, distance: () => 1e12, maxDistance: 1e9}})).toThrow(RangeError)
  for (const maxDistance of [-1, NaN, Infinity]) expect(() => s.run(60, {dt: 60, watch: {ids: solid, distance: roche, maxDistance}})).toThrow(RangeError)
})

test('watch.passive lets ids watch passive bodies; lastDt is the stopping substep', () => {
  const {bodies, passive} = swarm(4, 30, 7, true)
  // Moons merge on contact (the default would shatter them into a growing cloud of fragments).
  const options: CollisionStepperOptions = {gravity: G, passiveIds: passive, merge: true, splitSpeed: Infinity}
  const s = createCollisionStepper(bodies, options)
  const plain = s.run(60, {dt: 60, watch: {ids: [1], distance: 20 * RE}})
  // Within 20 Earth radii of everything: only solid partners without `passive`.
  expect(plain.watched).toBeDefined()
  expect(passive.includes(plain.watched!.b)).toBe(false)
  const t = createCollisionStepper(bodies, options), spec: CollisionWatch = {ids: [1], distance: 20 * RE, passive: true}
  const all = t.run(60, {dt: 60, watch: spec})
  expect(all.watched).toEqual(naiveWatch(t, spec, () => 20 * RE))
  expect(naiveWatch(s, {ids: [1], distance: 20 * RE}, () => 20 * RE)).toEqual(plain.watched)
  // Pieces only (the limit leaves solid partners unwatched): without `passive` nothing is watched.
  const pieces = (a: OrbitalBody, b: OrbitalBody) => passive.includes(a.id) || passive.includes(b.id) ? 20 * RE : -1
  expect(createCollisionStepper(bodies, options).run(60, {dt: 60, watch: {ids: [1], distance: pieces}}).watched).toBeUndefined()
  const only = createCollisionStepper(bodies, options).run(60, {dt: 60, watch: {ids: [1], distance: pieces, passive: true}})
  expect(passive.includes(only.watched!.b)).toBe(true)
  // A piece launched slower than circular starts at its apoapsis and falls inward, so the run stops on the watch. The
  // step limit keeps the substeps far below dt: lastDt is the length of the substep that ended inside.
  const target = bodies.filter(b => passive.includes(b.id)).reduce((a, b) => (a.vx ** 2 + a.vy ** 2) * Math.hypot(a.x, a.y) < (b.vx ** 2 + b.vy ** 2) * Math.hypot(b.x, b.y) ? a : b)
  const stop = createCollisionStepper(bodies, options).run(86400, {dt: 7200, watch: {pairs: [[1, target.id]], distance: Math.hypot(target.x, target.y) * .999}})
  expect(stop.stopped).toBe('watch')
  expect(stop.lastDt).toBeGreaterThan(0)
  expect(stop.lastDt).toBeLessThan(7200)
  const replay = createCollisionStepper(bodies, options)
  let lastDt = 0, elapsed = 0
  for (let k = 0; k < stop.steps; k++) {const r = replay.run(86400, {dt: 7200, maxSteps: 1}); lastDt = r.lastDt; elapsed += r.elapsed}
  expect(stop.lastDt).toBe(lastDt)
  expect(stop.elapsed).toBeCloseTo(elapsed, 6)
  expect(createCollisionStepper(bodies, options).run(0, {dt: 60}).lastDt).toBe(0)
})

test('watch.reuse continues one watch over runs: the stops of measuring every pair, each limit asked once', () => {
  for (const spatial of [false, true]) {
    const {bodies, passive} = swarm(24, 40, 11, spatial)
    const options: CollisionStepperOptions = {gravity: G, passiveIds: passive, merge: true, splitSpeed: Infinity, passiveGravity: 'sources'}
    const solid = bodies.filter(b => !passive.includes(b.id)).map(b => b.id)
    let calls = 0, naiveCalls = 0
    const near = (a: OrbitalBody, b: OrbitalBody) => .3 * roche(a, b)
    const spec: CollisionWatch = {ids: solid.slice(0, 8), passive: true, reuse: true, distance: (a, b) => {calls++; return near(a, b)}}
    const fast = createCollisionStepper(bodies, options), slow = createCollisionStepper(bodies, options)
    // The written-out check with one limit cache for the whole sequence of runs.
    const cache = new Map<string, {key: string, limit: number}>()
    const limitOf = (a: OrbitalBody, b: OrbitalBody) => {
      const key = [a.mass, a.radius, b.mass, b.radius].join(), id = a.id + ':' + b.id, e = cache.get(id)
      if (e && e.key === key) return e.limit
      naiveCalls++
      const limit = near(a, b)
      cache.set(id, {key, limit})
      return limit
    }
    const rand = mulberry32(5)
    let stops = 0
    for (let r = 0; r < 400; r++) {
      const seconds = 60 + 3000 * rand(), got = fast.run(seconds, {dt: 120, watch: spec})
      let t = 0, steps = 0, lastDt = 0, watched: CollisionWatchHit | undefined
      while (t < seconds) {
        const one = slow.run(seconds - t, {dt: 120, maxSteps: 1})
        steps++; lastDt = one.lastDt
        t = one.stopped === 'done' ? seconds : t + one.elapsed
        watched = naiveWatch(slow, spec, limitOf)
        if (watched) break
      }
      expect([got.steps, got.elapsed, got.lastDt]).toEqual([steps, t, lastDt])
      expect(got.watched).toEqual(watched)
      if (got.stopped === 'watch') stops++
    }
    same(fast.bodies(), slow.bodies())
    expect(stops).toBeGreaterThan(10)
    expect(calls).toBe(naiveCalls)
    // An edit between runs starts the watch afresh: every live pair is asked again.
    const before = calls
    const moon = fast.get(solid[0])!
    fast.set(moon.id, {x: moon.x})
    fast.run(60, {dt: 60, watch: spec})
    expect(calls).toBe(before)
    fast.set(moon.id, {x: moon.x + 1})
    fast.run(60, {dt: 60, watch: spec})
    expect(calls).toBeGreaterThan(before)
    // Without reuse each run asks again, as in 0.32.
    const plain: CollisionWatch = {...spec, reuse: false}
    const third = calls
    fast.run(60, {dt: 60, watch: plain})
    const once = calls - third
    fast.run(60, {dt: 60, watch: plain})
    expect(calls - third).toBe(2 * once)
  }
})

// ---- 2. Cycle digest and −0 ----------------------------------------------------------------------------------------------

test('cycle.state reads −0 as 0, so a JSON round trip keeps the cycle', () => {
  const {bodies, passive} = swarm(2, 12, 9, true)
  const signed = bodies.map((b, k) => k === 0 ? {...b, x: -0, vy: -0, vz: -0} : k === 3 ? {...b, z: -0} : b)
  const options: CollisionStepperOptions = {gravity: G, passiveIds: passive, passiveGravity: {every: 4}}
  const a = createCollisionStepper(signed, options), b = createCollisionStepper(JSON.parse(JSON.stringify(signed)), options)
  expect(Object.is(JSON.parse(JSON.stringify(signed))[0].x, 0)).toBe(true)
  expect(a.cycle!.state).toBe(b.cycle!.state)
  // Any other change still shows.
  expect(createCollisionStepper(signed.map((x, k) => k === 0 ? {...x, x: Number.MIN_VALUE} : x), options).cycle!.state).not.toBe(a.cycle!.state)
  // A save taken mid-cycle with −0 resumes after the round trip.
  a.advance(30); a.advance(30)
  const save = JSON.parse(JSON.stringify({bodies: a.bodies(), cycle: a.cycle}))
  const resumed = createCollisionStepper(save.bodies, {...options, cycle: save.cycle})
  expect(resumed.cycle).toMatchObject({phase: 2, elapsed: 60})
})

// ---- 3. Plume fallback ----------------------------------------------------------------------------------------------------

test('shockPlume fallback: aloft share, lifetime 2u/g, ballistic dome and energy radiated by the mass aloft', () => {
  const mu = .0967 * ME, v = 8.3e3, E = .5 * mu * v * v, g = 9.8
  const held = shockPlume({energyJ: E, speedMs: v, gravityMs2: g})
  const p = shockPlume({energyJ: E, speedMs: v, gravityMs2: g, fallback: true})
  const u = p.expansionMs
  expect(p.lifetimeS).toBe(2 * u / g)
  expect(held.lifetimeS).toBe(Infinity)
  expect(held.at(1e4)).toMatchObject({aloft: 1, massAloftKg: held.massKg})
  // Until the slowest material (0.1 u) lands nothing has fallen; then aloft follows the power law to 0 at 2u/g.
  const w0 = .1 * u, pw = 3 * .55
  expect(p.aloftAt(2 * w0 / g * .999)).toBe(1)
  for (const f of [.2, .5, .9]) {
    const t = f * p.lifetimeS, wt = g * t / 2
    expect(p.aloftAt(t)).toBeCloseTo((wt ** -pw - u ** -pw) / (w0 ** -pw - u ** -pw), 12)
  }
  expect(p.aloftAt(p.halfLifeS)).toBeCloseTo(.5, 12)
  expect(p.aloftAt(p.lifetimeS)).toBe(0)
  // The dome's edge follows its fastest material up and back down; after the lifetime nothing radiates.
  expect(p.at(u / g).radiusM).toBeCloseTo(p.maxRadiusM, 3)
  expect(p.at(1.5 * u / g).radiusM).toBeCloseTo(p.initialRadiusM + u * 1.5 * u / g - .5 * g * (1.5 * u / g) ** 2, 3)
  const after = p.at(p.lifetimeS + 1)
  expect(after).toMatchObject({aloft: 0, massAloftKg: 0, emissivity: 0, luminosityW: 0, radiusM: p.initialRadiusM})
  // Without fallback the opening breakup glows for centuries; with it the light is gone after 2u/g (14 min here).
  expect(held.at(1e6).luminosityW).toBeGreaterThan(1e17)
  expect(p.lifetimeS / 60).toBeCloseTo(14.1, 1)
  // Temperature never rises; luminosity matches the light sphere while aloft.
  let last = Infinity
  for (let k = -3; k <= 4; k += .1) {
    const s = p.at(10 ** k)
    expect(s.temperatureK).toBeLessThanOrEqual(last)
    last = s.temperatureK
    if (s.luminosityW > 0) expect(Math.abs(4 * Math.PI * s.lightRadiusM ** 2 * s.emissivity * physics.STEFAN_BOLTZMANN * s.temperatureK ** 4 / s.luminosityW - 1)).toBeLessThan(1e-12)
  }
  // ∫ L dt = ∫ M_aloft (−dH/dt) dt: the energy radiated is what the mass aloft lost, not what landed with it.
  const fast = shockPlume({energyJ: .5 * 1.4e12 * 4e8, speedMs: 2e4, gravityMs2: 3, fallback: {mu: .41, minSpeed: .2}})
  const {heatCapacity: c, condensationK: Tc, latentHeat: L} = SILICATE_PLUME
  const enthalpy = (s: ReturnType<typeof fast.at>) => s.phase === 'condensed' ? c * s.temperatureK : s.phase === 'condensing' ? c * Tc + L * s.vaporFraction : c * Tc + L + c * (s.temperatureK - Tc)
  let radiated = 0, lost = 0, prev = fast.at(0)
  const end = Math.log10(fast.lifetimeS * 1.01)
  for (let k = -5; k <= end; k += .0005) {
    const s = fast.at(10 ** k)
    radiated += .5 * (s.luminosityW + prev.luminosityW) * (s.seconds - prev.seconds)
    lost += .5 * (s.massAloftKg + prev.massAloftKg) * (enthalpy(prev) - enthalpy(s))
    prev = s
  }
  expect(Math.abs(radiated - lost) / lost).toBeLessThan(.03)
  // Invalid fallbacks: no gravity, or parameters out of range.
  for (const fallback of [{mu: 0}, {minSpeed: 1}, {minSpeed: 0}, {mu: NaN}]) expect(() => shockPlume({energyJ: E, speedMs: v, gravityMs2: g, fallback})).toThrow(RangeError)
  expect(() => shockPlume({energyJ: E, speedMs: v, fallback: true})).toThrow(RangeError)
  // Off by default: the 0.32 numbers.
  const off = shockPlume({energyJ: E, speedMs: v, gravityMs2: g, fallback: false})
  for (const t of [1, 100, 1e4, 1e7]) expect(off.at(t)).toEqual(held.at(t))
})

// ---- 4. Pack tooling ------------------------------------------------------------------------------------------------------

test('stageAtlasPacks stages from a given packs root and refuses a missing one', () => {
  const root = mkdtempSync(join(tmpdir(), 'orbcraft-stage-'))
  try {
    const pack = join(root, 'packs/solar/surfaces')
    mkdirSync(join(pack, 'tiles'), {recursive: true})
    const data = Buffer.from('surface tile')
    writeFileSync(join(pack, 'tiles/a.bin'), data)
    writeFileSync(join(pack, 'SOURCES.md'), 'evidence')
    const sha256 = createHash('sha256').update(data).digest('hex')
    writeFileSync(join(pack, 'manifest.json'), JSON.stringify({file: 'tiles/a.bin', sha256, bytes: data.length}))
    const out = join(root, 'out')
    expect(stageAtlasPacks(out, 'solar', {packs: join(root, 'packs')})).toEqual({files: 3, bytes: data.length + 8 + readFileSync(join(pack, 'manifest.json')).length, copied: 3, verified: 1})
    expect(readFileSync(join(out, 'solar/surfaces/tiles/a.bin'), 'utf8')).toBe('surface tile')
    expect(stageAtlasPacks(out, 'solar', {packs: join(root, 'packs')}).copied).toBe(0)
    expect(() => stageAtlasPacks(out, 'solar', {packs: join(root, 'missing')})).toThrow(/No packs root/)
    expect(() => stageAtlasPacks(out, 'moon' as never, {packs: join(root, 'packs')})).toThrow(/solar or paleo/)
    writeFileSync(join(pack, 'tiles/a.bin'), 'tampered')
    expect(() => stageAtlasPacks(out, 'solar', {packs: join(root, 'packs')})).toThrow(/Failed verification/)
  } finally {rmSync(root, {recursive: true, force: true})}
})

test('bundleNotices lists Orbcraft once and one entry per library version', () => {
  const root = mkdtempSync(join(tmpdir(), 'orbcraft-notices-'))
  try {
    const lib = (dir: string, name: string, version: string, license = 'MIT terms of ' + name) => {
      mkdirSync(join(root, dir), {recursive: true})
      writeFileSync(join(root, dir, 'package.json'), JSON.stringify({name, version, license: 'MIT'}))
      writeFileSync(join(root, dir, 'LICENSE'), license)
    }
    lib('node_modules/@dajiaohuang/orbcraft', '@dajiaohuang/orbcraft', '0.33.0')
    lib('node_modules/earcut', 'earcut', '3.2.4')
    lib('node_modules/@dajiaohuang/orbcraft/node_modules/earcut', 'earcut', '3.2.4')
    const input = (bytes: number) => ({bytesInOutput: bytes})
    const metafile = {outputs: {'app.js': {inputs: {
      'node_modules/@dajiaohuang/orbcraft/dist/index.js': input(10),
      'node_modules/earcut/src/earcut.js': input(5),
      'node_modules/@dajiaohuang/orbcraft/node_modules/earcut/src/earcut.js': input(5),
      'src/main.ts': input(3),
    }}}}
    const text = bundleNotices(metafile, root)
    expect(text.match(/^Orbcraft/gm)?.length).toBe(1)
    expect(text).not.toContain('@dajiaohuang/orbcraft 0.33.0')
    expect(text.match(/^earcut 3\.2\.4 · MIT$/gm)?.length).toBe(1)
    lib('node_modules/@dajiaohuang/orbcraft/node_modules/earcut', 'earcut', '3.0.0')
    expect(() => bundleNotices(metafile, root)).toThrow(/bundled version/)
    lib('node_modules/@dajiaohuang/orbcraft/node_modules/earcut', 'earcut', '3.2.4', 'other terms')
    expect(() => bundleNotices(metafile, root)).toThrow(/different notices/)
  } finally {rmSync(root, {recursive: true, force: true})}
})
