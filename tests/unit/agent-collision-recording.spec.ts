import {expect,test} from 'bun:test'
import {createOrbcraftAgent} from '../../src/agent'

const bodies = [-5,5].map(x=>({name:String(x),color:'#abcdef',radius:1,massKg:1,x,vx:-x}))
const collision = {bodies,durationS:2,samples:33,span:20,mode:'shatter',snapshots:true}

test('compact collision replay selects physical states without editing the recording',async()=>{
  const a = createOrbcraftAgent()
  const from = 'collision-1'
  const reply = await a.call('inspect',{collision,compact:true})
  expect(reply).toMatchObject({ok:true,rev:0,collision:{ref:from,snapshotCount:33}})
  expect(reply).not.toHaveProperty('collision.snapshots')
  const read = () => a.call('inspect',{collision:{from,sample:32}})
  const last = await read()
  if (!last.ok) throw Error(last.message)
  const snapshot = (last.collision as {snapshot:{bodies:unknown[]}}).snapshot
  expect(snapshot.bodies).toHaveLength(4)
  snapshot.bodies.length = 0
  expect(await read()).toMatchObject({collision:{snapshot:{timeS:2}}})
  for (const args of [{from},{from,sample:-1},{from,sample:33},{from,sample:1.5},{sample:0,scene:{}}])
    expect(await a.call('eval',args)).toMatchObject({ok:false,rev:0})
  expect(await a.call('eval',{from,sample:0})).toMatchObject({ok:true,summary:{bodies:2}})
  expect(await a.call('eval',{from,sample:32})).toMatchObject({ok:true,summary:{bodies:4}})
  expect(await a.call('tx',{action:'undo'})).toMatchObject({ok:true,summary:{bodies:2}})
  expect(await a.call('inspect',{collision:{...collision,samples:1}})).toMatchObject({ok:false})
  expect(await read()).toMatchObject({ok:true})
  expect(await a.call('inspect',{collision:{...collision,mode:'merge'}})).toMatchObject({ok:true})
  expect(await read()).toMatchObject({ok:false})
})
