import {test,expect} from 'bun:test'
import {createOrbcraftAgent} from '../../src/agent'
import {inspectPlastic} from '../../src/agent/plastic'

const material = {density:2700,bulkModulus:5e10,shearModulus:3e10,cohesion:1e8,
  heatCapacity:900,taylorQuinney:.9}
const shear = (rate:number)=>({durationS:.01,gradient:[0,rate,0,0,0,0,0,0,0]})

test('plastic loading preserves history, resolves heating and converges in work balance',()=>{
  const run = (profile:string)=>inspectPlastic({material,segments:[shear(1),shear(-1)],profile}).plastic as {
    series:{equivalentPlasticStrain:number;temperatureK:number}[]
    energyJm3:{residual:number;work:number}
  }
  const offline = run('offline'), realtime = run('realtime')
  const [first,last] = offline.series
  expect(first.equivalentPlasticStrain).toBeGreaterThan(0)
  expect(last.equivalentPlasticStrain).toBeGreaterThan(first.equivalentPlasticStrain)
  expect(last.temperatureK).toBeGreaterThan(first.temperatureK)
  expect(Math.abs(offline.energyJm3.residual)).toBeLessThan(Math.abs(realtime.energyJm3.residual))
  expect(Math.abs(offline.energyJm3.residual/ offline.energyJm3.work)).toBeLessThan(.001)
})

test('invalid materials, dimensions and excessive strain fail before changing a scene',async()=>{
  const a=createOrbcraftAgent()
  for (const input of [{material:{...material,density:0}}, {segments:[shear(1e9)]},
    {segments:[{gradient:[1],durationS:1}]}, {material:{...material,heatCapacity:null}}])
    expect(await a.call('inspect',{plastic:{material,segments:[shear(1)],...input}}))
      .toMatchObject({ok:false,code:'invalid_input',rev:0})
})

test('voxel experiment is isolated from replay, mutations and expired source events',async()=>{
  const a=createOrbcraftAgent()
  const bodies=[-5,5].map(x=>({name:String(x),radius:1,massKg:1e4,x,vx:-x,color:'#ccccff'}))
  const collision={bodies,durationS:2,span:8,samples:3,snapshots:true}
  const voxel={from:'collision-1',event:0,splitSpeedMps:2}
  expect(await a.call('inspect',{collision,compact:true})).toMatchObject({ok:true})
  const first=await a.call('inspect',{voxel})
  if (!first.ok) throw Error(first.message)
  const result=first.voxel as {fragments:unknown[];ref:string}
  const count=result.fragments.length
  expect(count).toBeGreaterThan(2)
  result.fragments.length=0
  expect(await a.call('inspect',{voxel})).toMatchObject({voxel:{ref:result.ref}})
  expect(await a.call('eval',{from:result.ref})).toMatchObject({summary:{bodies:count}})
  expect(await a.call('eval',{from:voxel.from,sample:'all'})).toMatchObject({summary:{bodies:2}})
  expect(await a.call('inspect',{collision:{...collision,samples:4}})).toMatchObject({ok:true})
  expect(await a.call('inspect',{voxel})).toMatchObject({ok:false})
  expect(await a.call('eval',{from:result.ref})).toMatchObject({ok:true})
})
