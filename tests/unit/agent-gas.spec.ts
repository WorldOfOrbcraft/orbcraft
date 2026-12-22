import {test,expect} from 'bun:test'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {prepareGas} from '../../src/agent/gas'
import {createOrbcraftAgent} from '../../src/agent/session'

const scene={preset:'ringed',params:{seed:42},width:64,height:64,textureWidth:128,fps:4,duration:1}

test('gas uses the same surface for camera movement and rebuilds on time or parameter changes',async()=>{
  const first=prepareGas(scene)
  const second=prepareGas({...first.scene,longitude:90},first)
  expect(second.cache).toBe(first.cache)
  expect(second.probe([-180,90])).toEqual(first.probe([180,90]))
  expect(await second.preview('single')).toEqual(await first.preview('single',1))
  expect(prepareGas({...scene,time:1},first).cache).not.toBe(first.cache)
  expect(prepareGas({...scene,params:{seed:7}},first).cache).not.toBe(first.cache)
  expect(prepareGas({...scene,textureWidth:64},first).cache).not.toBe(first.cache)
  expect(prepareGas({}).scene).toMatchObject({profile:'offline',textureWidth:2048})
  expect(prepareGas({profile:'realtime'}).scene.textureWidth).toBe(512)
  for (const patch of [{textureWidth:65},{fps:2.5},{duration:0.1},{params:{gasStormScale:500}},{params:{gasRingInner:3}}])
    expect(()=>prepareGas({...scene,...patch})).toThrow()
})

test('gas session edits retain seed, reject invalid changes and reset presets',async()=>{
  const agent=createOrbcraftAgent()
  expect(await agent.call('eval',{kind:'gas',scene})).toMatchObject({ok:true,rev:1})
  expect(await agent.call('eval',{patch:{params:{gasBandCount:25}}})).toMatchObject({ok:true,rev:2})
  expect(await agent.call('eval',{patch:{latitude:91}})).toMatchObject({ok:false})
  expect(await agent.call('inspect',{topic:'scene'})).toMatchObject({rev:2,scene:{params:{seed:42,gasBandCount:25}}})
  expect(await agent.call('eval',{patch:{preset:'gasGiant',profile:'realtime'}})).toMatchObject({ok:true})
  expect(await agent.call('inspect',{topic:'scene'})).toMatchObject({scene:{textureWidth:512,params:{gasRingsEnabled:false}}})
})

test('native gas exports, with no external encoder, replay exactly',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'orbcraft-gas-'))
  try {
    const first=prepareGas(scene)
    for (const format of ['gif','apng','json','glb','texture','png']) {
      const path=join(folder,format)
      await first.write(format,path)
      expect((await readFile(path)).length).toBeGreaterThan(64)
    }
    const replay=prepareGas(JSON.parse(await readFile(join(folder,'json'),'utf8')).scene)
    expect((await replay.preview('single')).data).toBe((await readFile(join(folder,'png'))).toString('base64'))
    expect(()=>replay.probe([0,-91])).toThrow()
  } finally {await rm(folder,{recursive:true,force:true})}
})
