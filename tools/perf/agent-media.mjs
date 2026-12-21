/** Node, one process. Pass an unpacked previous agent package as argv[2] to compare identical requests. */
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {strict as assert} from 'node:assert'
import {createHash} from 'node:crypto'

const load=async dir=>(await import(pathToFileURL(resolve(dir,'dist/agent.js')).href)).createOrbcraftAgent
const current=await load('artifacts/agent')
const previous=process.argv[2] && await load(process.argv[2])
const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)]
async function measure(create,kind,scene,request) {
  const agent=create()
  const start=performance.now()
  const state=await agent.call('eval',{kind,scene})
  assert.equal(state.ok,true,state.message)
  const ready=performance.now()
  const first=await agent.call('inspect',request)
  const rendered=performance.now()
  assert.equal(first.ok,true,first.message)
  const bytes=(first.image??first.audio).data
  const times=[]
  for(let i=0;i<11;i++){
    const t=performance.now()
    const next=await agent.call('inspect',request)
    times.push(performance.now()-t)
    assert.equal((next.image??next.audio).data,bytes)
  }
  return {prepareMs:ready-start,firstMs:rendered-ready,warmMs:median(times),
    sha256:createHash('sha256').update(bytes,'base64').digest('hex')}
}
for(const profile of ['offline','realtime']){
  const system={width:960,height:540,segments:48,bodies:[{name:'A',x:-1,radius:3,color:'#538af2',vx:1}]}
  for(const [kind,scene,request] of [
    ['planet',{profile,seed:31},{preview:'single'}],
    ['system',system,{preview:'storyboard'}],['system',system,{audio:true}],
    ['map',{profile,points:[{id:'A',at:[0,0]}]},{preview:'single'}],
    ['hex',{maxCost:20},{preview:'single'}],
  ]){
    if(kind==='hex'&&profile==='realtime')continue
    const before=previous&&await measure(previous,kind,scene,request)
    const after=await measure(current,kind,kind==='system'?{...scene,profile}:scene,request)
    if(before)assert.equal(after.sha256,before.sha256)
    console.log(JSON.stringify({kind,profile:kind==='hex'?'exact':profile,request,before,after,
      warmSpeedup:before&&before.warmMs/after.warmMs}))
  }
}
