import {expect, test} from 'bun:test'
import {advanceCollisions, circularLaunch, type OrbitalBody} from '../../src/simulation/collisions'
import {MAX_PATTERN_MEMBERS, PATTERN_KINDS, checkPattern, fitPatternSize, layoutPattern, patternConflicts, patternOrbits, patternParameters, patternRandom,
  type PatternKind, type PatternMember, type PatternPrimary, type PatternSpec} from '../../src/simulation/orbitalPatterns'

const G = 800000
const member = (radius = 20, mass = .5): PatternMember => ({radius, mass})
const many = (n: number, radius = 20, mass = .5) => Array.from({length: n}, () => member(radius, mass))
const sun: PatternPrimary = {x: 100, y: -50, vx: 0, vy: 0, mass: 27, radius: 70}
const dist = (a: {x: number; y: number}, b: {x: number; y: number}) => Math.hypot(a.x - b.x, a.y - b.y)
const speed = (a: {vx: number; vy: number}) => Math.hypot(a.vx, a.vy)
const near = (a: number, b: number, tol = 1e-9) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol)
const deepFreeze = <T>(v: T): T => { if (v && typeof v === 'object') { Object.values(v).forEach(deepFreeze); Object.freeze(v) } return v }
const finite = (spec: PatternSpec) => layoutPattern(spec).placements.every(q => [q.x, q.y, q.vx, q.vy].every(Number.isFinite))

/** Runs the library's own collision kernel on a layout; the primary is held fixed so orbits are exact two-body motion. */
function run(spec: PatternSpec, seconds: number, every = 1 / 4, gravity = G) {
  const layout = layoutPattern({gravity, ...spec})
  const bodies: OrbitalBody[] = layout.placements.map((q, i) => ({id: i + 2, ...q, mass: spec.members[i].mass, radius: spec.members[i].radius}))
  if (spec.primary) bodies.unshift({id: 1, x: spec.primary.x, y: spec.primary.y, vx: 0, vy: 0, mass: spec.primary.mass, radius: spec.primary.radius})
  let now = bodies
  const history: OrbitalBody[][] = []
  const steps = Math.round(seconds * 120), stride = Math.round(every * 120)
  for (let k = 0; k < steps; k++) {
    const next = advanceCollisions(now, 1 / 120, {gravity, softening: 0, fixedIds: spec.primary ? [1] : [], splitSpeed: Infinity, restitution: 1})
    now = next.bodies
    if (k % stride === 0) history.push(now)
  }
  return {layout, history}
}

test('malformed specs are RangeErrors and valid ones never write their inputs', () => {
  const ok: PatternSpec = {kind: 'ring', members: many(4), origin: [0, 0]}
  expect(() => layoutPattern({...ok, kind: 'cube' as PatternKind})).toThrow(RangeError)
  expect(() => layoutPattern({...ok, members: []})).toThrow(RangeError)
  expect(() => layoutPattern({...ok, members: many(MAX_PATTERN_MEMBERS + 1)})).toThrow(RangeError)
  expect(() => layoutPattern({...ok, members: [{radius: 0, mass: 1}]})).toThrow(RangeError)
  expect(() => layoutPattern({...ok, members: [{radius: 1, mass: -1}]})).toThrow(RangeError)
  expect(() => layoutPattern({...ok, members: [{radius: Number.NaN, mass: 1}]})).toThrow(RangeError)
  expect(() => layoutPattern({...ok, origin: [0, Infinity]})).toThrow(RangeError)
  expect(() => layoutPattern({...ok, radius: 0})).toThrow(RangeError)
  expect(() => layoutPattern({...ok, gap: -1})).toThrow(RangeError)
  expect(() => layoutPattern({...ok, eccentricity: 1})).toThrow(RangeError)
  expect(() => layoutPattern({...ok, arms: 1.5})).toThrow(RangeError)
  expect(() => layoutPattern({...ok, chaos: 2})).toThrow(RangeError)
  expect(() => layoutPattern({...ok, lanes: 3 as never})).toThrow(RangeError)
  expect(() => layoutPattern({...ok, primary: {...sun, mass: 0}})).toThrow(RangeError)
  expect(() => layoutPattern({...ok, obstacles: [{x: 0, y: 0, radius: -1}]})).toThrow(RangeError)
  expect(() => layoutPattern({...ok, gravity: -1})).toThrow(RangeError)
  expect(() => patternConflicts([], [], {clearance: 5, tight: 2})).toThrow(RangeError)
  // undefined parameters mean "default", not NaN
  expect(layoutPattern({...ok, radius: undefined, gap: undefined}).placements).toEqual(layoutPattern(ok).placements)
  for (const kind of PATTERN_KINDS) {
    const spec = deepFreeze<PatternSpec>({kind, members: many(7), origin: [3, 4], primary: sun, gravity: G, obstacles: [{x: 0, y: 0, radius: 5}], chaos: .5, seed: 9})
    const first = layoutPattern(spec), second = layoutPattern(spec)
    expect(second).toEqual(first)
    expect(first.placements.length).toBe(7)
  }
})

test('every kind gives finite output with and without a primary, free, anchored or carried', () => {
  for (const kind of PATTERN_KINDS) for (const primary of [undefined, sun]) for (const carried of [false, true]) {
    expect(finite({kind, members: many(9), origin: [0, 0], primary, carried, gravity: G, softening: 80, speed: 30, heading: 30, chaos: .4, seed: 3, radius: 600})).toBe(true)
  }
})

test('patternRandom: equal arguments repeat, other indices are independent, and a prefix survives a longer list', () => {
  expect(patternRandom(1, 2, 3)()).toBe(patternRandom(1, 2, 3)())
  expect(patternRandom(1, 2)()).not.toBe(patternRandom(1, 3)())
  expect(patternRandom(1, 2)()).not.toBe(patternRandom(2, 2)())
  const a = patternRandom(5, 7), values = Array.from({length: 1000}, () => a())
  expect(Math.min(...values)).toBeGreaterThanOrEqual(0); expect(Math.max(...values)).toBeLessThan(1)
  expect(Math.abs(values.reduce((x, y) => x + y) / 1000 - .5)).toBeLessThan(.05)
  const base = layoutPattern({kind: 'scatter', members: many(8), origin: [0, 0], seed: 4, radius: 800, orbit: false, speed: 10, chaos: .5})
  const more = layoutPattern({kind: 'scatter', members: many(12), origin: [0, 0], seed: 4, radius: 800, orbit: false, speed: 10, chaos: .5})
  expect(more.placements.slice(0, 8)).toEqual(base.placements)
})

test('ring: on the circle, tangent velocity equals circularLaunch plus the symmetric self-gravity, reverse mirrors, factor scales', () => {
  const spec: PatternSpec = {kind: 'ring', members: many(6), origin: sun, primary: sun, radius: 400, angle: 30, gravity: G, softening: 60} as never
  const base: PatternSpec = {...spec, origin: [sun.x, sun.y]}
  const layout = layoutPattern(base)
  layout.placements.forEach((q, i) => {
    near(dist(q, sun), 400, 1e-9)
    near((q.x - sun.x) * q.vx + (q.y - sun.y) * q.vy, 0, 1e-6)
    near(Math.atan2(q.y - sun.y, q.x - sun.x), (30 + 60 * i) * Math.PI / 180 - (i >= 3 ? 2 * Math.PI : 0), 1e-9)
    let boost = 0
    for (let j = 0; j < 6; j++) if (j !== i) boost += .5 / (4 * Math.sin(Math.PI * Math.abs(i - j) / 6))
    const [vx, vy] = circularLaunch({id: 0, ...sun, mass: sun.mass + boost}, {x: q.x, y: q.y, mass: 0, radius: 20}, {gravity: G, softening: 60})
    near(q.vx, vx, 1e-9); near(q.vy, vy, 1e-9)
  })
  const back = layoutPattern({...base, reverse: true}), half = layoutPattern({...base, orbitFactor: .5})
  layout.placements.forEach((q, i) => {
    near(back.placements[i].vx, -q.vx, 1e-9); near(back.placements[i].vy, -q.vy, 1e-9)
    near(speed(half.placements[i]), speed(q) * .5, 1e-9)
  })
  // y-down plane: at the rightmost point the positive tangent points down
  const right = layoutPattern({kind: 'ring', members: many(4), origin: [0, 0], primary: {...sun, x: 0, y: 0}, radius: 300, gravity: G}).placements[0]
  expect(right.x).toBeCloseTo(300, 9); expect(right.vy).toBeGreaterThan(0)
  const unbound = layoutPattern({...base, orbitFactor: 1.5})
  expect(unbound.notes.some(n => n.code === 'unbound')).toBe(true)
})

test('a ring around a held primary keeps its radius for a full revolution', () => {
  const primary: PatternPrimary = {x: 0, y: 0, vx: 0, vy: 0, mass: 27, radius: 70}
  const {layout, history} = run({kind: 'ring', members: many(6), origin: [0, 0], primary, radius: 420}, 16)
  const v = speed(layout.placements[0])
  expect(history.length).toBeGreaterThan(40)
  let lo = Infinity, hi = 0
  for (const frame of history) for (const b of frame) if (b.id > 1) { const r = Math.hypot(b.x, b.y); lo = Math.min(lo, r); hi = Math.max(hi, r) }
  expect(2 * Math.PI * 420 / v).toBeGreaterThan(5)
  expect(lo).toBeGreaterThan(420 * .985); expect(hi).toBeLessThan(420 * 1.015)
})

test('a free symmetric ring of equal masses is an exact equilibrium: its own pull holds it on the circle', () => {
  const n = 8, m = 1, R = 300, g = 1e6
  const {layout, history} = run({kind: 'ring', members: many(n, 10, m), origin: [0, 0], radius: R}, 22, 1 / 2, g)
  expect(layout.notes.find(x => x.code === 'approx')?.detail).toBe('ring')
  let boost = 0
  for (let k = 1; k < n; k++) boost += m / (4 * Math.sin(Math.PI * k / n))
  near(speed(layout.placements[0]), Math.sqrt(g * boost / R), 1e-9)
  let lo = Infinity, hi = 0
  for (const frame of history) for (const b of frame) { const r = Math.hypot(b.x, b.y); lo = Math.min(lo, r); hi = Math.max(hi, r) }
  expect(lo).toBeGreaterThan(R * .99); expect(hi).toBeLessThan(R * 1.01)
  // fewer than 3 free members are no ring; one member has no pull to orbit at all
  expect(layoutPattern({kind: 'ring', members: many(2), origin: [0, 0], gravity: G}).notes.map(x => x.code)).toContain('loose-ring')
  expect(layoutPattern({kind: 'ring', members: many(1), origin: [0, 0], gravity: G}).notes.map(x => x.code)).toContain('needs-centre')
})

test('ellipse: apsides and vis-viva energy of the requested orbit, and the held-primary run reproduces them', () => {
  const primary: PatternPrimary = {x: 0, y: 0, vx: 0, vy: 0, mass: 27, radius: 70}, a = 500, e = .4
  const spec: PatternSpec = {kind: 'ellipse', members: many(12, 8, .01), origin: [0, 0], primary, radius: a, eccentricity: e, angle: 40, gravity: G}
  const layout = layoutPattern(spec)
  const mu = G * (27 + .01)
  for (const q of layout.placements) {
    const r = dist(q, primary)
    expect(r).toBeGreaterThanOrEqual(a * (1 - e) - 1e-9); expect(r).toBeLessThanOrEqual(a * (1 + e) + 1e-9)
    near(speed(q) ** 2 / (mu * (2 / r - 1 / a)), 1, 1e-9)
    // angular momentum is the one of the ellipse: h = sqrt(mu a (1 - e^2))
    near(Math.abs((q.x - primary.x) * q.vy - (q.y - primary.y) * q.vx) / Math.sqrt(mu * a * (1 - e * e)), 1, 1e-9)
  }
  // the periapsis lies in the direction `angle`
  const nearest = layout.placements.reduce((best, q) => dist(q, primary) < dist(best, primary) ? q : best)
  near(Math.atan2(nearest.y, nearest.x), 40 * Math.PI / 180, .3)
  const {history} = run({...spec, members: many(1, 8, .01)}, 16)
  let lo = Infinity, hi = 0
  for (const frame of history) { const b = frame.find(x => x.id === 2)!; const r = Math.hypot(b.x, b.y); lo = Math.min(lo, r); hi = Math.max(hi, r) }
  expect(lo).toBeGreaterThan(a * (1 - e) * .98); expect(lo).toBeLessThan(a * (1 - e) * 1.03)
  expect(hi).toBeGreaterThan(a * (1 + e) * .98); expect(hi).toBeLessThan(a * (1 + e) * 1.02)
  // mean-anomaly spacing: members in time order, so the gaps in space are larger near periapsis
  expect(layoutPattern({...spec, reverse: true}).placements[1].vx).not.toBeCloseTo(layout.placements[1].vx, 3)
  // errors and warnings
  expect(layoutPattern({...spec, primary: undefined}).notes[0]).toEqual({level: 'error', code: 'needs-centre'})
  const grazing = layoutPattern({...spec, radius: 260, eccentricity: .85}).notes.find(x => x.code === 'periapsis')!
  expect(grazing.level).toBe('error'); expect(grazing.value!).toBeLessThan(grazing.limit!)
})

test('binary: exact two-body circle about a resting centre of mass; heavier member moves slower; pairs ring a primary', () => {
  const members = [member(10, 1), member(20, 3)]
  const spec: PatternSpec = {kind: 'binary', members, origin: [0, 0], gap: 50, gravity: G}
  const {layout, history} = run(spec, 6)
  const [a, b] = layout.placements
  near(dist(a, b), 10 + 20 + 50, 1e-9)
  near((a.vx * 1 + b.vx * 3) / 4, 0, 1e-9); near((a.vy * 1 + b.vy * 3) / 4, 0, 1e-9)
  expect(speed(b)).toBeLessThan(speed(a))
  const rel = Math.hypot(a.vx - b.vx, a.vy - b.vy)
  near(rel, Math.sqrt(G * 4 / 80), 1e-9)
  let lo = Infinity, hi = 0
  for (const frame of history) { const d = Math.hypot(frame[0].x - frame[1].x, frame[0].y - frame[1].y); lo = Math.min(lo, d); hi = Math.max(hi, d) }
  expect(lo).toBeGreaterThan(80 * .999); expect(hi).toBeLessThan(80 * 1.001)
  // odd member alone; pairs ring; centres follow the primary
  const odd = layoutPattern({kind: 'binary', members: many(5), origin: [0, 0], radius: 500, gravity: G})
  expect(odd.placements.length).toBe(5)
  const ringed = layoutPattern({kind: 'binary', members: many(6), origin: [sun.x, sun.y], primary: sun, radius: 500, gravity: G})
  for (let u = 0; u < 3; u++) {
    const p = ringed.placements[2 * u], q = ringed.placements[2 * u + 1]
    near(dist({x: (p.x + q.x) / 2, y: (p.y + q.y) / 2}, sun), 500, 1.6)
  }
  const drifting = layoutPattern({kind: 'binary', members: many(6), origin: [0, 0], radius: 500, speed: 30, heading: 90, gravity: G})
  near(drifting.placements.reduce((s, q) => s + q.vy, 0) / 6, 30, 1e-9)
  expect(drifting.frame).toEqual([expect.closeTo(0, 9), expect.closeTo(30, 9)])
})

test('column: fronts radius apart, trains approach along the heading at speed, lateral shifts the second, one lane is a convoy', () => {
  const spec: PatternSpec = {kind: 'column', members: many(6, 20), origin: [10, 20], radius: 600, gap: 20, speed: 50, heading: 90}
  const layout = layoutPattern(spec), down = layout.placements.filter(q => q.vy > 0), up = layout.placements.filter(q => q.vy < 0)
  expect(down.length).toBe(3); expect(up.length).toBe(3)
  for (const q of layout.placements) { near(q.x, 10, 1e-9); near(Math.abs(q.vy), 50, 1e-9); near(q.vx, 0, 1e-9) }
  near(Math.min(...up.map(q => q.y - 20)) - Math.max(...down.map(q => q.y + 20)), 600, 1e-9)
  near(down[1].y - down[0].y, -(20 + 20 + 20), 1e-9)
  const shifted = layoutPattern({...spec, heading: 0, lateral: 90})
  expect(new Set(shifted.placements.map(q => Math.round(q.y))).size).toBe(2)
  const convoy = layoutPattern({...spec, lanes: 1, heading: 0, speed: 20})
  expect(convoy.placements.every(q => q.vx === 20 && q.vy === 0)).toBe(true)
  near(convoy.placements.reduce((s, q) => s + q.x, 0) / 6, 10, 1e-9)
  expect(layout.frame).toEqual([0, 0])
  // a moving anchor carries the trains
  const moving = layoutPattern({...spec, primary: {...sun, vx: 5, vy: -2}})
  expect(moving.placements.map(q => q.vy)).toEqual(layout.placements.map(q => q.vy - 2))
  // the trains really collide in the kernel
  const meet = run({kind: 'column', members: many(4, 20), origin: [0, 0], radius: 300, gap: 40, speed: 60, heading: 0}, 3, 1 / 4, 0)
  const before = meet.history[0].find(b => b.id === 2)!, after = meet.history.at(-1)!.find(b => b.id === 2)!
  expect(before.vx).toBeGreaterThan(0)
  expect(after.vx).toBeLessThan(0)   // met the other train and bounced back
})

test('spiral: arms wind outward to the radius, avoid the primary, and orbit when asked', () => {
  const spec: PatternSpec = {kind: 'spiral', members: many(12, 15), origin: [0, 0], radius: 700, arms: 3, turns: 1.5, primary: {...sun, x: 0, y: 0}, gravity: G}
  const layout = layoutPattern(spec)
  const radii = layout.placements.map(q => Math.hypot(q.x, q.y))
  expect(Math.min(...radii)).toBeGreaterThan(70 + 15)
  expect(Math.max(...radii)).toBeLessThanOrEqual(700)
  for (let arm = 0; arm < 3; arm++) { const own = radii.filter((_, i) => i % 3 === arm); expect(own).toEqual([...own].sort((x, y) => x - y)) }
  expect(layout.guides.length).toBe(3)
  expect(layout.orbiting).toBe(true)
  for (const q of layout.placements) near(q.x * q.vx + q.y * q.vy, 0, 1e-6)
  expect(layoutPattern({...spec, primary: undefined}).orbiting).toBe(false)
  expect(layoutPattern({...spec, orbit: false}).placements.every(q => q.vx === 0 && q.vy === 0)).toBe(true)
  const mirrored = layoutPattern({...spec, reverse: true})
  const sense = (q: {x: number; y: number; vx: number; vy: number}) => Math.sign(q.x * q.vy - q.y * q.vx)
  expect(sense(mirrored.placements[0])).toBe(-sense(layout.placements[0]))
})

test('grid: pitch from the largest radius plus gap, hex rows, rotation, drift, keep-out of the primary and the unplaced note', () => {
  const members = [member(20), member(30), member(20), member(20), member(30), member(20)]
  const grid = layoutPattern({kind: 'grid', members, origin: [0, 0], gap: 10, columns: 3, speed: 12, heading: 0})
  const pitch = 2 * 30 + 10
  near(grid.placements[1].x - grid.placements[0].x, pitch, 1e-9)
  near(grid.placements[3].y - grid.placements[0].y, pitch, 1e-9)
  near((grid.placements[0].x + grid.placements[2].x) / 2, 0, 1e-9)
  for (const q of grid.placements) { near(q.vx, 12, 1e-9); near(q.vy, 0, 1e-9) }
  expect(grid.frame).toEqual([12, 0])
  const hex = layoutPattern({kind: 'grid', members: many(6), origin: [0, 0], gap: 10, columns: 3, hex: true})
  near(dist(hex.placements[0], hex.placements[3]), 50, 1e-9)
  near(dist(hex.placements[0], hex.placements[1]), 50, 1e-9)
  const turned = layoutPattern({kind: 'grid', members: many(4), origin: [0, 0], gap: 10, columns: 2, angle: 90})
  near(turned.placements[1].x, turned.placements[0].x, 1e-9)
  const around = layoutPattern({kind: 'grid', members: many(12), origin: [0, 0], gap: 10, primary: {...sun, x: 0, y: 0, radius: 100}})
  for (const q of around.placements) expect(Math.hypot(q.x, q.y)).toBeGreaterThanOrEqual(100 + 20 + 10)
  expect(checkPattern({kind: 'grid', members: many(12), origin: [0, 0], gap: 10, primary: {...sun, x: 0, y: 0, radius: 100}, obstacles: [{x: 0, y: 0, radius: 100}]}).conflicts.blocked).toEqual([])
  const hopeless = layoutPattern({kind: 'grid', members: many(5), origin: [0, 0], gap: 10, primary: {...sun, x: 0, y: 0, radius: 9000}})
  expect(hopeless.notes.find(n => n.code === 'unplaced')?.level).toBe('error')
})

test('scatter: seeded, clear of earlier members and obstacles, an annulus around a primary, a belt when orbiting', () => {
  const obstacles = [{x: 0, y: 0, radius: 120}, {x: 400, y: 0, radius: 60}]
  const spec: PatternSpec = {kind: 'scatter', members: many(20, 20), origin: [0, 0], radius: 700, gap: 20, seed: 11, obstacles, orbit: false}
  const a = layoutPattern(spec), b = layoutPattern(spec), c = layoutPattern({...spec, seed: 12})
  expect(a).toEqual(b)
  expect(a.placements[0].x).not.toBe(c.placements[0].x)
  const {conflicts} = checkPattern(spec)
  expect(conflicts.overlaps).toEqual([]); expect(conflicts.blocked).toEqual([])
  const belt = layoutPattern({...spec, obstacles: undefined, primary: {...sun, x: 0, y: 0}, orbit: true, gravity: G})
  for (const q of belt.placements) { expect(Math.hypot(q.x, q.y)).toBeGreaterThan(70 + 20); near(q.x * q.vx + q.y * q.vy, 0, 1e-6) }
  // crowded: not an error here, but the conflicts say so
  const packed = checkPattern({kind: 'scatter', members: many(40, 40), origin: [0, 0], radius: 100, gap: 40})
  expect(packed.conflicts.overlaps.length).toBeGreaterThan(0)
  // bigger crowds stay fast
  const started = performance.now()
  const crowd = layoutPattern({kind: 'scatter', members: many(1500, 5), origin: [0, 0], radius: 5000, gap: 10, seed: 1, orbit: false})
  expect(performance.now() - started).toBeLessThan(5000)
  expect(patternConflicts(crowd.placements.map(q => ({...q, radius: 5}))).overlaps).toEqual([])
})

test('chaos moves positions by less than .35 gap per axis, so spaced layouts stay separate, and is zero by default', () => {
  const base: PatternSpec = {kind: 'grid', members: many(16, 20), origin: [0, 0], gap: 30, seed: 5}
  const calm = layoutPattern(base), wild = layoutPattern({...base, chaos: 1})
  calm.placements.forEach((q, i) => { expect(Math.abs(wild.placements[i].x - q.x)).toBeLessThanOrEqual(.35 * 30 + 1e-9); expect(Math.abs(wild.placements[i].y - q.y)).toBeLessThanOrEqual(.35 * 30 + 1e-9) })
  expect(wild.placements).not.toEqual(calm.placements)
  expect(checkPattern({...base, chaos: 1}).conflicts.overlaps).toEqual([])
})

test('frames: an anchor is the velocity frame, a carried primary receives the frame, drift only applies where nothing orbits', () => {
  const moving: PatternPrimary = {...sun, x: 0, y: 0, vx: 7, vy: -3}
  const anchored = layoutPattern({kind: 'ring', members: many(4), origin: [0, 0], primary: moving, radius: 300, gravity: G, speed: 99, heading: 33})
  expect(anchored.frame).toEqual([7, -3])
  const still = layoutPattern({kind: 'ring', members: many(4), origin: [0, 0], primary: {...moving, vx: 0, vy: 0}, radius: 300, gravity: G})
  anchored.placements.forEach((q, i) => { near(q.vx - 7, still.placements[i].vx, 1e-9); near(q.vy + 3, still.placements[i].vy, 1e-9) })
  const carried = layoutPattern({kind: 'ring', members: many(4), origin: [0, 0], primary: moving, carried: true, radius: 300, gravity: G, speed: 20, heading: 90})
  expect(carried.frame[0]).toBeCloseTo(0, 9); expect(carried.frame[1]).toBeCloseTo(20, 9)
  carried.placements.forEach((q, i) => near(q.vy - 20, still.placements[i].vy, 1e-9))
  const free = layoutPattern({kind: 'grid', members: many(4), origin: [0, 0], speed: 8, heading: 180})
  expect(free.frame[0]).toBeCloseTo(-8, 9)
  expect(layoutPattern({kind: 'column', members: many(4), origin: [0, 0], primary: moving, speed: 8}).frame).toEqual([7, -3])
  expect(layoutPattern({kind: 'column', members: many(4), origin: [0, 0], carried: true, primary: moving, speed: 8}).frame).toEqual([0, 0])
})

test('notes: gravity zero, heavy members, an orbit inside the primary, and the approximation that applies', () => {
  const primary: PatternPrimary = {...sun, x: 0, y: 0}
  const codes = (spec: PatternSpec) => layoutPattern(spec).notes.map(n => n.code)
  expect(codes({kind: 'ring', members: many(4), origin: [0, 0], primary, gravity: 0})).toContain('no-gravity')
  expect(codes({kind: 'ring', members: many(4, 20, 5), origin: [0, 0], primary, radius: 300, gravity: G})).toContain('heavy')
  const inside = layoutPattern({kind: 'ring', members: many(3), origin: [0, 0], primary, radius: 50, gravity: G})
  expect(inside.notes.find(n => n.code === 'orbit-inside')?.level).toBe('error')
  expect(layoutPattern({kind: 'ring', members: many(4), origin: [0, 0], primary, radius: 300, gravity: G}).notes.find(n => n.code === 'approx')?.detail).toBe('primary')
  expect(layoutPattern({kind: 'binary', members: many(4), origin: [0, 0], primary, radius: 400, gravity: G}).notes.find(n => n.code === 'approx')?.detail).toBe('cluster')
  expect(codes({kind: 'grid', members: many(4), origin: [0, 0]})).toEqual([])
  const levels = layoutPattern({kind: 'ring', members: many(2, 20, 5), origin: [0, 0], primary, radius: 50, gravity: G}).notes.map(n => n.level)
  expect(levels).toEqual([...levels].sort((a, b) => ['error', 'warn', 'info'].indexOf(a) - ['error', 'warn', 'info'].indexOf(b)))
})

test('patternOrbits and patternParameters describe what each layout reads', () => {
  expect(patternOrbits('ring', true, false)).toBe(true)
  expect(patternOrbits('ring', false, true)).toBe(false)
  expect(patternOrbits('ellipse', false, false)).toBe(true)
  expect(patternOrbits('scatter', true, false)).toBe(false)
  expect(patternOrbits('grid', true, true)).toBe(false)
  expect(patternParameters('ellipse').has('eccentricity')).toBe(true)
  expect(patternParameters('grid').has('radius')).toBe(false)
  expect(patternParameters('ring', {orbit: false}).has('orbitFactor')).toBe(false)
  expect(patternParameters('binary', {orbit: false}).has('orbitFactor')).toBe(true)
  expect(patternParameters('ring', {orbit: true, hasPrimary: true}).has('speed')).toBe(false)
  expect(patternParameters('ring', {orbit: true, hasPrimary: true, carried: true}).has('speed')).toBe(true)
  for (const kind of PATTERN_KINDS) expect(patternParameters(kind).has('seed')).toBe(true)
})

test('patternConflicts: overlap, tight and obstacle contact with clearance and tightness bounds', () => {
  const bodies = [{x: 0, y: 0, radius: 10}, {x: 25, y: 0, radius: 10}, {x: 100, y: 0, radius: 10}, {x: 100, y: 23, radius: 10}, {x: 100, y: 300, radius: 10}]
  const c = patternConflicts(bodies, [{x: 100, y: 300, radius: 10}, {x: -500, y: 0, radius: 5}])
  expect(c.overlaps).toEqual([]); expect(c.tight).toEqual([0, 1, 2, 3]) // gaps 5 and 3 are under the default 6
  expect(c.blocked).toEqual([{index: 4, obstacle: 0}])
  expect(patternConflicts(bodies, [], {clearance: 6, tight: 6}).overlaps).toEqual([[0, 1], [2, 3]])
  expect(patternConflicts([{x: 0, y: 0, radius: 10}, {x: 20, y: 0, radius: 10}]).overlaps).toEqual([[0, 1]])
  expect(patternConflicts([{x: 0, y: 0, radius: 10}, {x: 21, y: 0, radius: 10}]).overlaps).toEqual([])
  expect(patternConflicts([]).overlaps).toEqual([])
})

test('checkPattern counts a carried primary first, so the indices match the caller\'s bodies', () => {
  const primary: PatternPrimary = {...sun, x: 0, y: 0, radius: 70}
  const spec: PatternSpec = {kind: 'ring', members: many(3, 20), origin: [0, 0], primary, carried: true, radius: 80, gravity: G}
  const {conflicts} = checkPattern(spec)
  expect(conflicts.overlaps.some(([i, j]) => i === 0 && j >= 1)).toBe(true)
  const held = checkPattern({...spec, carried: false, obstacles: [{x: 0, y: 0, radius: 70}]}).conflicts
  expect(held.blocked.length).toBeGreaterThan(0)
  expect(held.overlaps.every(([i, j]) => i >= 0 && j < 3)).toBe(true)
})

test('fitPatternSize grows the size until the geometry is clear, reports what it could not fix and leaves the spec alone', () => {
  const spec = deepFreeze<PatternSpec>({kind: 'ring', members: many(12, 40), origin: [0, 0], radius: 60, gravity: G})
  const fit = fitPatternSize(spec)
  expect(fit.resolved).toBe(true)
  expect(fit.spec.radius!).toBeGreaterThan(60)
  expect(fit.conflicts.overlaps).toEqual([])
  // minimal-ish: 8 % smaller would still overlap
  expect(checkPattern({...fit.spec, radius: fit.spec.radius! / 1.2}).conflicts.overlaps.length).toBeGreaterThan(0)
  const grid = fitPatternSize({kind: 'grid', members: many(9, 30), origin: [0, 0], gap: 1, chaos: 1, seed: 3})
  expect(grid.resolved).toBe(true)
  const periapsis = fitPatternSize({kind: 'ellipse', members: many(4, 20), origin: [0, 0], primary: {...sun, x: 0, y: 0}, radius: 120, eccentricity: .5, gravity: G})
  expect(periapsis.resolved).toBe(true)
  expect(periapsis.layout.notes.some(n => n.code === 'periapsis')).toBe(false)
  const blocked = fitPatternSize({kind: 'ring', members: many(3, 20), origin: [0, 0], radius: 50, obstacles: [{x: 0, y: 0, radius: 400}]}, {maxRadius: 300})
  expect(blocked.resolved).toBe(false)
  expect(blocked.spec.radius!).toBeLessThanOrEqual(300)
  const trains = fitPatternSize({kind: 'column', members: many(6, 20), origin: [0, 0], radius: 100, gap: 1, obstacles: [{x: 0, y: 0, radius: 20}]})
  expect(trains.resolved).toBe(true)
})
