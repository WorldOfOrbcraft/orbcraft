import {test,expect} from 'bun:test'
import {comptonizeIntensity,exchangeComptonEnergy,planckSpecificIntensity} from '../../src/physics/relativity'

test('finite electron reservoir heats or cools and conserves total cell energy',()=>{
  const edges=Float64Array.from({length:81},(_,i)=>1e12*10**(i/20))
  const intensity=Float64Array.from(edges.subarray(1),(v,i)=>planckSpecificIntensity((v+edges[i]!)/2,20000))
  const input={frequencyEdgesHz:edges,intensity,electronDensityM3:1e16,seconds:1e5}
  for(const electronTemperatureK of [1e4,1e6]){
    const r=exchangeComptonEnergy({...input,electronTemperatureK})
    expect(Math.abs(r.electronTemperatureK-20000)).toBeLessThan(.01*Math.abs(electronTemperatureK-20000))
    expect(r.electronGainJm3/r.radiationGainJm3).toBeCloseTo(-1,11)
    expect(r.photonNumberAfterM3/r.photonNumberBeforeM3).toBeCloseTo(1,11)
    expect(r.rejected).toBeGreaterThan(0)
  }
  const unchanged=exchangeComptonEnergy({...input,electronTemperatureK:20000,seconds:0})
  expect(unchanged.intensity).toEqual(intensity)
  expect(()=>exchangeComptonEnergy({...input,electronTemperatureK:1e6,maxSteps:1})).toThrow()
})

test('SI intensity preserves thermal equilibrium and counts energy drawn from a hot bath',()=>{
  const edges=Float64Array.from({length:129},(_,i)=>1e12*10**(i/32))
  const intensity=Float64Array.from(edges.subarray(1),(v,i)=>planckSpecificIntensity((v+edges[i]!)/2,20000))
  const original=intensity.slice()
  const options={intensity,frequencyEdgesHz:edges,comptonY:.003,electronTemperatureK:20000}
  const equilibrium=comptonizeIntensity(options)
  expect(Math.abs(equilibrium.bathEnergySuppliedJm3)).toBeLessThan(1e-10)
  const hot=comptonizeIntensity({...options,electronTemperatureK:1e6})
  expect(hot.photonNumberAfterM3/hot.photonNumberBeforeM3).toBeCloseTo(1,12)
  expect(hot.bathEnergySuppliedJm3).toBeGreaterThan(0)
  expect(intensity).toEqual(original)
})
