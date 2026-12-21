import {expect, test} from 'bun:test'
import {cartesianKerrSchildMetric, createKerrFluidMetricSample} from '../../src/physics/relativity/kerrFluidMetric'
import {evaluateKerrFluid, idealGasEos3D, KerrFluidWork} from '../../src/physics/relativity/kerrFluidPhysics'
import {
  allocateSpacetimeFields, computeBssnRhs, createSpacetimeEvolution, FIELD_AXX, FIELD_BX, FIELD_GAMMAX, FIELD_K,
  FIELD_W, initMinkowski, projectKerrFluidRadiationMatter, sampleSpacetimeMatterMetric, SpacetimeWork,
} from '../../src/physics/relativity/spacetime'

const gridSpec = {nx: 8, halfExtent: 3}
const source = {energy: 0.03, momentum: [0.01, -0.02, 0.03], stress: [0.04, 0.005, 0, 0.01, 0, 0.01]} as const

test('BSSN matter enters K, trace-free A, Gamma, driver and both physical constraints', () => {
  const model = createSpacetimeEvolution({grid: gridSpec, boundary: 'periodic', initialData: {kind: 'minkowski'}, matterSource: () => source})
  const grid = model.grid
  const fields = allocateSpacetimeFields(grid.totalPoints)
  const rhs = allocateSpacetimeFields(grid.totalPoints)
  initMinkowski(grid, fields)
  fields[FIELD_W]!.fill(0.5)
  computeBssnRhs(grid, fields, rhs, {
    order: model.order, boundary: model.boundary, koEpsilon: 0, gauge: model.gauge, guards: model.guards,
    matterSource: () => source,
  }, new SpacetimeWork())
  expect(rhs[FIELD_K]![0]).toBeCloseTo(4 * Math.PI * (0.03 + 0.25 * 0.06), 13)
  expect(rhs[FIELD_AXX]![0]).toBeCloseTo(-8 * Math.PI * 0.25 * 0.02, 13)
  expect(rhs[FIELD_AXX + 1]![0]).toBeCloseTo(-8 * Math.PI * 0.25 * 0.005, 13)
  expect(rhs[FIELD_GAMMAX + 1]![0]).toBeCloseTo(-16 * Math.PI * source.momentum[1], 13)
  expect(rhs[FIELD_BX + 1]![0]).toBeCloseTo(rhs[FIELD_GAMMAX + 1]![0]!, 13)
  const diagnostics = model.diagnostics()
  expect(diagnostics.hamiltonianL2).toBeCloseTo(16 * Math.PI * source.energy, 13)
  expect(diagnostics.momentumL2).toBeCloseTo(8 * Math.PI * Math.hypot(...source.momentum), 13)
})

test('RK4 evaluates matter at stage times with the stage metric and rolls back invalid sources', () => {
  const times = new Set<number>()
  let invalid = false
  const model = createSpacetimeEvolution({
    grid: gridSpec, boundary: 'periodic', initialData: {kind: 'minkowski'},
    matterSource(point) {
      times.add(point.time)
      const metric = sampleSpacetimeMatterMetric(point)
      expect(metric.g11).toBeGreaterThan(0)
      return {...source, energy: invalid ? NaN : source.energy * (1 + point.time)}
    },
  })
  model.step(0.01)
  expect([...times]).toEqual([0, 0.005, 0.01])
  expect(model.diagnostics().maxKAbs).toBeGreaterThan(0)
  invalid = true
  expect(() => model.step(0.01)).toThrow(/Invalid matter/)
  expect(model.time).toBe(0.01)
  expect(model.steps).toBe(1)
})

test('magnetized Kerr fluid projections match the coordinate stress-energy tensor with nonzero shift', () => {
  const metric = cartesianKerrSchildMetric(1, 0.5).sample(4, 2, 1, createKerrFluidMetricSample())
  const fluid = {rho: 1, p: 0.2, v1: 0.15, v2: -0.2, v3: 0.05, b1: 0.1, b2: -0.3, b3: 0.2}
  const eos = idealGasEos3D(4 / 3)
  const scratch = new KerrFluidWork()
  expect(evaluateKerrFluid(fluid, metric, eos, scratch)).toBe(true)
  const projected = projectKerrFluidRadiationMatter({metric, fluid, eos}, scratch)
  expect(projected.energy).toBeCloseTo(metric.alpha ** 2 * scratch.T[0]!, 13)
  for (const [i, row] of [scratch.T1, scratch.T2, scratch.T3].entries()) {
    expect(projected.momentum[i]).toBeCloseTo(metric.alpha * row[0]!, 13)
  }
  const shiftY = metric.g12 * metric.beta1 + metric.g22 * metric.beta2 + metric.g23 * metric.beta3
  expect(projected.stress[3]).toBeCloseTo(
    shiftY * scratch.T2[0]! + metric.g12 * scratch.T2[1]! + metric.g22 * scratch.T2[2]! + metric.g23 * scratch.T2[3]!, 13,
  )
})

test('M1 radiation projects isotropic stress to the physical metric and a beam to covariant flux products', () => {
  const metric = cartesianKerrSchildMetric(1, 0.5).sample(4, 2, 1, createKerrFluidMetricSample())
  const isotropic = projectKerrFluidRadiationMatter({metric, radiation: {E: 3, fx: 0, fy: 0, fz: 0}})
  expect(isotropic.energy).toBe(3)
  const gamma = [metric.g11, metric.g12, metric.g13, metric.g22, metric.g23, metric.g33]
  for (let i = 0; i < gamma.length; i++) expect(isotropic.stress[i]).toBeCloseTo(gamma[i]!, 13)
  const beam = projectKerrFluidRadiationMatter({metric, radiation: {E: 3, fx: 3, fy: 0, fz: 0}})
  expect(beam.stress[1]).toBeCloseTo(beam.momentum[0] * beam.momentum[1] / beam.energy, 13)
  expect(beam.stress[5]).toBeCloseTo(beam.momentum[2] ** 2 / beam.energy, 13)
})
