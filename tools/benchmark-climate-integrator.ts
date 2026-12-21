import {strict as assert} from 'node:assert'
import {cpus,tmpdir} from 'node:os'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {advanceClimate,stepClimate,type ClimateDriver} from '../src/simulation/planetClimate'
import {climateScenario} from '../src/simulation/climateScenarios'
import {median} from '../src/perf/stats'

const baselineCommit='30d78bdd'
const scratch=mkdtempSync(join(tmpdir(),'orbcraft-climate-'))

function run(...args:string[]){
  const result=Bun.spawnSync(['rtk','proxy',...args],{cwd:join(import.meta.dir,'..'),stderr:'pipe'})
  if(result.exitCode!==0)throw Error(`${args[0]} failed: ${result.stderr.toString()}`)
}

try{
  const archive=join(scratch,'baseline.tar')
  run('git','archive','--format=tar',`--output=${archive}`,baselineCommit,'src')
  run('tar','-xf',archive,'-C',scratch)
  const {advanceClimate:baseline}=await import(pathToFileURL(join(scratch,'src/simulation/planetClimate.ts')).href) as
    {advanceClimate:typeof advanceClimate}
  console.log(JSON.stringify({baselineCommit,runtime:Bun.version,platform:process.platform,cpu:cpus()[0]?.model}))
  // Warm both implementations' standalone stepping path before comparing
  // driver calls. The baseline also uses that path for driver-free advances.
  for(const driven of [true,false])for(const kind of ['earth','titan'] as const){
    const width=72,height=36
    const makeInput=()=>climateScenario(kind,width,height,{seed:1,dailyMean:kind==='earth'})
    const initial=makeInput()
    const firstStep=stepClimate(initial.world,initial.state,initial.world.planet.maxStepS).dt
    const durationS=127.5*firstStep
    function measure(advance:typeof advanceClimate,duration=durationS){
      const {world,state}=makeInput()
      const driver:ClimateDriver|undefined=driven?(i,_lat,_lon,time)=>{
        if(i===0)world.planet.hazeDepth=.08+.01*Math.cos(time/world.planet.maxStepS)
        return {sunlight:i%7===0?.75:1,externalWm2:2}
      }:undefined
      const start=performance.now()
      const result=advance(world,state,duration,driver)
      return {result,elapsed:performance.now()-start}
    }
    for(const prefix of [1,2,3,7,31])assert.deepStrictEqual(
      measure(advanceClimate,prefix*firstStep).result,measure(baseline,prefix*firstStep).result,
    )
    for(let i=0;i<2;i++){
      assert.deepStrictEqual(measure(advanceClimate).result,measure(baseline).result)
    }
    const oldMs:number[]=[],newMs:number[]=[]
    for(let i=0;i<7;i++){
      const a=i%2?measure(advanceClimate):measure(baseline)
      const b=i%2?measure(baseline):measure(advanceClimate)
      assert.deepStrictEqual(a.result,b.result)
      oldMs.push((i%2?b:a).elapsed)
      newMs.push((i%2?a:b).elapsed)
    }
    const baselineMs=median(oldMs)!,currentMs=median(newMs)!
    const {result}=measure(advanceClimate)
    console.log(JSON.stringify({
      kind,driven,width,height,steps:result.steps,durationS,baselineMs,currentMs,speedup:baselineMs/currentMs,
      energyResidualJm2:result.energyResidualJm2,volatileResidualKgM2:result.volatileResidualKgM2,
    }))
  }
}finally{
  rmSync(scratch,{recursive:true,force:true})
}
