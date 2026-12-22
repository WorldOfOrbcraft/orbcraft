import {GRAVITATIONAL_CONSTANT} from '../core/physicalConstants'
import {seedContactHydro} from '../physics/impact/contactHydro'
import {inspectHydro,integrateHydro,type HydroState} from '../physics/impact/hydro'
import {AgentFault,fields,type AgentData} from './contracts'
import {agentProfile} from './profile'

function measure(state:HydroState) {
  const {massKg,kineticJ,thermalJ,potentialJ,totalJ,momentum,angularMomentum,fields} = inspectHydro(state)
  const totals = {massKg,kineticJ,thermalJ,potentialJ,totalJ,momentumKgMps:momentum,angularMomentumKgM2ps:angularMomentum}
  if (!Object.values(totals).flat().every(Number.isFinite)) throw RangeError('Nonfinite hydro totals')
  return {totals,fields}
}

export interface HydroCursor {
  state:HydroState
  totals:ReturnType<typeof measure>['totals']
  profile:'offline'|'realtime'
  resolution:number
  contactTimeS:number
}

const controls = ['durationS','maxStepS','particles']
export function advanceFlow(input:AgentData,previous?:HydroCursor,contact?:AgentData) {
  fields(input,previous ? controls : [...controls,'profile','resolution','energyJkg','hM','gamma','viscosity','selfGravity'],'hydro')
  const {durationS,maxStepS=durationS,particles=false,selfGravity=false} = input
  const profile = previous?.profile ?? agentProfile(input.profile).mode
  const {resolution=previous?.resolution ?? (profile==='offline'?5:3),energyJkg,gamma=1.4,viscosity=1,hM} = input
  if (typeof durationS!=='number' || !(durationS>0) || typeof maxStepS!=='number' || !(maxStepS>0) ||
    typeof particles!=='boolean' || typeof selfGravity!=='boolean' || typeof resolution!=='number' ||
    (!previous && (typeof energyJkg!=='number' || !(energyJkg>0))))
    throw new AgentFault('invalid_input','Expected positive durationS, maxStepS and initial energyJkg, numeric resolution and boolean flags')
  try {
    const start = previous?.state ?? seedContactHydro(contact!.incoming as Parameters<typeof seedContactHydro>[0],{
      resolution,energyJkg:energyJkg as number,gamma:gamma as number,viscosity:viscosity as number,
      hM:hM as number|undefined,gravity:selfGravity?GRAVITATIONAL_CONSTANT:0})
    const until = start.timeS+durationS
    const count = start.particles.length
    const budget = Math.min(512,Math.floor(24e6/(count*count)))
    if (!(until>start.timeS) || durationS/maxStepS>budget) throw RangeError('Hydro interval exceeds time precision or step budget')
    const initial = previous?.totals ?? measure(start).totals
    // Request only the terminal state. Stop on the first yield even if the adaptive
    // CFL limit required more steps than allowed, leaving the old cursor untouched.
    const every = start.steps+budget
    const frame = integrateHydro(start,until,maxStepS,every).next()
    if (frame.done || frame.value.timeS<until) throw RangeError('Hydro step budget exceeded. Shorten durationS')
    const state = frame.value
    const {totals,fields:values} = measure(state)
    const contactTimeS = previous?.contactTimeS ?? contact!.timeS as number
    const cursor:HydroCursor = {state,totals,profile,resolution,contactTimeS}
    const summary = {
      model:'3D fixed-h ideal gas SPH, unrelaxed spheres, no material strength or spin',
      profile,resolution,contactTimeS,startS:start.timeS,timeS:state.timeS,steps:state.steps-start.steps,
      stepBudget:budget,maxStepS,particleCount:count,hM:state.hM,eos:state.materials[0],viscosity:state.viscosity,
      selfGravity:state.gravity!==0,initial,final:totals,energyDeltaJ:totals.totalJ-initial.totalJ,
      momentumDeltaKgMps:totals.momentumKgMps.map((v,i)=>v-initial.momentumKgMps[i]),
      massDeltaKg:totals.massKg-initial.massKg,
      angularMomentumDeltaKgM2ps:totals.angularMomentumKgM2ps.map((v,i)=>v-initial.angularMomentumKgM2ps[i]),
      peakPressurePa:Math.max(...values.map(v=>v.pressurePa)),
      ...(particles && {particles:state.particles.map((p,i)=>({...p,...values[i]}))}),
    }
    return {cursor,summary}
  } catch (error) {
    if (error instanceof RangeError) throw new AgentFault('invalid_input',error.message)
    throw error
  }
}
