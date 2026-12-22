import {inspectTetra,stepTetra,type TetraState} from './tetra'
import type {SolidLaw} from './solidPath'
import {releaseFailedFaces} from './tetraRelease'
import {prepareTetraContact} from './tetraContact'

export interface FractureState {
  state:TetraState
  /** Maps every copy back to its vertex in the original mesh. */
  source:readonly number[]
}

/** Advance a free solid, splitting failed faces before the next force
 * evaluation. Release and normal-impulse budgets are kept separate. */
export function advanceFracture(input:FractureState,laws:readonly SolidLaw[],durationS:number,
  maxStepS:number,maxSteps:number,restitution=0) {
  let {state,source}=input
  const until=state.timeS+durationS
  if (source.length!==state.nodes.length || source.some(i=>!Number.isSafeInteger(i)||i<0))
    throw RangeError('Invalid fracture source mapping')
  if (!(durationS>0 && Number.isFinite(until) && until-state.timeS>8*Number.EPSILON*until && Number.isSafeInteger(maxSteps) &&
      maxSteps>0 && maxStepS>0 && Number.isFinite(maxStepS) && restitution>=0 && restitution<=1))
    throw RangeError('Invalid fracture controls')
  const events:{timeS:number;faces:number;addedNodes:number}[]=[]
  let faces=0,contacts=0,dissipatedJ=0,massChangeKg=0,kineticChangeJ=0
  const momentumChangeKgMs=[0,0,0], angularMomentumChangeKgM2S=[0,0,0]
  function release() {
    const split=releaseFailedFaces(state,laws,source)
    if (!split.released) return
    const before=inspectTetra(state,laws), after=inspectTetra(split.state,laws)
    const mass=(q:typeof before)=>q.massesKg.reduce((a,b)=>a+b,0)
    massChangeKg+=mass(after)-mass(before)
    kineticChangeJ+=after.kineticJ-before.kineticJ
    for (let i=0;i<3;i++) {
      momentumChangeKgMs[i]+=after.momentum[i]-before.momentum[i]
      angularMomentumChangeKgM2S[i]+=after.angularMomentum[i]-before.angularMomentum[i]
    }
    events.push({timeS:state.timeS,faces:split.released,addedNodes:split.state.nodes.length-state.nodes.length})
    faces+=split.released
    state=split.state
    source=split.source
  }
  const failed=()=>state.elements.reduce((n,e)=>n+Number(e.point.pores.failed),0)
  let failures=failed()
  // Damage is irreversible. Topology cannot change while the failed set is constant.
  if (failures) release()
  let contact=new Set(source).size<source.length ? prepareTetraContact(state,laws,source,restitution) : undefined
  // The accumulated clock can miss a segment boundary by several ulps.
  // Do not integrate a spurious final impulse on a rounding-only remainder.
  while (until-state.timeS>(8+state.steps-input.state.steps)*Number.EPSILON*until) {
    if (state.steps-input.state.steps>=maxSteps) throw RangeError('Fracture step budget exceeded')
    const remaining=until-state.timeS
    const step=remaining+(8+state.steps-input.state.steps)*Number.EPSILON*until>=maxStepS ? maxStepS : remaining
    state=stepTetra(state,laws,step)
    const count=failed()
    if (count!==failures) {
      failures=count
      const before=faces
      release()
      if (faces>before) contact=prepareTetraContact(state,laws,source,restitution)
    }
    if (contact) {
      const response=contact(state)
      state=response.state
      contacts+=response.contacts
      dissipatedJ+=response.dissipatedJ
    }
  }
  return {state,source,release:{events,faces,addedNodes:state.nodes.length-input.state.nodes.length,
    massChangeKg,kineticChangeJ,momentumChangeKgMs,angularMomentumChangeKgM2S,
    contact:{model:'Frictionless split-face impulses',restitution,contacts,dissipatedJ}}}
}
