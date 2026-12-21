import {describe, expect, test} from 'bun:test'
import {createCoupledSpacetime, type CoupledSpacetimeRadiationOptions} from '../../src/physics/relativity/coupledSpacetime'
import {idealGasEos3D} from '../../src/physics/relativity/kerrFluidPhysics'

const rho0 = 0.012
const p0 = 0.003
const E0 = 0.016
const gas = () => ({rho: rho0, p: p0, v1: 0, v2: 0, v3: 0})
const isotropic = (E: number) => ({E, fx: 0, fy: 0, fz: 0})
const fluid = {eos: idealGasEos3D(4 / 3), initialize: gas}

function referenceScale(end: number): number {
  const rate = (a: number) => Math.sqrt(8 * Math.PI / 3 * (rho0 / a + (3 * p0 + E0) / a ** 2))
  const dt = end / 512
  let a = 1
  for (let i = 0; i < 512; i++) {
    const k1 = rate(a)
    const k2 = rate(a + dt * k1 / 2)
    const k3 = rate(a + dt * k2 / 2)
    const k4 = rate(a + dt * k3)
    a += (dt / 6) * (k1 + 2 * k2 + 2 * k3 + k4)
  }
  return a
}

function expandingBox(radiation?: CoupledSpacetimeRadiationOptions) {
  return createCoupledSpacetime({
    spacetime: {
      grid: {nx: 8, halfExtent: 2}, order: 2,
      initialData: {kind: 'flat-flrw', dust: rho0, radiation: 3 * p0 + E0},
    },
    fluid, radiation,
  })
}

function flatBox(radiation: CoupledSpacetimeRadiationOptions, {maxConstraintL2, gamma = 4 / 3}: {
  maxConstraintL2?: number; gamma?: number
} = {}) {
  return createCoupledSpacetime({
    spacetime: {
      grid: {nx: 12, ny: 8, nz: 9, halfExtent: 2}, order: 2,
      initialData: {kind: 'minkowski'}, gauge: {slicing: 'static', shift: 'zero'},
      guards: {maxConstraintL2},
    },
    fluid: {...fluid, eos: idealGasEos3D(gamma)}, radiation,
  })
}

describe('coupled BSSN-W, GRMHD and grey M1', () => {
  test('redshifts separate isotropic radiation and converges on the mixed Friedmann solution', () => {
    const end = 0.5
    const exactA = referenceScale(end)
    const none = expandingBox()
    expect(none.radiationAt(0, 0, 0)).toBeUndefined()
    expect(none.diagnostics()).not.toHaveProperty('radiation')
    expect(none.diagnostics().spacetime.hamiltonianL2).toBeGreaterThan(0.1)
    none.step(0.0625)
    const errors = [8, 16, 32].map(steps => {
      const sim = expandingBox({initialize: () => isotropic(E0)})
      const initial = sim.matterAt(0, 0, 0)
      expect(initial.energy).toBeCloseTo(rho0 + 3 * p0 + E0, 14)
      expect(initial.stress[0]).toBeCloseTo(p0 + E0 / 3, 14)
      expect(sim.diagnostics().spacetime.hamiltonianL2).toBeLessThan(1e-12)
      sim.step(end / steps)
      if (steps === 8) expect(sim.field('K')[0]!).toBeGreaterThan(none.field('K')[0]!)
      for (let i = 1; i < steps; i++) sim.step(end / steps)
      const a = 1 / sim.field('W')[0]!
      const rad = sim.radiationAt(0, 0, 0)!
      expect(rad.fx).toBe(0)
      expect(rad.fy).toBe(0)
      expect(rad.fz).toBe(0)
      const {spacetime, radiation: budget} = sim.diagnostics()
      expect(budget!.metricWork).toBeLessThan(0)
      expect(Math.abs(budget!.residual)).toBeLessThan(1e-12)
      expect(budget!.toMatter).toBe(0)
      return [Math.abs(a / exactA - 1), Math.abs(rad.E * exactA ** 4 / E0 - 1), spacetime.hamiltonianL2]
    })
    for (let component = 0; component < 3; component++) {
      expect(errors[0]![component]! / errors[1]![component]!).toBeGreaterThan(6)
      expect(errors[1]![component]! / errors[2]![component]!).toBeGreaterThan(6)
      expect(errors[2]![component]!).toBeLessThan(1e-6)
    }
  })

  test('transports a nearly free-streaming pulse and sources momentum and anisotropic curvature', () => {
    const sim = flatBox({initialize: x => {
      const E = E0 * (1 + 0.5 * Math.cos(Math.PI * x / 2))
      return {E, fx: 0.999 * E, fy: 0, fz: 0}
    }})
    const [i, j, k] = [6, 3, 4]
    const initial = sim.radiationAt(i, j, k)!
    const projected = sim.matterAt(i, j, k)
    expect(projected.momentum[0]).toBeCloseTo(initial.fx, 14)
    expect(projected.stress[0] - p0).toBeCloseTo(initial.E, 3)
    expect(projected.stress[3] - p0).toBeLessThan(0.002 * initial.E)
    const sineMoment = () => Array.from({length: sim.grid.nx}, (_, i) => {
      const x = sim.grid.xMin + (i + 0.5) * sim.grid.dx
      return sim.radiationAt(i, j, k)!.E * Math.sin(Math.PI * x / 2)
    }).reduce((sum, value) => sum + value, 0)
    expect(Math.abs(sineMoment())).toBeLessThan(1e-14)
    sim.step(0.02)
    expect(sineMoment()).toBeGreaterThan(1e-4)
    const p = (k * sim.grid.ny + j) * sim.grid.nx + i
    expect(sim.field('Axx')[p]!).toBeLessThan(sim.field('Ayy')[p]!)
    expect(Math.abs(sim.field('Gammax')[p]!)).toBeGreaterThan(1e-4)
    expect(Math.abs(sim.diagnostics().radiation!.residual)).toBeLessThan(1e-12)
  })

  test('exchanges absorbing radiation energy with the gas on the final slice', () => {
    const initialize = () => isotropic(E0)
    const gasOptions = {gamma: 5 / 3}
    const uncoupled = flatBox({initialize}, gasOptions)
    const absorbing = flatBox({initialize, exchange: {thermal: {
      radiationConstant: 0, temperatureScale: 1, opacity: () => ({kappaA: 10, kappaS: 0}),
    }}}, gasOptions)
    const dt = 0.02
    uncoupled.step(dt)
    absorbing.step(dt)
    expect(absorbing.snapshotFields()).toEqual(uncoupled.snapshotFields())
    expect(absorbing.radiationAt(0, 0, 0)!.E).toBeCloseTo(uncoupled.radiationAt(0, 0, 0)!.E / (1 + 10 * dt), 13)
    expect(absorbing.primitive(0, 0, 0).p).toBeGreaterThan(uncoupled.primitive(0, 0, 0).p)
    const diag = absorbing.diagnostics()
    expect(diag.radiation!.toMatter).toBeGreaterThan(0)
    expect(diag.fluid.radiationTotals.energy).toBeCloseTo(diag.radiation!.toMatter, 13)
    expect(Math.abs(diag.radiation!.residual)).toBeLessThan(1e-12)
    uncoupled.step(dt)
    absorbing.step(dt)
    expect(absorbing.field('K')[0]! - uncoupled.field('K')[0]!).toBeGreaterThan(1e-4)
  })

  test('rejects unrealizable input and retains all committed states on CFL and final constraint failures', () => {
    expect(() => flatBox({initialize: () => ({...isotropic(E0), fx: 2 * E0})}))
      .toThrow(expect.objectContaining({code: 'non-realizable'}))
    // The gas alone starts below this guard on the flat seed, whereas gas plus photons exceeds it.
    const sim = flatBox({initialize: () => isotropic(E0)}, {maxConstraintL2: 1.3})
    const snapshot = () => ({fields: sim.snapshotFields(), gas: sim.conserved(0, 0, 0),
      radiation: sim.radiationAt(0, 0, 0), diagnostics: sim.diagnostics()})
    const before = snapshot()
    expect(sim.stableStep()).toBeLessThan(0.08)
    expect(() => sim.step(0.2)).toThrow(expect.objectContaining({code: 'cfl-violation'}))
    expect(snapshot()).toEqual(before)
    expect(() => sim.step(0.02)).toThrow(expect.objectContaining({code: 'constraint-blowup'}))
    expect(snapshot()).toEqual(before)
  })

  test('retries a failed final exchange from the same three committed states', () => {
    let evaluationsUntilFailure = 500
    const options = {initialize: () => isotropic(E0), exchange: {thermal: {
      radiationConstant: 0, temperatureScale: 1,
      opacity: () => {
        if (--evaluationsUntilFailure === 0) throw new Error('opacity unavailable')
        return {kappaA: 5, kappaS: 0}
      },
    }}}
    const sim = flatBox(options)
    const before = sim.diagnostics()
    expect(() => sim.step(0.02)).toThrow('opacity unavailable')
    expect(sim.diagnostics()).toEqual(before)
    expect(sim.radiationAt(0, 0, 0)).toEqual(isotropic(E0))
    const reference = flatBox(options)
    sim.step(0.02)
    reference.step(0.02)
    expect(sim.snapshotFields()).toEqual(reference.snapshotFields())
    expect(sim.diagnostics()).toEqual(reference.diagnostics())
  })
})
