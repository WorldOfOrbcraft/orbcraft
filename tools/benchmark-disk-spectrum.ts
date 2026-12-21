import {buildThinDisk,prepareDiskSpectrum} from '../src/physics/relativity'

const disk=buildThinDisk({massKg:1.98847e38,spin:.8,inflowKgS:2e22,outerRadius:1e4,rings:4096})
const observer={inclinationRad:Math.PI/3,startRadius:1e6}
const alpha=Array.from({length:32},(_,i)=>i-15.5),beta=alpha.map(()=>-5)
const nu=Float64Array.from({length:64},(_,i)=>3e14*2**(i/16))
const full=new Float64Array(alpha.length*nu.length), reused=full.slice()
const prepare=()=>prepareDiskSpectrum(disk,observer,alpha,beta)
const geometry=prepare()

function medianMs(fn:()=>void,count:number) {
  fn()
  return Array.from({length:7},()=>{
    const start=performance.now()
    for(let i=0;i<count;i++) fn()
    return (performance.now()-start)/count
  }).sort((a,b)=>a-b)[3]!
}

const retraceMs=medianMs(()=>prepare().spectrumInto(nu,full),1)
const reuseMs=medianMs(()=>geometry.spectrumInto(nu,reused),100)
if (!full.every((v,i)=>Number.isFinite(v)&&Object.is(v,reused[i]))) throw Error('Disk spectrum mismatch')
console.log({rays:alpha.length,bands:nu.length,retraceMs,reuseMs,speedup:retraceMs/reuseMs})
