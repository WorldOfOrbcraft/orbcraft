import {AgentFault} from './contracts'
import {executionProfile} from '../core/executionProfile'
export function agentProfile(value:unknown) {
  if(value!==undefined && value!=='offline' && value!=='realtime')
    throw new AgentFault('invalid_input','profile must be offline or realtime')
  return executionProfile(value??'offline')
}

export function trajectorySubsteps(mode:string,value:unknown) {
  const minimum=mode==='offline'?16:4
  if(value===undefined) return minimum
  if(typeof value!=='number'||!Number.isInteger(value)||value<minimum||value>64)
    throw new AgentFault('invalid_input','Expected integer stepsPerSample in '+minimum+'..64')
  return value
}
