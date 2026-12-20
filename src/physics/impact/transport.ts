import {inspectHydro, stepHydro, type HydroState} from './hydro'
import {stepPhaseGraph, stateFromEnthalpy, type PhaseMaterial, type RadiativeBoundary} from './phase'
import {sphPairs3,sphSlope3} from './sph3'

export interface HydroThermalLaw {
  material:PhaseMaterial
  conductivityWmK:number
  /** Subtract from u+p/rho to put the enthalpy zero at solid melting. */
  referenceJkg:number
}

/** Lie split. First do mechanical work. Freeze p and specific volume for
 * conduction/radiation only, so Δh = Δu on this substep. The next mechanical
 * step reads the updated u. No mechanical phase equilibrium is assumed. */
export function stepThermalHydro(input:HydroState,maxStepS:number,laws:readonly HydroThermalLaw[],
  boundaries:readonly (RadiativeBoundary|undefined)[]=[]){
  const state=stepHydro(input,maxStepS)
  const {particles:p,hM:h}=state
  const {fields}=inspectHydro(state)
  const nodes=p.map((q,i)=>{
    const law=laws[q.material],f=fields[i]
    if(!law||!Number.isFinite(law.conductivityWmK)||law.conductivityWmK<0||!Number.isFinite(law.referenceJkg))
      throw RangeError('Missing or invalid thermal law')
    return {massKg:q.massKg,material:law.material,boundary:boundaries[i],pressurePa:f.pressurePa,
      enthalpyJPerKg:q.energyJkg+f.pressurePa/f.densityKgM3-law.referenceJkg}
  })
  // Symmetric Brookshaw diffusion. Harmonic interface conductivity prevents
  // flux through a perfectly insulating material.
  const volume=p.map((q,i)=>q.massKg/fields[i].densityKgM3)
  const links=[]
  for(const [a,b] of sphPairs3(p.map(q=>q.positionM),h)){
    const ka=laws[p[a].material].conductivityWmK,kb=laws[p[b].material].conductivityWmK
    if(!ka||!kb) continue
    const x=p[a].positionM,y=p[b].positionM
    const r=Math.hypot(x[0]-y[0],x[1]-y[1],x[2]-y[2])
    const conductanceWpK=-4*ka*kb/(ka+kb)*volume[a]*volume[b]*sphSlope3(r,h)/r
    if(conductanceWpK>0) links.push({a,b,conductanceWpK})
  }
  const result=stepPhaseGraph({nodes,links},state.timeS-input.timeS)
  if(result.truncated) throw RangeError('Thermal substep budget exceeded')
  const phases=result.nodes.map((node,i)=>{
    p[i].energyJkg+=node.enthalpyJPerKg-nodes[i].enthalpyJPerKg
    return stateFromEnthalpy(node.material,node.enthalpyJPerKg,node.pressurePa)
  })
  inspectHydro(state)
  return {state,phases,ledger:result.ledger,substeps:result.substeps}
}
