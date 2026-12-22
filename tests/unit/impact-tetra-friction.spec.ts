import {advanceFracture} from '../../src/physics/impact/tetraDynamics'
import {expect, test} from 'bun:test'
import type {V} from '../../src/physics/math'
import {plasticMaterial} from '../../src/physics/impact/plasticity'
import {illustrativePorousRock} from '../../src/physics/impact/porosity'
import {inspectTetra, seedTetra, type TetraState} from '../../src/physics/impact/tetra'
import {prepareTetraContact, resolveTetraContact} from '../../src/physics/impact/tetraContact'

const skeleton = plasticMaterial({
  density: 2000, bulkModulus: 30e9, shearModulus: 20e9, cohesion: 80e6,
  heatCapacity: 800, taylorQuinney: .8, referenceTemperature: 293.15, meltTemperature: 1400,
})
const pores = illustrativePorousRock()
const laws = [{skeleton, pores}, {skeleton: {...skeleton, density: 3100}, pores}]
const paired = [0, 1, 2, 3, 0, 1, 2, 4]
const unrelated = [0, 1, 2, 3, 4, 5, 6, 7]

function bodies(slip: number, closing = -3) {
  const positions: V[] = [
    [0, 0, 0], [2, 0, 0], [0, 2, 0], [0, 0, -1],
    [0, 0, 0], [2, 0, 0], [0, 2, 0], [0, 0, 1],
  ]
  return seedTetra(positions.map((positionM, i) => ({positionM, velocityMs: i < 4 ? [0, 0, 0] : [slip, 0, closing]})), [
    {nodes: [0, 2, 1, 3], material: 0, normal: [0, 0, 1]},
    {nodes: [4, 5, 6, 7], material: 1, normal: [0, 0, 1]},
  ], laws)
}

function expectConservation(state: TetraState, result: ReturnType<typeof resolveTetraContact>) {
  const before = inspectTetra(state, laws)
  const after = inspectTetra(result.state, laws)
  expect(before.kineticJ - after.kineticJ).toBeCloseTo(result.dissipatedJ, 8)
  for (let axis = 0; axis < 3; axis++) {
    expect(after.momentum[axis]).toBeCloseTo(before.momentum[axis], 9)
    expect(after.angularMomentum[axis]).toBeCloseTo(before.angularMomentum[axis], 9)
  }
}

test('sliding friction reaches the Coulomb cap and dissipates energy with elastic normal contact', () => {
  const state = bodies(5)
  const snapshot = structuredClone(state)
  const friction = .2
  const result = resolveTetraContact(state, laws, paired, 1, friction)
  expect(result.contacts).toBe(1)
  expect(result.dissipatedJ).toBeGreaterThan(0)
  expectConservation(state, result)
  const {massesKg} = inspectTetra(state, laws)
  const impulse = [0, 1, 2, 3].reduce((sum, node) => {
    const [x, , z] = result.state.nodes[node].velocityMs
    return [sum[0] + massesKg[node] * x, sum[1] + massesKg[node] * z]
  }, [0, 0])
  expect(impulse[0]).toBeCloseTo(friction * Math.abs(impulse[1]), 9)
  expect(state).toEqual(snapshot)
  expect(resolveTetraContact(state, laws, paired, 1)).toEqual(resolveTetraContact(state, laws, paired, 1, 0, 'paired'))
})

test('friction stops small slip without reversing it', () => {
  const state = bodies(.1)
  const result = resolveTetraContact(state, laws, paired, 0, 1)
  expect(result.contacts).toBe(1)
  const average = (nodes: number[]) => nodes.reduce((sum, node) => sum + result.state.nodes[node].velocityMs[0], 0) / 3
  expect(average([0, 1, 2])).toBeCloseTo(average([4, 5, 6]), 12)
  expectConservation(state, result)
})

test('all scope resolves one penetrated exterior patch and does not repeat the paired impulse', () => {
  const state = bodies(2)
  for (const node of state.nodes.slice(4)) {
    const [x, y, z] = node.positionM
    node.positionM = [x + .2, y + .1, z - .08 + .04 * x]
  }
  expect(resolveTetraContact(state, laws, unrelated, .4, .3).contacts).toBe(0)
  const exterior = resolveTetraContact(state, laws, unrelated, .4, .3, 'all')
  expect(exterior.contacts).toBe(1)
  expect(exterior.dissipatedJ).toBeGreaterThan(resolveTetraContact(state, laws, unrelated, .4, 0, 'all').dissipatedJ)
  expectConservation(state, exterior)
  const split = resolveTetraContact(state, laws, paired, .4, .3)
  expectConservation(state, split)
  expect(resolveTetraContact(state, laws, paired, .4, .3, 'all')).toEqual(split)
})

test('prepared all-scope contact refreshes bounds and skips separating or distant cells', () => {
  const distant = bodies(2)
  for (const node of distant.nodes.slice(4)) node.positionM[0] += 3
  const solve = prepareTetraContact(distant, laws, unrelated, 0, .5, 'all')
  expect(solve(distant)).toEqual({state: distant, contacts: 0, dissipatedJ: 0})
  const separating = bodies(2, 3)
  expect(solve(separating)).toEqual({state: separating, contacts: 0, dissipatedJ: 0})
  const approaching = bodies(2)
  expect(solve(approaching).contacts).toBe(1)
})

test('all scope excludes other contacts between cells sharing a current node', () => {
  const {nodes} = bodies(2)
  nodes.splice(4, 1)
  const state = seedTetra(nodes, [
    {nodes: [0, 2, 1, 3], material: 0, normal: [0, 0, 1]},
    {nodes: [0, 4, 5, 6], material: 1, normal: [0, 0, 1]},
  ], laws)
  const source = state.nodes.map((_, i) => i)
  expect(resolveTetraContact(state, laws, source, 0, .5, 'all')).toEqual({state, contacts: 0, dissipatedJ: 0})
  const split = resolveTetraContact(state, laws, [0, 1, 2, 3, 1, 2, 4], 0, .5, 'all')
  expect(split.contacts).toBe(1)
  expectConservation(state, split)
})

test('both contact entry points reject nonfinite or out-of-range friction', () => {
  const state = bodies(0)
  for (const friction of [-.001, 1.001, NaN, Infinity, -Infinity]) {
    expect(() => resolveTetraContact(state, laws, paired, 0, friction)).toThrow(RangeError)
    expect(() => prepareTetraContact(state, laws, paired, 0, friction)).toThrow(RangeError)
  }
})

test('a predicted face impact splits the step and applies the impulse at arrival',()=>{
  const state=bodies(0,-3)
  for (const node of state.nodes.slice(4)) node.positionM[2]+=1.5e-6
  const result=advanceFracture({state,source:unrelated},laws,1e-6,1e-6,4,0,{scope:'all',sweep:true})
  expect(result.release.contact.sweepCuts).toBe(1)
  expect(result.release.contact.firstContactS).toBeCloseTo(5e-7,12)
  expect(result.state.timeS).toBeCloseTo(1e-6,15)
  expect(state.steps).toBe(0)
})
