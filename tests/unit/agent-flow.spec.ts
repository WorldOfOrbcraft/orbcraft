import {expect,test} from 'bun:test'
import {createOrbcraftAgent} from '../../src/agent'
import {integrateHydro,stepHydro} from '../../src/physics/impact/hydro'
import {seedContactHydro} from '../../src/physics/impact/contactHydro'

const bodies=[-5,5].map(x=>({name:String(x),radius:1,massKg:1e4,x,y:0,z:0,vx:-x,vy:0,vz:0,color:'#ff0099'}))
const collision={bodies,durationS:2,span:10,samples:3,snapshots:true}
const source={from:'collision-1',event:0}
const hydro={...source,durationS:.01,energyJkg:10,particles:true}

test('contact drives SPH, independent compression, bounded continuation and retry',async()=>{
  const a=createOrbcraftAgent()
  expect(await a.call('inspect',{hydro})).toMatchObject({ok:false})
  const first=await a.call('inspect',{collision,compact:true})
  if (!first.ok) throw Error(first.message)
  const [event]=(first.collision as {events:{normalSpeedMps:number}[]}).events
  expect(await a.call('inspect',{tetra:source})).toMatchObject({ok:true,tetra:{loading:'compression',speedMs:event.normalSpeedMps}})
  expect(await a.call('inspect',{tetra:{...source,speedMs:0}})).toMatchObject({ok:false})
  const solved=await a.call('inspect',{hydro})
  expect(solved).toMatchObject({hydro:{maxStepS:.01,massDeltaKg:0,
    angularMomentumDeltaKgM2ps:[expect.any(Number),expect.any(Number),expect.any(Number)]}})
  if (!solved.ok) throw Error(solved.message)
  const result=solved.hydro as {particles:unknown[];final:{massKg:number};energyDeltaJ:number}
  expect(result.particles).toHaveLength(162)
  expect(result.final.massKg).toBeCloseTo(20000,7)
  expect(Math.abs(result.energyDeltaJ)).toBeLessThan(1e-6)
  result.particles.length=0
  const next={from:'hydro-1',durationS:.01}
  for(const patch of [{gamma:1.1},{maxStepS:1e-20},{particles:0},{durationS:0}])
    expect(await a.call('inspect',{hydro:{...next,...patch}})).toMatchObject({ok:false,rev:0})
  const resumed=await a.call('inspect',{hydro:next})
  expect(resumed).toMatchObject({hydro:{ref:'hydro-2',startS:.01,timeS:.02,initial:result.final}})
  expect(await a.call('inspect',{hydro:next})).toEqual(resumed)
  expect(await a.call('inspect',{hydro:{...next,durationS:.02}})).toMatchObject({ok:false})
  expect(await a.call('eval',{from:source.from,sample:'all'})).toMatchObject({ok:true})
})

test('stream workspace matches independent midpoint steps and never aliases caller vectors',()=>{
  const seed=seedContactHydro(bodies,{resolution:3,energyJkg:10,gamma:1.4,viscosity:1,gravity:0})
  for (const p of seed.particles.slice(1,19)) p.velocityMs=seed.particles[0].velocityMs
  const initial=structuredClone(seed)
  let expected=seed
  for (const frame of integrateHydro(seed,.015,.001)) {
    expected=stepHydro(expected,Math.min(.001,.015-expected.timeS))
    expect(frame).toEqual(expected)
    frame.particles[0].velocityMs[0]=1e9
  }
  expect(seed).toEqual(initial)
})
