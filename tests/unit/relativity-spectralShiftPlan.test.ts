import {expect, test} from 'bun:test'
import {spectralShift as s} from '../../src/physics/relativity'

test('prepared PCM transport matches all bands, moments and boundary losses exactly', () => {
  const sourceGrid = s.createSpectralGrid([1, 2, 3.7, 4, 100, 200, 300])
  for (const targetGrid of [sourceGrid, s.createSpectralGrid([2, 3]), s.createSpectralGrid([0.5, 3, 5, 101, 203])]) {
    for (const shiftFactor of [1e-4, 0.5, 1, 1.4, 2, 1000]) {
      const options = {sourceGrid, targetGrid, shiftFactor, numberDilation: 0.75, planckConstant: 2}
      const remap = s.preparePcmEnergyShift(options)
      for (const bandEnergies of [Float64Array.of(1, 0, 3, 2, 8, 1), new Float64Array(6), new Float64Array(6).fill(3)]) {
        const reference = s.remapSpectralSpectrum({...options, bandEnergies, conserve: 'energy', reconstruction: 'pcm'})
        expect(remap(bandEnergies)).toEqual(reference)
      }
    }
  }
})

test('prepared transport validates inputs and snapshots source geometry', () => {
  const sourceGrid = s.createSpectralGrid([1, 2, 4])
  const remap = s.preparePcmEnergyShift({sourceGrid, shiftFactor: 1})
  const result = remap([2, 3])
  sourceGrid.edgesHz.fill(0)
  expect(remap([2, 3])).toEqual(result)
  expect(() => remap([0])).toThrow()
  expect(() => remap([-1, 2])).toThrow()
  expect(() => remap([NaN, 2])).toThrow()
  expect(() => s.preparePcmEnergyShift({sourceGrid, shiftFactor: 0})).toThrow()
})
