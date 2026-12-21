import {expect, test} from 'bun:test'
import {findDistortedHorizon} from '../../src/physics/relativity/distortedHorizon'
import {createSpacetimeEvolution} from '../../src/physics/relativity/spacetimeSolver'
import {FIELD_AXX, FIELD_AYY, FIELD_K, FIELD_GXX, FIELD_GYY, FIELD_GZZ} from '../../src/physics/relativity/spacetimeTypes'

const sphere = [0.58,0,0,0,0,0,0,0,0] as const
test('rejects a positive-determinant metric with two negative eigenvalues', () => {
  const flat=createSpacetimeEvolution({grid:{nx:12,halfExtent:2},initialData:{kind:'minkowski'}})
  const fields=flat.snapshotFields()
  fields[FIELD_GXX]!.fill(-1)
  fields[FIELD_GYY]!.fill(-1)
  fields[FIELD_GZZ]!.fill(1)
  const result=findDistortedHorizon({grid:flat.grid,snapshotFields:()=>fields},{initialCoefficients:sphere})
  expect(result.status).toBe('invalid-surface')
})
test('solves Schwarzschild throat and a shifted star-shaped representation', () => {
  const slice=createSpacetimeEvolution({grid:{nx:48,halfExtent:1.5},initialData:{kind:'brill-lindquist',punctures:[{mass:1,position:[0,0,0]}]}})
  const centered=findDistortedHorizon(slice,{initialCoefficients:sphere,tolerance:0.004})
  expect(centered.status).toBe('converged')
  expect(centered.surface!.coefficients[0]).toBeCloseTo(0.5,2)
  expect(centered.surface!.area).toBeCloseTo(16*Math.PI,1)
  expect(centered.surface!.maxAbsExpansion).toBeLessThan(0.004)
  const coarseSlice=createSpacetimeEvolution({grid:{nx:32,halfExtent:1.5},initialData:{kind:'brill-lindquist',punctures:[{mass:1,position:[0,0,0]}]}})
  const exact=[0.5,0,0,0,0,0,0,0,0] as const
  const coarse=findDistortedHorizon(coarseSlice,{initialCoefficients:exact,tolerance:1e-9,maxIterations:0})
  const fine=findDistortedHorizon(slice,{initialCoefficients:exact,tolerance:1e-9,maxIterations:0})
  expect(fine.surface!.rmsExpansion).toBeLessThan(coarse.surface!.rmsExpansion)
  const shifted=findDistortedHorizon(slice,{center:[0.04,0,0],initialCoefficients:sphere,tolerance:0.006})
  expect(shifted.status).toBe('converged')
  expect(shifted.surface!.coefficients[1]).toBeCloseTo(-0.04,2)
  expect(shifted.surface!.maxAbsExpansion).toBeLessThan(0.006)
})

test('reduces anisotropic expansion and reports non-convergence', () => {
  const flat=createSpacetimeEvolution({grid:{nx:20,halfExtent:2},initialData:{kind:'minkowski'}})
  const fields=flat.snapshotFields(); fields[FIELD_K]!.fill(3); fields[FIELD_AXX]!.fill(0.1); fields[FIELD_AYY]!.fill(-0.1)
  const slice={grid:flat.grid,snapshotFields:()=>fields}
  const initial=[1,0,0,0,0,0,0,0,0] as const
  const stopped=findDistortedHorizon(slice,{initialCoefficients:initial,maxIterations:0,tolerance:1e-5})
  expect(stopped.status).toBe('max-iterations')
  const result=findDistortedHorizon(slice,{initialCoefficients:initial,tolerance:0.007})
  expect(result.status).toBe('converged')
  expect(result.surface!.maxAbsExpansion).toBeLessThan(0.007)
  expect(result.surface!.rmsExpansion).toBeLessThan(stopped.surface!.rmsExpansion/10)
  expect(Math.abs(result.surface!.coefficients[4])).toBeGreaterThan(0.01)
  expect(findDistortedHorizon(slice,{initialCoefficients:[-1,0,0,0,0,0,0,0,0]}).status).toBe('invalid-surface')
})
