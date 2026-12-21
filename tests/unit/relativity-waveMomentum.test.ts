import {expect,test} from 'bun:test'
import {createNrWaveformModes, nrRadiatedQuantities, prepareNrRadiationWindows} from '../../src/physics/relativity/merger'

test('prepared windows retain summation order for changing boundaries and high-order interpolation',()=>{
  const times=Float64Array.from({length:15},(_,i)=>i*.125+i*i*.001)
  const w=createNrWaveformModes({times,modes:[{ell:2,m:2,re:times.map(Math.sin),im:times.map(Math.cos)}]})
  for(const points of [2,6,8,12] as const) {
    const plan=prepareNrRadiationWindows(w,{points})
    for(const [a,b] of [[0,14],[2,3],[7,13]] as const) {
      expect(plan(a,b)).toEqual(nrRadiatedQuantities(w,{points,startM:times[a],endM:times[b]}))
    }
    expect(()=>plan(-1,3)).toThrow()
    expect(()=>plan(3,3)).toThrow()
  }
})

test('sparse recoil matches the full sphere on incomplete, signed and high-order mode sets',()=>{
  const times=Float64Array.from({length:11},(_,i)=>.2*i+.003*i*i)
  for(const degrees of [[2],[2,3,4,7],[19,20]]) {
    const modes=[]
    for(const ell of degrees) for(let m=-ell;m<=ell;m++) if(m%5!==0) modes.push({
      ell,m,re:times.map(t=>Math.cos(t*m+.13*ell)),im:times.map(t=>Math.sin(.3*t*ell+m)),
    })
    const w=createNrWaveformModes({times,modes})
    const window={startM:.07,endM:1.98}
    const ref=nrRadiatedQuantities(w,{...window,momentumMethod:'quadrature'})
    const actual=nrRadiatedQuantities(w,window)
    expect(actual.energy).toBe(ref.energy)
    expect(actual.angularMomentumZ).toBe(ref.angularMomentumZ)
    for(let i=0;i<3;i++) expect(Math.abs(actual.linearMomentum[i]!-ref.linearMomentum[i]!)).toBeLessThan(1e-10*ref.energy)
  }
})
