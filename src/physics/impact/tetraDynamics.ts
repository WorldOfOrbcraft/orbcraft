import {firstTetraImpact} from './tetraSweep'
import {inspectTetra,stepTetra,type TetraState} from './tetra'
import type {SolidLaw} from './solidPath'
import {releaseFailedFaces} from './tetraRelease'
import {prepareTetraContact} from './tetraContact'

export interface FractureState {
  state:TetraState
  /** Maps every copy back to its vertex in the original mesh. */
  source:readonly number[]
}

export interface FractureOptions {
  friction?:number
  scope?:'paired'|'all'
  /** Split steps at predicted translating-element impacts in all-face mode. */
  sweep?:boolean
}

/** Advance a free solid, splitting failed faces before the next force
 * evaluation. Release and normal-impulse budgets are kept separate. */
export function advanceFracture(input:FractureState,laws:readonly SolidLaw[],durationS:number,
  maxStepS:number,maxSteps:number,restitution=0,options:FractureOptions={}) {
  const {friction=0,scope='paired',sweep=false}=options
  if (!(Number.isFinite(friction) && friction>=0 && friction<=1) ||
      (scope!=='paired' && scope!=='all') || typeof sweep!=='boolean' || (sweep && scope!=='all'))
    throw RangeError('Invalid fracture contact options')
  let sweepCuts=0, firstContactS:number|null=null, lastContactS:number|null=null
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
  let contact=scope==='all' || new Set(source).size<source.length ? prepareTetraContact(state,laws,source,restitution,friction,scope) : undefined
  // The accumulated clock can miss a segment boundary by several ulps.
  // Do not integrate a spurious final impulse on a rounding-only remainder.
  let cutEnd=0
  while (until-state.timeS>(8+state.steps-input.state.steps)*Number.EPSILON*until) {
    if (state.steps-input.state.steps>=maxSteps) throw RangeError('Fracture step budget exceeded')
    const completingCut=cutEnd-state.timeS>(8+state.steps-input.state.steps)*Number.EPSILON*until
    const remaining=(completingCut ? cutEnd : until)-state.timeS
    const step=remaining+(8+state.steps-input.state.steps)*Number.EPSILON*until>=maxStepS ? maxStepS : remaining
    const hit=sweep && !completingCut ? firstTetraImpact(state,step) : null
    // Frozen-shape predictions can repeatedly approach zero on deforming faces.
    // Ignore sub-resolution cuts and retain the explicit iteration budget.
    const cut=hit!==null && hit>Math.max(32*Number.EPSILON*until,step*1e-6) && hit<step
    const start=state.timeS
    state=stepTetra(state,laws,cut ? hit : step)
    if (cut && state.timeS>=start+hit) {
      // Finish this interval before predicting again. A frozen-shape model
      // can predict the same near-zero gap indefinitely under deformation.
      cutEnd=Math.min(until,start+step)
      sweepCuts++
    }
    const count=failed()
    if (count!==failures) {
      failures=count
      const before=faces
      release()
      if (faces>before) contact=prepareTetraContact(state,laws,source,restitution,friction,scope)
    }
    if (contact) {
      const response=contact(state)
      state=response.state
      if (response.contacts) {
        firstContactS ??= state.timeS
        lastContactS=state.timeS
      }
      contacts+=response.contacts
      dissipatedJ+=response.dissipatedJ
    }
  }
  return {state,source,release:{events,faces,addedNodes:state.nodes.length-input.state.nodes.length,
    massChangeKg,kineticChangeJ,momentumChangeKgMs,angularMomentumChangeKgM2S,
    contact:{model:scope==='paired' && !friction ? 'Frictionless split-face impulses' : 'Face impulses with Coulomb cap',
      restitution,friction,scope,sweep,sweepCuts,firstContactS,lastContactS,contacts,dissipatedJ}}}
}
