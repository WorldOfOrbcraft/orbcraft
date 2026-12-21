import {describe, expect, test} from 'bun:test'
import {initBowenYork} from '../../src/physics/relativity/bowenYork'
import {allocateSpacetimeFields, createSpacetimeGrid, initBrillLindquist} from '../../src/physics/relativity/spacetimeInitialData'
import {FIELD_AXX, FIELD_AXY, FIELD_AYY, FIELD_AZZ, FIELD_W} from '../../src/physics/relativity/spacetimeTypes'

describe('Bowen-York punctures', () => {
  test('reduces exactly to Brill-Lindquist for vanishing momenta', () => {
    const grid = createSpacetimeGrid({nx: 9})
    const expected = allocateSpacetimeFields(grid.totalPoints)
    const fields = allocateSpacetimeFields(grid.totalPoints)
    const punctures = [{mass: 1, position: [0, 0, 0] as const}, {mass: 0.5, position: [1, 0, 0] as const}]
    const analytic = initBrillLindquist(grid, expected, {kind: 'brill-lindquist', punctures})
    const {summary, diagnostic} = initBowenYork(grid, fields, {kind: 'bowen-york', punctures})
    expect(summary.admMass).toBe(analytic.admMass)
    expect(summary.punctures).toEqual(analytic.punctures)
    expect(diagnostic.iterations).toBe(0)
    expect(diagnostic.residualLinf).toBe(0)
    for (let f = 0; f < fields.length; f++) {
      expect(fields[f]!.every((value, p) => Math.abs(value - expected[f]![p]!) < 1e-15)).toBe(true)
    }
  })

  test('populates trace-free curvature and converges the regular Hamiltonian solve', () => {
    const grid = createSpacetimeGrid({nx: 15, ny: 12, nz: 16})
    const fields = allocateSpacetimeFields(grid.totalPoints)
    const {summary, diagnostic} = initBowenYork(grid, fields, {
      kind: 'bowen-york',
      punctures: [{mass: 1, position: [0, 0, 0], momentum: [0.2, 0.1, 0], spin: [0, 0, 0.15]}],
    })
    expect(summary.admMass).toBeGreaterThan(1)
    expect(summary.punctures[0]!.interactionMass).toBeGreaterThan(1)
    expect(diagnostic.iterations).toBeGreaterThan(0)
    expect(diagnostic.residualLinf).toBeLessThanOrEqual(diagnostic.tolerance)
    expect(fields[FIELD_AXX]!.some(value => Math.abs(value) > 1e-4)).toBe(true)
    expect(fields[FIELD_W]!.every(value => value > 0 && value < 1)).toBe(true)
    expect(fields[FIELD_AXX]!.every((value, p) =>
      Math.abs(value + fields[FIELD_AYY]![p]! + fields[FIELD_AZZ]![p]!) < 1e-15)).toBe(true)
  })

  test('refines the finite-domain mass estimate', () => {
    const masses = [12, 24, 48].map(nx => {
      const grid = createSpacetimeGrid({nx, halfExtent: 4})
      return initBowenYork(grid, allocateSpacetimeFields(grid.totalPoints), {
        kind: 'bowen-york',
        punctures: [{mass: 1, position: [0, 0, 0], momentum: [0, 0.1, 0], spin: [0, 0, 0.2]}],
      }).summary.admMass
    })
    expect(Math.abs(masses[2]! - masses[1]!)).toBeLessThan(0.5 * Math.abs(masses[1]! - masses[0]!))
  })

  test('matches axial boost and spin tensor components away from an on-grid puncture', () => {
    const grid = createSpacetimeGrid({nx: 9, halfExtent: 4.5})
    const fields = allocateSpacetimeFields(grid.totalPoints)
    initBowenYork(grid, fields, {
      kind: 'bowen-york',
      punctures: [{mass: 1, position: [0, 0, 0], momentum: [0.2, 0, 0], spin: [0, 0, 0.1]}],
    })
    const centre = (4 * 9 + 4) * 9 + 4
    const W = fields[FIELD_W]!
    expect(W[centre]).toBe(0)
    expect(fields[FIELD_AXY]![centre]).toBe(0)
    for (const side of [-1, 1]) {
      const p = centre + side
      const scale = W[p]! ** 3
      expect(fields[FIELD_AXX]![p]! / scale).toBeCloseTo(side * 0.6, 13)
      expect(fields[FIELD_AXY]![p]! / scale).toBeCloseTo(0.3, 13)
      expect(fields[FIELD_AYY]![p]! / scale).toBeCloseTo(-side * 0.3, 13)
    }
  })

  test('rejects a solve that exhausts its relaxation budget', () => {
    const grid = createSpacetimeGrid({nx: 8})
    const fields = allocateSpacetimeFields(grid.totalPoints)
    expect(() => initBowenYork(grid, fields, {
      kind: 'bowen-york', maxIterations: 1,
      punctures: [{mass: 1, position: [0, 0, 0], momentum: [0, 1, 0]}],
    })).toThrow('iteration budget')
    expect(fields[FIELD_W]!.every(value => value === 0)).toBe(true)
  })
})
