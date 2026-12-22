import {isDeepStrictEqual} from 'node:util'
import {AgentFault, fields, record, type AgentData} from './contracts'
import type {ScienceModel} from './spec'

type TrackModel = 'gravity' | 'collision'
async function solve(model: Exclude<ScienceModel,TrackModel | 'climate' | 'voxel' | 'hydro' | 'tetra'>, input: unknown): Promise<AgentData> {
  switch (model) {
    case 'shock': return (await import('./shock')).inspectShock(input)
    case 'plastic': return (await import('./plastic')).inspectPlastic(input)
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

function expired(): never {
  throw new AgentFault('invalid_input', 'Unknown or expired simulation reference in this session')
}

type Track = {input:unknown; ref:string; scene?:AgentData; summary:AgentData; snapshots?:unknown[]}
type GravityCursor = Awaited<ReturnType<typeof import('./gravity').evolveGravity>>['cursor']
type ClimateCursor = import('./climate').ClimateCursor

// One result per model. Only successful solves replace a reference. Retrying
// the last continuation replays its response without advancing twice.
export class ScienceSession {
  private climate?: {input:unknown; result:AgentData}
  private checkpoint?: {ref:string; cursor:ClimateCursor}
  private gravity?: {cursor:GravityCursor; timeS:number}
  private tracks: Partial<Record<TrackModel, Track>> = {}
  private sequence = {gravity:0, collision:0, climate:0, voxel:0, hydro:0, tetra:0}
  private solid?: {ref:string;cursor:import('./tetra').TetraCursor}
  private experiments: Partial<Record<'shock'|'plastic'|'voxel'|'tetra',{input:unknown;result:AgentData}>> = {}
  private fluid?: {input:unknown;result:AgentData;ref:string;cursor:import('./hydro').HydroCursor}

  private contact(from:unknown,event:unknown) {
    const {track} = this.sample(from,0)
    const events = track.summary.events as AgentData[]
    if (typeof event !== 'number' || !Number.isInteger(event) || event < 0 || event >= events.length)
      throw new AgentFault('invalid_input','Select an existing zero-based collision event')
    return {track,impact:events[event]}
  }

  private async flow(input:unknown) {
    record(input,'hydro')
    const {from,event,...request} = input
    const contact = event === undefined ? undefined : this.contact(from,event).impact
    if (this.fluid && isDeepStrictEqual(input,this.fluid.input)) return structuredClone(this.fluid.result)
    if (!contact && (!this.fluid || from !== this.fluid.ref)) expired()
    const {advanceFlow} = await import('./hydro')
    const {cursor,summary} = advanceFlow(request,contact ? undefined : this.fluid?.cursor,contact)
    const ref = 'hydro-'+ ++this.sequence.hydro
    const result = {hydro:{...summary,ref,from,...(contact && {event})}}
    this.fluid = {input,result,ref,cursor}
    return structuredClone(result)
  }

  private sample(ref:unknown, index:unknown) {
    const track = this.tracks.collision
    if (!track || track.ref !== ref || !track.snapshots) return expired()
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= track.snapshots.length)
      throw new AgentFault('invalid_input','Expected a zero-based collision sample within the recorded range')
    return {track, snapshot:track.snapshots[index]}
  }

  async scene(ref:string, index?:unknown): Promise<AgentData> {
    const voxel = this.experiments.voxel?.result.voxel
    if (index === undefined && voxel) {
      record(voxel,'voxel')
      if (ref === voxel.ref) {
        const {collisionFrame} = await import('./collisionFrame')
        return collisionFrame({bodies:voxel.fragments},[],voxel.span,voxel.profile)
      }
    }
    if (index !== undefined) {
      const {track,snapshot} = this.sample(ref,index === 'all' ? 0 : index)
      record(track.input,'collision')
      const {collisionFrame,collisionPlayback} = await import('./collisionFrame')
      if (index === 'all') return collisionPlayback(track.snapshots!,track.summary,track.input.span)
      return collisionFrame(snapshot,track.summary.initialBodies,track.input.span,track.summary.profile)
    }
    if (this.tracks.collision?.ref === ref && !this.tracks.collision.scene && this.tracks.collision.snapshots)
      throw new AgentFault('invalid_input','Select a sample for this collision reference')
    for (const track of Object.values(this.tracks))
      if (track?.ref === ref && track.scene) return structuredClone(track.scene)
    return expired()
  }

  private async weather(input:unknown) {
    if (this.climate && isDeepStrictEqual(input, this.climate.input)) return structuredClone(this.climate.result)
    record(input,'climate')
    const {from, retain, ...request} = input
    if (retain !== undefined && (typeof retain !== 'boolean' || from !== undefined))
      throw new AgentFault('invalid_input','Use retain:true on an initial climate request only')
    if (from !== undefined && (!this.checkpoint || from !== this.checkpoint.ref)) expired()
    const {result,cursor} = await (await import('./climate')).evolveClimate(request, from === undefined ? undefined : this.checkpoint?.cursor)
    if (retain || from !== undefined) {
      record(result.climate,'climate result')
      const ref = 'climate-' + ++this.sequence.climate
      result.climate.ref = ref
      this.checkpoint = {ref,cursor}
    }
    this.climate = {input,result}
    return structuredClone(result)
  }

  private async integrate(input:unknown) {
    record(input,'gravity')
    let request = input, startS = 0
    if (input.from !== undefined) {
      fields(input,['from','durationS','samples','span','stepsPerSample','finalBodies'],'gravity continuation')
      if (!this.gravity || input.from !== this.tracks.gravity?.ref) expired()
      const {from:_, ...next} = input
      request = {...this.gravity.cursor, ...next}
      startS = this.gravity.timeS
    }
    const {result,cursor} = await (await import('./gravity')).evolveGravity(request)
    const timeS = startS + result.gravity.durationS
    if (!(timeS > startS)) throw new AgentFault('invalid_input','Duration too short at this simulation time')
    this.gravity = {cursor,timeS}
    return {...result.gravity,startS,timeS}
  }

  async inspect(model:ScienceModel, input:unknown, compact:unknown): Promise<AgentData> {
    if (model === 'climate') return this.weather(input)
    if (model === 'hydro') return this.flow(input)
    if (model === 'voxel' || model === 'shock' || model === 'plastic' || model === 'tetra') {
      const cached = this.experiments[model]
      let result:AgentData
      if (model === 'tetra') {
        record(input,'tetra')
        const {from,event,...settings} = input
        const resume = from!==undefined && event===undefined
        const contact = event!==undefined ? this.contact(from,event).impact : undefined
        if (cached && isDeepStrictEqual(cached.input,input)) return structuredClone(cached.result)
        if (resume && (!this.solid || this.solid.ref!==from)) return expired()
        if (contact) fields(settings,['profile','durationS','releaseFaces','restitution','geometry','fragments','friction','scope','sweep','maxStepS'],'contact tetra')
        const {evolveTetra}=await import('./tetra')
        const run=evolveTetra(contact ? {...settings,loading:'compression',speedMs:contact.normalSpeedMps} : settings,
          resume ? this.solid?.cursor : undefined)
        result=run.result
        record(result.tetra,'tetra result')
        if (run.cursor) {
          const ref='tetra-'+ ++this.sequence.tetra
          this.solid={ref,cursor:run.cursor}
          result.tetra.ref=ref
          if (resume) result.tetra.from=from
        }
        if (contact) {
          result.tetra.source = {from,event,timeS:contact.timeS,transfer:'normal approach speed only'}
        }
      } else if (model === 'voxel') {
        record(input,'voxel')
        const {from,event,...settings} = input
        const {track,impact} = this.contact(from,event)
        if (cached && isDeepStrictEqual(cached.input,input)) return structuredClone(cached.result)
        const {inspectVoxel} = await import('./voxel')
        result = await inspectVoxel(settings,impact.incoming)
        record(result.voxel,'voxel result')
        record(track.input,'collision')
        Object.assign(result.voxel,{from,event,timeS:impact.timeS,span:track.input.span,
          ref:'voxel-'+ ++this.sequence.voxel})
      } else {
        if (cached && isDeepStrictEqual(cached.input,input)) return structuredClone(cached.result)
        result = await solve(model,input)
      }
      this.experiments[model] = {input,result}
      return structuredClone(result)
    }
    if (model !== 'gravity' && model !== 'collision') return solve(model, input)
    if (compact !== undefined && typeof compact !== 'boolean')
      throw new AgentFault('invalid_input', 'Expected a boolean compact flag')
    if (model === 'collision') {
      record(input,'collision')
      if (input.from !== undefined) {
        fields(input,['from','sample'],'collision sample')
        const {snapshot} = this.sample(input.from,input.sample)
        return {collision:{ref:input.from,sample:input.sample,snapshot:structuredClone(snapshot)}}
      }
    }
    let track = this.tracks[model]
    if (!track || !isDeepStrictEqual(input, track.input)) {
      const response = model === 'gravity' ? await this.integrate(input)
        : (await (await import('./collision')).inspectCollision(input)).collision
      record(response, model + ' result')
      const {scene, snapshots, ...summary} = response
      if (snapshots !== undefined && !Array.isArray(snapshots))
        throw new AgentFault('invalid_input','Expected collision snapshots')
      if (scene !== undefined) record(scene, model + ' scene')
      const ref = model + '-' + ++this.sequence[model]
      this.tracks[model] = track = {input, ref, scene, summary, snapshots}
    }
    const {ref, summary, scene, snapshots} = track
    return {[model]:structuredClone({...summary, ...((scene || snapshots) && {ref}),
      ...(snapshots && {snapshotCount:snapshots.length, ...(!compact && {snapshots})}),
      ...(!compact && scene && {scene})})}
  }
}
