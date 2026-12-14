import {test,expect} from 'bun:test'
import {advanceGravity,equilibriumTideM} from '../../src/simulation/gravity.ts'
import {skyScattering} from '../../src/simulation/scattering.ts'

test('three equal bodies keep their equilateral orbit and reverse without mutating inputs',()=>{
  const w=3**(-.25)
  const bodies: import('../../src/simulation/gravity').GravityBody[] = [0,1,2].map(i=>{
    const x=Math.cos(i*2*Math.PI/3), y=Math.sin(i*2*Math.PI/3)
    return {mu:1,positionM:[x,y,0],velocityMps:[-w*y,w*x,0]}
  })
  const dt=2*Math.PI/w/2000
  const end=advanceGravity(bodies,dt,2000)
  expect(bodies[0].positionM).toEqual([1,0,0])
  expect(end[0].positionM[0]).toBeCloseTo(1,6)
  expect(end[0].positionM[1]).toBeCloseTo(0,4)
  const back=advanceGravity(end,-dt,2000)
  for (let k=0;k<3;k++) {
    expect(end.reduce((sum,b)=>sum+b.velocityMps[k],0)).toBeCloseTo(0,10)
    for (let i=0;i<3;i++) expect(back[i].positionM[k]).toBeCloseTo(bodies[i].positionM[k],8)
  }
})
test('massless particle does not move the source and singularities are rejected',()=>{
  const body: import('../../src/simulation/gravity').GravityBody = {mu:1,positionM:[0,0,0],velocityMps:[0,0,0]}
  const result=advanceGravity([body,{...body,mu:0,positionM:[1,0,0]}],.1)
  expect(result[0]).toEqual(body)
  expect(result[1].positionM[0]).toBeCloseTo(.995)
  expect(()=>advanceGravity([body,body],.01)).toThrow()
})
test('tide is symmetric, additive, quadrupolar and scales with inverse cube distance',()=>{
  const tide=(normal: import('../../src/simulation/orbits').OrbitVector,...ds: number[])=>equilibriumTideM(1,1,normal,ds.map(d=>({mu:1000,positionM:[d,0,0]})))
  expect(tide([1,0,0],10)).toBeCloseTo(1)
  expect(tide([-1,0,0],10,20)).toBeCloseTo(1.125)
  expect(tide([0,1,0],10)).toBeCloseTo(-.5)
  expect(()=>tide([1,0,0],1)).toThrow()
})
const air={radiusM:6.4e6,heightM:80000,rayleighScaleM:8000,aerosolScaleM:1500,
  rayleighRGB:[5.8e-6,13.5e-6,33.1e-6] as [number, number, number],aerosolPerM:0,asymmetry:.76}
test('vertical optical depth agrees with the exponential integral and slant path reddens',()=>{
  const top=skyScattering(air,90,90,0,128)
  expect(top.transmittance[0]).toBeCloseTo(Math.exp(-5.8e-6*8000*(1-Math.exp(-10))),4)
  expect(top.radiance[2]).toBeGreaterThan(top.radiance[0])
  const horizon=skyScattering(air,0,0,0)
  expect(horizon.transmittance[2]).toBeLessThan(horizon.transmittance[0])
  expect(horizon.transmittance[0]).toBeLessThan(top.transmittance[0])
})
test('vacuum, planet shadow and forward aerosol scattering',()=>{
  const vacuum={...air,rayleighRGB:[0,0,0] as [number, number, number]}
  expect(skyScattering(vacuum,45,45,0)).toEqual({radiance:[0,0,0],transmittance:[1,1,1]})
  expect(skyScattering(air,-90,90,0).radiance).toEqual([0,0,0])
  const haze={...vacuum,aerosolPerM:1e-5}
  expect(skyScattering(haze,45,45,0).radiance[0]).toBeGreaterThan(skyScattering(haze,45,45,180).radiance[0])
  expect(()=>skyScattering(air,10,-1,90)).toThrow()
})
