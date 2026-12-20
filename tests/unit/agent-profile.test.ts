test('offline orbit keeps low bits and reduces large binary64 phases',async()=>{
  const a=createOrbcraftAgent()
  for(const phase of [1e150,-Number.MAX_VALUE]){
    const r=await a.call('inspect',{orbit:{phase,eccentricity:0}})
    expect(r).toMatchObject({ok:true,rev:0,orbit:{profile:'offline',bits:128}})
    if(r.ok)expect((r.orbit as {E:number}).E).toBeCloseTo(Math.atan2(Math.sin(phase),Math.cos(phase)),14)
  }
})
import {expect,test} from 'bun:test'
import {createOrbcraftAgent} from '../../src/agent/session'
import {executionProfile} from '../../src/core/executionProfile'
test('profile toggles rebuild geometry and preserve explicit patch dimensions',async()=>{
  const a=createOrbcraftAgent()
  expect(await a.call('eval',{scene:{profile:'realtime'}})).toMatchObject({ok:true,summary:{segments:64,width:512}})
  expect(await a.call('eval',{patch:{profile:'offline',width:1024}})).toMatchObject({ok:true,summary:{segments:768,width:1024,height:2048}})
  expect(await a.call('eval',{patch:{profile:'unknown'}})).toMatchObject({ok:false,rev:2})
  expect(executionProfile('offline').gravity.theta).toBe(0)
})
test('climate inspect uses offline grid by default and never edits a scene',async()=>{
  const a=createOrbcraftAgent()
  expect(await a.call('inspect',{climate:{scenario:'titan',durationS:120}})).toMatchObject({ok:true,rev:0,climate:{width:144,timeS:120}})
  expect(await a.call('inspect',{climate:{scenario:'gas',profile:'realtime',image:true}})).toMatchObject({ok:true,rev:0,climate:{width:48},image:{mimeType:'image/png'}})
  for(const climate of [{durationS:-1},{scenario:'unknown'},{profile:'fast'}])
    expect(await a.call('inspect',{climate})).toMatchObject({ok:false,rev:0,code:'invalid_input'})
})
