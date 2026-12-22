import {describe, expect, test} from 'bun:test'
import {seedContactHydro} from '../../src/physics/impact/contactHydro'
import {inspectHydro, stepHydro} from '../../src/physics/impact/hydro'

const bodies = [
  {massKg:8,radius:2,x:-2,y:1,z:0,vx:3,vy:2,vz:-1},
  {massKg:3,radius:1,x:1,y:1,z:0,vx:-2,vy:1,vz:4},
]
const options = {resolution:3,energyJkg:2,gamma:1.4,viscosity:1,gravity:0}

describe('contact hydro seed', () => {
  test('preserves each parent mass, centre, momentum and bulk kinetic energy', () => {
    const input = structuredClone(bodies)
    const state = seedContactHydro(bodies,options)
    expect(state).toEqual(seedContactHydro(bodies,options))
    expect(bodies).toEqual(input)
    expect(state.hM).toBeCloseTo(.8)
    expect(state.particles).toHaveLength(38)
    for (let i=0;i<2;i++) {
      const b=bodies[i], p=state.particles.slice(i*19,(i+1)*19)
      expect(p.every(q=>q.massKg===b.massKg/19 && q.material===0 && q.energyJkg===2)).toBe(true)
      const sum=(f:(q:typeof p[number])=>number)=>p.reduce((a,q)=>a+f(q),0)
      expect(sum(q=>q.massKg)).toBeCloseTo(b.massKg)
      for (const [axis, centre, velocity] of [[0,b.x,b.vx],[1,b.y,b.vy],[2,b.z,b.vz]]) {
        expect(sum(q=>q.massKg*q.positionM[axis])/b.massKg).toBeCloseTo(centre)
        expect(sum(q=>q.massKg*q.velocityMs[axis])).toBeCloseTo(b.massKg*velocity)
      }
      expect(sum(q=>.5*q.massKg*q.velocityMs.reduce((s,v)=>s+v*v,0)))
        .toBeCloseTo(.5*b.massKg*(b.vx**2+b.vy**2+b.vz**2))
      expect(p.every(q=>Math.hypot(q.positionM[0]-b.x,q.positionM[1]-b.y,q.positionM[2]-b.z)<=b.radius+1e-12)).toBe(true)
    }
    expect(inspectHydro(state).massKg).toBeCloseTo(11)
    expect(stepHydro(state,.001).steps).toBe(1)
  })

  test('supports each resolution and an explicit smoothing length', () => {
    const counts=[19,32,81,136,179,280,389]
    counts.forEach((n,i)=>expect(seedContactHydro(bodies,{...options,resolution:i+3,hM:3}).particles).toHaveLength(2*n))
    expect(seedContactHydro(bodies,{...options,hM:3}).hM).toBe(3)
  })

  test('rejects invalid options and body fields', () => {
    for (const change of [{resolution:2},{resolution:10},{resolution:3.5},{hM:0},{hM:Infinity},
      {energyJkg:-1},{energyJkg:NaN},{gamma:1},{gamma:Infinity},{viscosity:-1},{gravity:-1}])
      expect(()=>seedContactHydro(bodies,{...options,...change})).toThrow(RangeError)
    expect(()=>seedContactHydro(bodies.slice(0,1),options)).toThrow(RangeError)
    for (const change of [{massKg:0},{radius:-1},{vx:NaN},{x:Infinity}])
      expect(()=>seedContactHydro([{...bodies[0],...change},bodies[1]],options)).toThrow(RangeError)
  })
})
