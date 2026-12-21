import {expect, test} from 'bun:test'
import {diagnoseSphericalHorizon, findSphericalHorizon} from '../../src/physics/relativity/horizonFinder'
import {createSpacetimeEvolution} from '../../src/physics/relativity/spacetimeSolver'
import {FIELD_AXX, FIELD_AYY, FIELD_K} from '../../src/physics/relativity/spacetimeTypes'

test('recovers the isotropic Schwarzschild throat and its proper area', () => {
  const center = [0.17, -0.08, 0.06] as const
  const slice = createSpacetimeEvolution({
    grid: {nx: 48, ny: 48, nz: 48, halfExtent: 1.5},
    initialData: {kind: 'brill-lindquist', punctures: [{mass: 1, position: center}]},
  })
  expect(diagnoseSphericalHorizon(slice, 0.4, {center}).meanExpansion).toBeLessThan(0)
  expect(diagnoseSphericalHorizon(slice, 0.6, {center}).meanExpansion).toBeGreaterThan(0)
  const result = findSphericalHorizon(slice, {center, minRadius: 0.35, maxRadius: 0.7, expansionTolerance: 0.004})
  expect(result.status).toBe('found')
  if (result.status !== 'found') return
  expect(result.surface.radius).toBeCloseTo(0.5, 3)
  expect(result.surface.area).toBeCloseTo(16 * Math.PI, 2)
  expect(result.surface.irreducibleMass).toBeCloseTo(1, 4)
  expect(result.surface.maxAbsExpansion).toBeLessThan(0.004)
})

test('flat-space sphere has positive expansion and no bracket', () => {
  const slice = createSpacetimeEvolution({
    grid: {nx: 12, ny: 12, nz: 12, halfExtent: 2},
    initialData: {kind: 'minkowski'},
  })
  const surface = diagnoseSphericalHorizon(slice, 0.8)
  expect(surface.meanExpansion).toBeCloseTo(2 / 0.8, 10)
  expect(surface.area).toBeCloseTo(4 * Math.PI * 0.8 ** 2, 10)
  expect(findSphericalHorizon(slice, {minRadius: 0.4, maxRadius: 1.2}).status).toBe('no-bracket')
  expect(() => diagnoseSphericalHorizon(slice, 1.8)).toThrow(RangeError)
})

test('rejects an angle-averaged zero with substantial local expansion', () => {
  const flat = createSpacetimeEvolution({
    grid: {nx: 16, ny: 16, nz: 16, halfExtent: 2},
    initialData: {kind: 'minkowski'},
  })
  const fields = flat.snapshotFields()
  fields[FIELD_K]!.fill(3)
  fields[FIELD_AXX]!.fill(0.1)
  fields[FIELD_AYY]!.fill(-0.1)
  const slice = {grid: flat.grid, snapshotFields: () => fields}
  const result = findSphericalHorizon(slice, {minRadius: 0.7, maxRadius: 1.3})
  expect(result.status).toBe('residual-too-large')
  if (result.status !== 'residual-too-large') return
  expect(result.surface.radius).toBeCloseTo(1, 6)
  expect(result.surface.meanExpansion).toBeCloseTo(0, 6)
  expect(result.surface.maxAbsExpansion).toBeGreaterThan(0.09)
})
