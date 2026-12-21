import {describe, expect, test} from 'bun:test'
import {allocateSpacetimeFields, createSpacetimeGrid, initBrillLindquist} from '../../src/physics/relativity/spacetimeInitialData'
import {measureStrongFieldConvergence, vacuumHamiltonianGrid} from '../../src/physics/relativity/strongFieldConvergence'

const domain = {margin: 1.5, punctures: [[0, 0, 0] as const], exclusionRadius: 1.5}
describe('strong-field convergence', () => {
  test('finite RMS survives extreme changes of units', () => {
    for (const scale of [1e-200, 1e200]) {
      const grids = [8, 16].map((nx, i) => {
        const grid = createSpacetimeGrid({nx, halfExtent: 4})
        return {grid, values: new Float64Array(grid.totalPoints).fill(scale / 4 ** i)}
      })
      const report = measureStrongFieldConvergence(grids, domain, () => 0)
      expect(report.orders[0]).toBeCloseTo(2, 10)
      expect(report.errors[0]!.l2).toBe(scale)
    }
  })
  test('measures exterior vacuum Hamiltonian convergence on real Brill-Lindquist data', () => {
    const levels = [16, 32, 64].map(nx => {
      const grid = createSpacetimeGrid({nx, halfExtent: 4})
      const fields = allocateSpacetimeFields(grid.totalPoints)
      initBrillLindquist(grid, fields, {kind: 'brill-lindquist', punctures: [{mass: 1, position: [0, 0, 0]}]})
      return vacuumHamiltonianGrid(grid, fields, 2)
    })
    const result = measureStrongFieldConvergence(levels, domain, () => 0)
    expect(result.samples).toBeGreaterThan(100)
    expect(result.errors[2]!.l2).toBeLessThan(result.errors[1]!.l2)
    expect(result.errors[1]!.l2).toBeLessThan(result.errors[0]!.l2)
    expect(result.orders[1]!).toBeGreaterThan(1.5)
    expect(result.orders[1]!).toBeLessThan(2.5)
  })
  test('detects divergence, zero errors, invalid grids and empty regions', () => {
    const levels = [8, 16, 32].map((nx, i) => {
      const grid = createSpacetimeGrid({nx, halfExtent: 4})
      return {grid, values: new Float64Array(grid.totalPoints).fill(2 ** i)}
    })
    const d = {margin: 1, punctures: [], exclusionRadius: 0}
    expect(measureStrongFieldConvergence(levels, d, () => 0).orders[0]).toBeCloseTo(-1)
    expect(measureStrongFieldConvergence(levels, d).orders[0]).toBeCloseTo(-1)
    expect(measureStrongFieldConvergence(levels, d, () => 1).orders[0]).toBeNull()
    expect(() => measureStrongFieldConvergence(levels, {...d, margin: 5}, () => 0)).toThrow()
    expect(() => measureStrongFieldConvergence([levels[0]!, levels[0]!], d, () => 0)).toThrow()
    expect(() => measureStrongFieldConvergence(levels, {...d, margin: 0}, () => NaN)).toThrow()
  })
})
