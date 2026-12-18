// Rest, energy and settling of the planet-force fluid (docs/force-rest.md): a static bed creates no motion, energy or
// water; rotation trades velocity between faces of different depth without creating energy (the unweighted 4-point
// Coriolis mean grew a resonating bay without bound); thin films drain at sheet-flow speed; the TypeScript reference
// and the WebAssembly kernel agree word for word on all of it; reset and checkpoints return the exact state; and
// `active` (physics still evolving) and `changing` (a renderer would still see it) are reported separately.
import {afterEach, expect, test} from 'bun:test'
import {createPlanetForces, PLANET_FORCE_TUNING} from '../../src/simulation/planetForces'
import {createForceGrid} from '../../src/simulation/planetForces/grid'
import {createFluidLayer, FLUID_REST_M, rowAreas, shoaledSignal, type FluidLayer} from '../../src/simulation/planetForces/fluid'
import {hasWasm} from '../../src/native/compute'
import {setShallowWaterBackend, type ShallowWaterBackend} from '../../src/native/shallowWater'

afterEach(() => setShallowWaterBackend('auto'))
const BACKENDS: ShallowWaterBackend[] = hasWasm() ? ['ts', 'wasm'] : ['ts']
const R = 6371008.8, G = 9.81, ROT = 7.2921e-5

/** Mixed-depth bed: land, 1-3 m shelves, 30-110 m bays and deep basins in random cells (fixed seed). */
function patchwork(W: number, H: number, seed = 7) {
  const b = new Float32Array(W * H)
  let s = seed
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648
  for (let i = 0; i < b.length; i++) {const r = rnd(); b[i] = r < .25 ? 20 + 300 * rnd() : r < .45 ? -1 - 2 * rnd() : r < .7 ? -30 - 80 * rnd() : -500 - 3000 * rnd()}
  return b
}

function hump(f: FluidLayer, W: number, H: number, cx: number, cy: number, r: number, a: number) {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = Math.min(Math.abs(x - cx), W - Math.abs(x - cx)), i = y * W + x
    if (f.h[i] > 0) f.h[i] += a * Math.exp(-((dx / r) ** 2 + ((y - cy) / r) ** 2))
  }
  f.live = true
}

/** Potential energy of the surface over max(bed, 0) plus kinetic energy of every wet face, J / rho. */
function energy(f: FluidLayer, bed: Float32Array, W: number, H: number) {
  const g = createForceGrid(W, H, R), A = rowAreas(g)
  let e = 0
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, eta = f.h[i] > 0 ? bed[i] + f.h[i] - Math.max(bed[i], 0) : 0
    e += .5 * G * A[y] * eta * eta
    const k = g.stride[y], east = y * W + (x + k) % W
    const de = Math.max(0, Math.max(bed[i] + f.h[i], bed[east] + f.h[east]) - Math.max(bed[i], bed[east]))
    e += .5 * A[y] * de * f.u[i] ** 2
    if (y) {
      const j = i - W, dn = Math.max(0, Math.max(bed[i] + f.h[i], bed[j] + f.h[j]) - Math.max(bed[i], bed[j]))
      e += .5 * A[y] * g.faceCos[y] / g.meanCos[y] * dn * f.v[i] ** 2
    }
  }
  return e
}

const words = (a: ArrayBufferView) => new Uint32Array(a.buffer, a.byteOffset, a.byteLength / 4)
function same(a: ArrayBufferView, b: ArrayBufferView) {
  const x = words(a), y = words(b)
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return i
  return -1
}

test('a still sea on a static bed stays exactly still: no motion, drift, water or energy appears', () => {
  const W = 96, H = 48, g = createForceGrid(W, H, R), bed = patchwork(W, H)
  for (const backend of BACKENDS) {
    setShallowWaterBackend(backend)
    const f = createFluidLayer(g, {backend, gravity: G, rotation: ROT, density: 1025, drag: .0025, dampingS: 86400})
    f.rest(bed, 0)
    const h0 = f.h.slice(), v0 = f.volume()
    for (let k = 0; k < 200; k++) f.step(400, bed, null, 64)
    expect(same(f.h, h0)).toBe(-1)
    expect(f.u.every(x => x === 0) && f.v.every(x => x === 0)).toBe(true)
    expect(f.volume()).toBe(v0)
    expect(f.live).toBe(false)
    expect(f.signal).toBe(0)
  }
})

test('rotation moves no energy into the flow over faces of different depth', () => {
  // undamped and frictionless: only the wet/dry front and the upwind depth may take energy out. The unweighted
  // 4-point Coriolis mean multiplied the energy of this bed 20-fold in 600 steps and 1e9-fold in 3000.
  const W = 96, H = 48, g = createForceGrid(W, H, R), bed = patchwork(W, H)
  for (const backend of BACKENDS) {
    setShallowWaterBackend(backend)
    const f = createFluidLayer(g, {backend, gravity: G, rotation: ROT, density: 1025, drag: 0, dampingS: 0})
    f.rest(bed, 0)
    hump(f, W, H, W / 2, H / 3, 4, .5)
    const v0 = f.volume(), e0 = energy(f, bed, W, H)
    let peak = 0
    for (let k = 1; k <= 1200; k++) {
      f.step(600, bed, null, 64)
      if (k % 100 === 0) peak = Math.max(peak, energy(f, bed, W, H) / e0)
    }
    expect(peak).toBeLessThan(1.005)
    expect(peak).toBeGreaterThan(.5) // the wave is still there: energy is not simply destroyed
    expect(Math.abs(f.volume() - v0) / v0).toBeLessThan(1e-12)
  }
}, 60000)

test('a closed bay behind a shelf does not ring itself up under rotation (the Toyama case)', () => {
  // a 64 m bay whose only openings are a 1 m shelf (west) and a 500 m basin (north), at 37 N: a gravity wave
  // passing by leaves a seiche that must decay, as it does without rotation
  const W = 256, H = 128, g = createForceGrid(W, H, R)
  const bed = new Float32Array(W * H).fill(400)
  const y0 = Math.floor((90 - 37) / (180 / H)), x0 = W / 2
  for (let y = 4; y < H - 4; y++) for (let x = 0; x < W; x++) if (y < y0 - 1 || Math.abs(x - x0) > 6) bed[y * W + x] = -3000
  for (let x = x0 - 6; x <= x0 + 6; x++) bed[(y0 - 1) * W + x] = -500
  bed[y0 * W + x0] = -64; bed[y0 * W + x0 - 1] = -1; bed[y0 * W + x0 - 2] = -500
  const run = (rotation: number) => {
    setShallowWaterBackend('auto')
    const f = createFluidLayer(g, {gravity: G, rotation, density: 1025, drag: .0025, dampingS: 86400})
    f.rest(bed, 0)
    hump(f, W, H, x0, y0 - 12, 3, 2)
    const bay = y0 * W + x0, swing: number[] = []
    for (let s = 0; s < 6; s++) {
      let m = 0
      for (let k = 0; k < 120; k++) {f.step(500, bed, null, 64); m = Math.max(m, Math.abs(f.h[bay] - 64))}
      swing.push(m)
    }
    return swing
  }
  // over the second day the seiche keeps less than half its first-day swing, with or without rotation (the unweighted
  // Coriolis mean kept 0.73 of it, fed by the shelf)
  for (const swing of [run(ROT), run(0)]) expect(Math.max(...swing.slice(3))).toBeLessThan(.5 * Math.max(...swing.slice(0, 3)))
}, 60000)

test('thin films drain at sheet-flow speed, not at the speed of a 0.1 m layer', () => {
  // a 2 mm film on a 1:1000 slope: steady quadratic drag gives u = sqrt(g S h / Cd) = 0.089 m/s; the old 0.1 m floor
  // on the drag depth let it run sqrt(0.1 / h) = 7 times faster
  const W = 128, H = 64, g = createForceGrid(W, H, R), drag = .0025
  const bed = new Float32Array(W * H), row = H / 2 * W, dx = g.dxE[H / 2]
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) bed[y * W + x] = 2000 - x * dx * 1e-3
  const f = createFluidLayer(g, {gravity: G, rotation: 0, density: 1025, drag, dampingS: 0})
  f.rest(bed, -1e6)
  for (let x = 30; x < 90; x++) f.h[row + x] = .002
  f.live = true
  for (let k = 0; k < 20; k++) f.step(60, bed, null, 64)
  const S = (bed[row + 60] - bed[row + 61]) / dx, steady = Math.sqrt(G * S * .002 / drag)
  expect(f.u[row + 60]).toBeGreaterThan(.7 * steady)
  expect(f.u[row + 60]).toBeLessThan(1.3 * steady)
})

test('coarse frames do not ring up the polar rows (row smoothing scales with each substep)', () => {
  // an Arctic hump over a ridged sea, stepped 3000 model seconds per call (about 18 substeps). Smoothing the strided
  // rows once per call kicked a polar mode at the call rate and grew it 12-fold within 600 calls (to 1.2 m/s later)
  const W = 256, H = 128, g = createForceGrid(W, H, R), bed = new Float32Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) bed[y * W + x] = -4000 + 2500 * Math.sin(x * 6 * Math.PI / W) * Math.cos(y * 5 * Math.PI / H)
  for (const backend of BACKENDS) {
    setShallowWaterBackend(backend)
    const f = createFluidLayer(g, {backend, gravity: G, rotation: ROT, density: 1025, drag: .0025, dampingS: 86400})
    f.rest(bed, 0)
    for (let y = 0; y < 6; y++) for (let x = 0; x < W; x++) f.h[y * W + x] += .3 * Math.exp(-(((x - 150) / 3) ** 2 + ((y - 2) / 1.5) ** 2))
    f.live = true
    const polar = () => {let m = 0; for (let i = 0; i < 11 * W; i++) m = Math.max(m, Math.abs(f.u[i]), Math.abs(f.v[i])); return m}
    let first = 0, peak = 0
    for (let k = 1; k <= 600; k++) {
      f.step(3000, bed, null, 64)
      if (k === 50) first = polar()
      if (k > 50 && k % 50 === 0) peak = Math.max(peak, polar())
    }
    expect(peak).toBeLessThan(first)
    expect(polar()).toBeLessThan(.05 * first)
  }
}, 60000)

test('TypeScript and WebAssembly agree word for word: rotation, shelves, films, poles and the antimeridian', () => {
  if (!hasWasm()) return
  const W = 96, H = 48, g = createForceGrid(W, H, R), bed = patchwork(W, H, 11)
  // a film on land, a polar cap of water and a source straddling the antimeridian
  for (let x = 0; x < W; x++) {bed[x] = -900; bed[W + x] = -700}
  const trace = (backend: ShallowWaterBackend) => {
    setShallowWaterBackend(backend)
    const f = createFluidLayer(g, {backend, gravity: G, rotation: ROT, density: 1025, drag: .0025, dampingS: 86400})
    f.rest(bed, 0)
    hump(f, W, H, 0, H / 2, 3, 3); hump(f, W, H, W / 3, 1, 2, 2)
    for (let i = 0; i < bed.length; i += 37) if (bed[i] > 0 && bed[i] < 60) f.h[i] = .004
    const out: ArrayBufferView[] = []
    for (let k = 0; k < 40; k++) {f.step(900, bed, null, 64); out.push(f.h.slice(), f.u.slice(), f.v.slice(), new Float64Array([f.dtMax, f.signal, +f.live]))}
    return out
  }
  const a = trace('ts'), b = trace('wasm')
  for (let k = 0; k < a.length; k++) expect(same(a[k], b[k])).toBe(-1)
})

test('a wave through the pole and across the antimeridian keeps its volume and stays finite', () => {
  for (const backend of BACKENDS) {
    const f = createPlanetForces({width: 128, height: 64, backend})
    const v0 = f.fluidVolume()
    f.apply({kind: 'tsunami', lon: 179.5, lat: 86, radiusDeg: 4, strength: 1})
    for (let k = 0; k < 120; k++) f.step(1 / 30)
    expect(Math.abs(f.fluidVolume() - v0) / v0).toBeLessThan(1e-12)
    expect(f.wave.every(Number.isFinite)).toBe(true)
    // the far side of the pole and the far side of the antimeridian both moved
    expect(Math.abs(f.sample(0, 80)!.wave)).toBeGreaterThan(1e-3)
    expect(Math.abs(f.sample(-170, 86)!.wave)).toBeGreaterThan(1e-3)
  }
})

test('reset and checkpoints return the exact state, and later steps repeat bit for bit', () => {
  const elevation = patchwork(128, 64, 3)
  const make = () => createPlanetForces({width: 128, height: 64, elevation})
  const fresh = make(), f = make()
  const planes = (p: typeof f) => [p.heightDelta, p.wave, p.water, p.heat, p.shake, p.windEast]
  f.apply({kind: 'tsunami', lon: 10, lat: 30, radiusDeg: 5, strength: 1, bearingDeg: 60})
  f.apply({kind: 'storm', lon: -40, lat: 20, radiusDeg: 6, strength: .5})
  for (let k = 0; k < 30; k++) f.step(1 / 30)
  const back = f.checkpoint(), after: Float32Array[] = []
  for (let k = 0; k < 30; k++) f.step(1 / 30)
  after.push(...planes(f).map(a => a.slice()))
  back()
  for (let k = 0; k < 30; k++) f.step(1 / 30)
  planes(f).forEach((a, k) => expect(same(a, after[k])).toBe(-1))
  f.reset()
  planes(f).forEach((a, k) => expect(same(a, planes(fresh)[k])).toBe(-1))
  expect(f.fluidVolume()).toBe(fresh.fluidVolume())
  expect(f.active).toBe(false); expect(f.changing).toBe(false)
  back()
  expect(f.active).toBe(true)
})

test('active and changing are separate: sub-quantum motion is reported, not hidden, and the field reaches rest', () => {
  const f = createPlanetForces({width: 64, height: 32})
  expect(f.motion()).toMatchObject({active: false, changing: false, waveSignalM: 0})
  f.apply({kind: 'tsunami', lon: 0, lat: 0, radiusDeg: 4, strength: .3})
  expect(f.changing).toBe(true) // a gesture not yet stepped is a pending change
  let quiet = -1, rest = -1
  for (let k = 1; k <= 4 * 1500 && rest < 0; k++) {
    f.step(.25)
    const m = f.motion()
    expect(!m.changing || m.active).toBe(true) // changing implies active
    if (m.changing) quiet = -1
    else if (quiet < 0) quiet = k
    if (!m.active) rest = k
    if (m.active && !m.changing) expect(m.waveSignalM).toBeLessThanOrEqual(PLANET_FORCE_TUNING.displayWaveM)
  }
  expect(quiet).toBeGreaterThan(0)
  expect(rest).toBeGreaterThan(quiet) // a quiet stretch of real, sub-quantum evolution precedes rest
  expect(rest).toBeGreaterThan(0)
  expect(f.motion().waveSignalM).toBeLessThanOrEqual(FLUID_REST_M)
}, 60000)

test('heat on land goes quiet and then rests; a storm stays changing while it blows', () => {
  const W = 96, H = 48, land = new Float32Array(W * H).fill(500)
  const f = createPlanetForces({width: W, height: H, elevation: land})
  f.apply({kind: 'heat', lon: 20, lat: 20, radiusDeg: 6, strength: 1})
  let k = 0
  while (f.active && k < 4 * 600) {f.step(.25); k++}
  expect(f.active).toBe(false); expect(f.changing).toBe(false)
  const sea = createPlanetForces({width: W, height: H})
  sea.apply({kind: 'storm', lon: -40, lat: 20, radiusDeg: 8, strength: 1})
  for (let s = 0; s < 30; s++) sea.step(1 / 30)
  expect(sea.storms().length).toBeGreaterThan(0)
  expect(sea.changing).toBe(true)
}, 30000)

test('the shoaled signal bounds the coastal height of a long wave', () => {
  // a 1 m wave in 4 km of water moves the sea at a sqrt(g / h) = 0.0495 m/s; the signal is that amplitude raised by
  // Green's law to the 1 m isobath (4000^(1/4) = 7.95)
  const u = Math.sqrt(G / 4000)
  expect(shoaledSignal(u, 4000, G)).toBeCloseTo(Math.pow(4000, .25), 6)
  expect(shoaledSignal(u, .5, G)).toBeCloseTo(u * Math.sqrt(.5 / G), 12)
  expect(shoaledSignal(0, 4000, G)).toBe(0)
})
