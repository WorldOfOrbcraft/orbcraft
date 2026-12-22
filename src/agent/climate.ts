import {AgentFault,fields,record,type AgentData} from './contracts'
import {agentProfile} from './profile'
import {advanceClimate,advanceGiant,climateScenario,giantScenario,stellarScenario,renderClimateGlobe,
  CLIMATE_SCENARIO_KINDS,type ClimateScenarioKind,type ClimateWorld,type ClimateState,
  type GiantWorld,type GiantState} from '../simulation/climateSystem'

export type ClimateCursor =
  | {scenario:'gas'|'ice',profile:'offline'|'realtime',world:GiantWorld,state:GiantState}
  | {scenario:ClimateScenarioKind|'star',profile:'offline'|'realtime',world:ClimateWorld,state:ClimateState}

/** Stateless so diagnostic runs cannot replace a scene or invalidate undo. */
export async function inspectClimate(input:unknown):Promise<AgentData>{
  return (await evolveClimate(input)).result
}

export async function evolveClimate(input:unknown,previous?:ClimateCursor):Promise<{result:AgentData,cursor:ClimateCursor}>{
  record(input,'climate')
  fields(input,previous?['durationS','image','segments']:['scenario','profile','durationS','image','segments'],'climate')
  const {durationS=3600,image=false,segments}=input
  const scenario=previous?.scenario??input.scenario??'earth'
  const {mode,climate:c}=agentProfile(previous?.profile??input.profile)
  if(typeof durationS!=='number'||!(durationS>0&&durationS<=86400)||typeof image!=='boolean')
    throw new AgentFault('invalid_input','Expected durationS in (0,86400] and a boolean image')
  if(segments!==undefined&&(typeof segments!=='number'||!Number.isInteger(segments)||segments<1||segments>24||durationS*segments>86400))
    throw new AgentFault('invalid_input','Expected segments in [1,24] and total duration at most 86400 seconds')
  const count=segments===undefined?1:segments as number,seconds=durationS
  const giant=scenario==='gas'||scenario==='ice'
  if(!giant&&scenario!=='star'&&!CLIMATE_SCENARIO_KINDS.includes(scenario as ClimateScenarioKind))
    throw new AgentFault('invalid_input','Unknown climate scenario')
  function run<S extends {timeS:number},R extends {state:S,steps:number,budget:unknown,forcingJm2:number,energyResidualJm2:number,volatileResidualKgM2:number}>(initial:S,advance:(state:S,remaining:number)=>R){
    let state=initial,steps=0,forcingJm2=0,energyResidualJm2=0,volatileResidualKgM2=0
    const series:{timeS:number,steps:number,budget:unknown,forcingJm2:number,energyResidualJm2:number,volatileResidualKgM2:number}[]=[]
    let result!:R
    for(let i=0;i<count;i++){
      if(steps>=4096)throw new RangeError('Climate substep budget exceeded')
      if (!(state.timeS+seconds>state.timeS)) throw new AgentFault('invalid_input','Time resolution exceeded')
      result=advance(state,4096-steps)
      if (!(result.state.timeS>state.timeS)) throw new AgentFault('invalid_input','Climate clock did not advance')
      state=result.state;steps+=result.steps;forcingJm2+=result.forcingJm2
      energyResidualJm2+=result.energyResidualJm2;volatileResidualKgM2+=result.volatileResidualKgM2
      series.push({timeS:state.timeS,steps:result.steps,budget:result.budget,forcingJm2:result.forcingJm2,
        energyResidualJm2:result.energyResidualJm2,volatileResidualKgM2:result.volatileResidualKgM2})
    }
    return {result:{...result,steps,forcingJm2,energyResidualJm2,volatileResidualKgM2},series}
  }
  function simulate(){
    // Both solvers read the incoming grid and allocate their own output buffers.
    // Keep the world identity and avoid copying every column on each continuation.
    if(scenario==='gas'||scenario==='ice'){
      const {world,state}=previous as {world:GiantWorld,state:GiantState}|undefined ?? giantScenario(scenario,c.giantWidth,c.giantHeight,{levels:c.levels})
      return {world,state,...run(state,(s,remaining)=>advanceGiant(world,s,seconds,remaining))}
    }
    const {world,state}=previous ?? (scenario==='star'?stellarScenario(c.width,c.height):climateScenario(scenario as ClimateScenarioKind,c.width,c.height))
    return {world,state,...run(state,(s,remaining)=>advanceClimate(world,s,seconds,undefined,remaining))}
  }
  const {world,state,result,series}=simulate()
  const cursor={scenario,profile:mode,world,state:result.state} as ClimateCursor
  const {steps,budget,energyResidualJm2,volatileResidualKgM2,forcingJm2}=result
  const summary={model:'illustrative',scenario,profile:mode,width:world.width,height:world.height,
    startS:state.timeS,levels:state.columns[0].temperatureK.length,timeS:result.state.timeS,steps,budget,forcingJm2,energyResidualJm2,volatileResidualKgM2,
    ...(segments===undefined?{}:{series})}
  if(!image)return {result:{climate:summary},cursor}
  const size=c.frame
  const pixels=renderClimateGlobe(world,result.state,{width:size,height:size,mode:'temperature',legend:true})
  const {png}=await import('../production/png')
  return {result:{climate:summary,image:{mimeType:'image/png',data:Buffer.from(png(size,size,pixels)).toString('base64')}},cursor}
}
