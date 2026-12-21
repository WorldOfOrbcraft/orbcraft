import {dailyInsolation,solarLongitudeAt,type OrbitalParameters} from './climate'
import {STEFAN_BOLTZMANN as sigma} from '../physics/contract'
import {climateTransport} from './climateTransport'
export {prepareClimateTransport, type ClimateTransportOutput, type ClimateTransportPlan} from './climateTransportPlan'

/** Equal-area longitude/sin(latitude) grid, north to south. SI, absolute K.
 * A phase inventory represents one effective condensable per column. */
export interface Substance {
  id:string
  fraction:number // volume fraction for bulk layers, mass fraction for gases
  density:number
  heatCapacity:number
  conductivity:number
  heatWkg:number
  infraredM2kg:number
  shortwaveM2kg:number
}
export interface ClimateLayer {
  depthM:number
  substances:Substance[]
  tidalWm2:number
}
export interface Condensable {
  id:string
  meltingK:number
  fusionJkg:number
  vaporizationJkg:number
  gasConstant:number
  referenceK:number
  referencePa:number
  iceDensity:number
  iceAlbedo:number
  coverKgM2:number
  vaporOpacity:number
}
export interface ClimateColumn {
  elevationM:number
  albedo:number
  emissivity:number
  /** Ocean mixed layer or solid skin, then any deeper ocean, crust and interior layers. */
  layers:ClimateLayer[]
  ocean:boolean
  volatile:Condensable|null
  basalWm2:number
  weatherability:number
}
export interface PlanetClimate {
  orbit:OrbitalParameters
  radiusM:number
  gravity:number
  yearS:number
  solarDayS:number|null // null locks the substellar meridian
  rotationS:number // signed
  initialLongitudeDeg:number
  dailyMean:boolean
  pressurePa:number
  gases:Substance[]
  hazeDepth:number
  cloudAlbedo:number
  cloudOpacity:number
  sensibleWm2K:number
  evaporationS:number
  precipitationS:number
  airMixM2s:number
  oceanMixM2s:number
  windMs:number
  currentMs:number
  iceFlowM2s:number
  maxStepS:number
}
export interface ClimateState {
  timeS:number
  columns:{temperatureK:number[];airK:number;liquid:number;ice:number;vapor:number}[]
}
export interface ClimateWorld {width:number;height:number;planet:PlanetClimate;columns:ClimateColumn[]}
export interface ClimateFlux {
  /** Direct stellar transmission, e.g. eclipse, rings or terrain shadow. */
  sunlight?:number
  externalWm2?:number
  /** Extra heat absorbed by the air, e.g. photochemistry. */
  airWm2?:number
  /** Regional surface albedo before ice and cloud. */
  albedo?:number
  infraredDepth?:number
  /** Optional streamfunctions in m²/s at the northwest corner. */
  airStream?:number
  oceanStream?:number
}
export type ClimateDriver=(i:number,lat:number,lon:number,timeS:number,
  state:Readonly<ClimateState['columns'][number]>,column:Readonly<ClimateColumn>)=>ClimateFlux

const positive=(n:number)=>Number.isFinite(n)&&n>0
const nonnegative=(n:number)=>Number.isFinite(n)&&n>=0
const unit=(n:number)=>nonnegative(n)&&n<=1
const clip=(n:number)=>Math.max(0,Math.min(1,n))
import {RAD as rad} from '../core/angles'
export function climateCoordinates(width:number,height:number,i:number){
  return {lat:Math.asin(1-2*(Math.floor(i/width)+.5)/height)/rad,lon:360*(i%width+.5)/width-180}
}
export function bulkProperties(parts:readonly Substance[]){
  let sum=0,capacity=0,conductivity=0,heat=0,ir=0,sw=0,cp=0
  for(const m of parts){
    if(!m.id||!unit(m.fraction)||!positive(m.density)||!positive(m.heatCapacity)||
      ![m.conductivity,m.heatWkg,m.infraredM2kg,m.shortwaveM2kg].every(nonnegative))
      throw RangeError('Invalid climate substance')
    sum+=m.fraction
    capacity+=m.fraction*m.density*m.heatCapacity
    cp+=m.fraction*m.heatCapacity
    conductivity+=m.fraction*m.conductivity
    heat+=m.fraction*m.density*m.heatWkg
    ir+=m.fraction*m.infraredM2kg
    sw+=m.fraction*m.shortwaveM2kg
  }
  if(Math.abs(sum-1)>1e-8)throw RangeError('Composition must sum to one')
  return {capacity,conductivity,heat,ir,sw,cp}
}
function properties(w:ClimateWorld,s:ClimateState){
  const {planet:p,width:n,height:h,columns}=w
  if(!Number.isInteger(n)||!Number.isInteger(h)||n<4||h<2||columns.length!==n*h||s.columns.length!==n*h||
    !nonnegative(s.timeS)||![p.radiusM,p.gravity,p.yearS,Math.abs(p.rotationS),p.maxStepS,p.evaporationS,p.precipitationS].every(positive)||
    ![p.pressurePa,p.hazeDepth,p.cloudOpacity,p.sensibleWm2K,p.airMixM2s,p.oceanMixM2s,p.iceFlowM2s].every(nonnegative)||
    ![p.initialLongitudeDeg,p.windMs,p.currentMs].every(Number.isFinite)||!unit(p.cloudAlbedo)||
    (p.solarDayS!==null&&!positive(Math.abs(p.solarDayS)))||(!p.pressurePa&&p.gases.length))
    throw RangeError('Invalid climate world')
  dailyInsolation(0,0,p.orbit)
  const air=p.pressurePa?bulkProperties(p.gases):null,mass=p.pressurePa/p.gravity
  const layers=columns.map((c,i)=>{
    const q=s.columns[i],v=c.volatile
    if(!unit(c.albedo)||!unit(c.emissivity)||!Number.isFinite(c.elevationM)||!Number.isFinite(c.basalWm2)||
      !nonnegative(c.weatherability)||!c.layers.length||c.layers.length!==q.temperatureK.length||
      !q.temperatureK.every(positive)||!positive(q.airK)||![q.liquid,q.ice,q.vapor].every(nonnegative)||
      (!air&&q.vapor>0)||(!v&&(q.liquid+q.ice+q.vapor>0))||
      (v&&(!v.id||![v.meltingK,v.fusionJkg,v.vaporizationJkg,v.gasConstant,v.referenceK,v.referencePa,v.iceDensity,v.coverKgM2].every(positive)||
        !unit(v.iceAlbedo)||!nonnegative(v.vaporOpacity))))throw RangeError('Invalid climate column '+i)
    return c.layers.map(l=>{
      if(!positive(l.depthM)||!nonnegative(l.tidalWm2))throw RangeError('Invalid layer')
      const b=bulkProperties(l.substances)
      return {capacity:b.capacity*l.depthM,resistance:l.depthM/(2*b.conductivity),heat:b.heat*l.depthM+l.tidalWm2}
    })
  })
  return {layers,airCapacity:(air?.cp??0)*mass,ir:(air?.ir??0)*mass,sw:(air?.sw??0)*mass}
}

export function climateBudget(w:ClimateWorld,s:ClimateState){
  const {layers,airCapacity}=properties(w,s)
  let energy=0,inventory=0,temperature=0,iceCover=0,iceMass=0
  s.columns.forEach((q,i)=>{
    const v=w.columns[i].volatile
    energy+=q.airK*airCapacity
    q.temperatureK.forEach((t,k)=>energy+=layers[i][k].capacity*t)
    temperature+=q.temperatureK[0]
    if(v){
      inventory+=q.liquid+q.ice+q.vapor
      iceMass+=q.ice
      iceCover+=clip(q.ice/v.coverKgM2)
      energy+=q.vapor*v.vaporizationJkg-q.ice*v.fusionJkg
    }
  })
  const n=w.columns.length
  return {energyJm2:energy/n,volatileKgM2:inventory/n,meanK:temperature/n,iceFraction:iceCover/n,iceKgM2:iceMass/n}
}

/** Phase equilibrium projection for a finite mobile inventory. The heat
 * capacity of its host layer is fixed, including when fully frozen. */
function phase(q:ClimateState['columns'][number],v:Condensable,capacity:number){
  const melt=Math.max(-q.liquid,Math.min(q.ice,(q.temperatureK[0]-v.meltingK)*capacity/v.fusionJkg))
  q.ice-=melt
  q.liquid+=melt
  q.temperatureK[0]-=melt*v.fusionJkg/capacity

}
export function climateSun(p:PlanetClimate,lat:number,lon:number,timeS:number){
  const lambda=solarLongitudeAt((timeS/p.yearS)%1,p.orbit)
  if(p.dailyMean)return dailyInsolation(lat,lambda/rad,p.orbit)
  const decl=Math.asin(Math.sin(lambda)*Math.sin(p.orbit.obliquityDeg*rad))
  const hour=(lon-p.initialLongitudeDeg)*rad+(p.solarDayS?2*Math.PI*(timeS/p.solarDayS%1):0)
  const e=p.orbit.eccentricity,r=(1-e*e)/(1+e*Math.cos(lambda-p.orbit.perihelionLongitudeDeg*rad))
  return p.orbit.solarConstantWm2/r**2*Math.max(0,Math.sin(lat*rad)*Math.sin(decl)+Math.cos(lat*rad)*Math.cos(decl)*Math.cos(hour))
}

/** Daily means are zonally uniform. Longitude-dependent transmission is
 * applied by the driver after the row broadcast. */
export function climateSunGrid(w:Pick<ClimateWorld,'width'|'height'|'planet'>,timeS:number,out=new Float64Array(w.width*w.height)){
  const {planet:p,width,height}=w
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||
    out.length!==width*height||!Number.isFinite(timeS)||!positive(p.yearS))throw RangeError('Invalid sunlight grid')
  if(p.dailyMean){
    const lambda=solarLongitudeAt((timeS/p.yearS)%1,p.orbit)/rad
    for(let i=0;i<out.length;i+=width){
      const lat=climateCoordinates(width,height,i).lat
      out.fill(dailyInsolation(lat,lambda,p.orbit),i,i+width)
    }
  }else{
    const lambda=solarLongitudeAt((timeS/p.yearS)%1,p.orbit)
    const decl=Math.asin(Math.sin(lambda)*Math.sin(p.orbit.obliquityDeg*rad))
    const spin=p.solarDayS?2*Math.PI*(timeS/p.solarDayS%1):0
    const e=p.orbit.eccentricity,r=(1-e*e)/(1+e*Math.cos(lambda-p.orbit.perihelionLongitudeDeg*rad))
    const flux=p.orbit.solarConstantWm2/r**2,hourCos=new Float64Array(width)
    for(let x=0;x<width;x++)hourCos[x]=Math.cos((climateCoordinates(width,height,x).lon-p.initialLongitudeDeg)*rad+spin)
    for(let i=0;i<out.length;i+=width){
      const phi=climateCoordinates(width,height,i).lat*rad
      const a=Math.sin(phi)*Math.sin(decl),b=Math.cos(phi)*Math.cos(decl)
      for(let x=0;x<width;x++)out[i+x]=flux*Math.max(0,a+b*hourCos[x])
    }
  }
  return out
}

/** One explicit conservative step. Return the actual dt for adaptive callers. */
export function stepClimate(w:ClimateWorld,s:ClimateState,maxS:number,driver?:ClimateDriver){
  if(!positive(maxS))throw RangeError('Invalid climate step')
  const p=w.planet,{layers,airCapacity:C,ir,sw}=properties(w,s),n=s.columns.length
  const inputs=driver?s.columns.map((q,i)=>{
    const {lat,lon}=climateCoordinates(w.width,w.height,i)
    return driver(i,lat,lon,s.timeS,q,w.columns[i])
  }):Array<ClimateFlux>(n).fill({})
  const flow=climateTransport(w,s,inputs,layers.map(l=>l[0].capacity),C)
  let dt=Math.min(maxS,p.maxStepS,flow.limit),net=0
  const cloud=new Float64Array(n),sun=climateSunGrid(w,s.timeS),netWm2=new Float64Array(n)
  const evaporation=new Float64Array(n),precipitation=new Float64Array(n)
  const rates=s.columns.map((q,i)=>{
    const c=w.columns[i],v=c.volatile,t=q.temperatureK[0],u=q.airK,f=inputs[i],l=layers[i]
    const fSun=f.sunlight??1
    if(!unit(f.sunlight??1)||!unit(f.albedo??c.albedo)||!Object.values(f).every(Number.isFinite)||
      (!C&&f.airWm2))throw RangeError('Invalid climate driver')
    const sat=(T:number)=>v?v.referencePa*Math.exp(Math.min(60,v.vaporizationJkg/v.gasConstant*(1/v.referenceK-1/T)))/p.gravity:0
    if(C&&v){
      const cap=sat(u)
      cloud[i]=clip(q.vapor/Math.max(1e-20,cap))
      evaporation[i]=Math.min(q.liquid/p.evaporationS,Math.max(0,sat(t)-q.vapor)/p.evaporationS)
      precipitation[i]=Math.max(0,q.vapor-cap)/p.precipitationS
      dt=Math.min(dt,.4*p.evaporationS,.4*p.precipitationS)
    }
    sun[i]*=fSun
    const cover=v?clip(q.ice/v.coverKgM2):0
    const albedo=(1-cover)*(f.albedo??c.albedo)+cover*(v?.iceAlbedo??0)
    const absorbed=sun[i]*Math.exp(-p.hazeDepth)*(1-cloud[i]*p.cloudAlbedo)
    const down=absorbed*Math.exp(-sw)
    const greenhouse=C?-Math.expm1(-Math.max(0,ir+(v?.vaporOpacity??0)*q.vapor+p.cloudOpacity*cloud[i]+(f.infraredDepth??0))):0
    const ground=c.emissivity*sigma*t**4,air=greenhouse*sigma*u**4
    const sensible=C?p.sensibleWm2K*(t-u):0
    const latent=(v?.vaporizationJkg??0)
    const surface=down*(1-albedo)-ground+air*c.emissivity-sensible+(f.externalWm2??0)
    const sky=absorbed-down+greenhouse*ground-air*(1+c.emissivity)+sensible+(f.airWm2??0)
    const power=l.map(a=>a.heat)
    power[0]+=surface+flow.oceanW[i]-latent*evaporation[i]
    power[l.length-1]+=c.basalWm2
    let total=surface+sky+c.basalWm2
    for(let k=0;k<l.length;k++){
      total+=l[k].heat
      if(k){
        const conductance=1/(l[k-1].resistance+l[k].resistance)
        const heat=conductance*(q.temperatureK[k]-q.temperatureK[k-1])
        power[k-1]+=heat;power[k]-=heat
        if(conductance)dt=Math.min(dt,.2*Math.min(l[k-1].capacity,l[k].capacity)/conductance)
      }
      const slope=4*sigma*q.temperatureK[k]**3+(C?p.sensibleWm2K:0)
      if(!k)dt=Math.min(dt,.2*l[k].capacity/slope)
    }
    if(C)dt=Math.min(dt,.2*C/(8*sigma*u**3+p.sensibleWm2K))
    netWm2[i]=total;net+=total
    return {power,air:sky+flow.airW[i]+latent*precipitation[i]}
  })
  if(!(s.timeS+dt>s.timeS))throw RangeError('Climate timestep underflow')
  const columns=s.columns.map((q,i)=>{
    const v=w.columns[i].volatile
    const next={temperatureK:q.temperatureK.map((t,k)=>t+dt*rates[i].power[k]/layers[i][k].capacity),
      airK:C?q.airK+dt*rates[i].air/C:q.airK,
      ice:q.ice+dt*flow.ice[i],liquid:q.liquid+dt*(precipitation[i]-evaporation[i]),
      vapor:q.vapor+dt*(evaporation[i]-precipitation[i]+flow.vapor[i])}
    if(v)phase(next,v,layers[i][0].capacity)
    return next
  })
  const state={columns,timeS:s.timeS+dt}
  for(let i=0;i<n;i++){
    const q=columns[i]
    if(!positive(q.airK)||!q.temperatureK.every(positive)||!nonnegative(q.liquid)||!nonnegative(q.ice)||!nonnegative(q.vapor))
      throw RangeError('Invalid climate column '+i)
  }
  if(!Number.isFinite(state.timeS))throw RangeError('Invalid climate world')
  const {airEastMs,airNorthMs,oceanEastMs,oceanNorthMs}=flow
  return {state,dt,netWm2,netMeanWm2:net/n,sun,cloud,evaporation,precipitation,airEastMs,airNorthMs,oceanEastMs,oceanNorthMs}
}

export function advanceClimate(w:ClimateWorld,input:ClimateState,durationS:number,driver?:ClimateDriver,maxSteps=100000){
  if(!positive(durationS)||!Number.isSafeInteger(maxSteps)||maxSteps<1)throw RangeError('Invalid duration or budget')
  let state=input,steps=0,forcingJm2=0
  const end=input.timeS+durationS,start=climateBudget(w,state)
  if(!(end>input.timeS&&Number.isFinite(end)))throw RangeError('Time resolution exceeded')
  while(state.timeS<end){
    if(++steps>maxSteps)throw RangeError('Climate substep budget exceeded')
    const r=stepClimate(w,state,end-state.timeS,driver)
    state=r.state;forcingJm2+=r.netMeanWm2*r.dt
  }
  const budget=climateBudget(w,state)
  return {state,steps,budget,forcingJm2,energyResidualJm2:budget.energyJm2-start.energyJm2-forcingJm2,
    volatileResidualKgM2:budget.volatileKgM2-start.volatileKgM2}
}
