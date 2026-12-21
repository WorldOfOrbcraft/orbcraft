import {expect, test} from 'bun:test'
import {evaluateKerrFluid, idealGasEos3D, KerrFluidWork} from '../../src/physics/relativity/kerrFluidPhysics'
import {createKerrFluidMetricSample, sqrtGamma3D} from '../../src/physics/relativity/kerrFluidMetric'
import {KerrFluid3D} from '../../src/physics/relativity/kerrFluidSolver'
import {
  createKerrTorus, initializeKerrTorus, measureKerrTorusFlux, measureKerrTorusHorizonFlux,
} from '../../src/physics/relativity/kerrTorus'

const options = {mass: 1, spin: 0.8, innerRadius: 8, pressureMaximumRadius: 12, gamma: 4 / 3}

test('Kerr torus peaks at the circular geodesic and has stationary circular flow', () => {
  for (const spin of [-0.8, 0, 0.8]) {
    const torus = createKerrTorus({...options, spin})
    const p = torus.fluid(12, Math.PI / 2)
    expect(p.rho).toBeCloseTo(1, 13)
    expect(p.p).toBeGreaterThan(torus.fluid(11, Math.PI / 2).p)
    expect(p.p).toBeGreaterThan(torus.fluid(13, Math.PI / 2).p)
    expect(p.p).toBeGreaterThan(torus.fluid(12, 1.2).p)
    expect(torus.fluid(8, Math.PI / 2).rho).toBe(1e-5)
    const g = torus.metric.sample(12, Math.PI / 2, 0, createKerrFluidMetricSample())
    const work = new KerrFluidWork()
    expect(evaluateKerrFluid({...p, b1: 0, b2: 0, b3: 0}, g, idealGasEos3D(options.gamma), work)).toBe(true)
    expect(work.u[1]).toBeCloseTo(0, 13)
    expect(Math.sign(work.u[3]!)).toBe(spin < 0 ? -1 : 1)
  }
  expect(() => createKerrTorus({...options, innerRadius: 2})).toThrow()
})

test('Kerr torus poloidal seed preserves discrete divergence through short real evolution', () => {
  const torus = createKerrTorus({...options, magneticAmplitude: 0.08, atmosphere: {density: 1e-4, pressure: 1e-6}})
  const solver = new KerrFluid3D({
    metric: torus.metric,
    eos: idealGasEos3D(torus.gamma),
    domain: {x1: [1.5, 26.5], x2: [0.35, Math.PI - 0.35], x3: [0, 2 * Math.PI]},
    cells: [28, 12, 4],
    boundary: {x3: {low: {kind: 'periodic'}, high: {kind: 'periodic'}}},
    floors: {density: 1e-5, pressure: 1e-7},
    integrator: 'rk2',
    cfl: 0.2,
  })
  initializeKerrTorus(solver, torus)
  const initial = solver.diagnostics()
  expect(initial.maxDivergenceB).toBeLessThan(1e-12)
  expect(initial.maxMagnetization).toBeGreaterThan(0)
  const horizon = measureKerrTorusHorizonFlux(solver, torus)
  expect(horizon.massInflow).toBeGreaterThan(0)
  expect(horizon.electromagneticPower).toBe(0)
  expect(horizon.matterPower).toBeLessThan(0)
  const disk = measureKerrTorusFlux(solver, 12)
  expect(disk.unsignedMagneticFlux).toBeGreaterThan(0)
  expect(Math.abs(disk.electromagneticPower)).toBeGreaterThan(0)
  const work = new KerrFluidWork()
  let totalPower = 0, angularMomentum = 0
  for (let j = 0; j < solver.cells[1]; j++) {
    for (let k = 0; k < solver.cells[2]; k++) {
      const g = solver.metricAt(12, j, k)
      evaluateKerrFluid(solver.primitive(12, j, k), g, solver.eos, work)
      const weight = g.alpha * sqrtGamma3D(g) * solver.dx[1] * solver.dx[2]
      totalPower -= weight * work.T0[1]!
      angularMomentum += weight * work.T3[1]!
    }
  }
  expect(disk.matterPower + disk.electromagneticPower).toBeCloseTo(totalPower, 13)
  expect(disk.matterAngularMomentum + disk.electromagneticAngularMomentum).toBeCloseTo(angularMomentum, 13)
  for (let step = 0; step < 3; step++) solver.step()
  const evolved = solver.diagnostics()
  expect(evolved.time).toBeGreaterThan(0)
  expect(evolved.steps).toBe(3)
  expect(evolved.maxDivergenceB).toBeLessThan(1e-12)
  expect(evolved.recoveryFailures).toBe(0)
  const outflow = measureKerrTorusFlux(solver, 25, 0.7)
  expect(Number.isFinite(outflow.powerWithoutRestMass)).toBe(true)
  expect(Number.isFinite(measureKerrTorusHorizonFlux(solver, torus).electromagneticPower)).toBe(true)
  expect(measureKerrTorusFlux(solver, 25, 0.2).massInflow).toBe(0)
})
