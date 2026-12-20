import {test,expect} from 'bun:test'
import {tetraBlock,tetraGeometry,tetraGradient,inspectTetra,stepTetra,integrateTetra,releaseTetraFaces} from '../../src/physics/impact/tetra'
import {illustrativePorousRock} from '../../src/physics/impact/porosity'
import {plasticMaterial} from '../../src/physics/impact/plasticity'
import type {ImpactVector as V} from '../../src/physics/impact/offline'
const law={pores:illustrativePorousRock(),skeleton:plasticMaterial({
  density:2030,bulkModulus:30e9,shearModulus:20e9,cohesion:80e6,
  heatCapacity:800,taylorQuinney:.8,referenceTemperature:293.15,meltTemperature:1400
})}
const laws=[law]
const pull=(speed:number)=>tetraBlock([2,1,1],[.5,1,1],law,[1,0,0],([x])=>[speed*(x-.5),0,0])
test('small elastic pulse converges in energy as the step is halved',()=>{
  const s=pull(.1),reference=inspectTetra(s,laws).kineticJ
  const drift=(dt:number)=>{
    const last=[...integrateTetra(s,laws,.00008,dt,1000)].at(-1)!
    const d=inspectTetra(last,laws)
    return Math.abs(d.kineticJ+d.elasticJ-reference)/reference
  }
  expect(drift(2e-6)).toBeLessThan(drift(4e-6)/3)
  expect(drift(1e-6)).toBeLessThan(.0001)
})
test('tension causes actual failure and release preserves mass, kinetic energy and momenta',()=>{
  const s=pull(50)
  expect(releaseTetraFaces(s,laws).released).toBe(0)
  const last=[...integrateTetra(s,laws,.00008,1e-6,1000)].at(-1)!
  const {state,source,released}=releaseTetraFaces(last,laws)
  expect(released).toBeGreaterThan(0)
  expect(state.nodes.length).toBe(48)
  const a=inspectTetra(last,laws),b=inspectTetra(state,laws)
  const masses=a.massesKg.map(()=>0)
  b.massesKg.forEach((m,i)=>masses[source[i]]+=m)
  expect(masses).toEqual(a.massesKg)
  expect(b.kineticJ).toBeCloseTo(a.kineticJ,7)
  for(let i=0;i<3;i++){
    expect(b.momentum[i]).toBeCloseTo(a.momentum[i],8)
    expect(b.angularMomentum[i]).toBeCloseTo(a.angularMomentum[i],8)
  }
  expect(releaseTetraFaces(state,laws).released).toBe(0)
})
const block=()=>tetraBlock([2,1,1],[.5,1,1],law,[1,0,0],([x,y,z])=>[1-x,.1*x-z,y])
test('brick decomposition, consistent orientation and mass lumping',()=>{
  const s=block(),d=inspectTetra(s,laws)
  expect(d.cells.length).toBe(12)
  expect(d.cells.reduce((a,c)=>a+c.volumeM3,0)).toBeCloseTo(1,12)
  expect(d.massesKg.reduce((a,b)=>a+b,0)).toBeCloseTo(2030,9)
  expect(d.forcesN.flat().every(v=>v===0)).toBe(true)
  expect(d.stepS).toBeLessThan(.0001)
})
test('skew tetrahedron reproduces affine fields including rigid spin and boost',()=>{
  const x:V[]=[[0,1,0],[2,1,0],[1,2,0],[0,1,4]]
  expect(tetraGradient(x,x.map(([a,b,c])=>[5-b,a+7,2*c]))).toEqual([0,-1,0,1,0,0,0,0,2])
  expect(()=>tetraGeometry(x.reverse())).not.toThrow()
  expect(()=>tetraGeometry([x[1],x[0],x[2],x[3]])).toThrow()
})
test('a uniaxial stress produces correct boundary traction and cancels on the interior',()=>{
  const s=block()
  for(const e of s.elements)e.point.matrix.stress=[100,0,0,0,0,0,0,0,0]
  const d=inspectTetra(s,laws)
  const force=(x:number)=>s.nodes.reduce((sum,n,i)=>sum+(n.positionM[0]===x?d.forcesN[i][0]:0),0)
  expect(force(0)).toBeCloseTo(100,10)
  expect(force(.5)).toBeCloseTo(0,10)
  expect(force(1)).toBeCloseTo(-100,10)
  expect(d.powerW).toBeCloseTo(100,10)
})
test('failed material drops tension and shear but retains hydrostatic compression',()=>{
  const s=block()
  for(const e of s.elements){
    e.point.pores.openingMax=1
    e.point.matrix.stress=[100,1,0,1,0,0,0,0,0]
  }
  expect(inspectTetra(s,laws).forcesN.flat().every(f=>f===0)).toBe(true)
  for(const e of s.elements)e.point.matrix.stress=[-300,1,0,1,0,0,0,0,0]
  expect(inspectTetra(s,laws).cells[0].stressPa[0]).toBeCloseTo(-100,10)
})
test('two-way stress feedback slows compression and conserves six momentum components',()=>{
  const s=block(),a=inspectTetra(s,laws)
  const end=[...integrateTetra(s,laws,.00003,.000001,10)].at(-1)!
  const b=inspectTetra(end,laws)
  expect(b.kineticJ).toBeLessThan(a.kineticJ)
  expect(b.cells[0].stressPa[0]).toBeLessThan(0)
  for(let i=0;i<3;i++){
    expect(b.momentum[i]).toBeCloseTo(a.momentum[i],8)
    expect(b.angularMomentum[i]).toBeCloseTo(a.angularMomentum[i],8)
  }
  expect(s).toEqual(block())
})
test('restart is exact and duplicate cells, unused nodes and invalid steps fail',()=>{
  const s=block(),seq=integrateTetra(s,laws,.00001,.000001,3)
  const cp=JSON.parse(JSON.stringify(seq.next().value))
  expect([...seq]).toEqual([...integrateTetra(cp,laws,.00001,.000001,3)])
  expect(()=>stepTetra(s,laws,0)).toThrow()
  s.elements.push(s.elements[0])
  expect(()=>inspectTetra(s,laws)).toThrow()
  s.elements.pop()
  s.nodes.push(s.nodes[0])
  expect(()=>inspectTetra(s,laws)).toThrow()
})
