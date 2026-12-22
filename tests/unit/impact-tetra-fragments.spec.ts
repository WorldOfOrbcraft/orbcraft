import {expect, test} from 'bun:test'
import {inspectTetra, seedTetra, tetraBlock} from '../../src/physics/impact/tetra'
import {tetraFragments} from '../../src/physics/impact/tetraFragments'
import {illustrativePorousRock} from '../../src/physics/impact/porosity'
import {plasticMaterial} from '../../src/physics/impact/plasticity'

const law = {pores: illustrativePorousRock(), skeleton: plasticMaterial({density: 2030, bulkModulus: 30e9,
  shearModulus: 20e9, cohesion: 80e6, heatCapacity: 800, taylorQuinney: .8,
  referenceTemperature: 293.15, meltTemperature: 1400})}

test('components conserve mass, momentum, energy and angular momentum without mutation', () => {
  const s = tetraBlock([2, 1, 1], [.5, 1, 1], law, [1, 0, 0], ([x, y, z]) => [1-x, .1*x-z, y])
  const diagnostics = inspectTetra(s, [law]), original = structuredClone(s), masses = [...diagnostics.massesKg]
  const fragments = tetraFragments(s, masses)
  expect(fragments).toHaveLength(1)
  const f = fragments[0]
  expect(f.massKg).toBeCloseTo(masses.reduce((a, b) => a + b, 0), 8)
  expect(f.kineticJ).toBeCloseTo(diagnostics.kineticJ, 8)
  expect(f.internalKineticJ + .5 * f.massKg * f.velocityMs.reduce((a, b) => a + b*b, 0)).toBeCloseTo(f.kineticJ, 8)
  for (let i = 0; i < 3; i++) {
    expect(f.massKg * f.velocityMs[i]).toBeCloseTo(diagnostics.momentum[i], 8)
    const j = (i+1)%3, k = (i+2)%3
    expect(f.angularMomentumKgM2S[i] + f.massKg * (f.centerM[j]*f.velocityMs[k] - f.centerM[k]*f.velocityMs[j]))
      .toBeCloseTo(diagnostics.angularMomentum[i], 8)
  }
  expect(s).toEqual(original)
  expect(masses).toEqual(diagnostics.massesKg)
  expect(tetraFragments(s, masses)).toEqual(fragments)
})

test('split cells with coincident positions are isolated; shared vertices join transitively', () => {
  const positions = [[0,0,0], [1,0,0], [0,1,0], [0,0,1], [0,0,0], [1,0,0], [0,1,0], [0,0,1],
    [2,0,0], [1,1,0], [1,0,1]] as [number, number, number][]
  const s = seedTetra(positions.map(positionM => ({positionM, velocityMs: [3, -2, 1]})), [
    {nodes: [0,1,2,3], material: 0, normal: [1,0,0]},
    {nodes: [4,5,6,7], material: 0, normal: [1,0,0]},
    {nodes: [5,8,9,10], material: 0, normal: [1,0,0]},
  ], [law])
  const f = tetraFragments(s, inspectTetra(s, [law]).massesKg)
  expect(f.map(x => x.cellIndices)).toEqual([[0], [1,2]])
  expect(f.map(x => x.nodeIndices)).toEqual([[0,1,2,3], [4,5,6,7,8,9,10]])
  for (const fragment of f) {
    fragment.velocityMs.forEach((value, i) => expect(value).toBeCloseTo([3,-2,1][i], 12))
    expect(fragment.internalKineticJ).toBeCloseTo(0, 12)
    fragment.angularMomentumKgM2S.forEach(value => expect(value).toBeCloseTo(0, 12))
  }
  expect(() => tetraFragments(s, [1])).toThrow()
})
