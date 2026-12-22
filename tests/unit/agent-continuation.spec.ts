import {expect,test} from 'bun:test'
import {agentSpec,createOrbcraftAgent} from '../../src/agent'

const {gravity} = (agentSpec('science') as {gravity:{example:{gravity:object}}}).gravity.example

test('gravity resumes physical state, preserves independent tracks and tolerates retries',async()=>{
  const a = createOrbcraftAgent()
  const first = {...gravity,durationS:60,samples:5}
  const next = {from:'gravity-1',durationS:60}
  expect(await a.call('inspect',{gravity:first,compact:true})).toMatchObject({gravity:{ref:next.from}})
  expect(await a.call('inspect',{gravity:{...next,samples:0}})).toMatchObject({ok:false})
  const second = await a.call('inspect',{gravity:next})
  expect(second).toEqual(await a.call('inspect',{gravity:next}))
  expect(second).toMatchObject({gravity:{ref:'gravity-2',startS:60,timeS:120}})
  const full = await createOrbcraftAgent().call('inspect',{gravity:{...first,durationS:120,samples:9}})
  if (!second.ok || !full.ok) throw Error('gravity failed')
  type Output = {diagnostics:{final:unknown},scene:{bodies:{track:number[][]}[]}}
  const segment = second.gravity as Output, all = full.gravity as Output
  expect(segment.diagnostics.final).toEqual(all.diagnostics.final)
  segment.scene.bodies.forEach(({track},i)=>{
    expect(track.map(p=>p.slice(1))).toEqual(all.scene.bodies[i].track.slice(4).map(p=>p.slice(1)))
  })
  expect(await a.call('inspect',{gravity:{...next,durationS:20}})).toMatchObject({ok:false})
  const bodies = [-5,5].map(x=>({name:String(x),color:'#abcdef',radius:1,massKg:1,x,vx:-x}))
  const collision = {bodies,durationS:2,samples:33,span:20}
  expect(await a.call('inspect',{collision,compact:true})).toMatchObject({collision:{ref:'collision-1'}})
  expect(await a.call('eval',{from:'collision-1'})).toMatchObject({ok:true})
  const merged = await a.call('inspect',{collision:{...collision,mode:'merge'}})
  expect(merged).toMatchObject({ok:true,collision:{diagnostics:{stableIdentities:false}}})
  expect(merged).not.toHaveProperty('collision.ref')
  expect(await a.call('eval',{from:'collision-1'})).toMatchObject({ok:false})
  expect(await a.call('eval',{from:'gravity-2'})).toMatchObject({ok:true})
})

test('climate checkpoints survive independent queries and invalid continuations',async()=>{
  const a = createOrbcraftAgent()
  const initial = {scenario:'titan',profile:'realtime',durationS:60}
  const next = {from:'climate-1',durationS:60}
  expect(await a.call('inspect',{climate:{...initial,retain:true}})).toMatchObject({climate:{ref:next.from}})
  expect(await a.call('inspect',{climate:initial})).toMatchObject({ok:true})
  expect(await a.call('inspect',{climate:{...next,profile:'offline'}})).toMatchObject({ok:false})
  expect(await a.call('eval',{from:next.from})).toMatchObject({ok:false})
  const reply = await a.call('inspect',{climate:next})
  expect(reply).toMatchObject({climate:{timeS:120,ref:'climate-2'}})
  expect(await a.call('inspect',{climate:next})).toEqual(reply)
  expect(await a.call('inspect',{climate:{...next,durationS:1}})).toMatchObject({ok:false})
})

test('refinement is independent of playback samples and the final bodies restart exactly',async()=>{
  const a=createOrbcraftAgent()
  const request={...gravity,durationS:60,samples:5,stepsPerSample:32,finalBodies:true}
  const solve=(g:object)=>a.call('inspect',{gravity:g,compact:true})
  for(const value of [4,16.5,65,null]) expect(await solve({...request,stepsPerSample:value})).toMatchObject({ok:false})
  const start=await solve(request)
  if(!start.ok) throw Error(start.message)
  const {finalBodies}=start.gravity as {finalBodies:object[]}
  const next=await solve({from:'gravity-1',durationS:60,finalBodies:true})
  expect(next).toMatchObject({gravity:{stepsPerSample:32,steps:128}})
  const restart=await solve({...request,bodies:finalBodies,profile:'realtime',samples:9,stepsPerSample:16})
  if(!next.ok||!restart.ok) throw Error('restart failed')
  expect((restart.gravity as {finalBodies:unknown}).finalBodies).toEqual((next.gravity as {finalBodies:unknown}).finalBodies)
  const collision={...request,bodies:[-5,5].map(x=>({name:String(x),color:'#abcdef',radius:1,massKg:1,x}))}
  const {finalBodies:_,...settings}=collision
  expect(await a.call('inspect',{collision:settings})).toMatchObject({collision:{steps:128}})
  expect(await a.call('inspect',{collision:{...settings,stepsPerSample:4}})).toMatchObject({ok:false})
})

test('sub-resolution climate requests preserve the checkpoint',async()=>{
  const a=createOrbcraftAgent()
  const run=(climate:object)=>a.call('inspect',{climate})
  expect(await run({profile:'realtime',retain:true,durationS:60})).toMatchObject({climate:{startS:0,timeS:60}})
  expect(await run({from:'climate-1',durationS:1e-30})).toMatchObject({ok:false,code:'invalid_input'})
  expect(await run({from:'climate-1',durationS:60})).toMatchObject({climate:{startS:60,timeS:120}})
  expect(await a.call('inspect',{tetra:{durationS:8e-5}})).toMatchObject({tetra:{integration:{steps:160}}})
})
