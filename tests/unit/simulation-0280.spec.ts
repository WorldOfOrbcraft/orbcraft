import {expect, test} from 'bun:test'
import {multipleScattering} from '../../src/simulation/multiple'
import {skyScattering, type AtmosphereProfile} from '../../src/simulation/scattering'

const atmosphere: AtmosphereProfile = {
  radiusM: 6400000, heightM: 80000, rayleighScaleM: 8000, aerosolScaleM: 1500,
  rayleighRGB: [5.8e-6, 13.5e-6, 33.1e-6], aerosolPerM: 1.4e-5, asymmetry: .76,
}

test('a one-layer zenith column follows the eight-stream recurrence through order 16', () => {
  const {radiusM, heightM, rayleighScaleM, aerosolScaleM, rayleighRGB, aerosolPerM} = atmosphere
  const zenith = multipleScattering(atmosphere, 90, 90, 0, 16, 1)
  const direct = skyScattering(atmosphere, 90, 90, 0, 1)
  expect(zenith.transmittance).toEqual(direct.transmittance)
  expect(zenith.byOrder[0]).toEqual(direct.radiance)

  for (let channel = 0; channel < 3; channel++) {
    const beta = rayleighRGB[channel]
    const depth = beta * rayleighScaleM * (1 - Math.exp(-heightM / rayleighScaleM))
      + aerosolPerM * aerosolScaleM * (1 - Math.exp(-heightM / aerosolScaleM))
    // One midpoint on a vertical solar ray from the layer centre to the top.
    const solarAltitude = heightM * .75, solarPath = heightM * .5
    const beam = Math.exp(-solarPath * (beta * Math.exp(-solarAltitude / rayleighScaleM)
      + aerosolPerM * Math.exp(-solarAltitude / aerosolScaleM))) / (4 * Math.PI)
    let redistribution = 0
    for (const mu of [.125, .375, .625, .875]) redistribution += -Math.expm1(-depth / (2 * mu)) / 4
    const exit = -Math.expm1(-depth)
    for (let order = 2; order <= 16; order++) {
      const expected = beam * redistribution ** (order - 1) * exit
      expect(zenith.byOrder[order - 1][channel] / expected).toBeCloseTo(1, 11)
    }
  }
})

test('twilight retains the same order prefix when extending the solve', () => {
  const short = multipleScattering(atmosphere, -6, 2, 75, 4, 32)
  const long = multipleScattering(atmosphere, -6, 2, 75, 12, 32)
  expect(short.byOrder).toEqual(long.byOrder.slice(0, 4))
  expect(short.transmittance).toEqual(long.transmittance)
  expect(short.byOrder[1].every(channel => channel > 0)).toBe(true)
})
