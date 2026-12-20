import {test,expect} from 'bun:test'
import {advanceClimate,climateBudget,stepClimate,climateSun,climateSunGrid,climateCoordinates,type ClimateWorld,type ClimateState} from '../../src/simulation/planetClimate'
test('separable sunlight matches scalar cells on eccentric and synchronous orbits',()=>{
  const {world}=sample(),p=world.planet
  p.orbit.eccentricity=.31
  const out=new Float64Array(world.width*world.height)
  for(const dailyMean of [false,true])for(const solarDayS of [null,-83000,24000]){
    Object.assign(p,{dailyMean,solarDayS})
    expect(climateSunGrid(world,42123,out)).toBe(out)
    out.forEach((v,i)=>{
      const {lat,lon}=climateCoordinates(world.width,world.height,i)
      expect(v).toBe(climateSun(p,lat,lon,42123))
    })
  }
})
function sample(){
  const m={id:'X',fraction:1,density:1000,heatCapacity:3000,conductivity:2,heatWkg:1e-9,infraredM2kg:.0001,shortwaveM2kg:.00001}
  const world:ClimateWorld={width:8,height:4,planet:{
    orbit:{solarConstantWm2:1300,eccentricity:0,obliquityDeg:20,perihelionLongitudeDeg:0},
    radiusM:6e6,gravity:10,yearS:3e7,solarDayS:86400,rotationS:86400,initialLongitudeDeg:0,dailyMean:true,
    pressurePa:100000,gases:[m],hazeDepth:.1,cloudAlbedo:.3,cloudOpacity:.2,sensibleWm2K:6,evaporationS:1e6,
    precipitationS:86400,airMixM2s:1e6,oceanMixM2s:1e4,windMs:5,currentMs:.4,iceFlowM2s:500,maxStepS:10800},
    columns:Array.from({length:32},(_,i)=>({elevationM:i===9?100:-10,weatherability:1,albedo:.2,emissivity:.98,
      layers:[{depthM:5,substances:[m],tidalWm2:0},{depthM:10,substances:[m],tidalWm2:.1}],ocean:i!==9,basalWm2:.1,
      volatile:{id:'Y',meltingK:265,fusionJkg:3e5,vaporizationJkg:2e6,gasConstant:450,referenceK:270,
        referencePa:500,iceDensity:920,iceAlbedo:.7,coverKgM2:100,vaporOpacity:.005}}))}
  const state:ClimateState={timeS:0,columns:world.columns.map((_,i)=>({temperatureK:[250+i,275],airK:240+i,liquid:2000,ice:i*3,vapor:25}))}
  return {world,state}
}
test('coupled columns close latent, radiative, internal and transport budgets across coasts',()=>{
  const {world,state}=sample(),copy=structuredClone(state)
  const r=advanceClimate(world,state,86400*4)
  expect(Math.abs(r.energyResidualJm2)).toBeLessThan(.001)
  expect(Math.abs(r.volatileResidualKgM2)).toBeLessThan(1e-9)
  expect(r.budget.iceKgM2).toBeGreaterThan(0)
  expect(state).toEqual(copy)
  const d=stepClimate(world,state,1000)
  expect(d.oceanEastMs[9]).toBe(0)
  expect(d.airEastMs.some(x=>x!==0)).toBe(true)
  expect(d.oceanEastMs.some(x=>x!==0)).toBe(true)
  expect(d.precipitation.some(x=>x>0)).toBe(true)
  expect(d.evaporation.some(x=>x>0)).toBe(true)
})
test('vacuum and synchronous rotation, eclipses, custom tides and driver validation',()=>{
  const {world,state}=sample(),p=world.planet
  Object.assign(p,{pressurePa:0,gases:[],solarDayS:null,dailyMean:false,windMs:0})
  world.columns.forEach((c,i)=>{c.volatile=null;c.ocean=false;Object.assign(state.columns[i],{ice:0,vapor:0,liquid:0})})
  expect(climateSun(p,0,0,0)).toBe(1300)
  expect(climateSun(p,0,180,0)).toBe(0)
  const r=stepClimate(world,state,100)
  expect(r.airEastMs.every(x=>x===0)).toBe(true)
  expect(r.netMeanWm2).toBeGreaterThan(stepClimate(world,state,100,()=>({sunlight:0})).netMeanWm2)
  expect(()=>stepClimate(world,state,10,()=>({sunlight:-1}))).toThrow()
  const t=stepClimate(world,state,100,()=>({externalWm2:25}))
  expect(t.netMeanWm2-r.netMeanWm2).toBeCloseTo(25,10)
  expect(t.state.columns[0].temperatureK[1]).not.toBe(275)
})
test('composition drives flux and invalid fractions fail',()=>{
  const {world,state}=sample(),a=stepClimate(world,state,1)
  world.planet.gases=[{...world.planet.gases[0],infraredM2kg:0}]
  expect(stepClimate(world,state,1).netMeanWm2).toBeLessThan(a.netMeanWm2)
  world.planet.gases[0].fraction=.1
  expect(()=>climateBudget(world,state)).toThrow()
})
