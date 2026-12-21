import {test,expect} from 'bun:test'
import {createOrbcraftAgent,agentSpec} from '../../src/agent'
import {planetRecipe} from '../../src/agent/planet'
import {resolveVariants} from '../../src/production/runRecipe'
import {presetScene} from '../../src/agent/presets'

const body={name:'A',radius:2,color:'#5577aa',vx:1}
test('system output starts offline and resets sampling on a profile transition',async()=>{
  const agent=createOrbcraftAgent()
  expect(await agent.call('eval',{kind:'system',scene:{bodies:[body]}})).toMatchObject({
    summary:{profile:'offline',width:1920,height:1080,segments:192}})
  expect(await agent.call('eval',{patch:{profile:'realtime',width:640}})).toMatchObject({
    summary:{profile:'realtime',width:640,height:540,segments:48}})
  expect(await agent.call('eval',{patch:{profile:'bad'}})).toMatchObject({ok:false,rev:2})
  expect(await agent.call('tx',{action:'undo'})).toMatchObject({summary:{profile:'offline',segments:192}})
})
test('presets and batch variants use the chosen precision without inheriting stale sampling',()=>{
  for(const preset of ['orbit','portrait','flyby','loop','studio','print','prop']) {
    const high=planetRecipe(presetScene(preset,{})).scene
    expect(high.segments).toBe(768)
    expect(Math.max(Number(high.width),Number(high.height))).toBe(2048)
    const low=planetRecipe(presetScene(preset,{profile:'realtime'})).scene
    expect(low.segments).toBe(64)
    const variants=resolveVariants({format:'orbcraft-run/1',outputs:[{format:'png'}],
      variants:[{id:'high',patch:{profile:'offline',width:800}}]},low,planetRecipe)
    expect(variants[0].scene).toMatchObject({profile:'offline',width:800,height:2048,segments:768})
  }
})
test('cached replies isolate mutable wrappers, modes, frame numbers and scene revisions',async()=>{
  const a=createOrbcraftAgent()
  const first=await a.call('eval',{kind:'system',scene:{bodies:[body]},preview:'single'})
  if(!first.ok)throw Error(first.message)
  const image=first.image as {data:string}
  const data=image.data
  image.data='mutated'
  expect(await a.call('inspect',{preview:'single',frame:0})).toMatchObject({image:{data}})
  const rejected=await a.call('eval',{patch:{span:20},preview:'single',out:['invalid-format']})
  expect(rejected).toMatchObject({ok:false,rev:1})
  expect(await a.call('inspect',{preview:'single'})).toMatchObject({ok:true,rev:1,image:{data}})
  expect(await a.call('inspect',{preview:'single',frame:20})).not.toMatchObject({image:{data}})
  expect(await a.call('eval',{patch:{span:20},preview:'single'})).not.toMatchObject({image:{data}})
  expect(await a.call('inspect',{preview:'single'})).not.toMatchObject({image:{data}})
  expect(await a.call('tx',{action:'undo'})).toMatchObject({ok:true})
  expect(await a.call('inspect',{preview:'single'})).toMatchObject({image:{data}})
})
test('planet and system advertise built-in looping formats',()=>{
  const kinds=agentSpec('media').kinds as Record<string,{format:string;requires:string[]}[]>
  for (const kind of ['planet','system']) for (const format of ['apng','gif'])
    expect(kinds[kind].find(x=>x.format===format)?.requires).toEqual([])
})
