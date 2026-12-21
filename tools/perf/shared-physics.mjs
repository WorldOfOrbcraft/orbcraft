// rtk bun tools/perf/shared-physics.mjs <previous package's dist folder> [current dist folder]
// Measure matching builds in one process. Use the same JS runtime and alternate order.
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

if(!process.argv[2])throw Error('Pass a baseline Orbcraft dist directory')
const loadPair=file=>Promise.all([process.argv[2],process.argv[3]??'dist'].map(dir=>
  import(pathToFileURL(resolve(dir,file)).href)))
const modules=await loadPair('physics-relativity.js')
function measure(label,tasks,n,repeats=[1,1]){
  const samples=[[],[]]
  for(let r=0;r<17;r++)for(let j=0;j<2;j++){
    const k=(r+j)%2
    const start=performance.now()
    for(let rep=0;rep<repeats[k];rep++)for(let i=0;i<n;i++)tasks[k](i)
    if(r>=2)samples[k].push((performance.now()-start)/repeats[k])
  }
  const [before,after]=samples.map(s=>s.sort((a,b)=>a-b)[7])
  console.log(JSON.stringify({label,n,repeats,medianMs:[before,after],speedup:before/after}))
}
const lights=await loadPair('gpu-realism.js')
for(const limb of [0,.6]){
  const field={sun:Float32Array.of(10,0,0,.7),casters:Float32Array.of(3,0,0,.17,5,.1,.1,.2),
    parallax:1,count:2,limb}
  const outputs=lights.map(()=>new Float64Array(3))
  const tasks=lights.map((m,k)=>i=>m.eclipseLight(field,.8,i/50000-.5,.05,outputs[k]))
  for(let i=0;i<50000;i+=10)assert.deepStrictEqual(...tasks.map(fn=>fn(i)))
  measure('eclipse RGB, limb '+limb,tasks,50000)
}
const solvers=modules.map(m=>{
  const sim=new m.KerrFluid3D({metric:m.minkowski3DMetric(),eos:m.idealGasEos3D(5/3),
    domain:{x1:[0,1],x2:[0,1],x3:[0,1]},cells:[24,24,24]})
  sim.initialize((x,y,z)=>({rho:1+x,p:.1+y,v1:.1*z,v2:0,v3:0,b1:.01,b2:.02,b3:0}))
  sim.step(.001)
  return sim
})
for(const name of ['rho','p','v1','v2','v3','b1','b2','b3'])
  assert.deepStrictEqual(...solvers.map(s=>s.field(name)))
assert.deepStrictEqual(...solvers.map(s=>s.diagnostics()))
measure('Kerr 24 cubed diagnostics',solvers.map(s=>()=>s.diagnostics()),12)

const row=Array.from({length:32},(_,i)=>({gamma:100+i,densityM3:1e12,perpendicularFieldT:.001}))
for(const mode of ['offline','realtime']){
  const m=modules.map(lib=>lib.synchrotronMedium([row,row.map(b=>({...b,densityM3:2e12}))],mode))
  const outputs=m.map(()=>new Float64Array(2))
  const sample=(k,i)=>m[k].coefficients(i%2,1e11*(1+i%16),outputs[k])
  for(let i=0;i<80;i++){
    sample(0,i);sample(1,i)
    assert.deepStrictEqual(...outputs)
  }
  measure(mode+' warm 16 frequencies, 32 bins',m.map((_,k)=>i=>sample(k,i)),
    mode==='offline'?256:8192,[1,mode==='offline'?512:16])
  const counters=[0,0]
  measure(mode+' unique frequencies, 32 bins',m.map((medium,k)=>i=>
    medium.coefficients(i%2,1e11+1e5*counters[k]++,outputs[k])),mode==='offline'?128:4096)
  assert.deepStrictEqual(...outputs)
}
