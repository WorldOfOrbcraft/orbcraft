import {test,expect} from 'bun:test'
import {createOrbcraftAgent} from '../../src/agent'
import {prepareSystem} from '../../src/agent/system'
import {createSystemRenderer,systemPixels} from '../../src/agent/systemRender'
import type {SystemScene} from '../../src/agent/systemTypes'

const bodies = [-5,5].map(x=>({name:String(x),color:'#ffcc77',massKg:1,radius:1,x,vx:-x}))
for (const mode of ['merge','shatter']) test(mode+' playback matches every snapshot',async()=>{
  const a = createOrbcraftAgent()
  const result = await a.call('inspect',{collision:{mode,bodies,durationS:2,span:20,samples:33,snapshots:true}})
  if (!result.ok) throw Error(result.message)
  const {ref,snapshots} = result.collision as {ref:string,snapshots:{bodies:{x:number,y:number,z:number}[]}[]}
  expect(await a.call('eval',{from:ref,sample:'all'})).toMatchObject({ok:true,summary:{frames:99}})
  for (const [i,s] of snapshots.entries()) {
    const reply = await a.call('inspect',{topic:'timeline',frame:i*3})
    if (!reply.ok) throw Error(reply.message)
    const data = reply.timeline as {samples:{bodies:{position:number[]}[]}[]}
    expect(data.samples[0].bodies.map(b=>b.position).sort()).toEqual(s.bodies.map(b=>[b.x,b.y,b.z]).sort())
  }
})

test('dirty rectangles clear vanished bodies in both playback directions',()=>{
  const body = {name:'a',color:'#aaeeff',radius:1}
  const scene = prepareSystem({width:64,height:64,bodies:[
    {...body,x:-2,endS:1},{...body,name:'b',x:2,startS:2},
  ]}).scene as SystemScene
  const renderer = createSystemRenderer(scene)
  for (const t of [0,1,1.5,2,3,1,0]) {
    const pixels = renderer.render(t)
    expect(Buffer.compare(pixels,systemPixels(scene,t))).toBe(0)
    expect(pixels[(32*64+19)*4]!==6).toBe(t<1)
    expect(pixels[(32*64+44)*4]!==6).toBe(t>=2)
  }
  for (const [startS,endS] of [[1,1],[1,1+1e-12],[-1,1],[0,5]])
    expect(()=>prepareSystem({bodies:[{...body,startS,endS}]})).toThrow()
})
