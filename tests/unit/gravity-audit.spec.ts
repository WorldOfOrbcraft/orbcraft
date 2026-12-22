import {expect, test} from 'bun:test'
import {solveTov, TovError} from '../../src/physics/relativity/tov'

// ε/Pc = 1/4 + (P/Pc)/4 + (P/Pc)², so the core is causal but the envelope is acausal.
const centralPressurePa = 1e35
const eos = {
  energyDensity(pressurePa: number) {
    const p = pressurePa / centralPressurePa
    return centralPressurePa * (.25 + .25 * p + p * p)
  },
  soundSpeedRatio(pressurePa: number) {
    return 1 / Math.sqrt(.25 + 2 * (pressurePa / centralPressurePa))
  },
}

test('TOV diagnoses the envelope even with profile recording disabled', () => {
  const recorded = solveTov(eos, centralPressurePa)
  const summary = solveTov(eos, centralPressurePa, {record: false})

  expect(eos.soundSpeedRatio(centralPressurePa)).toBeLessThan(1)
  expect(recorded.maxSoundSpeedRatio).toBeCloseTo(2, 10)
  expect(recorded.maxPressureOverEnergy).toBeGreaterThan(.79)
  expect(summary.maxSoundSpeedRatio).toBe(recorded.maxSoundSpeedRatio)
  expect(summary.maxPressureOverEnergy).toBe(recorded.maxPressureOverEnergy)
  expect(summary.causal).toBe(false)
  expect(summary.profile.radiusM).toHaveLength(0)
})

test('strict TOV summary rejects an acausal envelope', () => {
  expect(() => solveTov(eos, centralPressurePa, {record: false, requireCausal: true}))
    .toThrow(expect.objectContaining({name: TovError.name, code: 'acausal'}))
})
