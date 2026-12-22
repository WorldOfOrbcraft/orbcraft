import {expect,test} from 'bun:test'
import {evolveClimate,inspectClimate} from '../../src/agent/climate'

test('resumed rocky and giant states match a segmented solve',async()=>{
  for(const scenario of ['earth','gas'] as const){
    const first=await evolveClimate({scenario,profile:'realtime',durationS:120})
    const snapshot=structuredClone(first.cursor)
    const second=await evolveClimate({durationS:120,segments:2},first.cursor)
    const all=await evolveClimate({scenario,profile:'realtime',durationS:120,segments:3})
    expect(first.cursor).toEqual(snapshot)
    expect(second.cursor.world).toBe(first.cursor.world)
    expect(second.cursor.state).not.toBe(first.cursor.state)
    expect(second.cursor).toEqual(all.cursor)
    const a=second.result.climate as any,b=all.result.climate as any
    expect(a.series).toEqual(b.series.slice(1))
    expect(a.budget).toEqual(b.budget)
    expect(a.timeS).toBe(360)
    expect(await inspectClimate({scenario,profile:'realtime',durationS:120})).toEqual(first.result)
  }
})

test('rejected continuation leaves the prior cursor usable',async()=>{
  const {cursor}=await evolveClimate({scenario:'gas',profile:'realtime',durationS:30})
  const snapshot=structuredClone(cursor)
  for(const input of [{scenario:'earth'},{profile:'offline'},{durationS:43201,segments:2},{segments:0}]){
    await expect(evolveClimate(input,cursor)).rejects.toMatchObject({code:'invalid_input'})
    expect(cursor).toEqual(snapshot)
  }
  const exhausted=structuredClone(cursor)
  exhausted.state.timeS=Number.MAX_VALUE
  const exhaustedSnapshot=structuredClone(exhausted)
  await expect(evolveClimate({durationS:30},exhausted)).rejects.toThrow('Time resolution exceeded')
  expect(exhausted).toEqual(exhaustedSnapshot)
  const resumed=await evolveClimate({durationS:30,image:true},cursor)
  expect(resumed.result.image).toMatchObject({mimeType:'image/png'})
  expect(cursor).toEqual(snapshot)
})
