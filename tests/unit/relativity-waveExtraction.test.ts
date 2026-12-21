import {expect, test} from 'bun:test'
import {
  allocateSpacetimeFields, createSpacetimeEvolution, createSpacetimeGrid, FIELD_AXX,
  FIELD_GXX, FIELD_K, FIELD_W, gridCoordZ, gridIndex,
} from '../../src/physics/relativity/spacetime'
import {initializeSpacetimeFields} from '../../src/physics/relativity/spacetimeInitialData'
import {extractVacuumPsi4Sphere} from '../../src/physics/relativity/waveExtraction'

const grid = createSpacetimeGrid({nx: 24, halfExtent: 3})

function flatFields() {
  const fields = allocateSpacetimeFields(grid.totalPoints)
  for (const field of [FIELD_W, FIELD_GXX, FIELD_GXX + 3, FIELD_GXX + 5]) fields[field]!.fill(1)
  return fields
}

test('flat vacuum extraction is zero and uses a full solid-angle quadrature', () => {
  const solver = createSpacetimeEvolution({grid: {nx: 16}, initialData: {kind: 'minkowski'}})
  const fields = solver.snapshotFields()
  const sphere = extractVacuumPsi4Sphere(solver.grid, fields, {radius: 1, ellMax: 3})
  expect(sphere.samples.reduce((sum, sample) => sum + sample.weight, 0)).toBeCloseTo(4 * Math.PI, 13)
  expect(sphere.modes).toHaveLength(12)
  for (const item of [...sphere.samples, ...sphere.modes]) expect(Math.hypot(item.re, item.im)).toBeLessThan(1e-14)
  expect(() => extractVacuumPsi4Sphere(solver.grid, fields, {radius: 3.5})).toThrow('stencil')
})

test('Kasner vacuum curvature has the expected pure spin -2 quadrupole', () => {
  // At t=1 the Kasner solution with exponents (2/3, 2/3, -1/3)
  // has gamma=I, K=-1, and E=diag(2/9,2/9,-4/9).
  const fields = flatFields()
  fields[FIELD_K]!.fill(-1)
  fields[FIELD_AXX]!.fill(-1 / 3)
  fields[FIELD_AXX + 3]!.fill(-1 / 3)
  fields[FIELD_AXX + 5]!.fill(2 / 3)
  const sphere = extractVacuumPsi4Sphere(grid, fields, {radius: 1})
  for (const sample of sphere.samples) {
    expect(sample.re).toBeCloseTo(Math.sin(sample.theta) ** 2 / 3, 13)
    expect(sample.im).toBeCloseTo(0, 13)
  }
  for (const mode of sphere.modes) {
    const expected = mode.ell === 2 && mode.m === 0 ? Math.sqrt(32 * Math.PI / 15) / 3 : 0
    expect(mode.re).toBeCloseTo(expected, 12)
    expect(mode.im).toBeCloseTo(0, 12)
  }
})

test('Schwarzschild Coulomb curvature projects to zero under spatial refinement', () => {
  const error = (nx: number) => {
    const grid = createSpacetimeGrid({nx, halfExtent: 3})
    const fields = allocateSpacetimeFields(grid.totalPoints)
    initializeSpacetimeFields(grid, fields, {
      kind: 'brill-lindquist',
      punctures: [{mass: 1, position: [0, 0, 0]}],
    })
    const {samples} = extractVacuumPsi4Sphere(grid, fields, {radius: 1.5})
    return Math.sqrt(samples.reduce((sum, sample) => sum + sample.weight * (sample.re ** 2 + sample.im ** 2), 0))
  }
  const coarse = error(20)
  const fine = error(40)
  expect(fine).toBeLessThan(coarse / 3)
  expect(fine).toBeLessThan(0.001)
})

test('linear outgoing cross polarization checks Codazzi sign and complex dyad', () => {
  // h_xy = amplitude cos(t-z). At t=0, K_xy = -amplitude sin(z)/2.
  const amplitude = 1e-5
  const fields = flatFields()
  for (let z = 0; z < grid.nz; z++) {
    const position = gridCoordZ(grid, z)
    for (let y = 0; y < grid.ny; y++) for (let x = 0; x < grid.nx; x++) {
      const p = gridIndex(grid, x, y, z)
      fields[FIELD_GXX + 1]![p] = amplitude * Math.cos(position)
      fields[FIELD_AXX + 1]![p] = -amplitude * Math.sin(position) / 2
    }
  }
  const radius = 1
  const sphere = extractVacuumPsi4Sphere(grid, fields, {radius})
  for (const {theta, phi, re, im} of sphere.samples) {
    const cosine = Math.cos(theta)
    const expected = Math.cos(radius * cosine) * (1 + cosine) ** 2 / 4
    expect(Math.abs(re / amplitude + expected * Math.sin(2 * phi))).toBeLessThan(0.008)
    expect(Math.abs(im / amplitude - expected * Math.cos(2 * phi))).toBeLessThan(0.008)
  }
})
