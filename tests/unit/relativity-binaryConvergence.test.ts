import {describe, expect, test} from 'bun:test'
import {runBinaryConvergence} from '../../src/physics/relativity/binaryConvergence'
import {SpacetimeEvolution3D} from '../../src/physics/relativity/spacetimeSolver'
import {measureStrongFieldConvergence, vacuumHamiltonianGrid} from '../../src/physics/relativity/strongFieldConvergence'

const options = {
  resolutions: [8, 16, 32] as const, halfExtent: 4, endTime: 0.1,
  punctures: [{mass: 0.5, position: [-1, 0, 0] as const}, {mass: 0.5, position: [1, 0, 0] as const}] as const,
  margin: 2, exclusionRadius: 1, order: 2 as const,
}

describe('evolved binary exterior convergence', () => {
  test('evolves every level to the same time and measures finite fixed samples', () => {
    const result = runBinaryConvergence(options)
    expect(result.levels.every(l => l.steps > 0 && Math.abs(l.time - options.endTime) < 1e-12)).toBe(true)
    expect(result.hamiltonian.samples).toBeGreaterThan(0)
    expect(result.selfConvergence.samples).toBe(result.hamiltonian.samples)
    expect(result.hamiltonian.errors.every(e => Number.isFinite(e.l2) && Number.isFinite(e.linf))).toBe(true)
    expect(result.selfConvergence.errors.every(e => Number.isFinite(e.l2))).toBe(true)
    const initial = options.resolutions.map(nx => {
      const sim = new SpacetimeEvolution3D({grid: {nx, halfExtent: options.halfExtent}, initialData: {kind: 'brill-lindquist', punctures: options.punctures}, order: 2})
      return vacuumHamiltonianGrid(sim.grid, sim.snapshotFields(), 2)
    })
    const before = measureStrongFieldConvergence(initial, {margin: options.margin, exclusionRadius: options.exclusionRadius, punctures: options.punctures.map(p => p.position)}, () => 0)
    expect(result.hamiltonian.errors[0]!.l2).not.toBeCloseTo(before.errors[0]!.l2, 8)
  }, 30000)
  test('rejects invalid times, refinement and stencil margins', () => {
    expect(() => runBinaryConvergence({...options, endTime: 0})).toThrow()
    expect(() => runBinaryConvergence({...options, resolutions: [8, 16, 24]})).toThrow()
    expect(() => runBinaryConvergence({...options, margin: 1})).toThrow()
    expect(() => runBinaryConvergence({...options, maxSteps: 0})).toThrow()
  })
})
