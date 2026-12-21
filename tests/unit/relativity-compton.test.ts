import {expect, test} from 'bun:test'
import {thermalComptonize} from '../../src/physics/relativity/compton'
import {BOLTZMANN_CONSTANT_JK, PLANCK_CONSTANT_JS} from '../../src/physics/relativity/transfer'

const electronTemperatureK = 1e6
const frequencyUnit = BOLTZMANN_CONSTANT_JK * electronTemperatureK / PLANCK_CONSTANT_JS

function spectrum(count: number, sample: (x: number) => number) {
  const min = 0.25
  const width = (5 - min) / count
  return {
    electronTemperatureK,
    frequencyEdgesHz: Array.from({length: count + 1}, (_, i) => (min + i * width) * frequencyUnit),
    occupation: Array.from({length: count}, (_, i) => sample(min + (i + 0.5) * width)),
  }
}

test('Kompaneets preserves Planck and nonzero chemical potential equilibria', () => {
  for (const chemicalPotential of [0, 0.7]) {
    const input = spectrum(64, x => 1 / Math.expm1(x + chemicalPotential))
    const result = thermalComptonize({...input, comptonY: 0.04})
    expect(result.steps).toBeGreaterThan(1)
    for (let i = 0; i < input.occupation.length; i++) {
      expect(Math.abs(result.occupation[i]! - input.occupation[i]!)).toBeLessThan(3e-14)
    }
  }
})

test('a dilute soft pulse gains energy and conserves photon number', () => {
  const input = spectrum(64, x => Math.abs(x - 0.8) < 0.1 ? 0.01 : 0)
  const original = input.occupation.slice()
  const result = thermalComptonize({...input, comptonY: 0.03})
  expect(result.radiationEnergyAfter).toBeGreaterThan(result.radiationEnergyBefore)
  expect(result.photonNumberAfter / result.photonNumberBefore).toBeCloseTo(1, 13)
  expect(result.occupation.every(n => n >= 0 && Number.isFinite(n))).toBe(true)
  expect(input.occupation).toEqual(original)
})

test('refining the frequency grid converges the energy exchange of a smooth pulse', () => {
  function exchange(count: number): number {
    const input = spectrum(count, x => 0.4 * Math.exp(-((x - 1.5) ** 2) / 0.18))
    const result = thermalComptonize({...input, comptonY: 0.025})
    return result.radiationEnergyAfter - result.radiationEnergyBefore
  }
  const coarse = exchange(24)
  const medium = exchange(48)
  const fine = exchange(96)
  expect(Math.abs(fine - medium)).toBeLessThan(0.5 * Math.abs(medium - coarse))
})

test('empty spectra and zero time are stationary, and invalid inputs are rejected', () => {
  const vacuum = spectrum(8, () => 0)
  expect(thermalComptonize({...vacuum, comptonY: 1}).steps).toBe(0)
  const populated = spectrum(8, () => 2)
  expect(Array.from(thermalComptonize({...populated, comptonY: 0}).occupation)).toEqual(populated.occupation)
  expect(() => thermalComptonize({...populated, comptonY: 1, maxSteps: 1})).toThrow(RangeError)
  expect(() => thermalComptonize({...spectrum(8, () => -1), comptonY: 0})).toThrow(RangeError)
  expect(() => thermalComptonize({...populated, frequencyEdgesHz: populated.frequencyEdgesHz.reverse(), comptonY: 0})).toThrow(RangeError)
})
