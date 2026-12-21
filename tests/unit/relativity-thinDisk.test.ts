import {test,expect} from 'bun:test'
import {buildThinDisk,eddingtonPowerW} from '../../src/physics/relativity'

const options={massKg:2e38,spin:0,inflowKgS:1e23,outerRadius:1e8,rings:8192}

test('both faces recover Kerr binding power as outer edge tends to infinity',()=>{
  for(const spin of [0,.8,.998]) for(const sense of ['prograde','retrograde'] as const) {
    const disk=buildThinDisk({...options,spin,sense})
    expect(disk.powerW/disk.asymptoticPowerW).toBeCloseTo(1,6)
    expect(disk.fluxWm2(disk.innerRadius)).toBe(0)
    expect(disk.fluxWm2(disk.outerRadius+1)).toBe(0)
  }
})

test('zero spin Page-Thorne radial integral has a closed primitive',()=>{
  const disk=buildThinDisk(options)
  const s=Math.sqrt(3)
  const primitive=(x:number)=>x-s/2*Math.log((x-s)/(x+s))
  const shape=(r:number)=>(primitive(Math.sqrt(r))-primitive(Math.sqrt(6)))/(r**3.5*(1-3/r))
  expect(disk.fluxWm2(12)/disk.fluxWm2(30)/ (shape(12)/shape(30))).toBeCloseTo(1,4)
  expect(disk.frequencyRatio(12,0)).toBeCloseTo(Math.sqrt(.75),13)
  expect(disk.frequencyRatio(12,2)).toBeGreaterThan(disk.frequencyRatio(12,-2))
})

test('fixed Eddington fraction scales temperatures as mass to minus one quarter',()=>{
  const disk=buildThinDisk(options)
  const large=buildThinDisk({...options,massKg:16*options.massKg,inflowKgS:16*options.inflowKgS})
  expect(large.peakTemperatureK/disk.peakTemperatureK).toBeCloseTo(.5,12)
  expect(eddingtonPowerW(large.massKg)/eddingtonPowerW(disk.massKg)).toBe(16)
  expect(()=>buildThinDisk({...options,spin:1})).toThrow()
  expect(()=>disk.frequencyRatio(10,100)).toThrow()
})
