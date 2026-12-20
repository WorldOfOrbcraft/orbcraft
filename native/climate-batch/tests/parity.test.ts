// Parity of the climate-batch kernel against stepClimate / advanceClimate. Run from the repository root:
//   bun test ./native/climate-batch/tests/parity.test.ts      (builds the wasm first if dist/ is missing)
import {test, expect, beforeAll} from 'bun:test'
import {existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {advanceClimate, stepClimate, type ClimateState, type ClimateWorld} from '../../../src/simulation/planetClimate'
import {climateScenario} from '../../../src/simulation/climateScenarios'
import {STEFAN_BOLTZMANN} from '../../../src/physics/contract'
import {CLIMATE_BATCH_WASM, ClimateBatchUnsupported, advanceAirlessClimate, climateBatchUnsupported, createClimateBatch} from '../bridge'

beforeAll(() => {
  if (!existsSync(CLIMATE_BATCH_WASM)) execFileSync('node', [fileURLToPath(new URL('../build.mjs', import.meta.url))], {stdio: 'inherit'})
})

type Variant = (w: ClimateWorld, s: ClimateState) => void
const variants: Record<string, Variant> = {
  'moon-like, instantaneous sun': () => {},
  'daily mean': w => {w.planet.dailyMean = true},
  'locked substellar meridian': w => {w.planet.solarDayS = null},
  'retrograde solar day, shifted prime meridian': w => {w.planet.solarDayS = -1.7e5; w.planet.initialLongitudeDeg = 40},
  'eccentric tilted orbit with haze': w => {
    Object.assign(w.planet.orbit, {eccentricity: .3, obliquityDeg: 63, perihelionLongitudeDeg: 200}); w.planet.hazeDepth = .6
  },
  'ragged layer counts with tidal and radiogenic heat': (w, s) => {
    w.columns.forEach((c, i) => {
      const m = 1 + i % 5
      c.layers = c.layers.slice(0, m).map((l, k) => ({...l, tidalWm2: (i + k) % 3 ? .02 * k : 0}))
      s.columns[i].temperatureK = s.columns[i].temperatureK.slice(0, m)
      c.basalWm2 = i % 2 ? .05 : -.01
    })
  },
  'single layer columns': (w, s) => {
    w.columns.forEach((c, i) => {c.layers = c.layers.slice(0, 1); s.columns[i].temperatureK = s.columns[i].temperatureK.slice(0, 1)})
  },
  'insulating deep layers': w => {
    for (const c of w.columns) for (const l of c.layers.slice(2)) l.substances = l.substances.map(m => ({...m, conductivity: 0}))
  }
}
const fresh = (name: string, width = 24, height = 12, kind: 'airless' = 'airless') => {
  const {world, state} = climateScenario(kind, width, height)
  variants[name](world, state)
  return {world, state}
}
const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(1e-300, Math.abs(b))

test('constants baked into Rust equal the TypeScript sources', () => {
  expect(STEFAN_BOLTZMANN).toBe(5.670374419e-8)
  expect(Math.PI / 180).toBe(0.017453292519943295)
})

for (const name of Object.keys(variants)) {
  test(`single step: ${name}`, () => {
    const {world, state} = fresh(name)
    const batch = createClimateBatch(world, state)
    let cur = state
    for (let step = 0; step < 6; step++) {
      const ref = stepClimate(world, cur, 4000)
      const got = batch.step(4000, true)
      expect(rel(got.dt, ref.dt)).toBeLessThan(1e-14)
      expect(rel(got.netMeanWm2, ref.netMeanWm2)).toBeLessThan(1e-12)
      for (let i = 0; i < ref.sun.length; i++) {
        expect(Math.abs(got.sun![i] - ref.sun[i])).toBeLessThanOrEqual(1e-12 * Math.max(1, ref.sun[i]))
        expect(Math.abs(got.netWm2![i] - ref.netWm2[i])).toBeLessThanOrEqual(1e-12 * Math.max(1, Math.abs(ref.netWm2[i])))
      }
      const next = batch.readState()
      ref.state.columns.forEach((q, i) => q.temperatureK.forEach((t, k) => expect(rel(next.columns[i].temperatureK[k], t)).toBeLessThan(1e-13)))
      expect(next.timeS).toBeCloseTo(ref.state.timeS, 6)
      cur = ref.state // re-seed the reference state; the kernel continues on its own
    }
    batch.dispose()
  })
  test(`advance over a long span: ${name}`, () => {
    const {world, state} = fresh(name)
    const before = structuredClone(state)
    const span = 6 * 86400
    const ref = advanceClimate(world, state, span)
    const got = advanceAirlessClimate(world, state, span)
    expect(state).toEqual(before) // inputs are never mutated
    expect(Math.abs(got.steps - ref.steps)).toBeLessThanOrEqual(1)
    let worst = 0
    ref.state.columns.forEach((q, i) => q.temperatureK.forEach((t, k) => {worst = Math.max(worst, Math.abs(got.state.columns[i].temperatureK[k] - t))}))
    expect(worst).toBeLessThan(1e-6) // K, after thousands of steps with libm last-bit differences
    expect(got.state.timeS).toBeCloseTo(ref.state.timeS, 6)
    expect(rel(got.budget.energyJm2, ref.budget.energyJm2)).toBeLessThan(1e-9)
    expect(Math.abs(got.budget.meanK - ref.budget.meanK)).toBeLessThan(1e-7)
    expect(got.state.columns.every((q, i) => q.airK === state.columns[i].airK && q.liquid === 0 && q.ice === 0 && q.vapor === 0)).toBe(true)
    expect(Math.abs(got.energyResidualJm2)).toBeLessThan(Math.max(1, Math.abs(ref.energyResidualJm2)) * 1e3 + 1)
  })
}

test('the energy budget closes with the same bookkeeping as the reference', () => {
  const {world, state} = fresh('ragged layer counts with tidal and radiogenic heat')
  const ref = advanceClimate(world, state, 2 * 86400)
  const got = advanceAirlessClimate(world, state, 2 * 86400)
  expect(Math.abs(got.energyResidualJm2 - ref.energyResidualJm2)).toBeLessThan(1e-3 + 1e-9 * Math.abs(ref.budget.energyJm2))
  expect(Math.abs(got.forcingJm2 - ref.forcingJm2)).toBeLessThan(1e-9 * Math.abs(ref.forcingJm2) + 1e-3)
})

test('resident state: advance in pieces equals one advance, and load() restores a snapshot', () => {
  const {world, state} = fresh('moon-like, instantaneous sun')
  const a = createClimateBatch(world, state), b = createClimateBatch(world, state)
  const snapshot = a.temperatures.slice()
  a.advance(86400); a.advance(86400)
  b.advance(2 * 86400)
  // Pieces end exactly on day boundaries, so the step sequence differs slightly; the physics must not.
  const ta = a.temperatures, tb = b.temperatures
  let worst = 0
  for (let i = 0; i < ta.length; i++) worst = Math.max(worst, Math.abs(ta[i] - tb[i]))
  expect(worst).toBeLessThan(1e-3)
  expect(a.timeS).toBeCloseTo(2 * 86400, 6)
  a.load(snapshot, 0)
  expect(a.timeS).toBe(0)
  a.advance(2 * 86400)
  expect(Array.from(a.temperatures)).toEqual(Array.from(b.temperatures))
  a.dispose(); b.dispose()
})

test('several resident batches coexist while linear memory grows', () => {
  const {world, state} = fresh('moon-like, instantaneous sun', 24, 12)
  const first = createClimateBatch(world, state)
  const big = climateScenario('airless', 256, 128)
  const second = createClimateBatch(big.world, big.state) // forces memory.grow
  expect(first.step(600).dt).toBeGreaterThan(0)
  expect(second.step(600).dt).toBeGreaterThan(0)
  first.dispose(); second.dispose()
})

test('scope: air, ocean and condensables are refused, invalid worlds fail like the reference', () => {
  const {world, state} = fresh('moon-like, instantaneous sun')
  expect(climateBatchUnsupported(world, state)).toBeNull()
  const earth = climateScenario('earth', 16, 8)
  expect(climateBatchUnsupported(earth.world, earth.state)).not.toBeNull()
  expect(() => createClimateBatch(earth.world, earth.state)).toThrow(ClimateBatchUnsupported)
  const ocean = structuredClone(world); ocean.columns[3].ocean = true
  expect(() => createClimateBatch(ocean, state)).toThrow(ClimateBatchUnsupported)
  const lava = climateScenario('lava', 16, 8)
  expect(() => createClimateBatch(lava.world, lava.state)).toThrow(ClimateBatchUnsupported)
  for (const mutate of [
    (w: ClimateWorld, s: ClimateState) => {w.columns[2].albedo = 2},
    (w: ClimateWorld, s: ClimateState) => {s.columns[1].temperatureK[0] = -3},
    (w: ClimateWorld, s: ClimateState) => {w.planet.maxStepS = 0},
    (w: ClimateWorld, s: ClimateState) => {w.columns[5].layers[0].depthM = 0},
    (w: ClimateWorld, s: ClimateState) => {w.columns[5].layers[0].substances[0].fraction = .5},
    (w: ClimateWorld, s: ClimateState) => {w.planet.orbit.eccentricity = 1.2},
    (w: ClimateWorld, s: ClimateState) => {s.columns[0].airK = 0}
  ]) {
    const w = structuredClone(world), s = structuredClone(state)
    mutate(w, s)
    expect(() => stepClimate(w, s, 100)).toThrow(RangeError)
    expect(() => createClimateBatch(w, s)).toThrow(RangeError)
  }
  const b = createClimateBatch(world, state)
  expect(() => b.advance(0)).toThrow(RangeError)
  expect(() => b.advance(10, 0)).toThrow(RangeError)
  expect(() => b.step(-1)).toThrow(RangeError)
  expect(() => b.advance(1e6, 3)).toThrow(/substep budget/)
  b.dispose()
  expect(() => b.advance(10)).toThrow(/disposed/)
})

test('a column that would leave (0, inf) K fails the step and keeps the last valid state', () => {
  const {world, state} = fresh('moon-like, instantaneous sun')
  world.columns[7].basalWm2 = -1e12 // drains the deepest layer below zero in one step
  const b = createClimateBatch(world, state)
  const before = b.temperatures.slice()
  expect(() => b.step(600)).toThrow(/Invalid climate column/)
  expect(() => stepClimate(world, state, 600)).toThrow(RangeError)
  expect(Array.from(b.temperatures)).toEqual(Array.from(before))
  expect(b.timeS).toBe(0)
  b.dispose()
})

test('inputs are untouched and the same world can feed two batches', () => {
  const {world, state} = fresh('daily mean')
  const wcopy = structuredClone(world), scopy = structuredClone(state)
  const a = createClimateBatch(world, state), b = createClimateBatch(world, state)
  a.advance(86400)
  expect(Array.from(b.temperatures)).toEqual(Array.from(createClimateBatch(world, state).temperatures))
  expect(world).toEqual(wcopy); expect(state).toEqual(scopy)
  a.dispose(); b.dispose()
})
