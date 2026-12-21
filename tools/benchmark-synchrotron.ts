import {synchrotronMedium} from '../src/physics/relativity'

const bins=Array.from({length:32},(_,i)=>({
  gamma:100*2**(i/8),densityM3:1e10*2**(-i/4),perpendicularFieldT:.001
}))
const frequencies=Float64Array.from({length:128},(_,i)=>1e9*10**(i/40))
function measure(profile:'offline'|'realtime',iterations:number){
  const t=performance.now(), medium=synchrotronMedium([bins],profile)
  const setupMs=performance.now()-t, out=new Float64Array(2), spectrum=new Float64Array(2*frequencies.length)
  function sweep(){
    for(let i=0;i<frequencies.length;i++){
      medium.coefficients(0,frequencies[i]!,out)
      spectrum.set(out,2*i)
    }
  }
  sweep()
  const ms=Array.from({length:5},()=>{
    const start=performance.now()
    for(let n=0;n<iterations;n++) sweep()
    return (performance.now()-start)/iterations
  }).sort((a,b)=>a-b)[2]!
  return {setupMs,ms,spectrum}
}
const ref=measure('offline',1),fast=measure('realtime',100)
let maxRelativeError=0
for(let i=0;i<ref.spectrum.length;i++)
  maxRelativeError=Math.max(maxRelativeError,Math.abs(fast.spectrum[i]!/ref.spectrum[i]!-1))
if (!(maxRelativeError<.001)) throw Error('Spectral error exceeds sample tolerance')
console.log({offlineSetupMs:ref.setupMs,tableSetupMs:fast.setupMs,offlineMs:ref.ms,realtimeMs:fast.ms,
  speedup:ref.ms/fast.ms,maxRelativeError})
