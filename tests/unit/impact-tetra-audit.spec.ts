import {expect, test} from 'bun:test'
import type {ImpactVector} from '../../src/physics/impact/offline'
import {plasticMaterial} from '../../src/physics/impact/plasticity'
import {illustrativePorousRock} from '../../src/physics/impact/porosity'
import {seedTetra, type TetraInput} from '../../src/physics/impact/tetra'
import {firstTetraImpact} from '../../src/physics/impact/tetraSweep'

test('swept impact time preserves a representable gap far from the origin', () => {
  const vertices: ImpactVector[] = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]
  const gap = 2 ** -13
  const offset: ImpactVector = [.5, .25, .25 + gap]
  const nodes = [
    ...vertices.map(positionM => ({positionM, velocityMs: [0, 0, 0] as ImpactVector})),
    ...vertices.map(p => ({positionM: p.map((x, i) => x + offset[i]) as ImpactVector, velocityMs: [-1, 0, 0] as ImpactVector})),
  ]
  const cells: TetraInput[] = [
    {nodes: [0, 1, 2, 3], material: 0, normal: [1, 0, 0]},
    {nodes: [4, 5, 6, 7], material: 0, normal: [1, 0, 0]},
  ]
  const state = seedTetra(nodes, cells, [{pores: illustrativePorousRock(), skeleton: plasticMaterial({
    density: 2030, bulkModulus: 30e9, shearModulus: 20e9, cohesion: 80e6, heatCapacity: 800,
    taylorQuinney: .8, referenceTemperature: 293.15, meltTemperature: 1400,
  })}])
  const translated = structuredClone(state)
  for (const node of translated.nodes) {
    node.positionM = node.positionM.map(x => x + 1e12) as ImpactVector
  }

  // The moving vertex first meets x + y + z = 1 after crossing the gap at 1 m/s.
  expect(firstTetraImpact(state, gap)).toBe(gap)
  expect(firstTetraImpact(translated, gap)).toBe(gap)
  expect(firstTetraImpact(translated, gap / 2)).toBeNull()
})
