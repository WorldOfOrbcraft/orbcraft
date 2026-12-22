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

test('refined realtime reproduces offline contact history and mass spectrum',()=>{
  const opts={releaseFaces:'dynamic',fragments:true}
  const offline=evolveTetra(opts)
  const refined=evolveTetra({...opts,profile:'realtime',maxStepS:5e-7})
  expect(refined.cursor!.state).toEqual(offline.cursor!.state)
  const a=refined.result.tetra as {release:{contact:{contacts:number}},fragments:{massKg:number}[],final:{massKg:number}}
  expect(a.release.contact.contacts).toBeGreaterThan(0)
  expect(a.fragments.length).toBe(12)
  expect(a.fragments.reduce((m,f)=>m+f.massKg,0)).toBeCloseTo(a.final.massKg,9)
  expect(offline.result.tetra).toMatchObject({release:a.release,fragments:a.fragments})
})

test('all-face sweep is bounded, inherited and rejects contradictory requests',async()=>{
  const agent=createOrbcraftAgent()
  const run=(tetra:object)=>agent.call('inspect',{tetra})
  const opts={releaseFaces:'dynamic',scope:'all',sweep:true,friction:.4,profile:'realtime',maxStepS:5e-7}
  for(const bad of [{friction:0},{scope:'all'},{...opts,scope:'paired'},{...opts,friction:-1},
    {maxStepS:2e-6},{...opts,maxStepS:1e-8},{fragments:1}])
    expect(await run(bad)).toMatchObject({ok:false,code:'invalid_input'})
  expect(await run({...opts,durationS:6e-6})).toMatchObject({ok:true,tetra:{ref:'tetra-1'}})
  const from='tetra-1'
  expect(await run({from,friction:0})).toMatchObject({ok:false})
  const next=await run({from,durationS:74e-6,fragments:true})
  expect(next).toMatchObject({ok:true,tetra:{integration:{maxStepS:5e-7},
    release:{contact:{scope:'all',sweep:true,friction:.4}}}})
  if(!next.ok) throw Error(next.message)
  const t=next.tetra as {integration:{steps:number},release:{contact:{sweepCuts:number,dissipatedJ:number}},fragments:unknown[]}
  expect(t.integration.steps).toBeLessThanOrEqual(296)
  expect(t.release.contact.dissipatedJ).toBeLessThan(1)
  expect(t.fragments.length).toBe(12)
})
