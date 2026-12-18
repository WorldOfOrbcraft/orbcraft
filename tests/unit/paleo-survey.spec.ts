import {expect,test} from 'bun:test'
import {existsSync} from 'node:fs'
import {chronologicalHistory, compareShorelines, readShoreline, shoreExport, surveyProbe, type WaterHistory, type WaterStage} from '../../src/paleo/shorelines'
import {shoreLegend, surveyCaption, surveyCoverage} from '../../src/paleo/waterSurvey'

const dir='public/packs/paleo/juye/'
const survey=test.skipIf(!existsSync(dir+'index.json'))

async function withSurvey(work:(data:WaterHistory,base:string,signal:AbortSignal)=>Promise<void>) {
  const data=chronologicalHistory(await Bun.file(dir+'index.json').json() as WaterHistory)
  const files=new Set([data.bed!.file,...data.stages.flatMap(s=>[s.file,s.contextFile!])])
  const server=Bun.serve({hostname:'127.0.0.1',port:0,fetch(request) {
    const file=new URL(request.url).pathname.slice(1)
    return files.has(file)?new Response(Bun.file(dir+file)):new Response(null,{status:404})
  }})
  try{await work(data,server.url.href,new AbortController().signal)}
  finally{server.stop(true)}
}

survey('East Juyan Lake preserves all original survey layers, including years with no permanent water',async()=>{
  await withSurvey(async({stages,bed},base,signal)=>{
    expect(stages.map(s=>s.id)).toEqual(['y1990','y1991','y1992','y1998','y2001','y2002','y2005','y2019','y2021'])
    for(const stage of stages){
      const current=await readShoreline(base,stage,signal,bed)
      const reference=await readShoreline(base,stage,signal)
      const exported=shoreExport(current)
      const layers=new Set(exported.features.map(f=>f.properties?.layer))
      expect(layers.has('permanent')).toBe(!stage.empty)
      expect(layers.has('seasonal')).toBe(Boolean(stage.seasonalWaterKm2))
      expect(layers.has('noData')).toBe(Boolean(stage.noDataKm2))
      expect(layers.has('bed')).toBe(true)
      expect(compareShorelines(current,reference).at(-1)?.geometry).toBe(reference.shape)
      expect(shoreExport(reference)).toBe(reference.source)
      const original=await Bun.file(dir+stage.file).json()
      expect(current.source).toEqual(original)
      expect(current.shape.features.length===0).toBe(['y1992','y2001','y2002'].includes(stage.id))
      expect(shoreLegend(stage,undefined,false).map(row=>row[1]).includes('Permanent water')).toBe(!stage.empty)
      expect(surveyProbe(current,[101,42],false)).toBe('Outside survey')
      if(stage.id==='y2019')expect(surveyProbe(current,[101.251,42.301],false)).toBe('Permanent water')
      if(stage.id==='y1992'){
        expect(surveyCaption(stage,true)).toContain('14 个零散水像元')
        expect(layers.has('belowThreshold')).toBe(true)
        for(const cls of ['permanent','seasonal'] as const){
          const trace=stage.belowThresholdWater![cls]!
          expect(trace.pixelCentres.length).toBe(7)
          for(const point of trace.pixelCentres)
            expect(surveyProbe(current,point,false)).toBe('Below threshold · '+cls+' water pixel')
        }
        expect(surveyCoverage(stage,false)).toContain('Aug, Sep')
        expect(surveyCoverage(stage,true)).toContain('81.4%')
        expect(surveyProbe(current,[101.251,42.301],true)).toBe('湖床内 · 无图示水体')
      }
      if(stage.id==='y2002')expect(surveyCaption(stage,false)).toBe('Seasonal water only')
    }
  })
})

survey('empty water masks require an explicit state, verified context and zero mapped area',async()=>{
  await withSurvey(async({stages,bed},base,signal)=>{
    const dry=stages.find(s=>s.id==='y1992')!
    const load=(fields:Partial<WaterStage>)=>readShoreline(base,{...dry,...fields},signal,bed)
    for(const invalid of [{empty:false},{areaKm2:1},{state:'permanent-water' as const}])
      await expect(load(invalid)).rejects.toThrow('No shoreline features')
    await expect(load({contextSha256:undefined})).rejects.toThrow('Incomplete water classification')
    await expect(load({contextSha256:'0'.repeat(64)})).rejects.toThrow(/SHA-256|sha256/i)
    await expect(load({file:stages[0].file,sha256:stages[0].sha256})).rejects.toThrow('Nonempty shoreline')
    await expect(load({contextFile:bed!.file,contextSha256:bed!.sha256})).rejects.toThrow('Unexpected survey layer')
  })
})
