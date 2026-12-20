// Run against a built package. One complete JSON frame per line, so runs
// interrupted between output records can resume from a saved earlier frame.
import {readFileSync,openSync,writeSync,closeSync} from 'node:fs'
import {seedImpact,inspectImpact,integrateImpact} from '@dajiaohuang/orbcraft/physics/offline-impact'
import {inspectHydro,integrateHydro} from '@dajiaohuang/orbcraft/physics/impact-continuum'

const [recipePath,outPath,resumePath]=process.argv.slice(2)
if(!recipePath||!outPath)throw Error('Expected recipe.json new-output.jsonl [checkpoint.json]')
const recipe=JSON.parse(readFileSync(recipePath,'utf8'))
const hydro=recipe.hydro!==undefined
const state=resumePath?JSON.parse(readFileSync(resumePath,'utf8')).state:
  hydro?recipe.hydro:seedImpact(recipe.bodies,recipe.gravity,recipe.damping)
if(hydro!==Array.isArray(state.particles))throw Error('Checkpoint and recipe use different solvers')
const inspect=hydro?inspectHydro:inspectImpact
const before=inspect(state)
const run=(hydro?integrateHydro:integrateImpact)(state,recipe.untilS,recipe.maxStepS,recipe.every)
if(!Number.isFinite(recipe.untilS)||recipe.untilS<state.timeS||!Number.isFinite(recipe.maxStepS)||
  recipe.maxStepS<=0||(recipe.every!==undefined&&(!Number.isSafeInteger(recipe.every)||recipe.every<1)))
  throw RangeError('Invalid integration interval')
const fd=openSync(outPath,'wx')
let last=before
try{
  const emit=frame=>{
    last=frame===state?before:inspect(frame)
    const line=Buffer.from(JSON.stringify({state:frame,diagnostics:last})+'\n')
    for(let n=0;n<line.length;){
      const wrote=writeSync(fd,line,n,line.length-n)
      if(!wrote)throw Error('Short frame write')
      n+=wrote
    }
  }
  emit(state)
  for(const frame of run)emit(frame)
}finally{closeSync(fd)}
const scale=hydro?before.kineticJ+Math.abs(before.potentialJ)+before.thermalJ:
  before.kineticJ+Math.abs(before.gravityJ)+before.elasticJ+before.dissipatedJ
const summary=hydro?{particles:state.particles.length,thermalJ:last.thermalJ}:
  {particles:state.grains.length,broken:last.broken,fragments:last.fragmentMassesKg.length}
console.log(JSON.stringify({...summary,energyDriftJ:last.totalJ-before.totalJ,
  relativeEnergyDrift:scale?(last.totalJ-before.totalJ)/scale:null}))
