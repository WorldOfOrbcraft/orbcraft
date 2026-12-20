// Run against a built package. One complete JSON frame per line, so runs
// interrupted between output records can resume from a saved earlier frame.
import {readFileSync,openSync,writeSync,closeSync} from 'node:fs'
import {seedImpact,inspectImpact,integrateImpact} from '@dajiaohuang/orbcraft/physics/offline-impact'

const [recipePath,outPath,resumePath]=process.argv.slice(2)
if(!recipePath||!outPath)throw Error('Expected recipe.json new-output.jsonl [checkpoint.json]')
const recipe=JSON.parse(readFileSync(recipePath,'utf8'))
const state=resumePath?JSON.parse(readFileSync(resumePath,'utf8')).state:
  seedImpact(recipe.bodies,recipe.gravity,recipe.damping)
const before=inspectImpact(state)
const run=integrateImpact(state,recipe.untilS,recipe.maxStepS,recipe.every)
const fd=openSync(outPath,'wx')
let last=before
try{
  const emit=frame=>{
    last=inspectImpact(frame)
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
const scale=before.kineticJ+Math.abs(before.gravityJ)+before.elasticJ+before.dissipatedJ
console.log(JSON.stringify({particles:state.grains.length,broken:last.broken,
  fragments:last.fragmentMassesKg.length,energyDriftJ:last.totalJ-before.totalJ,
  relativeEnergyDrift:scale?(last.totalJ-before.totalJ)/scale:null}))
