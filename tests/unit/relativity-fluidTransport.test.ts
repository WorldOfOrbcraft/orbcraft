import {expect, test} from 'bun:test'
import {DynamicMetricGrmhd3D} from '../../src/physics/relativity/dynamicMetricSolver'
import {DynamicMetricError, wrapStationaryMetric} from '../../src/physics/relativity/dynamicMetricTypes'
import {cartesianKerrSchildMetric} from '../../src/physics/relativity/kerrFluidMetric'
import {KerrFluidError, idealGasEos3D} from '../../src/physics/relativity/kerrFluidPhysics'
import {KerrFluid3D, type KerrFluid3DOptions} from '../../src/physics/relativity/kerrFluidSolver'

const fields = ['rho', 'p', 'v1', 'v2', 'v3', 'b1', 'b2', 'b3'] as const
const initial = (x: number, y: number, z: number) => ({
  rho: 1 + 0.02 * x, p: 0.2 + 0.01 * y, v1: 0.01, v2: -0.02, v3: 0.01,
  b1: 0.01 + 0.001 * y, b2: -0.015, b3: 0.02 + 0.001 * x * z,
})
const vectorPotential = (x: number, y: number, z: number) => [0.01 * z, 0.02 * x, 0.03 * y] as const

for (const divergenceControl of ['uct', 'flux-ct', 'none'] as const) {
  test(`stationary and wrapped dynamic metrics share ${divergenceControl} transport and preserve distinct rollback errors`, () => {
    const options: KerrFluid3DOptions = {
      cells: [4, 5, 6],
      domain: {x1: [5, 6], x2: [-0.5, 0.5], x3: [-0.5, 0.5]},
      eos: idealGasEos3D(4 / 3),
      metric: cartesianKerrSchildMetric(1, 0.5),
      riemann: divergenceControl === 'uct' ? 'hll' : 'llf',
      divergenceControl,
    }
    const stationary = new KerrFluid3D(options)
    const dynamic = new DynamicMetricGrmhd3D({...options, metric: wrapStationaryMetric(options.metric)})
    if (divergenceControl === 'flux-ct') {
      stationary.initializeWithVectorPotential(initial, vectorPotential)
      dynamic.initializeWithVectorPotential(initial, vectorPotential)
    } else {
      stationary.initialize(initial)
      dynamic.initialize(initial)
    }
    const snapshot = (solver: KerrFluid3D | DynamicMetricGrmhd3D) => fields.map(field => solver.field(field))
    expect(snapshot(dynamic)).toEqual(snapshot(stationary))
    const dt = stationary.stableStep() / 4
    expect(dynamic.stableStep() / 4).toBe(dt)
    stationary.step(dt)
    dynamic.step(dt)
    const before = snapshot(stationary)
    expect(snapshot(dynamic)).toEqual(before)
    const {metricWorkEnergy, ...dynamicBudget} = dynamic.diagnostics()
    expect(metricWorkEnergy).toBe(0)
    expect(dynamicBudget).toEqual(stationary.diagnostics())

    const invalidExchange = () => ({s1: 0, s2: 0, s3: 0, e: NaN})
    expect(() => stationary.step(dt, invalidExchange)).toThrow(KerrFluidError)
    expect(() => dynamic.step(dt, invalidExchange)).toThrow(DynamicMetricError)
    expect(snapshot(stationary)).toEqual(before)
    expect(snapshot(dynamic)).toEqual(before)
    expect(stationary.time).toBe(dt)
    expect(dynamic.time).toBe(dt)
  })
}
