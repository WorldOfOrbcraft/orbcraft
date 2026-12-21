import {expect, test} from 'bun:test'
import {createNrPlayback, createNrWaveformModes, nrModeFrequency, nrModesAt, nrStrainAt, prepareNrMode, prepareNrStrain} from '../../src/physics/relativity/merger'

test('prepared evaluators preserve reference values on irregular grids and changing times', () => {
  const times = [0, .4, 1.1, 2, 3.4, 5, 7, 9]
  const w = createNrWaveformModes({times, modes: [{ell: 2, m: 2, re: times.map(t => Math.cos(t)), im: times.map(t => Math.sin(t))}, {ell: 3, m: -1, re: times.map(t => t*t), im: times.map(t => t/3)}]})
  const orientation = {inclination: 1.2, azimuth: .7, polarizationAngle: .2}
  for (const points of [2, 4, 6, 8, 12]) {
    const options = {points}, mode = prepareNrMode(w, 2, 2, options), strain = prepareNrStrain(w, orientation, options)
    for (const t of [0, .21, 1.1, 3, 8.99, 9, 2.2]) {
      for (const d of [0, 1] as const) {
        const v = nrModesAt(w, t, d, options), a = mode.at(t, d)
        expect(a.re).toBe(v.re[0]); expect(a.im).toBe(v.im[0])
      }
      expect(mode.frequency(t)).toBe(nrModeFrequency(w, 2, 2, t, options))
      expect(strain(t)).toEqual(nrStrainAt(w, t, orientation, options))
    }
    expect(() => mode.at(-1)).toThrow(RangeError)
    expect(() => strain(NaN)).toThrow(RangeError)
  }
  expect(() => prepareNrMode(w, 4, 4)).toThrow(RangeError)
  const playback = createNrPlayback(w), prepared = playback.prepare(orientation)
  for (const t of [-1, 0, 2.7, 9, 10]) expect(prepared(t)).toEqual(playback.sample(t, orientation))
  expect(() => prepared(Infinity)).toThrow(RangeError)
})
