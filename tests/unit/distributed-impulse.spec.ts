import {expect, test} from 'bun:test'
import {distributedImpulse} from '../../src/simulation/orbitalTools'

const bodies = [1,4].map((mass,id)=>({id,mass,x:0,y:0,z:0,vx:.2,vy:.5,radius:2}))
const impulse = {x:8,y:-4,z:2}

test('one momentum budget is shared across targets of different mass, in 3D and in the plane',()=>{
  const before = structuredClone(bodies)
  const result=distributedImpulse(bodies,{impulse})
  expect(result.changes).toEqual([{id:0,dvx:4,dvy:-2,dvz:1},{id:1,dvx:1,dvy:-.5,dvz:.25}])
  expect(result.momentum).toEqual(impulse)
  expect(distributedImpulse(bodies,{impulse,planar:true}).momentum).toEqual({...impulse,z:0})
  expect(bodies).toEqual(before)
})

test('a partial footprint, a fixed target and a speed limit leave momentum at the source',()=>{
  const footprint={centre:{x:0},radius:4}
  expect(distributedImpulse([{...bodies[0],z:2}],{impulse,footprint}).momentum.x).toBeCloseTo(4.5)
  expect(distributedImpulse([{...bodies[0],z:4}],{impulse,footprint}).changes).toHaveLength(0)
  expect(distributedImpulse([{...bodies[0],z:4}],{impulse,footprint,planar:true}).momentum.x).toBe(8)
  const fixed=distributedImpulse([{...bodies[0],fixed:true},bodies[1]],{impulse})
  expect(fixed.changes.map(c=>c.id)).toEqual([1])
  expect(fixed.momentum.x).toBe(4)
  expect(distributedImpulse([{...bodies[0],mass:1e-15}],{impulse:{x:8},maxDeltaV:3}).changes[0].dvx).toBe(3)
  expect(distributedImpulse([{...bodies[0],mass:0}],{impulse}).changes).toEqual([])
})

test('invalid impulse parameters fail before the caller applies any changes',()=>{
  expect(()=>distributedImpulse(bodies,{impulse:{y:NaN}})).toThrow()
  expect(()=>distributedImpulse(bodies,{impulse,maxDeltaV:-1})).toThrow()
  expect(()=>distributedImpulse(bodies,{impulse,footprint:{centre:{},radius:0}})).toThrow()
})
