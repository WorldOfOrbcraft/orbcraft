import {expect, test} from 'bun:test'
import type {V} from '../../src/physics/math'
import {plasticMaterial} from '../../src/physics/impact/plasticity'
import {illustrativePorousRock} from '../../src/physics/impact/porosity'
import {inspectTetra, releaseTetraFaces, seedTetra} from '../../src/physics/impact/tetra'
import {resolveTetraContact} from '../../src/physics/impact/tetraContact'

const skeleton = plasticMaterial({
  density: 2000, bulkModulus: 30e9, shearModulus: 20e9, cohesion: 80e6,
  heatCapacity: 800, taylorQuinney: .8, referenceTemperature: 293.15, meltTemperature: 1400,
})
const pores = illustrativePorousRock()
const laws = [
  {skeleton, pores},
  {skeleton: {...skeleton, density: 3100}, pores},
]

function split(shift: V, normalSpeed: number, tilt = 0) {
  const positions: V[] = [[0, 0, 0], [2, 0, 0], [0, 2, 0], [0, 0, -1], [0, 0, 1]]
  const intact = seedTetra(positions.map(positionM => ({positionM, velocityMs: [0, 0, 0]})), [
    {nodes: [0, 2, 1, 3], material: 0, normal: [0, 0, 1]},
    {nodes: [0, 1, 2, 4], material: 1, normal: [0, 0, 1]},
  ], laws)
  intact.elements[0].point.pores.failed = true
  const {state, source, released} = releaseTetraFaces(intact, laws)
  expect(released).toBe(1)
  for (const index of state.elements[1].nodes) {
    const node = state.nodes[index]
    const [x, y, z] = node.positionM
    node.positionM = [x + shift[0], y + shift[1], z + shift[2] + tilt * x]
    node.velocityMs = [.35, -.15, normalSpeed]
  }
  return {state, source}
}

test('an approaching split pair dissipates the reported energy and conserves both momenta', () => {
  const {state, source} = split([.45, .2, -.04], -3)
  const snapshot = structuredClone(state)
  const before = inspectTetra(state, laws)
  const result = resolveTetraContact(state, laws, source, .35)
  const after = inspectTetra(result.state, laws)
  expect(result.contacts).toBe(1)
  expect(result.dissipatedJ).toBeGreaterThan(0)
  expect(before.kineticJ - after.kineticJ).toBeCloseTo(result.dissipatedJ, 8)
  for (let i = 0; i < 3; i++) {
    expect(after.momentum[i]).toBeCloseTo(before.momentum[i], 9)
    expect(after.angularMomentum[i]).toBeCloseTo(before.angularMomentum[i], 9)
    expect(result.state.nodes.map(node => node.positionM[i])).toEqual(state.nodes.map(node => node.positionM[i]))
  }
  expect(result.state.nodes.map(node => node.velocityMs.slice(0, 2))).toEqual(state.nodes.map(node => node.velocityMs.slice(0, 2)))
  expect(state).toEqual(snapshot)
  expect(resolveTetraContact(result.state, laws, source, .35).contacts).toBe(0)
})

test('tilted faces exchange an elastic impulse through their penetrating patch', () => {
  const {state, source} = split([.2, .2, -.08], -3, .4)
  const before = inspectTetra(state, laws)
  const result = resolveTetraContact(state, laws, source, 1)
  const after = inspectTetra(result.state, laws)
  expect(result.contacts).toBe(1)
  expect(result.dissipatedJ).toBe(0)
  expect(after.kineticJ).toBeCloseTo(before.kineticJ, 8)
  for (let i = 0; i < 3; i++) {
    expect(after.momentum[i]).toBeCloseTo(before.momentum[i], 9)
    expect(after.angularMomentum[i]).toBeCloseTo(before.angularMomentum[i], 9)
  }
})

test('touching crack faces can stop closing with zero restitution', () => {
  const {state, source} = split([0, 0, 0], -3)
  const result = resolveTetraContact(state, laws, source, 0)
  expect(result.contacts).toBe(1)
  const [a, b] = result.state.elements
  expect(result.state.nodes[b.nodes[0]].velocityMs[2]).toBeCloseTo(result.state.nodes[a.nodes[0]].velocityMs[2], 12)
})

test('a shared crack edge uses each common node mass only once', () => {
  const positions: V[] = [[0, 0, 0], [2, 0, 0], [0, 2, 0], [0, 0, -1], [0, 0, 1], [.4, 2, -.15]]
  const state = seedTetra(positions.map((positionM, i) => ({positionM, velocityMs: [0, 0, i === 5 ? -3 : 0]})), [
    {nodes: [0, 2, 1, 3], material: 0, normal: [0, 0, 1]},
    {nodes: [0, 1, 5, 4], material: 1, normal: [0, 0, 1]},
  ], laws)
  const before = inspectTetra(state, laws)
  const result = resolveTetraContact(state, laws, [0, 1, 2, 3, 4, 2], .4)
  const after = inspectTetra(result.state, laws)
  expect(result.contacts).toBe(1)
  expect(before.kineticJ - after.kineticJ).toBeCloseTo(result.dissipatedJ, 8)
  for (let i = 0; i < 3; i++) {
    expect(after.momentum[i]).toBeCloseTo(before.momentum[i], 9)
    expect(after.angularMomentum[i]).toBeCloseTo(before.angularMomentum[i], 9)
  }
})

test('separating faces, gaps, disjoint projections and passed-through volumes get no impulse', () => {
  const cases: [V, number][] = [
    [[.45, .2, -.04], 3],
    [[.45, .2, .04], -3],
    [[2.1, 0, -.04], -3],
    [[0, 0, -2.1], -3],
  ]
  for (const [shift, speed] of cases) {
    const {state, source} = split(shift, speed)
    expect(resolveTetraContact(state, laws, source, .5)).toEqual({state, contacts: 0, dissipatedJ: 0})
  }
})

test('coincidence alone cannot pair faces without shared original indices', () => {
  const {state} = split([0, 0, 0], -3)
  const unrelated = state.nodes.map((_, i) => i)
  expect(resolveTetraContact(state, laws, unrelated, 0).contacts).toBe(0)
})
