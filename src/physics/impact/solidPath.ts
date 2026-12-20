/** Material-point coupling for a prescribed constant spatial velocity gradient.
 * No particle forces are added here. Stress is tension positive, SI throughout. */
import {initialPlasticState,stepPlasticMaterial,spinAngle,type PlasticMaterial,type PlasticState,type Tensor3} from './plasticity'
import {assertPorousMaterial,cohesiveRetention,createPorousPoint,stepPorousPoint,type PorousMaterial,type PorousPoint} from './porosity'
import type {ImpactVector} from './offline'

export interface SolidLaw {
  skeleton:PlasticMaterial
  pores:PorousMaterial
}
export interface SolidPoint {
  matrix:PlasticState
  pores:PorousPoint
  /** Unit flaw normal in the original material frame. */
  normal:ImpactVector
}

function unit(n:ImpactVector):ImpactVector {
  const length=Math.hypot(...n)
  if(!(length>0&&Number.isFinite(length))||n.length!==3) throw RangeError('Invalid fracture normal')
  return [n[0]/length,n[1]/length,n[2]/length]
}
function apply(t:Tensor3,v:ImpactVector):ImpactVector {
  const row=(i:number)=>t[i]*v[0]+t[i+1]*v[1]+t[i+2]*v[2]
  return [row(0),row(3),row(6)]
}
export function seedSolidPoint(law:SolidLaw,normal:ImpactVector,seed:number,temperatureK?:number):SolidPoint {
  const matrix=initialPlasticState(law.skeleton,{temperature:temperatureK})
  const pores=createPorousPoint(assertPorousMaterial(law.pores),seed,matrix.temperature)
  return {matrix,pores,normal:unit(normal)}
}

/** Compaction raises the temperature seen by the next return map. Cohesive
 * damage weakens cohesion only, retaining compressive friction and hardening.
 * The two dissipation channels are reported separately, not added to stress
 * work: the crush curve does not itself evolve the imposed volume. */
export function advanceSolidPoint(law:SolidLaw,input:SolidPoint,L:Tensor3,dt:number,maxStrain=.001) {
  if(!Number.isFinite(dt)||dt<=0||!(maxStrain>0)||!Number.isFinite(maxStrain)||
    L.length!==9||!Array.from(L).every(Number.isFinite)) throw RangeError('Invalid material path')
  assertPorousMaterial(law.pores)
  const normal=unit(input.normal)
  let matrix=input.matrix,pores=input.pores
  if(matrix.time!==pores.time||matrix.temperature!==pores.temperature) throw RangeError('Inconsistent material histories')
  let rate2=0
  for(let i=0;i<3;i++) for(let j=0;j<3;j++) rate2+=((L[i*3+j]+L[j*3+i])/2)**2
  const steps=Math.max(1,Math.ceil(Math.sqrt(rate2)*dt/maxStrain),Math.ceil(spinAngle(L,dt)/.05))
  if(!Number.isSafeInteger(steps)||steps>100000) throw RangeError('Solid substep budget exceeded')
  const h=dt/steps
  if(!(matrix.time+h>matrix.time)) throw RangeError('Solid step underflow')
  let peakTensionPa=0,energyResidualJm3=0
  for(let k=0;k<steps;k++) {
    const retention=cohesiveRetention(law.pores.cohesive,pores.openingMax)
    const material={...law.skeleton,cohesion:law.skeleton.cohesion*retention}
    const result=stepPlasticMaterial(material,matrix,L,h)
    const axis=apply(result.state.rotation,normal)
    const traction=apply(result.state.stress,axis)
    const tension=Math.max(0,axis.reduce((v,x,i)=>v+x*traction[i],0))
    peakTensionPa=Math.max(peakTensionPa,tension)
    const crush=stepPorousPoint(law.pores,{...pores,temperature:result.state.temperature},
      {pressure:result.diagnostics.pressure,tension,dt:h})
    pores=crush.point
    matrix={...result.state,temperature:pores.temperature}
    energyResidualJm3+=result.diagnostics.energyResidual
  }
  return {state:{matrix,pores,normal},steps,peakTensionPa,energyResidualJm3,
    plasticWorkJm3:matrix.plasticWork-input.matrix.plasticWork,
    compactionWorkJkg:pores.work-input.pores.work,
    retention:cohesiveRetention(law.pores.cohesive,pores.openingMax)}
}
