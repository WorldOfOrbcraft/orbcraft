import {expect, test} from 'bun:test'
import {RAD} from '../../src/core/angles'
import {createForceGrid} from '../../src/simulation/planetForces/grid'
import {materialModel} from '../../src/simulation/planetForces/materials'
import {createAir} from '../../src/simulation/planetForces/air'
import {createPressurePulses} from '../../src/simulation/planetForces/pulse'

const radius = 6371000, c = 310
const grid = createForceGrid(256, 128, radius)
const fields = () => [new Float32Array(grid.N), new Float32Array(grid.N)] as const
const seconds = (phase: number) => radius * phase / c
const peak = ([e, n]: ReturnType<typeof fields>) => {
  let max = 0
  for (let i = 0; i < e.length; i++) max = Math.max(max, Math.hypot(e[i], n[i]))
  return max
}

// Independent reference at one colatitude. Sum ordinary Legendre functions (no
// derivative recurrence, lookup table or hemisphere reflection). Continue two
// e-folding bandwidths beyond the production cutoff.
function exact(d: number, phase: number, width: number) {
  const x = Math.cos(d)
  let p0 = 1, p1 = x, sum = 0, norm = 1
  for (let l = 1; l < Math.ceil(10 / width); l++) {
    const w = Math.sqrt(l * (l + 1))
    const weight = (2 * l + 1) * Math.exp(-((w * width / 2) ** 2))
    sum += weight * Math.sin(w * phase) / w * l * (p0 - x * p1) / Math.sin(d)
    norm += weight
    const p2 = ((2 * l + 1) * x * p1 - l * p0) / (l + 1)
    p0 = p1
    p1 = p2
  }
  return .5 * c * Math.pow(.5, phase / (2 * Math.PI)) * sum / norm
}

test('pressure impulse reproduces the spherical wave through the far focus and return', () => {
  const g = createForceGrid(360, 181, radius)
  const y = Math.floor(g.H / 2) * g.W
  const east = new Float32Array(g.N), north = new Float32Array(g.N)
  for (const width of [4, 8, 17]) {
    let maxError = 0, asymmetry = 0, crosswind = 0
    for (const phase of [.075, .38, 1.35, 2.81, 3.11, Math.PI, 3.25, 4.7, 6.21]) {
      const wave = createPressurePulses(g, c)
      wave.add(0, .5, width * RAD, 1)
      east.fill(0)
      north.fill(0)
      wave.step(seconds(phase), east, north)
      for (let j = 1; j < 180; j++) {
        const right = y + 180 + j, left = y + 180 - j
        maxError = Math.max(maxError, Math.abs(east[right] - exact(j * RAD, phase, width * RAD)))
        asymmetry = Math.max(asymmetry, Math.abs(east[right] + east[left]))
        crosswind = Math.max(crosswind, Math.abs(north[left]))
      }
      expect(east[y]).toBe(0)
      expect(east[y + 180]).toBe(0)
    }
    expect(asymmetry).toBeLessThan(1e-5)
    expect(crosswind).toBe(0)
    expect(maxError).toBeLessThan(.25)
  }
})

test('source and antipode are at rest, including centres near the pole and across the date line', () => {
  const {W, H, dLon, dLat} = grid
  for (const [x, y] of [[0, 0], [W - 1, H - 2], [45, 82], [77, 63]]) {
    const wave = createPressurePulses(grid, c)
    wave.add(90 - (y + .5) * dLat, (x + .5) * dLon - 180, 6 * RAD, 2)
    const wind = fields()
    wave.step(seconds(Math.PI - .02), ...wind)
    for (const a of wind) {
      expect(a[y * W + x]).toBe(0)
      expect(a[(H - 1 - y) * W + (x + W / 2) % W]).toBe(0)
    }
    const vmax = peak(wind)
    expect(vmax).toBeGreaterThan(30)
    expect(vmax).toBeLessThan(90)
  }
})

test('kinetic energy integrated over spherical area follows the prescribed loss away from either focus', () => {
  function energy(theta: number) {
    const wave = createPressurePulses(grid, c)
    wave.add(0, 180, 6 * RAD, 2)
    const [e, n] = fields()
    wave.step(seconds(theta), e, n)
    let total = 0
    for (let i = 0; i < e.length; i++) total += (e[i] ** 2 + n[i] ** 2) * grid.meanCos[Math.floor(i / grid.W)]
    return total
  }
  const ratio = energy(90 * RAD) / energy(30 * RAD)
  expect(Math.abs(ratio - Math.pow(.5, 1 / 3))).toBeLessThan(.06)
})

test('overlapping waves are limited as vectors, without clipping unrelated wind or exciting an airless body', () => {
  for (const speed of [0, 240, c]) {
    const wave = createPressurePulses(grid, speed)
    for (let i = 0; i < 10; i++) wave.add(0, -180 + i * .03, .1, 4)
    const wind = fields()
    wind[0].fill(100)
    wind[1].fill(-80)
    expect(wave.step(seconds(.06), ...wind)).toBe(speed > 0)
    for (let i = 0; i < grid.N; i++) {wind[0][i] -= 100; wind[1][i] += 80}
    expect(peak(wind)).toBeCloseTo(.6 * speed, 3)
  }
})

test('phase advances by elapsed time, with repeatable checkpoints across restart and full decay', () => {
  const wave = createPressurePulses(grid, c)
  wave.add(-12, 178, .15, 1)
  wave.step(seconds(.02), ...fields())
  const restore = wave.snapshot()
  const single = fields()
  wave.step(seconds(.5), ...single)
  wave.reset()
  expect(wave.active).toBe(false)
  restore()
  for (let i = 0; i < 7; i++) wave.step(seconds(.0625), ...fields())
  const split = fields()
  wave.step(seconds(.0625), ...split)
  let difference = 0
  for (let i = 0; i < grid.N; i++) {
    difference = Math.max(difference, Math.abs(split[0][i] - single[0][i]), Math.abs(split[1][i] - single[1][i]))
  }
  expect(difference).toBeLessThan(.00001)
  expect(wave.step(seconds(100), ...fields())).toBe(false)
  restore()
  const repeat = fields()
  wave.step(seconds(.5), ...repeat)
  expect(repeat).toEqual(single)
})

test('adding an acoustic transient affects air motion but cannot steer a sustained storm or leak into its ocean stress', () => {
  const make = () => createAir(grid, materialModel('ocean'), {
    gravity: 9.81, rotation: 7.2921e-5, stormLandS: 3, stormOceanS: 10, maxStorms: 5, thermalCapMs: 50,
  })
  const a = make(), b = make(), transient = make()
  for (const f of [a, b]) f.addStorm(20, 15, 7 * RAD, 1, 35, 1)
  for (const f of [a, transient]) f.addBlast(20, 10, 7 * RAD, 1)
  const wet = new Uint8Array(grid.N).fill(1), heat = new Float32Array(grid.N)
  for (let k = 0; k < 7; k++) {
    for (const f of [a, b, transient]) f.update(.02, 30000, heat, false, wet, true)
    expect(a.storms).toEqual(b.storms)
    expect(a.tauE).toEqual(b.tauE)
    expect(a.tauN).toEqual(b.tauN)
    expect(a.pressure).toEqual(b.pressure)
    expect(a.windEast).not.toEqual(b.windEast)
    expect(peak([a.tauE, a.tauN])).toBeGreaterThan(0)
    expect(peak([transient.tauE, transient.tauN])).toBe(0)
  }
})

test('pulse caches retire with the source while a scalar checkpoint can still restore it', () => {
  const p = createPressurePulses(grid, c)
  p.add(0, 0, 6 * RAD, 1)
  p.step(seconds(.12), ...fields())
  const hot=p.cachedBytes()
  expect(hot).toBeGreaterThan(8 * grid.N)
  p.add(0, 0, 6 * RAD, 1)
  p.step(seconds(.01), ...fields())
  expect(p.count).toBe(2)
  expect(p.cachedBytes()).toBe(hot)
  const restore=p.snapshot(), expected=fields()
  p.step(seconds(.3), ...expected)
  restore()
  expect(p.cachedBytes()).toBe(hot)
  p.step(seconds(160), ...fields())
  expect(p.count).toBe(0)
  expect(p.cachedBytes()).toBe(0)
  for(let i=0;i<2;i++){
    restore()
    expect(p.cachedBytes()).toBeLessThan(hot / 4)
    const actual=fields()
    p.step(seconds(.3), ...actual)
    expect(actual).toEqual(expected)
    expect(p.cachedBytes()).toBe(hot)
    p.reset()
  }
})
