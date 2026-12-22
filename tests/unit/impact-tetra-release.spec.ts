import {expect,test} from 'bun:test'
import {inspectTetra,seedTetra,tetraBlock} from '../../src/physics/impact/tetra'
import {releaseFailedFaces} from '../../src/physics/impact/tetraRelease'
import {illustrativePorousRock} from '../../src/physics/impact/porosity'
import {plasticMaterial} from '../../src/physics/impact/plasticity'

const law={pores:illustrativePorousRock(),skeleton:plasticMaterial({density:2030,bulkModulus:30e9,
  shearModulus:20e9,cohesion:80e6,heatCapacity:800,taylorQuinney:.8,
  referenceTemperature:293.15,meltTemperature:1400})}
const laws=[law]

test('staged releases compose node identities and preserve mass and momentum',()=>{
  const initial=tetraBlock([2,1,1],[.5,1,1],law,[1,0,0],([x,y,z])=>[1-x,.1*x-z,y])
  const identity=initial.nodes.map((_,i)=>i),before=structuredClone(initial)
  const untouched=releaseFailedFaces(initial,laws,identity)
  expect(untouched.state).toBe(initial)
  expect(untouched.source).toBe(identity)
  expect(initial).toEqual(before)
  initial.elements[0].point.pores.failed=true
  const first=releaseFailedFaces(initial,laws,identity)
  expect(first.released).toBeGreaterThan(0)
  expect(releaseFailedFaces(first.state,laws,first.source).released).toBe(0)
  const stage=structuredClone(first.state)
  stage.elements[7].point.pores.failed=true
  const second=releaseFailedFaces(stage,laws,first.source)
  expect(second.released).toBeGreaterThan(0)
  const a=inspectTetra(initial,laws),b=inspectTetra(second.state,laws)
  const masses=identity.map(()=>0)
  b.massesKg.forEach((m,i)=>{masses[second.source[i]]+=m})
  masses.forEach((m,i)=>expect(m).toBeCloseTo(a.massesKg[i],9))
  for(let i=0;i<3;i++){
    expect(b.momentum[i]).toBeCloseTo(a.momentum[i],8)
    expect(b.angularMomentum[i]).toBeCloseTo(a.angularMomentum[i],8)
  }
  second.state.nodes.forEach((n,i)=>expect(n).toEqual(initial.nodes[second.source[i]]))
  expect(stage.elements[7].point.pores.failed).toBe(true)
  expect(releaseFailedFaces(second.state,laws,second.source).released).toBe(0)
})

test('rejects nonmanifold faces even when all cells are intact',()=>{
  const nodes=[{positionM:[0,0,0],velocityMs:[0,0,0]},{positionM:[1,0,0],velocityMs:[0,0,0]},
    {positionM:[0,1,0],velocityMs:[0,0,0]},{positionM:[0,0,1],velocityMs:[0,0,0]},
    {positionM:[0,0,-1],velocityMs:[0,0,0]},{positionM:[0,0,2],velocityMs:[0,0,0]}] as const
  const s=seedTetra(nodes.map(n=>({positionM:[...n.positionM],velocityMs:[...n.velocityMs]})),[
    {nodes:[0,1,2,3],material:0,normal:[1,0,0]},
    {nodes:[0,2,1,4],material:0,normal:[1,0,0]},
    {nodes:[0,1,2,5],material:0,normal:[1,0,0]},
  ],laws)
  expect(()=>releaseFailedFaces(s,laws,s.nodes.map((_,i)=>i))).toThrow('Nonmanifold')
})
