import {expect,test} from 'bun:test'
import {deepStrictEqual} from 'node:assert/strict'
import {plasticMaterial} from '../../src/physics/impact/plasticity'
import {illustrativePorousRock} from '../../src/physics/impact/porosity'
import {advanceSolidPoint} from '../../src/physics/impact/solidPath'
import {inspectTetra,stepTetra,tetraBlock,tetraGradient,type TetraState} from '../../src/physics/impact/tetra'
import type {ImpactVector as V} from '../../src/physics/impact/offline'

const law={pores:illustrativePorousRock(),skeleton:plasticMaterial({
  density:2030,bulkModulus:30e9,shearModulus:20e9,cohesion:80e6,
  heatCapacity:800,taylorQuinney:.8,referenceTemperature:293.15,meltTemperature:1400
})}
const laws=[law]
const block=()=>tetraBlock([2,2,1],[.5,.75,1],law,[1,2,3],([x,y,z])=>[1-x-y,.1*x-z,.2*y])

function referenceStep(input:TetraState,maxStepS:number):TetraState {
  const before=inspectTetra(input,laws)
  const dt=Math.min(before.stepS,maxStepS)
  const state=structuredClone(input)
  const add=(a:V,b:V,k:number)=>{for(let d=0;d<3;d++)a[d]+=k*b[d]}
  const kick=(f:typeof before)=>state.nodes.forEach((q,i)=>add(q.velocityMs,f.forcesN[i],.5*dt/f.massesKg[i]))
  kick(before)
  const midpoint=state.nodes.map(q=>{const x:V=[...q.positionM];add(x,q.velocityMs,.5*dt);return x})
  for(const e of state.elements){
    const L=tetraGradient(e.nodes.map(i=>midpoint[i]),e.nodes.map(i=>state.nodes[i].velocityMs))
    e.point=advanceSolidPoint(laws[e.material],e.point,L,dt).state
  }
  for(const q of state.nodes)add(q.positionM,q.velocityMs,dt)
  state.timeS+=dt;state.steps++
  kick(inspectTetra(state,laws))
  return state
}

test('selective copying matches clone-based stepping and owns its output',()=>{
  const initial=block()
  let actual=initial,expected=initial
  for(let i=0;i<40;i++){
    const dt=i%2?1e-6:2e-6
    expected=referenceStep(expected,dt)
    actual=stepTetra(actual,laws,dt)
    deepStrictEqual(actual,expected)
  }
  const next=stepTetra(initial,laws,1e-6)
  next.nodes[0].positionM[0]=10
  next.nodes[0].velocityMs[0]=10
  const cell=next.elements[0]
  cell.nodes[0]=10
  cell.point.normal[0]=10
  expect(cell.point.matrix.stress).not.toBe(initial.elements[0].point.matrix.stress)
  expect(cell.point.matrix.plasticStrain).not.toBe(initial.elements[0].point.matrix.plasticStrain)
  expect(cell.point.matrix.rotation).not.toBe(initial.elements[0].point.matrix.rotation)
  cell.point.pores.alpha=10
  deepStrictEqual(initial,block())
})

test('shared node vectors keep their clone semantics',()=>{
  const state=block()
  const velocity=state.nodes[0].velocityMs
  state.elements[0].point.normal=velocity
  state.elements[0].point.matrix.stress=[100,0,0,0,0,0,0,0,0]
  deepStrictEqual(stepTetra(state,laws,1e-6),referenceStep(state,1e-6))
  state.nodes[1].velocityMs=velocity
  const actual=stepTetra(state,laws,1e-6)
  deepStrictEqual(actual,referenceStep(state,1e-6))
  expect(actual.nodes[0].velocityMs).toBe(actual.nodes[1].velocityMs)
  expect(actual.nodes[0].velocityMs).not.toBe(velocity)
})

test('caller metadata survives in an independent copy',()=>{
  const state=Object.assign(block(),{metadata:{labels:['block']}})
  const actual=stepTetra(state,laws,1e-6) as typeof state
  deepStrictEqual(actual,referenceStep(state,1e-6))
  expect(actual.metadata.labels).not.toBe(state.metadata.labels)
})

test('invalid mesh, timestep and material histories still fail',()=>{
  const state=block()
  expect(()=>stepTetra(state,laws,Infinity)).toThrow('Invalid solid step')
  state.elements[0].point.pores.time=1
  expect(()=>stepTetra(state,laws,1e-6)).toThrow('Inconsistent material histories')
  state.elements.push(state.elements[0])
  expect(()=>stepTetra(state,laws,1e-6)).toThrow('Invalid element')
})
