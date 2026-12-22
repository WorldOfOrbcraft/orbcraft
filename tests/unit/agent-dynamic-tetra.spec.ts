import {expect,test} from 'bun:test'
import {createOrbcraftAgent} from '../../src/agent'
import {evolveTetra} from '../../src/agent/tetra'

for (const profile of ['offline','realtime']) test(profile+' keeps all solid histories through a mid-fracture checkpoint',()=>{
  const options={profile,releaseFaces:'dynamic',speedMs:50}
  const first=evolveTetra({...options,durationS:6e-6})
  const saved=structuredClone(first.cursor)
  const second=evolveTetra({durationS:74e-6},first.cursor)
  const whole=evolveTetra({...options,durationS:80e-6})
  expect(first.cursor).toEqual(saved)
  expect(second.cursor).toEqual(whole.cursor)
  expect(first.cursor!.state.nodes.length).toBeGreaterThan(12)
  expect(first.cursor!.state.nodes.length).toBeLessThan(second.cursor!.state.nodes.length)
  expect(new Set(second.cursor!.source).size).toBe(12)
  expect(second.cursor!.state.steps).toBe(profile==='offline'?160:40)
})

test('dynamic contact is opt-in, resumable, retry-safe and independent of returned geometry',async()=>{
  const a=createOrbcraftAgent()
  const run=(tetra:object)=>a.call('inspect',{tetra})
  const first=await run({releaseFaces:'dynamic',durationS:6e-6,geometry:true})
  if(!first.ok) throw Error(first.message)
  const data=first.tetra as {geometry:{nodes:unknown[]};release:{faces:number}}
  data.geometry.nodes.length=0
  const next={from:'tetra-1',durationS:74e-6,geometry:true}
  for(const input of [{...next,profile:'offline'},{...next,durationS:0},{restitution:0},
    {releaseFaces:'dynamic',restitution:1.2},{geometry:1}])
    expect(await run(input)).toMatchObject({ok:false,code:'invalid_input',rev:0})
  const continued=await run(next)
  if(!continued.ok) throw Error(continued.message)
  const solid=continued.tetra as {geometry:{nodes:unknown[]};release:{faces:number;contact:{contacts:number;dissipatedJ:number}}}
  expect(continued).toMatchObject({rev:0,tetra:{ref:'tetra-2'}})
  expect(solid.release.faces+data.release.faces).toBe(14)
  expect(solid.geometry.nodes.length).toBe(48)
  expect(solid.release.contact.contacts).toBeGreaterThan(0)
  expect(solid.release.contact.dissipatedJ).toBeGreaterThanOrEqual(0)
  expect(await run(next)).toEqual(continued)
  expect(await run({...next,durationS:1e-6})).toMatchObject({ok:false})
})
