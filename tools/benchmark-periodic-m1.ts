import {runPeriodicBackend,type PeriodicBackend} from './periodic-m1-backend'
import type {PeriodicM1Batch} from '../src/physics/relativity/periodicM1'
import {AdaptiveKerrRadiation3D} from '../src/physics/relativity/adaptiveRadiation'
import {minkowski3DMetric} from '../src/physics/relativity/kerrFluidMetric'

const requested=process.argv.slice(2).filter(name=>name!=='--long')
const backends:PeriodicBackend[]=['ts']
for(const name of requested) {
  if(name!=='cuda' && name!=='rust') throw new Error('Use rust and/or cuda')
  backends.push(name)
}
function compare(ref:Float64Array,out:Float64Array) {
  let peak=0
  for(let i=0;i<ref.length;i++) peak=Math.max(peak,Math.abs(ref[i]!-out[i]!))
  if(!(peak<1e-11)) throw new Error('FP64 disagreement '+peak)
  return peak
}
function generic(input:Float64Array,{cells:[nx,ny,nz],steps,dt}:PeriodicM1Batch) {
  const n=nx*ny*nz
  const sim=new AdaptiveKerrRadiation3D({
    lower:[0,0,0],upper:[nx,ny,nz],periodic:[true,true,true],metric:minkowski3DMetric(),
    cfl:0.8,minLevel:Math.log2(nx),maxLevel:Math.log2(nx),
    initial(x,y,z) {
      const p=(Math.floor(x)*ny+Math.floor(y))*nz+Math.floor(z)
      return {E:input[p]!,fx:input[p+n]!,fy:input[p+2*n]!,fz:input[p+3*n]!}
    },
  })
  for(let i=0;i<steps;i++) sim.step(dt)
  const out=new Float64Array(input.length)
  for(const {index:[i,j,k],radiation:r} of sim.cells()) {
    const p=(i*ny+j)*nz+k
    out[p]=r.eK;out[p+n]=r.fx;out[p+2*n]=r.fy;out[p+3*n]=r.fz
  }
  return out
}
function parity(batch:PeriodicM1Batch,beam:boolean,measure:boolean,baseline=false) {
  const [nx,ny,nz]=batch.cells,n=nx*ny*nz
  const input=new Float64Array(4*n)
  for(let i=0;i<n;i++) {
    input[i]=2+Math.sin(0.3*i)
    input[i+n]=beam?input[i]!:0.2*Math.cos(0.7*i)
    input[i+2*n]=beam?0:0.22*Math.sin(0.5*i)
    input[i+3*n]=beam?0:0.14*Math.cos(i)
  }
  let reference:Float64Array|undefined
  if(baseline) {
    reference=generic(input,batch)
    const times=[]
    for(let i=0;i<5;i++) {
      const t=performance.now()
      const out=generic(input,batch)
      times.push(performance.now()-t)
      compare(reference,out)
    }
    console.log({backend:'generic',...batch,medianMs:times.sort((a,b)=>a-b)[2]})
  }
  for(const backend of backends) {
    const start=performance.now()
    const result=runPeriodicBackend(backend,input,batch)
    const firstMs=performance.now()-start
    reference??=result
    const maxAbs=compare(reference,result)
    if(!measure) continue
    const times=[]
    for(let i=0;i<5;i++) {
      const t=performance.now()
      const out=runPeriodicBackend(backend,input,batch)
      times.push(performance.now()-t)
      compare(reference,out)
    }
    const medianMs=times.sort((a,b)=>a-b)[2]!
    console.log({backend,...batch,maxAbs,firstMs,medianMs,millionCellStepsPerSec:n*batch.steps/medianMs/1e3})
  }
}

for(const beam of [false,true]) for(const steps of [0,1,7])
  parity({cells:[11,7,3],spacing:[1,1.7,0.8],dt:0.15,steps},beam,false)
parity({cells:[16,16,16],spacing:[1,1,1],dt:0.2,steps:32},false,true,true)
parity({cells:[48,48,48],spacing:[1,1,1],dt:0.2,steps:64},false,true)
if(process.argv.includes('--long'))
  parity({cells:[64,64,64],spacing:[1,1,1],dt:0.2,steps:512},false,true)
