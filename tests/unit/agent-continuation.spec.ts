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
