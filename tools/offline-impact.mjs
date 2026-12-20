// Run against a built package. One complete JSON frame per line, so runs
// interrupted between output records can resume from a saved earlier frame.
import {readFileSync,openSync,writeSync,closeSync} from 'node:fs'
import {seedImpact,inspectImpact,integrateImpact} from '@dajiaohuang/orbcraft/physics/offline-impact'
import {inspectHydro,integrateHydro,inspectTetra,integrateTetra,tetraBlock,plasticity,porosity,releaseTetraFaces} from '@dajiaohuang/orbcraft/physics/impact-continuum'

const [recipePath,outPath,resumePath]=process.argv.slice(2)
if(!recipePath||!outPath)throw Error('Expected recipe.json new-output.jsonl [checkpoint.json]')
const recipe=JSON.parse(readFileSync(recipePath,'utf8'))
const hydro=recipe.hydro!==undefined
const solid=recipe.tetra
if(solid&&hydro)throw Error('Choose one solver')
const laws=solid?[{skeleton:plasticity.plasticMaterial(solid.skeleton),
  pores:porosity.assertPorousMaterial(solid.pores)}]:[]
function block(){
  const {count,spacingM,normal,gradient,seed}=solid
  if(gradient.length!==9||!gradient.every(Number.isFinite))throw Error('Expected row-major velocity gradient')
  return tetraBlock(count,spacingM,laws[0],normal,x=>[0,1,2].map(i=>
    x.reduce((v,t,j)=>v+gradient[3*i+j]*(t-count[j]*spacingM[j]/2),0)),seed)
}
const state=resumePath?JSON.parse(readFileSync(resumePath,'utf8')).state:
  solid?block():hydro?recipe.hydro:seedImpact(recipe.bodies,recipe.gravity,recipe.damping)
if(hydro!==Array.isArray(state.particles)||!!solid!==Array.isArray(state.elements))throw Error('Checkpoint and recipe use different solvers')
const inspect=solid?s=>inspectTetra(s,laws):hydro?inspectHydro:inspectImpact
const before=inspect(state)
const run=solid?integrateTetra(state,laws,recipe.untilS,recipe.maxStepS,recipe.every):
  (hydro?integrateHydro:integrateImpact)(state,recipe.untilS,recipe.maxStepS,recipe.every)
if(!Number.isFinite(recipe.untilS)||recipe.untilS<state.timeS||!Number.isFinite(recipe.maxStepS)||
  recipe.maxStepS<=0||(recipe.every!==undefined&&(!Number.isSafeInteger(recipe.every)||recipe.every<1)))
  throw RangeError('Invalid integration interval')
const fd=openSync(outPath,'wx')
let last=before,final=state
try{
  const emit=frame=>{
    final=frame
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
if(solid){
  console.log(JSON.stringify({elements:final.elements.length,failed:final.elements.filter(e=>e.point.pores.failed).length,
    releasableFaces:releaseTetraFaces(final,laws).released,kineticJ:last.kineticJ,elasticJ:last.elasticJ,
    plasticJ:last.plasticJ,compactionJ:last.compactionJ}))
}else{
const scale=hydro?before.kineticJ+Math.abs(before.potentialJ)+before.thermalJ:
  before.kineticJ+Math.abs(before.gravityJ)+before.elasticJ+before.dissipatedJ
const summary=hydro?{particles:state.particles.length,thermalJ:last.thermalJ}:
  {particles:state.grains.length,broken:last.broken,fragments:last.fragmentMassesKg.length}
console.log(JSON.stringify({...summary,energyDriftJ:last.totalJ-before.totalJ,
  relativeEnergyDrift:scale?(last.totalJ-before.totalJ)/scale:null}))
}
