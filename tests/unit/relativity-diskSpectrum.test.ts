import {test,expect} from 'bun:test'
import {buildThinDisk,createNovikovThorneDisk,planckSpecificIntensity,prepareDiskSpectrum} from '../../src/physics/relativity'

const opt={massKg:2e38,spin:.8,inflowKgS:2e22,outerRadius:1e4,rings:4096}

test('tabulated flux tracks independent adaptive SI integration in both senses',()=>{
  for(const sense of ['prograde','retrograde'] as const){
    const disk=buildThinDisk({...opt,sense})
    const reference=createNovikovThorneDisk({...opt,sense,accretionRateKgS:opt.inflowKgS})
    for(const r of [disk.peakRadius,20,100,1e3]){
      const ratio=disk.fluxWm2(r)/reference.fluxWm2(r*reference.gravitationalRadiusM)
      expect(Math.abs(ratio-1)).toBeLessThan(1e-5)
    }
  }
})

test('disk ray spectrum reproduces shifted blackbody and foreground optical depth',()=>{
  const disk=buildThinDisk(opt)
  const screen=prepareDiskSpectrum(disk,{inclinationRad:1,startRadius:1e6},[-10,10],[-4,-4])
  const nu=Float64Array.of(3e14,2e15), out=new Float64Array(4)
  screen.spectrumInto(nu,out)
  for(let j=0;j<out.length;j++){
    const temp=screen.samples[Math.floor(j/2)]!.redshiftedTemperatureK!
    expect(out[j]!/planckSpecificIntensity(nu[j%2]!,temp)).toBeCloseTo(1,12)
  }
  const attenuated=out.slice()
  screen.spectrumInto(nu,attenuated,{},{
    rays:{rayOffsets:Uint32Array.of(0,1,1),pathM:Float64Array.of(2),redshift:Float64Array.of(1)},
    medium:{coefficients(_segment,_nu,c){c[0]=0;c[1]=.5}}
  })
  expect(attenuated[0]!/out[0]!).toBeCloseTo(Math.exp(-1),13)
  expect(attenuated[3]).toBe(out[3])
})
