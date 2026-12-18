// Equivalence of the optimised pressure pulse (src/simulation/planetForces/pulse.ts, docs/pulse-perf.md) with its
// direct form: every step's f32 wind must match bit for bit, including signed zeros of the ambient wind, across
// single and overlapping pulses, same-site and distant sources, poles, the antimeridian, antipodes on grid rows,
// eviction, decay, snapshots, resets, odd widths and grids above the cell-path limit. Physics is checked elsewhere.
import {expect, test} from 'bun:test'
import {RAD} from '../../src/core/angles'
import {createForceGrid, unitAt, type ForceGrid} from '../../src/simulation/planetForces/grid'
import {createPressurePulses, pressureModes, radialVelocity} from '../../src/simulation/planetForces/pulse'

// ---- direct form: the implementation the optimisations started from, kept verbatim as the oracle ----
const MAX_PULSES = 12, MAX_RATIO = .6, MIN_SIGNAL = .1, ABSORPTION = Math.LN2 / (2 * Math.PI)
function directPulses(g: ForceGrid, speed: number) {
  const {W, H, N, cosLon, sinLon, cosLat, sinLat} = g
  let live: {x: number, y: number, z: number, phase: number, scale: number, modes: Float64Array, bins: number}[] = []
  let coeff = new Float64Array(0), profile = new Float64Array(0)
  let east: Float32Array | undefined, north: Float32Array | undefined
  const limit = MAX_RATIO * speed
  function add(lat: number, lon: number, radius: number, strength: number) {
    if (!(speed > 0 && strength > 0)) return
    const [x, y, z] = unitAt(lat, lon)
    const width = Math.max(2 * g.dLatR, 1.5 * RAD, radius)
    const modes = pressureModes(width), bins = Math.ceil(14 / width)
    const scale = speed * Math.min(MAX_RATIO, .5 * strength)
    if (scale < MIN_SIGNAL) return
    if (live.length >= MAX_PULSES) live.shift()
    live.push({x, y, z, phase: 0, scale, modes, bins})
    if (coeff.length < modes.length) coeff = new Float64Array(modes.length)
    if (profile.length < 2 * bins + 1) profile = new Float64Array(2 * bins + 1)
  }
  function step(seconds: number, outE: Float32Array, outN: Float32Array) {
    if (!live.length) return false
    const many = live.length > 1
    const e = many ? (east ??= new Float32Array(N)) : outE
    const n = many ? (north ??= new Float32Array(N)) : outN
    if (many) {e.fill(0); n.fill(0)}
    let count = 0
    for (const p of live) {
      p.phase += speed * seconds / g.R
      const scale = p.scale * Math.exp(-ABSORPTION * p.phase)
      if (scale < MIN_SIGNAL) continue
      live[count++] = p
      const {bins} = p
      radialVelocity(p.modes, p.phase, scale, bins, coeff, profile)
      for (let row = 0, i = 0; row < H; row++) {
        const sp = sinLat[row], cp = cosLat[row]
        for (let col = 0; col < W; col++, i++) {
          const along = cosLon[col] * p.x + sinLon[col] * p.y
          const dot = sp * p.z + cp * along
          const abs = Math.abs(dot)
          if (abs >= 1 - 1e-15) continue
          const u = bins * Math.sqrt(1 - abs)
          const k = dot >= 0 ? u : 2 * bins - u, j = k | 0
          const factor = profile[j] + (k - j) * (profile[j + 1] - profile[j])
          e[i] += factor * (sinLon[col] * p.x - cosLon[col] * p.y)
          n[i] += factor * (sp * along - cp * p.z)
        }
      }
    }
    live.length = count
    if (many) {
      const max2 = limit * limit
      for (let i = 0; i < N; i++) {
        const a = e[i], b = n[i], v2 = a * a + b * b
        const gain = v2 > max2 ? limit / Math.sqrt(v2) : 1
        outE[i] += a * gain; outN[i] += b * gain
      }
    }
    return count > 0
  }
  function snapshot() {
    const saved = live.map(p => ({...p}))
    return () => {live = saved.map(p => ({...p}))}
  }
  return {add, step, snapshot, reset() {live = []; east = north = undefined}, get active() {return live.length > 0}}
}

type Sim = ReturnType<typeof directPulses>
type Op = {add: [number, number, number, number]} | {step: number} | {snap: true} | {restore: true} | {reset: true}

/** Ambient wind with signed zeros (all of it on odd steps), so a skipped cell and an added zero differ in their bits. */
function ambient(N: number, seed: number) {
  const e = new Float32Array(N), n = new Float32Array(N)
  if (seed & 1) {e.fill(-0); n.fill(-0); return {e, n}}
  for (let i = 0; i < N; i++) {
    const r = Math.sin(i * 12.9898 + seed) * 43758.5453
    e[i] = i % 7 === 0 ? -0 : (r - Math.floor(r) - .5) * 30
    n[i] = i % 5 === 0 ? -0 : Math.fround(e[i] * -.7)
  }
  return {e, n}
}

/** Runs the same script on both forms and returns the number of steps compared. */
function compare(g: ForceGrid, ops: Op[], speed = 310) {
  const run = (s: Sim) => {
    const frames: Uint32Array[] = [], results: unknown[] = []
    let restore: (() => void) | undefined, seed = 0
    for (const op of ops) {
      if ('add' in op) s.add(...op.add)
      else if ('snap' in op) restore = s.snapshot()
      else if ('restore' in op) restore!()
      else if ('reset' in op) s.reset()
      else {
        const {e, n} = ambient(g.N, seed++)
        results.push(s.step(op.step, e, n), s.active)
        const f = new Uint32Array(2 * g.N)
        f.set(new Uint32Array(e.buffer)); f.set(new Uint32Array(n.buffer), g.N)
        frames.push(f)
      }
    }
    return {frames, results}
  }
  const want = run(directPulses(g, speed)), got = run(createPressurePulses(g, speed))
  expect(got.results).toEqual(want.results)
  for (let s = 0; s < want.frames.length; s++) {
    const a = want.frames[s], b = got.frames[s]
    let first = -1
    for (let i = 0; i < a.length && first < 0; i++) if (a[i] !== b[i]) first = i
    expect({step: s, first}).toEqual({step: s, first: -1})
  }
  return want.frames.length
}

const steps = (k: number, seconds = 300): Op[] => Array.from({length: k}, () => ({step: seconds}))

test('a lone wide or narrow pulse matches the direct form bit for bit, with and without a cell path', () => {
  for (const [W, H] of [[64, 32], [75, 40], [520, 260]]) {
    const g = createForceGrid(W, H, 6371e3)
    expect(compare(g, [{add: [12, 33, 6 * RAD, 1]}, ...steps(4)])).toBe(4)
    expect(compare(g, [{add: [-35, -120, 0, .7]}, ...steps(4, 2000)])).toBe(4)
  }
})

test('overlapping pulses at one place and at distant places sum in order, are limited and decay', () => {
  const g = createForceGrid(96, 48, 6371e3)
  const ops: Op[] = [
    {add: [12, 33, 0, .8]}, {step: 300}, {add: [-40, 179.9, 3 * RAD, .9]}, {step: 300},
    // Same site again, interleaved with the other: the per-cell order of summation must follow insertion.
    {add: [12, 33, 0, .8]}, {add: [12, 33, 6 * RAD, 1.2]}, ...steps(3),
    {add: [89.5, -60, 0, .3]}, ...steps(2),
    // A weak pulse decays below the threshold while others continue: count drops inside a step.
    {add: [0, 0, 0, .00065]}, ...steps(6, 20000),
  ]
  compare(g, ops)
})

test('overlapping pulses above the cell-path limit recompute their geometry with the same values', () => {
  const g = createForceGrid(520, 260, 6371e3)
  compare(g, [{add: [12, 33, 0, .8]}, {add: [12, 33, 6 * RAD, .9]}, {add: [-40, 179.9, 0, 1]}, ...steps(2)])
})

test('sources at a pole, on the antimeridian and with antipodes on grid rows', () => {
  const g = createForceGrid(72, 36, 3389.5e3)
  // Row centres lie at 90 - (y + .5) * 5, so the antipode of (-2.5, x) lies on row 17 and of 2.5 on row 18.
  compare(g, [{add: [90, 0, 0, 1]}, ...steps(2, 900)], 240)
  compare(g, [{add: [-90, 45, 0, 1]}, {add: [0, 180, 0, 1]}, {add: [0, -180, 0, 1]}, ...steps(3, 900)], 240)
  compare(g, [{add: [2.5, -177.5, 0, 1]}, {add: [-2.5, 2.5, 0, 1]}, ...steps(3, 900)], 240)
  compare(g, [{add: [-2.5, 2.5, 0, 1]}, ...steps(3, 900)], 240)
})

test('the thirteenth source evicts the oldest; snapshots, restores and resets replay exactly', () => {
  const g = createForceGrid(80, 40, 6371e3)
  const adds: Op[] = Array.from({length: 13}, (_, k) => ({add: [-70 + 11 * k, -175 + 29 * k, k % 3 ? 0 : 4 * RAD, .5 + .04 * k] as [number, number, number, number]}))
  compare(g, [...adds.slice(0, 6), {step: 300}, ...adds.slice(6), ...steps(2),
    {snap: true}, ...steps(2), {add: [5, 5, 0, 1]}, {step: 300}, {restore: true}, ...steps(2),
    {restore: true}, {step: 300}, {reset: true}, {step: 300}, {add: [5, 5, 0, 1]}, ...steps(2)])
})

test('a single pulse after overlapping ones and the reverse switch forms without drift', () => {
  const g = createForceGrid(64, 32, 6371e3)
  compare(g, [{add: [10, 10, 0, 1]}, {step: 300}, {add: [-10, 100, 0, 1]}, ...steps(2), {reset: true},
    {add: [-10, 100, 0, 1]}, ...steps(2), {snap: true}, {add: [30, -30, 0, 1]}, {step: 300}, {restore: true}, ...steps(2)])
})

test('inputs stay untouched: spectra, and the wind only gains the pulse', () => {
  const modes = pressureModes(.1), copy = modes.slice()
  const g = createForceGrid(48, 24, 6371e3)
  const p = createPressurePulses(g, 310)
  expect(p.step(300, new Float32Array(g.N), new Float32Array(g.N))).toBe(false)
  p.add(0, 0, .1, 1)
  const e = new Float32Array(g.N), n = new Float32Array(g.N)
  expect(p.step(300, e, n)).toBe(true)
  expect(modes).toEqual(copy)
  expect(e.some(v => v !== 0)).toBe(true)
  // Zero strength, zero speed and NaN are ignored as before.
  const q = createPressurePulses(g, 0); q.add(0, 0, 0, 1); expect(q.active).toBe(false)
  p.reset(); p.add(0, 0, 0, NaN); expect(p.active).toBe(false)
})
