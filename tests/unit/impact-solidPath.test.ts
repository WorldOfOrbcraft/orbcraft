import {expect,test} from 'bun:test'
import {advanceSolidPoint,seedSolidPoint} from '../../src/physics/impact/solidPath'
import {illustrativePorousRock} from '../../src/physics/impact/porosity'
import {plasticMaterial} from '../../src/physics/impact/plasticity'

const law={pores:illustrativePorousRock(),skeleton:plasticMaterial({
  density:2030,bulkModulus:30e9,shearModulus:20e9,cohesion:80e6,
  heatCapacity:800,taylorQuinney:.8,referenceTemperature:293.15,meltTemperature:1400
})}
test('compression heats the matrix irreversibly, without adding a false tensile drive',()=>{
  const start=seedSolidPoint(law,[1,0,0],9)
  const compression=[-100,0,0,0,-100,0,0,0,-100]
  const a=advanceSolidPoint(law,start,compression,1e-4)
  expect(a.compactionWorkJkg).toBeGreaterThan(0)
  expect(a.peakTensionPa).toBe(0)
  expect(a.state.matrix.temperature).toBe(a.state.pores.temperature)
  expect(a.state.matrix.temperature).toBeGreaterThan(start.matrix.temperature)
  expect(a.state.pores.alpha).toBeLessThan(start.pores.alpha)
  const b=advanceSolidPoint(law,a.state,compression.map(x=>-x),1e-4)
  expect(b.compactionWorkJkg).toBe(0)
  expect(b.state.pores.alpha).toBe(a.state.pores.alpha)
  expect(start).toEqual(seedSolidPoint(law,[1,0,0],9))
})
test('directional opening follows rotating material, shear plastic work is nonnegative',()=>{
  const extension=[100,0,0,0,-50,0,0,0,-50]
  const run=(x:number,y:number)=>advanceSolidPoint(law,seedSolidPoint(law,[x,y,0],7),extension,.0001)
  const along=run(1,0),across=run(0,1)
  expect(along.peakTensionPa).toBeGreaterThan(0)
  expect(across.peakTensionPa).toBe(0)
  expect(along.retention).toBeLessThan(across.retention)
  expect(across.plasticWorkJm3).toBeGreaterThan(0)
  const turn=advanceSolidPoint(law,seedSolidPoint(law,[1,0,0],7),[0,-1,0,1,0,0,0,0,0],Math.PI/2)
  const after=advanceSolidPoint(law,turn.state,extension,.0001)
  expect(after.peakTensionPa).toBeCloseTo(0,6)
  expect(after.retention).toBe(across.retention)
})
test('checkpoint time and substep budget are enforced',()=>{
  const s=seedSolidPoint(law,[0,1,0],5)
  expect(()=>advanceSolidPoint(law,s,[1,0,0,0,0,0,0,0,0],1000)).toThrow()
  s.matrix.time=1
  expect(()=>advanceSolidPoint(law,s,new Array(9).fill(0),.01)).toThrow()
})
