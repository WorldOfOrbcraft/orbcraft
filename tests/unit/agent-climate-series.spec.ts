import {expect,test} from 'bun:test'
import {inspectClimate} from '../../src/agent/climate'
import {agentProfile} from '../../src/agent/profile'
import {advanceClimate,advanceGiant,climateScenario,giantScenario} from '../../src/simulation/climateSystem'

test('segments evolve the same state and report additive conservation diagnostics',async()=>{
  const c=agentProfile('realtime').climate
  for(const scenario of ['earth','gas'] as const){
    const actual=await inspectClimate({scenario,profile:'realtime',durationS:120,segments:3})
    const summary=actual.climate as any
    const series=summary.series
    expect(series.map((x:any)=>x.timeS)).toEqual([120,240,360])
    if(scenario==='earth'){
      const {world,state}=climateScenario('earth',c.width,c.height)
      const a=advanceClimate(world,state,120),b=advanceClimate(world,a.state,120),d=advanceClimate(world,b.state,120)
      expect(series.map((x:any)=>x.budget)).toEqual([a.budget,b.budget,d.budget])
    }else{
      const {world,state}=giantScenario('gas',c.giantWidth,c.giantHeight,{levels:c.levels})
      const a=advanceGiant(world,state,120),b=advanceGiant(world,a.state,120),d=advanceGiant(world,b.state,120)
      expect(series.map((x:any)=>x.budget)).toEqual([a.budget,b.budget,d.budget])
    }
    for(const key of ['steps','forcingJm2','energyResidualJm2','volatileResidualKgM2'])
      expect(summary[key]).toBe(series.reduce((sum:number,x:any)=>sum+x[key],0))
    expect(summary.budget).toEqual(series[2].budget)
  }
})

test('single responses remain compatible and segment limits are validated',async()=>{
  const input={scenario:'earth',profile:'realtime',durationS:30}
  const single=(await inspectClimate(input)).climate as any
  const segmented=(await inspectClimate({...input,segments:1})).climate as any
  const {series,...rest}=segmented
  expect(rest).toEqual(single)
  expect(series).toHaveLength(1)
  for(const segments of [0,25,1.5,NaN,'2',null])
    await expect(inspectClimate({...input,segments})).rejects.toMatchObject({code:'invalid_input'})
  await expect(inspectClimate({...input,durationS:43201,segments:2})).rejects.toMatchObject({code:'invalid_input'})
  const image=await inspectClimate({...input,segments:2,image:true})
  expect(image.image).toMatchObject({mimeType:'image/png'})
  expect((image.climate as any).series.every((x:any)=>!('image' in x))).toBe(true)
})
