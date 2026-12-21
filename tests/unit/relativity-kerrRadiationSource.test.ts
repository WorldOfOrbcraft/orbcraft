import {expect, test} from 'bun:test'
import {createMetricSample} from '../../src/physics/relativity/grmhdMetric'
import {cartesianKerrSchildMetric, createKerrFluidMetricSample} from '../../src/physics/relativity/kerrFluidMetric'
import {idealGasEos3D, primitiveToConserved3D, recoverPrimitive3D} from '../../src/physics/relativity/kerrFluidPhysics'
import {kerrRadiationFrame} from '../../src/physics/relativity/kerrRadiationFrame'
import {coupleKerrRadiationSource} from '../../src/physics/relativity/kerrRadiationSource'
import {radOrthonormalToConserved} from '../../src/physics/relativity/radM1Closure'
import {coupleGrmhdRadiationSource} from '../../src/physics/relativity/radM1Source'

const eos = idealGasEos3D(4 / 3)
const primitive = {rho: 1, p: 0.25, v1: 0.12, v2: -0.1, v3: 0.07, b1: 0.11, b2: 0.2, b3: -0.05}
const moments = {E: 0.18, fx: 0.04, fy: -0.05, fz: 0.03}
const thermal = {temperatureScale: 1, radiationConstant: 0.5, opacity: () => ({kappaA: 40, kappaS: 25})}

test('Kerr source agrees with diagonal GRMHD coupling including lapse and shift', () => {
  const g = {...createKerrFluidMetricSample(), alpha: 0.7, beta1: 0.23, g11: 1.6, g22: 2.1, g33: 1.2}
  const diagonal = {...createMetricSample(), alpha: g.alpha, betaX: g.beta1, gammaXX: g.g11, gammaYY: g.g22, gammaZZ: g.g33}
  const matter = primitiveToConserved3D(primitive, g, eos)
  const radiation = radOrthonormalToConserved(moments, diagonal)
  const actual = coupleKerrRadiationSource(matter, radiation, g, eos, thermal, 0.2)
  const reference = coupleGrmhdRadiationSource({
    D: matter.D, e: matter.e, sx: matter.s1, sy: matter.s2, sz: matter.s3, bx: matter.b1, by: matter.b2, bz: matter.b3,
  }, radiation, diagonal, eos, thermal, 0.2)
  expect(actual.matter.e).toBeCloseTo(reference.matter.e, 12)
  expect(actual.matter.s1).toBeCloseTo(reference.matter.sx, 12)
  expect(actual.matter.s2).toBeCloseTo(reference.matter.sy, 12)
  expect(actual.matter.s3).toBeCloseTo(reference.matter.sz, 12)
  for (const component of ['eK', 'fx', 'fy', 'fz'] as const)
    expect(actual.radiation[component]).toBeCloseTo(reference.radiation[component], 12)
})

test('stiff exchange on spinning Kerr conserves Killing energy and covariant momentum', () => {
  const g = cartesianKerrSchildMetric(1, 0.9).sample(2.5, -1.2, 0.9, createKerrFluidMetricSample())
  expect(Math.abs(g.g12)).toBeGreaterThan(0.01)
  const frame = kerrRadiationFrame(g)
  const [fx, fy, fz] = frame.fromLocalCovector(moments.fx, moments.fy, moments.fz)
  const radiation = {eK: g.alpha * moments.E - g.beta1 * fx - g.beta2 * fy - g.beta3 * fz, fx, fy, fz}
  const matter = primitiveToConserved3D(primitive, g, eos)
  const actual = coupleKerrRadiationSource(matter, radiation, g, eos, thermal, 15)
  expect(actual.iterations).toBeGreaterThan(0)
  expect(actual.residual).toBeLessThan(1e-12)
  expect(Math.abs(actual.radiation.eK - radiation.eK)).toBeGreaterThan(0.01)
  for (const [fluid, rad] of [['e', 'eK'], ['s1', 'fx'], ['s2', 'fy'], ['s3', 'fz']] as const)
    expect(actual.matter[fluid] + actual.radiation[rad]).toBeCloseTo(matter[fluid] + radiation[rad], 14)
  for (const component of ['D', 'b1', 'b2', 'b3'] as const)
    expect(actual.matter[component]).toBe(matter[component])
  expect(recoverPrimitive3D(actual.matter, g, eos).ok).toBe(true)
  expect(coupleKerrRadiationSource(matter, radiation, g, eos, thermal, 0))
    .toEqual({matter, radiation, iterations: 0, residual: 0})
})
