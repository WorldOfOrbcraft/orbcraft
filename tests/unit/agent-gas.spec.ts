import {test,expect} from 'bun:test'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {writeApng} from '../../src/production/apng'
import {gasFrame} from '../../src/agent/gasFrame'
import {renderGasSurface} from '../../src/procedural/gasSurface'
import {resolveGasSettings} from '../../src/procedural/gasSettings'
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

test('evolving clouds use the same surface clock in preview, timeline and animation without corrupting the initial bake',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'orbcraft-clouds-'))
  try {
    const input={...scene,turns:0,latitude:20,time:2,surfaceRate:6,fps:12}
    const prepared=prepareGas(input)
    const original=await prepared.preview('single')
    expect(await prepared.preview('single',6)).toEqual(await prepareGas({...input,time:5}).preview('single'))
    expect(await prepared.preview('single',6)).not.toEqual(original)
    expect(await prepared.timeline!()).toMatchObject({samples:[{frame:0,time:2},{frame:4,time:4},{frame:7,time:5.5},{frame:11,time:7.5}]})
    const {params}=resolveGasSettings({...input,preset:'ringed'})
    const expected=join(folder,'reference')
    await writeApng(expected,64,64,12,12,i=>gasFrame(params,renderGasSurface(params,2+i/2,128,64),128,64,64,0,20))
    await prepared.write('apng',join(folder,'actual'))
    expect(await readFile(join(folder,'actual'))).toEqual(await readFile(expected))
    expect(await prepared.preview('single')).toEqual(original)
    expect(()=>prepareGas({...input,surfaceRate:-1})).toThrow()
    expect(()=>prepareGas({...input,surfaceRate:1001})).toThrow()
  } finally {await rm(folder,{recursive:true,force:true})}
})

test('gas contact sheets separate longitudes from time samples and support one-frame clips',async()=>{
  const agent=createOrbcraftAgent()
  const result=await agent.call('eval',{kind:'gas',scene:{...scene,turns:0,fps:1},preview:'storyboard'})
  expect(result).toMatchObject({ok:true,timeline:{samples:[{frame:0},{frame:0},{frame:0},{frame:0}]}})
  const quad=await agent.call('inspect',{preview:'quad'})
  if (!quad.ok || !result.ok) throw Error('Contact sheet failed')
  expect(quad.image).not.toEqual(result.image)
  const bytes=Buffer.from((quad.image as {data:string}).data,'base64')
  expect([bytes.readUInt32BE(16),bytes.readUInt32BE(20)]).toEqual([128,128])
})

test('frame probes use the requested cloud time and leave the original scene intact',async()=>{
  const agent=createOrbcraftAgent()
  const input={...scene,time:2,surfaceRate:8}
  await agent.call('eval',{kind:'gas',scene:input})
  const point=[45,-12] as const
  for (const frame of [2,2,1,0,2]) {
    const time=2+frame*2
    const expected=prepareGas({...input,time}).probe(point)
    expect(await agent.call('inspect',{at:[...point],frame})).toMatchObject({ok:true,rev:1,probe:{...expected,frame,time}})
  }
  expect(await agent.call('inspect',{at:[...point],frame:4})).toMatchObject({ok:false})
  expect(await agent.call('inspect',{at:[...point],frame:1,topic:'timeline'})).toMatchObject({ok:false})
})
