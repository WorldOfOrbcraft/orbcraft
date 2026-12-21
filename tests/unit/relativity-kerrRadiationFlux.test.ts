import {expect, test} from 'bun:test'
import {createKerrFluidMetricSample} from '../../src/physics/relativity/kerrFluidMetric'
import {evaluateKerrRadiation} from '../../src/physics/relativity/kerrRadiationFlux'
import {radM1MomentumSource, radM1ToFlux, radOrthonormalToConserved} from '../../src/physics/relativity/radM1Closure'

test('3D radiation x flux and geometric source agree with diagonal M1', () => {
  const diagonal = {
    alpha: 0.8, betaX: 0.2, gammaXX: 2, gammaYY: 3, gammaZZ: 4,
    dAlpha: 0.12, dBetaX: -0.2, dGammaXX: 0.6, dGammaYY: 0.1, dGammaZZ: -0.2,
  }
  const g = Object.assign(createKerrFluidMetricSample(), {
    alpha: diagonal.alpha, beta1: diagonal.betaX, g11: diagonal.gammaXX,
    g22: diagonal.gammaYY, g33: diagonal.gammaZZ,
  })
  g.dAlpha[0] = diagonal.dAlpha
  g.dBeta[0] = diagonal.dBetaX
  g.dGamma.set([diagonal.dGammaXX, 0, 0, diagonal.dGammaYY, 0, diagonal.dGammaZZ])
  const m = {E: 2, fx: 0.3, fy: -0.2, fz: 0.4}
  const {fluxes, source, speeds} = evaluateKerrRadiation(radOrthonormalToConserved(m, diagonal), g)
  const expected = radM1ToFlux(m, diagonal)
  for (const key of ['eK', 'fx', 'fy', 'fz'] as const)
    expect(fluxes[0][key]).toBeCloseTo(expected[key], 13)
  expect(source.fx).toBeCloseTo(radM1MomentumSource(m, diagonal), 13)
  expect(source).toMatchObject({eK: 0, fy: 0, fz: 0})
  expect(speeds[0]).toBeCloseTo(0.2 + 0.8 / Math.sqrt(2), 13)
  expect(speeds[1]).toBeCloseTo(0.8 / Math.sqrt(3), 13)
  expect(speeds[2]).toBeCloseTo(0.4, 13)
})

test('sheared spatial metric transports a y-directed light beam with shift in all directions', () => {
  const g = Object.assign(createKerrFluidMetricSample(), {
    alpha: 0.8, beta1: 0.1, beta2: -0.2, beta3: 0.3, g12: 0.5,
  })
  const radiation = {eK: 0.95, fx: 0.5, fy: 1, fz: 0}
  const {fluxes, speeds} = evaluateKerrRadiation(radiation, g)
  const beamSpeeds = [-0.1, 1, -0.3] as const
  for (const dir of [0, 1, 2] as const) {
    for (const key of ['eK', 'fx', 'fy', 'fz'] as const)
      expect(fluxes[dir][key]).toBeCloseTo(beamSpeeds[dir] * radiation[key], 13)
    expect(speeds[dir]).toBeGreaterThanOrEqual(Math.abs(beamSpeeds[dir]))
  }
  expect(speeds[0]).toBeCloseTo(0.1 + 0.8 / Math.sqrt(0.75), 13)
})

test('geometric sources contract off-diagonal pressure and differentiate each shift component', () => {
  const g = Object.assign(createKerrFluidMetricSample(), {alpha: 0.75, g12: 0.5})
  g.dGamma[1] = 2
  g.dAlpha[1] = 0.3
  g.dBeta.set([2, 3, 4], 6)
  const isotropic = evaluateKerrRadiation({eK: 2.25, fx: 0, fy: 0, fz: 0}, g)
  // For E=3, P^{12}=γ^{12}=−2/3; the derivative contracts both 12 and 21.
  expect(isotropic.source.fx).toBeCloseTo(-1, 13)
  expect(isotropic.source.fy).toBeCloseTo(-0.9, 13)
  expect(isotropic.source.fz).toBe(0)
  const streaming = evaluateKerrRadiation({eK: 0.75, fx: 0.5, fy: 1, fz: 0}, g)
  expect(streaming.source.fz).toBeCloseTo(4, 13)
  expect(streaming.source.eK).toBe(0)
})
