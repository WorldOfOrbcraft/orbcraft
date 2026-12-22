import {isDeepStrictEqual} from 'node:util'
import {AgentFault, fields, record, type AgentData} from './contracts'
import type {ScienceModel} from './spec'

async function solve(model: ScienceModel, input: unknown): Promise<AgentData> {
  switch (model) {
    case 'gravity': return (await import('./gravity')).inspectGravity(input)
    case 'climate': return (await import('./climate')).inspectClimate(input)
    case 'binary':
    case 'star':
    case 'relativity': return (await import('./relativity')).inspectRelativity({[model]: input})
    case 'orbit': {
      record(input, model)
      fields(input, ['phase','eccentricity','profile'], model)
      const {phase, eccentricity:e, profile='offline'} = input
      if (typeof phase !== 'number' || typeof e !== 'number' || !(e >= 0 && e < 1) ||
          (profile !== 'offline' && profile !== 'realtime'))
        throw new AgentFault('invalid_input', 'Expected phase in radians, eccentricity in [0,1) and offline or realtime')
      const solver = await import('../simulation/kepler')
      const orbit = profile === 'offline' ? solver.solveEccentricAnomalyPrecise(phase,e) : {E:solver.eccentricAnomaly(phase,e)}
      return {orbit:{profile,...orbit}}
    }
  }
}

// Inputs are private JSON snapshots made before the session queue. Only retain
// one successful run for each expensive model, never a mutable solver state.
export class ScienceSession {
  private climate?: {input:unknown; result:AgentData}
  private gravity?: {input:unknown; ref:string; scene:AgentData; summary:AgentData}
  private sequence = 0

  scene(ref:string): AgentData {
    if (!this.gravity || this.gravity.ref !== ref)
      throw new AgentFault('invalid_input', 'Unknown or expired gravity.ref in this session')
    return structuredClone(this.gravity.scene)
  }

  async inspect(model:ScienceModel, input:unknown, compact:unknown): Promise<AgentData> {
    if (model === 'climate') {
      if (!this.climate || !isDeepStrictEqual(input, this.climate.input))
        this.climate = {input, result:await solve(model, input)}
      return structuredClone(this.climate.result)
    }
    if (model !== 'gravity') return solve(model, input)
    if (compact !== undefined && typeof compact !== 'boolean')
      throw new AgentFault('invalid_input', 'Expected a boolean compact flag')
    if (!this.gravity || !isDeepStrictEqual(input, this.gravity.input)) {
      const result = await solve(model, input)
      record(result.gravity, 'gravity result')
      const {scene, ...summary} = result.gravity
      record(scene, 'gravity scene')
      this.gravity = {input, ref:'gravity-' + ++this.sequence, scene, summary}
    }
    const {ref, summary, scene} = this.gravity
    return {gravity:structuredClone({...summary, ref, ...(!compact && {scene})})}
  }
}
