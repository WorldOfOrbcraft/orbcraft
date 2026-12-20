import {AgentFault,fields,record,type AgentData} from './contracts'
import {agentProfile} from './profile'
import {advanceClimate,advanceGiant,climateScenario,giantScenario,stellarScenario,renderClimateGlobe,
  CLIMATE_SCENARIO_KINDS,type ClimateScenarioKind} from '../simulation/climateSystem'

/** Stateless so diagnostic runs cannot replace a scene or invalidate undo. */
export async function inspectClimate(input:unknown):Promise<AgentData>{
  record(input,'climate')
  fields(input,['scenario','profile','durationS','image'],'climate')
  const {scenario='earth',durationS=3600,image=false}=input
  const {mode,climate:c}=agentProfile(input.profile)
  if(typeof durationS!=='number'||!(durationS>0&&durationS<=86400)||typeof image!=='boolean')
    throw new AgentFault('invalid_input','Expected durationS in (0,86400] and a boolean image')
  const giant=scenario==='gas'||scenario==='ice'
  if(!giant&&scenario!=='star'&&!CLIMATE_SCENARIO_KINDS.includes(scenario as ClimateScenarioKind))
    throw new AgentFault('invalid_input','Unknown climate scenario')
  function simulate(){
    if(scenario==='gas'||scenario==='ice'){
      const {world,state}=giantScenario(scenario,c.giantWidth,c.giantHeight,{levels:c.levels})
      return {world,state,result:advanceGiant(world,state,seconds,4096)}
    }
    const {world,state}=scenario==='star'?stellarScenario(c.width,c.height):climateScenario(scenario as ClimateScenarioKind,c.width,c.height)
    return {world,state,result:advanceClimate(world,state,seconds,undefined,4096)}
  }
  const seconds=durationS
  const {world,state,result}=simulate()
  const {steps,budget,energyResidualJm2,volatileResidualKgM2,forcingJm2}=result
  const summary={model:'illustrative',scenario,profile:mode,width:world.width,height:world.height,
    levels:state.columns[0].temperatureK.length,timeS:result.state.timeS,steps,budget,forcingJm2,energyResidualJm2,volatileResidualKgM2}
  if(!image)return {climate:summary}
  const size=c.frame
  const pixels=renderClimateGlobe(world,result.state,{width:size,height:size,mode:'temperature',legend:true})
  const {png}=await import('../production/png')
  return {climate:summary,image:{mimeType:'image/png',data:Buffer.from(png(size,size,pixels)).toString('base64')}}
}
