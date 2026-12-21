import {test,expect} from 'bun:test'
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createOrbcraftAgent,agentSpec} from '../../src/agent'
import {prepareSystem} from '../../src/agent/system'

const bodies=[{name:'A',radius:1,color:'#508ae3'}, {name:'B',radius:0.25,color:'#999999',z:2,vx:1}]
const scene={width:128,height:64,bodies,duration:1,fps:4}
test('non-uniform solver samples drive probes, preview, timeline and replay',async()=>{
  const track=[[0,0,0,0],[0.25,4,1,2],[1,1,4,-1]]
  const body={name:'A',radius:1,color:'#508ae3',track}
  const system=prepareSystem({...scene,bodies:[body]})
  expect(system.probe([0,0])).toEqual({frame:0,name:'A',z:1})
  expect(await system.timeline!(2)).toMatchObject({samples:[{bodies:[{name:'A',position:[3,2,1]}]}]})
  const still=prepareSystem({...scene,bodies:[{...bodies[0],x:3,y:2,z:1}]})
  expect(await system.preview('single',2)).toEqual(await still.preview('single'))
  expect(prepareSystem(system.scene).scene).toEqual(system.scene)
  for (const invalid of [{vx:3},{x:2},{track:track.slice(1)},{track:track.slice(0,2)},
    {track:[track[0],track[1],track[1],track[2]]},{track:[track[0],[0.999999999,0,0,0],track[2]]}])
    expect(()=>prepareSystem({...scene,bodies:[{...body,...invalid}]})).toThrow()
})
test('system probes, sampled motion and WAV use the same normalized scene',async()=>{
  const agent=createOrbcraftAgent()
  expect(await agent.call('eval',{kind:'system',scene})).toMatchObject({ok:true,rev:1})
  expect(await agent.call('inspect',{at:[0,0]})).toMatchObject({probe:{name:'B',z:2.25}})
  expect(await agent.call('inspect',{frame:3})).toMatchObject({timeline:{samples:[{frame:3,time:0.75,
    bodies:[{name:'A',position:[0,0,0]},{name:'B',position:[0.75,0,2]}]}]}})
  expect(await agent.call('inspect',{frame:4})).toMatchObject({ok:false,code:'invalid_input'})
  expect(await agent.call('inspect',{audio:true})).toMatchObject({audio:{mimeType:'audio/wav',data:expect.stringMatching(/^UklG/)}})
  for (const patch of [{bodies:[]},{bodies:[bodies[0],bodies[0]]},{span:0},{duration:0.3},{fps:61},{width:4097},{foo:1}])
    expect(await agent.call('eval',{patch})).toMatchObject({ok:false,rev:1,code:'invalid_input'})
  expect(await agent.call('eval',{patch:{fps:8},base:1})).toMatchObject({ok:true,rev:2})
  expect(await agent.call('tx',{action:'undo'})).toMatchObject({ok:true,summary:{frames:4}})
})
test('system outputs replay and failed exports leave the folder and revision intact',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'orb-system-'))
  try {
    const agent=createOrbcraftAgent({directory})
    expect(Object.keys(prepareSystem(scene).files)).toEqual(agentSpec('system').out as string[])
    const out=Object.keys(prepareSystem(scene).files).filter(key=>!['mp4','webm','apng','gif','soundtrack'].includes(key))
    const result=await agent.call('eval',{kind:'system',scene,name:'demo',out})
    expect(result).toMatchObject({ok:true})
    const catalog=agentSpec('media').kinds as Record<string,{format:string;file:string;mimeType:string}[]>
    for (const [kind,entries] of Object.entries(catalog)) {
      expect(entries.map(x=>x.format)).toEqual(agentSpec(kind).out as string[])
      expect(entries.some(x=>x.mimeType==='application/octet-stream')).toBe(false)
    }
    if (!result.ok) throw Error(result.message)
    expect(result.assets).toMatchObject(catalog.system.filter(x=>out.includes(x.format))
      .map(({format,file,mimeType})=>({format,file,mimeType,bytes:expect.any(Number),sha256:expect.stringMatching(/^[0-9a-f]{64}$/)})))
    const file=(name:string)=>readFile(join(directory,'demo',name),'utf8')
    expect((await file('trajectory.csv')).trim().split('\n').at(-1)).toBe('3,0.75,1,0.75,0,2')
    expect(await agent.call('eval',JSON.parse(await file('system.json')))).toMatchObject({ok:true,rev:2})
    expect(await agent.call('eval',{patch:{width:65},name:'odd',out:['png','mp4']})).toMatchObject({ok:false,rev:2,code:'invalid_input'})
    expect(await readdir(directory)).toEqual(['demo'])
  } finally {await rm(directory,{recursive:true,force:true})}
})
