export * from './planetClimate'
export * from './climateTransport'
export * from './climateScenarios'
export * from './climateChemistry'
export * from './climateGlobe'
export * from './stellarClimate'
export * from './giantClimate'
import {stellarTemperatureMap,stellarSpec,stellarIrradiance,type StellarSpecInput} from './stellarClimate'

/** Irradiance at the orbit's semimajor axis. The receiver accounts for
 * eccentricity separately. The stellar map is built once and reused. */
export function rotatingStar(input:StellarSpecInput,semimajorM:number,width=128,height=64){
  const spec=stellarSpec(input)
  if(!(semimajorM>spec.radiusM&&Number.isFinite(semimajorM)))throw RangeError('Invalid stellar distance')
  const map=stellarTemperatureMap(spec,width,height)
  return (timeS:number)=>stellarIrradiance(map,width,height,spec,timeS/Math.abs(spec.rotationPeriodS),{distanceM:semimajorM})
}

export function stepIrradiatedClimate(world:ClimateWorld,state:ClimateState,maxS:number,
  star:(timeS:number)=>number,driver?:ClimateDriver){
  const orbit={...world.planet.orbit,solarConstantWm2:star(state.timeS)}
  return stepClimate({...world,planet:{...world.planet,orbit}},state,maxS,driver)
}

import {stepClimate,type ClimateWorld,type ClimateState,type ClimateDriver} from './planetClimate'
import {stepClimateChemistry,type ClimateChemistry} from './climateChemistry'

/** Explicit operator split. Chemistry forcing is relative to the supplied
 * reference atmosphere. Do not add it to opacities already changing with CO2. */
export function stepClimateSystem(world:ClimateWorld,state:ClimateState,maxS:number,
  chemistry:ClimateChemistry,driver?:ClimateDriver){
  const forcingWm2=chemistry.forcingWm2()
  const climate=stepClimate(world,state,maxS,(...args)=>{
    const base=driver?.(...args)
    return {...base,externalWm2:(base?.externalWm2??0)+forcingWm2}
  })
  const snapshot=chemistry.snapshot()
  try{
    const report=stepClimateChemistry(chemistry,climate.state,climate.dt,{world})
    return {climate,report,forcingWm2}
  }catch(err){
    chemistry.restore(snapshot)
    throw err
  }
}
