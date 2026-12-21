import {expect, test} from 'bun:test'
import {
  mapRadialMatterToBssn, radialMatterAdmDiagnostics, radialMatterConstraintResiduals,
  radialMatterOuterBoundary, reconstructRadialMatter, sampleRadialMatterProfile,
  solveRadialMatterConstraints, solveRadialMatterMomentum, studyRadialMatterConvergence,
  weightRadialMatter, radialMatterInitialData,
} from '../../src/physics/relativity/matterConstraints'
import {createSpacetimeGrid, gridIndex} from '../../src/physics/relativity/spacetimeInitialData'
import {createSpacetimeEvolution} from '../../src/physics/relativity/spacetimeSolver'

test('radial constraint data initializes and resets a live evolution without aliasing',()=>{
  const solution=solveRadialMatterConstraints({outerRadius:8,cells:128,
    profile:r=>({energy:1e-4*Math.exp(-r*r),momentum:0})})
  const initialData=radialMatterInitialData(solution)
  const grid={nx:10,halfExtent:3}
  const model=createSpacetimeEvolution({grid,initialData,matterSource:({fields,index,x,y,z})=>({
    energy:1e-4*Math.exp(-x*x-y*y-z*z)*fields[FIELD_W]![index]!**4,
    momentum:[0,0,0],stress:[0,0,0,0,0,0],
  })})
  const w=model.field('W')
  expect(Math.min(...w)).toBeLessThan(1)
  expect(model.initialSummary.admMass).toBeGreaterThan(0)
  model.step(0.001)
  expect(model.field('K').some(v=>v!==0)).toBe(true)
  model.reset()
  expect(model.field('W')).toEqual(w)
  expect(()=>createSpacetimeEvolution({grid,initialData:{...initialData,sample:()=>[]}})).toThrow()
})
import {FIELD_AXX, FIELD_AYY, FIELD_AZZ, FIELD_W} from '../../src/physics/relativity/spacetimeTypes'

const mass = 0.4
const momentumSlope = 0.03
const exactPsi = (r: number) => 1 + mass * (3 - r * r) / 4
const exactCurvature = (r: number) => 8 * Math.PI * momentumSlope * r * r / 5
const options = {
  outerRadius: 1,
  cells: 64,
  profile(r: number) {
    // Delta psi = -3 M / 2. Independently prescribe a smooth Cartesian momentum
    // Jhat^i = b x^i and subtract its analytically integrated curvature term.
    const psi = exactPsi(r)
    return {
      energy: (1.5 * mass - 3 * exactCurvature(r) ** 2 / (16 * psi ** 7)) * psi ** 3 / (2 * Math.PI),
      momentum: momentumSlope * r,
    }
  },
}

test('vacuum gives exact Minkowski data and zero ADM mass', () => {
  const data = solveRadialMatterConstraints({...options, profile: () => ({energy: 0, momentum: 0})})
  expect(data.psi.every(value => value === 1)).toBe(true)
  expect(data.iterations).toBe(0)
  expect(radialMatterAdmDiagnostics(data).surfaceMass).toBe(0)
})

test('source weights agree with Eulerian powers and invert', () => {
  expect(weightRadialMatter({energy: 3, momentum: -2}, 2)).toEqual({energy: 768, momentum: -2048})
  expect(reconstructRadialMatter({energy: 768, momentum: -2048}, 2)).toEqual({energy: 3, momentum: -2})
  expect(() => reconstructRadialMatter({energy: 0, momentum: 0}, 0)).toThrow(RangeError)
})

test('regular radial momentum integrates the analytic flux to second order', () => {
  const solve = (cells: number) => solveRadialMatterMomentum(sampleRadialMatterProfile({...options, cells}))
  const coarse = solve(32)
  const fine = solve(64)
  expect(coarse.flux[0]).toBe(0)
  expect(Math.abs(fine.flux[64]! - exactCurvature(1))).toBeLessThan(
    Math.abs(coarse.flux[32]! - exactCurvature(1)) / 3.9,
  )
})

test('manufactured nonvacuum data matches the independent solution and Robin mass', () => {
  const data = solveRadialMatterConstraints(options)
  for (let i = 0; i < data.psi.length; i++) {
    const r = (i + 0.5) * data.spacing
    expect(Math.abs(data.psi[i]! - exactPsi(r))).toBeLessThan(6e-5)
    expect(Math.abs(data.curvature.radial[i]! - exactCurvature(r))).toBeLessThan(3e-5)
  }
  const residuals = radialMatterConstraintResiduals(data)
  expect(Math.max(...residuals.hamiltonian.map(Math.abs))).toBeLessThan(1e-9)
  expect(Math.max(...residuals.momentum.map(Math.abs))).toBeLessThan(1e-12)
  const {psi, derivative} = radialMatterOuterBoundary(data)
  expect(psi + derivative).toBeCloseTo(1, 14)
  const adm = radialMatterAdmDiagnostics(data)
  expect(adm.surfaceMass).toBeCloseTo(mass, 4)
  expect(Math.abs(adm.massMismatch)).toBeLessThan(1e-9)
  expect(adm.linearMomentum).toEqual([0, 0, 0])
  data.psi[8] = data.psi[8]! + 0.001
  expect(Math.abs(radialMatterConstraintResiduals(data).hamiltonian[8]!)).toBeGreaterThan(1)
})

test('nonvacuum conformal factor exhibits second-order self-convergence', () => {
  const result = studyRadialMatterConvergence({...options, cells: 24})
  expect(result.observedOrder!).toBeGreaterThan(1.8)
  expect(result.observedOrder!).toBeLessThan(2.2)
})

test('Cartesian BSSN mapping reconstructs the radial and tangential curvature', () => {
  const data = solveRadialMatterConstraints(options)
  const grid = createSpacetimeGrid({nx: 9, ny: 9, nz: 9, halfExtent: 2.25})
  const fields = mapRadialMatterToBssn(data, grid)
  const at = gridIndex(grid, 5, 4, 4)
  const psi = exactPsi(0.5)
  expect(fields[FIELD_W]![at]).toBeCloseTo(psi ** -2, 4)
  expect(fields[FIELD_AXX]![at]).toBeCloseTo(exactCurvature(0.5) * psi ** -6, 4)
  expect(fields[FIELD_AYY]![at]).toBeCloseTo(-0.5 * exactCurvature(0.5) * psi ** -6, 4)
  expect(fields[FIELD_AXX]![at]! + fields[FIELD_AYY]![at]! + fields[FIELD_AZZ]![at]!).toBeCloseTo(0, 14)
  expect(fields[FIELD_AXX]![gridIndex(grid, 4, 4, 4)]).toBe(0)
  expect(fields[FIELD_W]![gridIndex(grid, 8, 4, 4)]).toBeCloseTo((1 + mass / 4) ** -2, 4)
})

test('invalid sources and exhausted iterations fail explicitly', () => {
  expect(() => solveRadialMatterConstraints({...options, profile: () => ({energy: -1, momentum: 0})}))
    .toThrow(RangeError)
  expect(() => solveRadialMatterConstraints({...options, maxIterations: 1})).toThrow('did not converge')
})
