import {describe, expect, test} from 'bun:test'
import {createCoupledSpacetime} from '../../src/physics/relativity/coupledSpacetime'
import {idealGasEos3D} from '../../src/physics/relativity/kerrFluidPhysics'

const eos = idealGasEos3D(4 / 3)
const rho0 = 0.012
const p0 = 0.003
const homogeneous = () => ({rho: rho0, p: p0, v1: 0, v2: 0, v3: 0})

function expandingBox() {
  return createCoupledSpacetime({
    spacetime: {
      grid: {nx: 8, halfExtent: 2},
      initialData: {kind: 'flat-flrw', dust: rho0, radiation: 3 * p0},
      order: 2,
    },
    fluid: {eos, initialize: homogeneous},
  })
}

// Friedmann equation for a flat, homogeneous comoving gamma-law gas with Γ = 4/3.
// Rest mass redshifts as a^-3 and the internal energy 3p as a^-4.
function referenceScale(endTime: number): number {
  const rate = (a: number) => Math.sqrt(8 * Math.PI / 3 * (rho0 / a + 3 * p0 / (a * a)))
  const dt = endTime / 1024
  let a = 1
  for (let i = 0; i < 1024; i++) {
    const k1 = rate(a)
    const k2 = rate(a + dt / 2 * k1)
    const k3 = rate(a + dt / 2 * k2)
    const k4 = rate(a + dt * k3)
    a += dt / 6 * (k1 + 2 * k2 + 2 * k3 + k4)
  }
  return a
}

describe('coupled BSSN-W and GRMHD', () => {
  test('converges on a self-gravitating expanding gamma-law gas', () => {
    const endTime = 0.5
    const exactA = referenceScale(endTime)
    const exactP = p0 / exactA ** 4
    const errors = [4, 8, 16].map(steps => {
      const sim = expandingBox()
      const initial = sim.diagnostics()
      expect(initial.spacetime.hamiltonianL2).toBeLessThan(1e-12)
      for (let i = 0; i < steps; i++) sim.step(endTime / steps)
      const a = 1 / sim.field('W')[0]!
      const {rho, p} = sim.primitive(0, 0, 0)
      const diag = sim.diagnostics()
      expect(diag.spacetime.time).toBe(endTime)
      expect(diag.fluid.time).toBe(endTime)
      expect(diag.fluid.totals.mass).toBeCloseTo(initial.fluid.totals.mass, 13)
      expect(diag.fluid.metricWorkEnergy).toBeLessThan(0)
      expect(Math.abs(diag.fluid.budgetResidual[4]!)).toBeLessThan(1e-13)
      expect(Math.abs(rho * a ** 3 - rho0)).toBeLessThan(1e-13)
      expect(sim.matterAt(0, 0, 0).energy).toBeCloseTo(rho + 3 * p, 13)
      return [Math.abs(a - exactA), Math.abs(p / exactP - 1), diag.spacetime.hamiltonianL2]
    })
    expect(errors[2]![2]).toBeLessThan(1e-6)
    expect(errors[2]![0]).toBeLessThan(1e-6)
    expect(errors[2]![1]).toBeLessThan(1e-6)
    for (let component = 0; component < 3; component++) {
      expect(errors[0]![component]! / errors[1]![component]!).toBeGreaterThan(6)
      expect(errors[1]![component]! / errors[2]![component]!).toBeGreaterThan(6)
    }
  })

  test('evolves local magnetized stresses and sources anisotropic curvature on a noncubic grid', () => {
    const sim = createCoupledSpacetime({
      spacetime: {
        grid: {nx: 9, ny: 8, nz: 10, halfExtent: 2},
        initialData: {kind: 'minkowski'},
        gauge: {slicing: 'static', shift: 'zero'},
      },
      fluid: {
        eos,
        initialize: x => ({...homogeneous(), rho: rho0 * (1 + 0.2 * Math.sin(Math.PI * x / 2)), b1: 0.06}),
      },
    })
    // A flat seed with inhomogeneous matter is a feedback check with constraint residual.
    const before = sim.matterAt(6, 1, 3)
    expect(before.energy).toBeGreaterThan(sim.matterAt(1, 1, 3).energy)
    expect(before.stress[0]).toBeLessThan(before.stress[3])
    const initialMass = sim.diagnostics().fluid.totals.mass
    sim.advanceTo(0.06)
    const index = (3 * 8 + 1) * 9 + 6
    expect(sim.field('K')[index]).toBeGreaterThan(0)
    expect(sim.field('K')[index]).toBeGreaterThan(sim.field('K')[(3 * 8 + 1) * 9 + 1]!)
    expect(sim.field('Axx')[index]).toBeGreaterThan(sim.field('Ayy')[index]!)
    expect(sim.metricAt(6, 1, 3).g11).not.toBe(1)
    expect(sim.matterAt(6, 1, 3).energy).not.toBe(before.energy)
    const {fluid} = sim.diagnostics()
    expect(fluid.totals.mass).toBeCloseTo(initialMass, 13)
    expect(fluid.maxDivergenceB).toBeLessThan(1e-13)
  })

  test('rejects invalid input and an oversized step, then can advance both solvers', () => {
    const sim = expandingBox()
    const fields = sim.snapshotFields()
    const before = sim.diagnostics()
    const primitive = sim.primitive(0, 0, 0)
    expect(() => sim.step(NaN)).toThrow(expect.objectContaining({code: 'invalid-input'}))
    expect(() => sim.step(10)).toThrow(expect.objectContaining({code: 'cfl-violation'}))
    expect(() => sim.advanceTo(0.1, {maxSteps: 0})).toThrow(expect.objectContaining({code: 'step-budget'}))
    expect(sim.snapshotFields()).toEqual(fields)
    expect(sim.primitive(0, 0, 0)).toEqual(primitive)
    expect(sim.diagnostics()).toEqual(before)
    sim.advanceTo(0.05)
    expect(sim.time).toBe(0.05)
    expect(sim.steps).toBe(1)
    expect(sim.primitive(0, 0, 0).rho).toBeLessThan(rho0)
  })

  test('rolls back both states when final matter violates the Hamiltonian guard', () => {
    const sim = createCoupledSpacetime({
      spacetime: {
        grid: {nx: 8},
        initialData: {kind: 'minkowski'},
        guards: {maxConstraintL2: 0.1},
      },
      fluid: {eos, initialize: homogeneous},
    })
    const before = sim.diagnostics()
    const fields = sim.snapshotFields()
    const conserved = sim.conserved(0, 0, 0)
    const primitive = sim.primitive(0, 0, 0)
    const metric = sim.metricAt(0, 0, 0)
    expect(() => sim.step(0.05)).toThrow(expect.objectContaining({code: 'constraint-blowup'}))
    expect(sim.snapshotFields()).toEqual(fields)
    expect(sim.conserved(0, 0, 0)).toEqual(conserved)
    expect(sim.primitive(0, 0, 0)).toEqual(primitive)
    expect(sim.metricAt(0, 0, 0)).toEqual(metric)
    expect(sim.diagnostics()).toEqual(before)
  })
})
