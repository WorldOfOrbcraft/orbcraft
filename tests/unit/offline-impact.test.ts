import {test,expect} from 'bun:test'
import {seedImpact,integrateImpact,inspectImpact,type ImpactAggregate} from '../../src/physics/impact/offline'
const body:ImpactAggregate={massKg:8,radiusM:1,positionM:[-1.1,0,0],velocityMs:[2,0,0],resolution:2,
  waveSpeedMs:10,failureStrain:.02,spinRadS:[.1,.2,.3]}
const pair=()=>seedImpact([body,{...body,positionM:[1.1,.2,0],velocityMs:[-2,0,.4]}],.01,.3)
test('lattice stencil preserves exhaustive bond order and shuffled checkpoint forces',()=>{
  for(const resolution of [1,2,5,8]){
    const s=seedImpact([{...body,resolution,positionM:[0,0,0]}])
    const expected=[]
    for(let b=0;b<s.grains.length;b++)for(let a=0;a<b;a++){
      const d=s.grains[b].position.map((x,k)=>x-s.grains[a].position[k])
      if(Math.hypot(...d)<3*body.radiusM/resolution)expected.push([a,b])
    }
    expect(s.links.map(l=>[l.a,l.b])).toEqual(expected)
    const before=inspectImpact(s)
    s.links.reverse()
    expect(inspectImpact(s)).toEqual(before)
  }
})
test('off-axis rupture conserves 3D angular momentum and accounts for dissipated work',()=>{
  const s=pair(),start=inspectImpact(s)
  const end=inspectImpact([...integrateImpact(s,.6,.0005,500)].at(-1)!)
  expect(start.fragmentMassesKg).toEqual([8,8])
  expect(end.broken).toBeGreaterThan(0)
  expect(end.fragmentMassesKg.length).toBeGreaterThan(2)
  expect(end.fragmentMassesKg.reduce((a,b)=>a+b,0)).toBe(16)
  expect(end.dissipatedJ).toBeGreaterThan(0)
  expect(Math.abs(end.totalJ/start.totalJ-1)).toBeLessThan(.003)
  for(let k=0;k<3;k++){
    expect(end.momentum[k]).toBeCloseTo(start.momentum[k],9)
    expect(end.angularMomentum[k]).toBeCloseTo(start.angularMomentum[k],9)
    expect(end.centreM[k]).toBeCloseTo(start.centreM[k]+.6*start.momentum[k]/16,9)
  }
})
test('checkpoint round trip and cancellation never alias inputs or future frames',()=>{
  const s=pair(),original=structuredClone(s)
  const run=integrateImpact(s,.5,.002,25)
  const frame=run.next().value!
  const saved=JSON.parse(JSON.stringify(frame))
  frame.grains[0].position[0]=900
  expect([...run]).toEqual([...integrateImpact(saved,.5,.002,25)])
  expect(s).toEqual(original)
  const cancel=integrateImpact(saved,.7,.001)
  cancel.next()
  expect(cancel.return().done).toBe(true)
})
test('gravity gives the circular speed for a softened binary and converges at second order',()=>{
  const a={...body,resolution:1,spinRadS:undefined,massKg:1,radiusM:.1}
  const v=Math.sqrt(2/(4+.02**2)**1.5)
  const s=seedImpact([{...a,positionM:[-1,0,0],velocityMs:[0,v,0]},{...a,positionM:[1,0,0],velocityMs:[0,-v,0]}],1,0)
  const error=(dt:number)=>Math.abs([...integrateImpact(s,1,dt,5000)].at(-1)!.grains[0].position[0]+Math.cos(v))
  expect(error(.0006)).toBeGreaterThan(3.8*error(.0003))
})
test('rejects duplicate bonds, malformed input and invalid step before advancing',()=>{
  const s=pair()
  expect(()=>seedImpact([{...body,resolution:0}])).toThrow()
  expect(()=>integrateImpact(s,1,0).next()).toThrow()
  s.links.push(s.links[0])
  expect(()=>inspectImpact(s)).toThrow()
})
test('an isolated spinning aggregate keeps its mass, com and all three spin components',()=>{
  const a=inspectImpact(seedImpact([body]))
  expect(a.massKg).toBe(8)
  expect(a.centreM[0]).toBeCloseTo(-1.1)
  expect(a.angularMomentum.map(v=>+v.toFixed(6))).toEqual([.4,.8,1.2])
})
