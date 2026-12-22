import {expect, test} from 'bun:test'
import {inspectHydro, stepHydro, integrateHydro, type HydroState} from '../../src/physics/impact/hydro'

test('hydro rejects particles silently excluded from the SPH grid', () => {
  const state:HydroState = {timeS:0,steps:0,hM:1,gravity:0,viscosity:1,
    materials:[{kind:'ideal',gamma:1.4}],particles:[
      {massKg:1,positionM:[0,0,0],velocityMs:[0,0,0],energyJkg:1,material:0},
      {massKg:1,positionM:[1,0,0],velocityMs:[0,0,0],energyJkg:1,material:0},
    ]}
  expect(inspectHydro(state).fields.map(f=>f.neighbours)).toEqual([1,1])
  for(const sign of [-1,1]) {
    const shifted=structuredClone(state)
    for(const p of shifted.particles) p.positionM[0]+=sign*3e12
    expect(()=>inspectHydro(shifted)).toThrow('outside SPH grid range')
    expect(()=>stepHydro(shifted,.01)).toThrow('outside SPH grid range')
    expect(()=>[...integrateHydro(shifted,.01,.01)]).toThrow('outside SPH grid range')
  }
})
