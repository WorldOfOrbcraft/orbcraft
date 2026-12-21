import {expect, test} from 'bun:test'
import {referenceClimateTransport} from '../../tools/benchmark-climate-transport'
import {climateScenario} from '../../src/simulation/climateScenarios'
import {climateTransport} from '../../src/simulation/climateTransport'
import {prepareClimateTransport} from '../../src/simulation/climateTransportPlan'
import type {ClimateFlux} from '../../src/simulation/planetClimate'

test('overlapping transport outputs are rejected before clearing caller memory', () => {
  const {world, state} = climateScenario('earth', 8, 4)
  const plan = prepareClimateTransport(world)
  const out = plan.createOutput()
  const memory = new Float64Array(33).fill(7)
  out.airW = memory.subarray(0, 32)
  out.oceanW = memory.subarray(1)
  expect(() => plan.run(state, [], [], 1, out)).toThrow('Overlapping')
  expect(memory.every(value => value === 7)).toBe(true)
})

test('prepared transport matches all scalar outputs as state, drivers and capacities change', () => {
  for (const kind of ['earth', 'titan', 'airless'] as const) {
    const {world, state} = climateScenario(kind, 13, 7)
    world.planet.rotationS *= -1
    for (const [i, column] of world.columns.entries()) {
      if (i % 6 === 0 && column.volatile) {
        column.volatile = {...column.volatile, vaporizationJkg: column.volatile.vaporizationJkg * 1.2}
      }
      if (i % 5 === 0 && column.volatile) {
        column.volatile = {...column.volatile, iceDensity: column.volatile.iceDensity * 1.4}
      }
    }
    const plan = prepareClimateTransport(world)
    const output = plan.createOutput()
    const originalAirW = output.airW
    for (let step = 0; step < 18; step++) {
      const drivers: ClimateFlux[] = state.columns.map((column, i) => {
        column.airK += 1.9 * Math.sin(i + step)
        column.temperatureK[0] += 3.2 * Math.cos(i - step)
        if (world.columns[i].volatile) {
          column.ice = 30 * (1 + Math.cos(step + i))
          column.vapor = 10 * (1 + Math.sin(step - i))
        }
        const flux: ClimateFlux = {}
        if ((i + step) % 3 === 0) flux.airStream = 1e8 * Math.cos(step + i)
        if ((i + step) % 4 === 0) flux.oceanStream = 1e6 * Math.sin(step - i)
        return flux
      })
      const caps = state.columns.map((_, i) => 1e7 + 1e6 * Math.cos(i * step))
      const airCap = step % 3 === 0 ? 0 : 1e5 * (step + 1)
      const expected = referenceClimateTransport(world, state, drivers, caps, airCap)
      expect(plan.run(state, drivers, caps, airCap, output)).toBe(output)
      expect(output.airW).toBe(originalAirW)
      expect(output).toEqual(expected)
      expect(climateTransport(world, state, drivers, caps, airCap)).toEqual(expected)
      for (const flux of [output.airW, output.oceanW, output.vapor, output.ice]) {
        let sum = 0, absoluteSum = 0
        for (const value of flux) {
          sum += value
          absoluteSum += Math.abs(value)
        }
        expect(Math.abs(sum)).toBeLessThanOrEqual(absoluteSum * 2e-14)
      }
    }
  }
})

test('both polar caps block external flux and the longitude seam wraps', () => {
  const width = 8
  const {world, state} = climateScenario('earth', width, 2)
  Object.assign(world.planet, {airMixM2s: 0, oceanMixM2s: 0, iceFlowM2s: 0})
  for (const column of world.columns) column.ocean = true
  for (const column of state.columns) {
    column.airK = 1
    column.temperatureK[0] = 1
  }
  const caps = world.columns.map(() => 1)
  const drivers = world.columns.map((_, i) => ({
    airStream: i < width ? 1e9 : 0,
    oceanStream: i < width ? 1e9 : 0,
  }))
  const plan = prepareClimateTransport(world)
  const result = plan.run(state, drivers, caps, 1)
  expect(result.limit).toBe(Infinity)
  for (const field of Object.values(result)) {
    if (field instanceof Float64Array) expect(field.every(value => value === 0)).toBe(true)
  }
  drivers[width].airStream = 1e9
  drivers[width].oceanStream = 1e9
  const crossing = plan.run(state, drivers, caps, 1)
  expect(crossing.airEastMs[width - 1]).toBeLessThan(0)
  expect(crossing.airEastMs[0]).toBeLessThan(0)
  expect(crossing.airEastMs[width * 2 - 1]).toBeGreaterThan(0)
  expect(crossing.airEastMs[width]).toBeGreaterThan(0)
  expect(crossing.airNorthMs[width - 1]).toBeLessThan(0)
  expect(crossing.airNorthMs[0]).toBeGreaterThan(0)
  expect(crossing.airW.every(value => value === 0)).toBe(true)
  expect(crossing.oceanW.every(value => value === 0)).toBe(true)
  expect(crossing).toEqual(referenceClimateTransport(world, state, drivers, caps, 1))
})

test('legacy transport follows in-place world edits and returns independent results', () => {
  const {world, state} = climateScenario('earth', 12, 6)
  const drivers: ClimateFlux[] = world.columns.map(() => ({}))
  const caps = world.columns.map(() => 1e7)
  const airCap = 1e6
  const plan = prepareClimateTransport(world)
  const first = climateTransport(world, state, drivers, caps, airCap)
  const original = structuredClone(first)
  function check() {
    const current = climateTransport(world, state, drivers, caps, airCap)
    expect(current.airW).not.toBe(first.airW)
    expect(current).toEqual(referenceClimateTransport(world, state, drivers, caps, airCap))
    expect(first).toEqual(original)
  }
  world.planet.radiusM *= 0.8
  world.planet.windMs *= 2
  check()
  world.columns[7].ocean = !world.columns[7].ocean
  world.columns[8].elevationM += 900
  check()
  const volatile = world.columns[8].volatile!
  volatile.iceDensity *= 2
  volatile.fusionJkg *= 2
  world.columns[11].volatile = null
  state.columns[8].ice += 100
  state.columns[11].ice += 50
  check()
  expect(plan.run(state, drivers, caps, airCap)).not.toEqual(climateTransport(world, state, drivers, caps, airCap))
})
