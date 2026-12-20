import {AgentFault} from './contracts'
import {executionProfile} from '../core/executionProfile'
export function agentProfile(value:unknown) {
  if(value!==undefined && value!=='offline' && value!=='realtime')
    throw new AgentFault('invalid_input','profile must be offline or realtime')
  return executionProfile(value??'offline')
}
