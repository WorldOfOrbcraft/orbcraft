import {expect, test} from 'bun:test'
import {createCoupledSpacetime} from '../../src/physics/relativity/coupledSpacetime'
import {
  cartesianKerrSchildMetric, createKerrFluidMetricSample, custom3DMetric, minkowski3DMetric, sphericalKerrSchildMetric,
  type KerrFluidMetric,
} from '../../src/physics/relativity/kerrFluidMetric'
import {idealGasEos3D} from '../../src/physics/relativity/kerrFluidPhysics'
import {kerrRadiationConserved, kerrRadiationFrame} from '../../src/physics/relativity/kerrRadiationFrame'
import type {RadM1Conserved, RadM1Moments} from '../../src/physics/relativity/radM1Types'
import {RadiationAmrBridge, type UniformRadiationSource} from '../../src/physics/relativity/radiationAmrBridge'
import {createSpacetimeGrid, gridCoordX, gridCoordY, gridCoordZ} from '../../src/physics/relativity/spacetimeInitialData'
import type {SpacetimeGrid} from '../../src/physics/relativity/spacetimeTypes'

const fields = ['eK', 'fx', 'fy', 'fz'] as const
const box = {lower: [6, 1, 2], upper: [9, 3, 6]} as const
const bounds = {xMin: 6, xMax: 9, yMin: 1, yMax: 3, zMin: 2, zMax: 6}
const periodic = [true, true, true] as const
const nonuniform = (x: number, y: number, z: number) => ({
  E: 0.002 * (1 + x + y * z), fx: 0.002 * y, fy: -0.001 * z, fz: 0.001 * (x - z),
})

function uniformGeometry(
  metric: KerrFluidMetric, grid = createSpacetimeGrid({nx: 9, ny: 8, nz: 11, bounds}),
) {
  return {grid, metricAt: (i: number, j: number, k: number) =>
    metric.sample(gridCoordX(grid, i), gridCoordY(grid, j), gridCoordZ(grid, k), createKerrFluidMetricSample())}
}

function budget(source: UniformRadiationSource): RadM1Conserved {
  const {grid} = source
  const total = {eK: 0, fx: 0, fy: 0, fz: 0}
  for (let k = 0; k < grid.nz; k++) for (let j = 0; j < grid.ny; j++) for (let i = 0; i < grid.nx; i++) {
    const metric = source.metricAt(i, j, k)
    const conserved = kerrRadiationConserved(source.radiationAt(i, j, k)!, metric)
    const volume = grid.dx * grid.dy * grid.dz * kerrRadiationFrame(metric).sqrtGamma
    for (const key of fields) total[key] += volume * conserved[key]
  }
  return total
}

function expectBudget(actual: RadM1Conserved, expected: RadM1Conserved) {
  for (const key of fields)
    expect(Math.abs(actual[key] - expected[key])).toBeLessThan(2e-14 * Math.max(1, Math.abs(expected[key])))
}

test('initializes and reads an actual coupled solver in an aligned nonuniform roundtrip', () => {
  const options = {
    spacetime: {grid: {nx: 8, bounds}, order: 2, initialData: {kind: 'minkowski'}} as const,
    fluid: {eos: idealGasEos3D(4 / 3), initialize: () => ({rho: 0.01, p: 0.001, v1: 0, v2: 0, v3: 0})},
  }
  const seed = createCoupledSpacetime(options)
  const bridge = new RadiationAmrBridge({...box, metric: minkowski3DMetric(), minLevel: 3, periodic, initial: nonuniform})
  const projected = bridge.restrict(seed)
  expect(() => projected.initialize(6, 1, 2)).toThrow(/cell centre/)
  const coupled = createCoupledSpacetime({...options, radiation: {initialize: projected.initialize}})
  expect(coupled.radiationAt(7, 4, 1)).toEqual(nonuniform(
    gridCoordX(seed.grid, 7), gridCoordY(seed.grid, 4), gridCoordZ(seed.grid, 1)))
  expectBudget(budget(coupled), bridge.adaptive.integratedRadiation())
  const restored = bridge.prolong(coupled)
  expect(restored.adaptive.cells()).toEqual(bridge.adaptive.cells())
  expect(restored.adaptive.energyBudget().residual).toBe(0)
})

test('preserves all four budgets across mixed-level and nonaligned grids in a Kerr chart', () => {
  const metric = cartesianKerrSchildMetric(1, 0.4)
  const bridge = new RadiationAmrBridge({...box, metric, minLevel: 1, maxLevel: 4, periodic, initial: nonuniform})
  for (let pass = 0; pass < 3; pass++)
    bridge.adaptive.adapt(cell => cell.center[0] < (cell.level === 3 ? 6.4 : 7) ? 'refine' : 'keep')
  bridge.adaptive.step(0.1 * bridge.adaptive.stableStep())
  const leaves = bridge.adaptive.cells()
  expect([...new Set(leaves.map(leaf => leaf.level))].sort()).toEqual([1, 2, 3, 4])
  const geometry = uniformGeometry(metric)
  const transferred = bridge.restrict(geometry)
  const source = {...geometry, radiationAt: (i: number, j: number, k: number) => transferred.initialize(
    gridCoordX(geometry.grid, i), gridCoordY(geometry.grid, j), gridCoordZ(geometry.grid, k))}
  const original = bridge.adaptive.integratedRadiation()
  expectBudget(budget(source), original)
  expect(transferred.moments[0]!.E).toBeLessThan(transferred.moments.at(-1)!.E)
  const restored = bridge.prolong(source)
  expectBudget(restored.adaptive.integratedRadiation(), original)
  expect(restored.adaptive.cells().map(({level, index}) => ({level, index})))
    .toEqual(leaves.map(({level, index}) => ({level, index})))
  expect(restored.adaptive.time).toBe(0)
  expect(bridge.adaptive.time).toBeGreaterThan(0)
  expect(bridge.adaptive.cells()).toEqual(leaves)
})

test('weights a uniform cell cut by an octree face using geometric overlap', () => {
  const metric = minkowski3DMetric()
  const bridge = new RadiationAmrBridge({...box, metric, minLevel: 1, initial: x =>
    x < 7.5 ? {E: 2, fx: 1, fy: 0, fz: 0} : {E: 4, fx: 0, fy: -1, fz: 0}})
  const geometry = uniformGeometry(metric)
  const transfer = bridge.restrict(geometry)
  expect(transfer.moments[4]).toEqual({E: 3, fx: 0.5, fy: -0.5, fz: 0})
  expect(transfer.moments[3]!.E).toBe(2)
  expect(transfer.moments[5]!.E).toBe(4)
  const source = {...geometry, radiationAt: (i: number): RadM1Moments => ({E: 1 + i, fx: i / 4, fy: 0, fz: 0})}
  const restored = bridge.prolong(source)
  expect(restored.adaptive.cells()[0]!.radiation.eK).toBeCloseTo(25 / 9, 14)
  expectBudget(restored.adaptive.integratedRadiation(), budget(source))
})

test('rejects different bounds, malformed spacing, incompatible metrics and absent radiation', () => {
  const metric = minkowski3DMetric()
  const bridge = new RadiationAmrBridge({...box, metric, initial: nonuniform})
  const geometry = uniformGeometry(metric)
  expect(() => bridge.restrict({...geometry, grid: {...geometry.grid, xMax: 10}})).toThrow(/matching Cartesian grid bounds/)
  expect(() => bridge.restrict({...geometry, grid: {...geometry.grid, dx: 1}})).toThrow(/valid uniform spacing/)
  expect(() => bridge.restrict(uniformGeometry(cartesianKerrSchildMetric(1)))).toThrow(/incompatible.*metric/i)
  expect(() => bridge.prolong({...geometry, radiationAt: () => undefined})).toThrow(/missing uniform radiation/i)
  expect(() => new RadiationAmrBridge({...box, metric: sphericalKerrSchildMetric(1), initial: nonuniform}))
    .toThrow(/Cartesian metric/)
})

test('fails when geometric remapping leaves the target realizability cone', () => {
  const metric = custom3DMetric({alpha: x => 0.25 + (x - 7.5) ** 2})
  const bridge = new RadiationAmrBridge({...box, metric, initial: () => ({E: 1, fx: 0.8, fy: 0, fz: 0})})
  expect(() => bridge.restrict(uniformGeometry(metric))).toThrow(/non-realizable at uniform cell/)
  const reverseMetric = custom3DMetric({alpha: x => 1 / (0.25 + (x - 7.5) ** 2)})
  const reverse = new RadiationAmrBridge({...box, metric: reverseMetric, initial: nonuniform})
  expect(() => reverse.prolong({...uniformGeometry(reverseMetric), radiationAt: () => ({E: 1, fx: 0.8, fy: 0, fz: 0})}))
    .toThrow(/non-realizable at octree leaf/)
})
