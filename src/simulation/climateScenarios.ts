import {bulkProperties,climateCoordinates,climateSun,
  type ClimateColumn,type ClimateLayer,type ClimateState,type ClimateWorld,type Condensable,type PlanetClimate,type Substance} from './planetClimate'
import {STEFAN_BOLTZMANN as sigma} from '../physics/contract'

/** Ready-made planetary climate worlds for planetClimate.ts: a world (SI, absolute K, equal-area
 * longitude/sin(latitude) grid, north to south) and an initial state. Geography is synthetic and
 * deterministic; it is never a reconstruction of a real map. Every number carries a provenance
 * status in {@link climateScenarioProvenance}: sourced, authored or illustrative. The initial
 * state is a plausible starting point to be spun up by the simulator, not a solved equilibrium. */
export type ClimateScenarioKind='earth'|'titan'|'airless'|'cryogenian'|'huronian'|'lava'
export const CLIMATE_SCENARIO_KINDS:readonly ClimateScenarioKind[]=['earth','titan','airless','cryogenian','huronian','lava']
export interface ClimateScenarioOptions{
  /** Integer seed of the synthetic geography and surface texture. Default 1. */
  seed?:number
  /** Custom map in metres relative to the datum, replacing generated terrain. Negative values are
   * seabed or lake floor where the scenario holds liquid; a row-major north-to-south array or a sampler. The input is never changed. */
  topography?:ArrayLike<number>|((latDeg:number,lonDeg:number,index:number)=>number)
  /** Fraction of the sphere covered by liquid for generated terrain. Ignored by worlds without liquid. */
  seaFraction?:number
  /** Use 24-hour mean insolation (default true for fast rotators, false for slow or locked bodies). */
  dailyMean?:boolean
  /** Area-mean initial surface temperature at the datum, K. Overrides the scenario calibration. */
  meanSurfaceK?:number
}
export interface ClimateProvenanceEntry{
  status:'sourced'|'authored'|'illustrative'
  parameter:string
  note:string
}
export interface ClimateScenarioProvenance{kind:ClimateScenarioKind;label:string;entries:ClimateProvenanceEntry[]}

type Vec=[number,number,number]
interface Blob{lat:number;lon:number;a:number;b:number;bearing?:number;amp:number}
interface Chain{from:[number,number];to:[number,number];width:number;height:number}
interface Gas{id:string;molar:number;cp:number;mole:number;ir:number}
interface Spec{
  label:string
  orbit:PlanetClimate['orbit']
  radiusM:number;gravity:number;yearS:number;rotationS:number;solarDayS:number|null;initialLongitudeDeg:number
  dailyMean:boolean
  pressurePa:number;gas:Gas[];irDepth:number;swDepth:number
  hazeDepth:number;cloudAlbedo:number;cloudOpacity:number
  sensibleWm2K:number;evaporationS:number;precipitationS:number
  airMixM2s:number;oceanMixM2s:number;windMs:number;currentMs:number;iceFlowM2s:number;maxStepS:number
  // terrain
  sea:{fraction:number;depthM:number;mixedM:number;cuts:number[]}|null
  liquidByTemperature:boolean
  blobs:Blob[];chains:Chain[];lakes:number;lakeDepthM:number
  landMaxM:number;landGamma:number;roughM:number
  craters:number;maria:{lat:number;lon:number;r:number}[]
  // surface
  landAlbedo:number;albedoSpread:number;oceanAlbedo:number;landEmissivity:number;oceanEmissivity:number
  weather:number
  landLayersM:number[]
  land:(k:number,wet:number,frozen:boolean)=>Substance[]
  liquid:Substance;crust:Substance;sediment:Substance[]
  basalLand:number;basalOcean:number;tidalBottom:number
  // volatile
  volatile:((salt:boolean)=>Condensable)|null
  landWaterKg:number;iceSheets:boolean;vaporScale:number;humidityOcean:number;humidityLand:number
  // initial state
  meanK:number|null;redistribution:number;lapseFactor:number;minK:number;deepK:number|null
  /** Mean-to-equilibrium temperature ratio for bodies without a heat-spreading atmosphere. */
  meanRatio:number
}

import {RAD as rad} from '../core/angles'
const clip=(x:number,a=0,b=1)=>Math.max(a,Math.min(b,x))
const smooth=(a:number,b:number,x:number)=>{const t=clip((x-a)/(b-a));return t*t*(3-2*t)}
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const cross=(a:Vec,b:Vec):Vec=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const dir=(lat:number,lon:number):Vec=>[Math.cos(lat*rad)*Math.cos(lon*rad),Math.cos(lat*rad)*Math.sin(lon*rad),Math.sin(lat*rad)]
const angle=(a:Vec,b:Vec)=>Math.acos(clip(dot(a,b),-1,1))
const GAS_R=8.314462618
const YEAR_S=3.15576e7
const solarDay=(sidereal:number,year:number)=>1/(1/sidereal-1/year)
const siderealOf=(solar:number,year:number)=>1/(1/solar+1/year)
/** Standard-solar-model luminosity (Gough 1981) at a given age before present, in W/m2 at 1 AU. */
const solarConstantAt=(agoGyr:number)=>1361/(1+.4*(1-(4.57-agoGyr)/4.57))

// ---- deterministic noise on the unit sphere ----
function hash(x:number,y:number,z:number,s:number){
  let h=Math.imul(x,374761393)^Math.imul(y,668265263)^Math.imul(z,1274126177)^Math.imul(s,2246822519)
  h=Math.imul(h^(h>>>13),1274126177)
  h^=h>>>16
  return (h>>>0)/4294967296
}
const fade=(t:number)=>t*t*(3-2*t)
const mixTo=(a:number,b:number,t:number)=>a+(b-a)*t
function noise(x:number,y:number,z:number,s:number){
  const x0=Math.floor(x),y0=Math.floor(y),z0=Math.floor(z),fx=fade(x-x0),fy=fade(y-y0),fz=fade(z-z0)
  const c=(a:number,b:number,d:number)=>hash(x0+a,y0+b,z0+d,s)
  const plane=(d:number)=>mixTo(mixTo(c(0,0,d),c(1,0,d),fx),mixTo(c(0,1,d),c(1,1,d),fx),fy)
  return 2*mixTo(plane(0),plane(1),fz)-1
}
function fbm(p:Vec,freq:number,octaves:number,seed:number){
  let amp=1,f=freq,sum=0,norm=0
  for(let o=0;o<octaves;o++){sum+=amp*noise(p[0]*f+o*17.3,p[1]*f-o*9.1,p[2]*f+o*5.7,seed+o*101);norm+=amp;amp*=.5;f*=2.03}
  return sum/norm
}
const ridged=(p:Vec,freq:number,seed:number)=>{const n=1-Math.abs(fbm(p,freq,4,seed))*1.6;return clip(n*n)}

// ---- materials (SI; infrared/shortwave coefficients matter only for gases) ----
const mat=(id:string,density:number,heatCapacity:number,conductivity:number,heatWkg=0):Substance=>
  ({id,fraction:1,density,heatCapacity,conductivity,heatWkg,infraredM2kg:0,shortwaveM2kg:0})
const M={
  basalt:mat('basalt',2900,840,2,1.4e-10),
  granite:mat('granite',2700,790,2.9,9e-10),
  soil:mat('mineral-soil',2650,800,2.5,7e-10),
  humus:mat('organic-matter',1300,1900,.25),
  water:mat('fresh-water',1000,4186,.6),
  seawater:mat('seawater-35psu',1025,3990,.6),
  ice:mat('water-ice',917,2100,2.2),
  air:mat('air',1.2,1005,.026),
  regolith:mat('lunar-regolith',1500,700,.0074,1e-10),
  hotBasalt:mat('hot-basalt',2900,1150,2.2,1.4e-10),
  melt:mat('silicate-melt',2700,1450,1.7),
  vapor:mat('silicate-vapor',.05,900,.02),
  icyBedrock:mat('water-ice-94K',931,780,5.6,0),
  nitrogen:mat('nitrogen-gas',5.3,1040,.0095),
  hydrocarbon:mat('methane-ethane-liquid',540,3200,.2),
  methaneIce:mat('methane-ice',520,2000,.5),
  tholin:mat('organic-sand',1100,1300,.25)
}
const mix=(parts:readonly (readonly [Substance,number])[]):Substance[]=>{
  const use=parts.filter(([,f])=>f>1e-9),sum=use.reduce((a,[,f])=>a+f,0)
  return use.map(([m,f])=>({...m,fraction:f/sum}))
}
/** Porosity falls with depth; pores hold liquid, ice or gas; a mineral skin passes to rock. */
function soil(s:{mineral:Substance;rock:Substance;porosity:number;organic:number;pore:Substance;fill:Substance;frozen:Substance}){
  return (k:number,wet:number,frozen:boolean)=>{
    const phi=s.porosity*.5**k,sat=clip(.2+.75*wet),org=s.organic*.3**k,solid=1-phi-org,rock=smooth(1,4,k)
    return mix([[s.mineral,solid*(1-rock)],[s.rock,solid*rock],[M.humus,org],
      [frozen?s.frozen:s.fill,phi*sat],[s.pore,phi*(1-sat)]])
  }
}

// ---- atmospheres ----
const gas=(id:string,molar:number,cp:number,mole:number,ir:number):Gas=>({id,molar,cp,mole,ir})
/** Mole shares become mass fractions; infrared and shortwave coefficients (m2/kg) are scaled so the
 * column optical depth p/g * sum(w_i k_i) equals the stated depths exactly. Weights `ir` are relative. */
function gasMix(parts:Gas[],p:number,g:number,T:number,irDepth:number,swDepth:number):Substance[]{
  if(!p)return []
  const total=parts.reduce((a,x)=>a+x.mole,0),molar=parts.reduce((a,x)=>a+x.mole/total*x.molar,0)
  const w=parts.map(x=>x.mole/total*x.molar/molar)
  const column=p/g,irSum=parts.reduce((a,x,i)=>a+w[i]*x.ir,0)
  if(irDepth>0&&!(irSum>0))throw RangeError('Gas mixture has no infrared absorber')
  const kIr=irDepth>0?irDepth/(column*irSum):0,kSw=swDepth/column
  const out=parts.map((x,i)=>({id:x.id,fraction:w[i],density:p*x.molar/(GAS_R*T),heatCapacity:x.cp,
    conductivity:.026*Math.sqrt(T/290),heatWkg:0,infraredM2kg:kIr*x.ir,shortwaveM2kg:kSw}))
  out[out.length-1].fraction=1-out.slice(0,-1).reduce((a,x)=>a+x.fraction,0)
  return out
}
const opticalDepth=(gases:Substance[],p:number,g:number,key:'infraredM2kg'|'shortwaveM2kg')=>
  gases.reduce((a,x)=>a+x.fraction*x[key],0)*p/g

// ---- volatiles ----
const water=(salt:boolean):Condensable=>({id:'H2O',meltingK:salt?271.35:273.15,fusionJkg:3.34e5,vaporizationJkg:2.5e6,gasConstant:461.5,
  referenceK:273.16,referencePa:611.657,iceDensity:917,iceAlbedo:salt?.55:.65,coverKgM2:salt?250:60,vaporOpacity:.004})
const methane=():Condensable=>({id:'CH4',meltingK:90.69,fusionJkg:5.87e4,vaporizationJkg:5.1e5,gasConstant:518.3,
  referenceK:90.69,referencePa:1.169e4,iceDensity:520,iceAlbedo:.4,coverKgM2:80,vaporOpacity:1e-4})
const silicate=():Condensable=>({id:'silicate',meltingK:1500,fusionJkg:5e5,vaporizationJkg:1.2e7,gasConstant:189,
  referenceK:2000,referencePa:50,iceDensity:3000,iceAlbedo:.08,coverKgM2:3000,vaporOpacity:.01})
function saturation(v:Condensable,T:number){
  const liquid=(t:number)=>v.referencePa*Math.exp(-v.vaporizationJkg/v.gasConstant*(1/t-1/v.referenceK))
  return T>=v.meltingK?liquid(T):liquid(v.meltingK)*Math.exp(-(v.vaporizationJkg+v.fusionJkg)/v.gasConstant*(1/T-1/v.meltingK))
}

// ---- scenario definitions ----
const earthBlobs:Blob[]=[
  {lat:46,lon:-100,a:30,b:17,bearing:15,amp:1},{lat:52,lon:55,a:42,b:16,bearing:-8,amp:1},
  {lat:6,lon:22,a:22,b:14,bearing:80,amp:.95},{lat:-20,lon:-60,a:12,b:26,bearing:15,amp:.95},
  {lat:-26,lon:135,a:17,b:11,amp:.9},{lat:-84,lon:30,a:24,b:22,amp:1.1},{lat:72,lon:-25,a:12,b:6,amp:.6},
  {lat:20,lon:95,a:12,b:9,bearing:-30,amp:.7}
]
const earthChains:Chain[]=[
  {from:[10,-75],to:[-45,-72],width:3,height:4600},{from:[30,60],to:[32,110],width:5,height:5200},
  {from:[60,-135],to:[30,-110],width:3,height:3400},{from:[45,-60],to:[35,-85],width:2,height:1800},
  {from:[-5,28],to:[5,38],width:2.5,height:2600},{from:[-30,125],to:[-30,150],width:2.5,height:1300},
  {from:[-80,10],to:[-78,100],width:3,height:3000},{from:[62,40],to:[55,90],width:2.5,height:1900}
]
const earthLand=soil({mineral:M.soil,rock:M.granite,porosity:.4,organic:.04,pore:M.air,fill:M.water,frozen:M.ice})

function orbit(S:number,obliquityDeg:number,e:number,perihelion:number){return {solarConstantWm2:S,obliquityDeg,eccentricity:e,perihelionLongitudeDeg:perihelion}}
const EARTH_RADIUS=6.371e6,EARTH_G=9.80665

const earthAir=[gas('N2',.0280134,1040,.78084,0),gas('O2',.031999,918,.20946,0),gas('Ar',.039948,520,.00934,0),
  gas('CO2',.04401,844,.00042,1),gas('H2O',.01801528,1860,.004,.64)]
const base=():Omit<Spec,'label'|'orbit'|'radiusM'|'gravity'|'yearS'|'rotationS'|'solarDayS'>=>({
  initialLongitudeDeg:0,dailyMean:true,pressurePa:101325,gas:earthAir,irDepth:1.6,swDepth:.1,
  hazeDepth:0,cloudAlbedo:.22,cloudOpacity:.3,sensibleWm2K:8,evaporationS:8e5,precipitationS:8e5,
  airMixM2s:2e6,oceanMixM2s:1e3,windMs:12,currentMs:.1,iceFlowM2s:.03,maxStepS:3600,
  sea:{fraction:.71,depthM:4400,mixedM:70,cuts:[300,1000,3000]},liquidByTemperature:false,
  blobs:earthBlobs,chains:earthChains,lakes:6,lakeDepthM:90,landMaxM:3200,landGamma:2.6,roughM:700,craters:0,maria:[],
  landAlbedo:.17,albedoSpread:.06,oceanAlbedo:.06,landEmissivity:.96,oceanEmissivity:.985,weather:1,
  landLayersM:[.25,1,4,16,64,256],land:earthLand,liquid:M.seawater,crust:M.basalt,
  sediment:mix([[M.seawater,.4],[M.soil,.6]]),basalLand:.065,basalOcean:.1,tidalBottom:0,
  volatile:water,landWaterKg:300,iceSheets:true,vaporScale:.2,humidityOcean:.8,humidityLand:.55,
  meanK:288.15,redistribution:.42,lapseFactor:.67,minK:150,deepK:275,meanRatio:1
})
function spec(kind:ClimateScenarioKind):Spec{
  const b=base()
  switch(kind){
  case 'earth':
    return {...b,label:'Earth-like present day (synthetic geography)',orbit:orbit(1360.8,23.44,.0167,282.94),radiusM:EARTH_RADIUS,
      gravity:EARTH_G,yearS:YEAR_S,rotationS:86164.0905,solarDayS:86400}
  case 'titan':{
    const year=9.2958e8,sid=1.37768e6
    return {...b,label:'Titan-like methane world (synthetic geography)',orbit:orbit(1361/9.5826**2,26.73,.0565,279),
      radiusM:2.5747e6,gravity:1.352,yearS:year,rotationS:sid,solarDayS:solarDay(sid,year),pressurePa:146700,
      gas:[gas('N2',.0280134,1040,.9425,.05),gas('CH4',.01604,2220,.0565,1),gas('H2',.002016,14300,.001,4)],
      irDepth:.9,swDepth:.05,hazeDepth:3.5,cloudAlbedo:.03,cloudOpacity:.02,sensibleWm2K:4,evaporationS:4e8,precipitationS:2e8,
      airMixM2s:5e5,oceanMixM2s:100,windMs:3,currentMs:.01,iceFlowM2s:1e-4,maxStepS:4e4,
      sea:{fraction:.025,depthM:150,mixedM:20,cuts:[60]},
      blobs:[{lat:-10,lon:100,a:16,b:12,amp:1.2},{lat:0,lon:-150,a:60,b:12,bearing:5,amp:-.45},
        {lat:70,lon:-50,a:16,b:11,amp:-1.6},{lat:78,lon:105,a:11,b:8,amp:-1.1},{lat:-74,lon:-175,a:7,b:6,amp:-.9},
        {lat:40,lon:30,a:25,b:15,bearing:30,amp:.5}],
      chains:[{from:[-5,70],to:[-15,130],width:2.5,height:1800},{from:[35,-60],to:[50,-20],width:2,height:900}],
      lakes:0,lakeDepthM:20,landMaxM:700,landGamma:2,roughM:300,
      landAlbedo:.15,albedoSpread:.05,oceanAlbedo:.05,landEmissivity:.97,oceanEmissivity:.98,weather:0,
      landLayersM:[1,4,20,100,400],
      land:soil({mineral:M.tholin,rock:M.icyBedrock,porosity:.35,organic:0,pore:M.nitrogen,fill:M.hydrocarbon,frozen:M.methaneIce}),
      liquid:M.hydrocarbon,crust:M.icyBedrock,sediment:mix([[M.hydrocarbon,.4],[M.tholin,.6]]),
      basalLand:.005,basalOcean:.005,volatile:methane,landWaterKg:60,iceSheets:false,vaporScale:.5,humidityOcean:.5,humidityLand:.35,
      meanK:93.7,redistribution:.95,lapseFactor:.95,minK:60,deepK:null}
  }
  case 'airless':{
    const sid=2.36059e6
    return {...b,label:'Airless regolith world, Moon-like scale (synthetic geography)',orbit:orbit(1361,1.54,.0167,282.94),
      radiusM:1.7374e6,gravity:1.622,yearS:YEAR_S,rotationS:sid,solarDayS:2.55144e6,dailyMean:false,pressurePa:0,gas:[],
      irDepth:0,swDepth:0,cloudAlbedo:0,cloudOpacity:0,sensibleWm2K:0,evaporationS:1,precipitationS:1,airMixM2s:0,oceanMixM2s:0,
      windMs:0,currentMs:0,iceFlowM2s:0,maxStepS:600,sea:null,
      blobs:[{lat:15,lon:-170,a:60,b:40,amp:1},{lat:-35,lon:160,a:45,b:30,bearing:20,amp:.8},{lat:20,lon:20,a:20,b:15,amp:-.6}],
      chains:[{from:[40,-20],to:[48,25],width:2,height:3500},{from:[-60,100],to:[-50,170],width:2.5,height:2500}],
      lakes:0,landMaxM:3500,landGamma:1.6,roughM:350,craters:90,
      maria:[{lat:20,lon:-20,r:14},{lat:30,lon:20,r:11},{lat:-5,lon:-50,r:9},{lat:10,lon:60,r:7},{lat:-18,lon:-8,r:8}],
      landAlbedo:.12,albedoSpread:.02,landEmissivity:.95,oceanEmissivity:.95,weather:0,landLayersM:[.04,.15,.5,2,8,40,200],
      land:soil({mineral:M.regolith,rock:M.basalt,porosity:0,organic:0,pore:M.air,fill:M.water,frozen:M.ice}),
      basalLand:.015,basalOcean:.015,volatile:null,landWaterKg:0,iceSheets:false,meanK:null,redistribution:0,lapseFactor:0,minK:35,
      deepK:null,meanRatio:.77}
  }
  case 'cryogenian':{
    const day=21.9*3600
    return {...b,label:'Cryogenian Snowball threshold (illustrative low-latitude geography)',orbit:orbit(solarConstantAt(.65),23.44,.0167,282.94),
      radiusM:EARTH_RADIUS,gravity:EARTH_G,yearS:YEAR_S,rotationS:siderealOf(day,YEAR_S),solarDayS:day,
      gas:[gas('N2',.0280134,1040,.94,0),gas('O2',.031999,918,.045,0),gas('Ar',.039948,520,.0098,0),
        gas('CO2',.04401,844,.0003,1),gas('H2O',.01801528,1860,.0007,.64)],
      irDepth:1.45,cloudAlbedo:.16,cloudOpacity:.15,sensibleWm2K:6,evaporationS:3e6,precipitationS:3e6,airMixM2s:1.5e6,
      oceanMixM2s:300,windMs:12,currentMs:.03,
      sea:{fraction:.73,depthM:3800,mixedM:70,cuts:[300,1000,3000]},
      blobs:[{lat:5,lon:-20,a:36,b:17,bearing:12,amp:1},{lat:-12,lon:55,a:28,b:15,bearing:-20,amp:.95},
        {lat:18,lon:130,a:22,b:12,amp:.85},{lat:-30,lon:-110,a:20,b:11,bearing:35,amp:.8},{lat:35,lon:-150,a:14,b:8,amp:.55}],
      chains:[{from:[8,-40],to:[-2,0],width:3,height:3600},{from:[-20,40],to:[-8,75],width:2.5,height:3000},
        {from:[10,120],to:[24,140],width:2,height:2200}],
      lakes:4,landAlbedo:.2,albedoSpread:.05,weather:1.2,iceSheets:true,meanK:228,redistribution:.4,deepK:272.5}
  }
  case 'huronian':{
    const day=20*3600
    return {...b,label:'Huronian glacial interval (illustrative craton geography)',orbit:orbit(solarConstantAt(2.3),23.44,.0167,282.94),
      radiusM:EARTH_RADIUS,gravity:EARTH_G,yearS:YEAR_S,rotationS:siderealOf(day,YEAR_S),solarDayS:day,
      gas:[gas('N2',.0280134,1040,.9689,0),gas('Ar',.039948,520,.0095,0),gas('CO2',.04401,844,.02,1),
        gas('CH4',.01604,2220,.001,12),gas('H2O',.01801528,1860,.0006,.64)],
      irDepth:2.4,hazeDepth:.25,cloudAlbedo:.2,cloudOpacity:.3,sea:{fraction:.83,depthM:3500,mixedM:70,cuts:[300,1000,3000]},
      blobs:[{lat:48,lon:-70,a:24,b:15,bearing:-15,amp:1},{lat:-15,lon:70,a:22,b:12,amp:.9},{lat:25,lon:140,a:15,b:9,amp:.7},
        {lat:-55,lon:-20,a:12,b:7,amp:.55}],
      chains:[{from:[55,-85],to:[42,-55],width:2.5,height:2600},{from:[-20,55],to:[-8,85],width:2,height:1800}],
      lakes:3,landMaxM:2600,roughM:600,landAlbedo:.22,albedoSpread:.04,weather:1.4,meanK:276,redistribution:.5,deepK:277}
  }
  case 'lava':{
    const a=.04,year=a**1.5*YEAR_S
    return {...b,label:'Tidally locked lava world (illustrative; not a measured planet)',orbit:orbit(1361/a**2,0,0,0),
      radiusM:EARTH_RADIUS,gravity:EARTH_G,yearS:year,rotationS:year,solarDayS:null,dailyMean:false,pressurePa:5000,
      gas:[gas('Na',.02299,1230,.3,.3),gas('SiO',.04408,700,.22,1),gas('O2',.032,918,.2,.1),gas('Mg',.0243,1020,.1,.1),
        gas('Fe',.05585,450,.08,.1),gas('K',.0391,760,.05,.1),gas('O',.016,1300,.05,.1)],
      irDepth:.35,swDepth:.05,cloudAlbedo:0,cloudOpacity:0,sensibleWm2K:1,evaporationS:3e3,precipitationS:3e3,airMixM2s:3e6,
      oceanMixM2s:50,windMs:500,currentMs:.1,iceFlowM2s:0,maxStepS:600,
      sea:{fraction:0,depthM:100,mixedM:20,cuts:[100]},liquidByTemperature:true,
      blobs:[{lat:20,lon:150,a:50,b:30,amp:1},{lat:-30,lon:-120,a:40,b:25,bearing:25,amp:.8},{lat:60,lon:0,a:25,b:14,amp:.5}],
      chains:[{from:[10,100],to:[30,170],width:3,height:5500},{from:[-45,-150],to:[-20,-100],width:2.5,height:4200}],
      lakes:0,landMaxM:4000,landGamma:1.8,roughM:900,landAlbedo:.1,albedoSpread:.03,oceanAlbedo:.08,landEmissivity:.9,oceanEmissivity:.9,
      weather:0,landLayersM:[.2,1,4,16,64,256],land:soil({mineral:M.hotBasalt,rock:M.basalt,porosity:.05,organic:0,pore:M.vapor,fill:M.melt,frozen:M.basalt}),
      liquid:M.melt,crust:M.hotBasalt,sediment:mix([[M.melt,.2],[M.hotBasalt,.8]]),basalLand:.1,basalOcean:.1,tidalBottom:.3,
      volatile:silicate,landWaterKg:3000,iceSheets:false,vaporScale:.3,humidityOcean:1,humidityLand:.1,
      meanK:null,redistribution:.35,lapseFactor:0,minK:200,deepK:null}
  }
  }
}

// ---- provenance ----
const P=(status:ClimateProvenanceEntry['status'],parameter:string,note:string):ClimateProvenanceEntry=>({status,parameter,note})
const COMMON:ClimateProvenanceEntry[]=[
  P('authored','geography','Synthetic continents, mountain chains and lakes from seeded noise; not a reconstruction of any real map.'),
  P('illustrative','initial state','Radiative guess, calibrated to a mean temperature, with a lapse rate and ice from temperature. It still needs spin-up.'),
  P('authored','transport and relaxation coefficients','Mixing, wind, current, timescales and ice flow are tuned scales, not measurements.')
]
const PROVENANCE:Record<ClimateScenarioKind,ClimateProvenanceEntry[]>={
  earth:[
    P('sourced','solar constant 1360.8 W/m2','Kopp and Lean (2011).'),P('sourced','obliquity, eccentricity, perihelion','Present-day orbital elements (J2000).'),
    P('sourced','radius, gravity, rotation, pressure','Standard values; 101325 Pa, 9.80665 m/s2, sidereal day 86164.09 s.'),
    P('sourced','mean surface temperature 288.15 K','Approximate global mean, used to calibrate the initial state.'),
    P('authored','gas infrared depth 1.6, shortwave depth 0.1','Targets chosen for the model; water vapor and CO2 shares follow the rough split of Schmidt et al. (2010).'),
    ...COMMON],
  titan:[
    P('sourced','surface pressure 146.7 kPa, temperature 93.7 K, CH4 5.65 %','Fulchignoni et al. (2005), Niemann et al. (2010) Huygens results.'),
    P('sourced','radius, gravity, rotation, Saturn orbit','Standard values; the perihelion season is approximate.'),
    P('authored','greenhouse depth 0.9, haze depth 3.5','Tuned to the known surface warming and dim surface; weights across gases are guesses.'),
    P('illustrative','liquid inventory','Lakes sit in synthetic polar basins; real lakes are mixed methane, ethane and nitrogen, treated here as one methane condensable.'),
    ...COMMON],
  airless:[
    P('sourced','radius, gravity, obliquity, rotation','Lunar values.'),
    P('sourced','crater depth-diameter law','Pike (1977) simple and complex crater fits.'),
    P('authored','regolith and basalt properties','Typical lunar regolith conductivity and heat capacity; temperature dependence ignored.'),
    P('illustrative','initial temperature','Equilibrium scaled by 0.77 to mimic mean temperature of a slow rotator.'),...COMMON],
  cryogenian:[
    P('sourced','luminosity about 94.6 % of present','Standard solar model (Gough 1981).'),
    P('sourced','day length about 21.9 h','Tidal rhythmite estimates; uncertain.'),
    P('authored','gas infrared depth 1.45','Below the modern value to bring the world to the snowball threshold.'),
    P('illustrative','low-latitude continents, frozen ocean','Continents are concentrated in the tropics as an idea; ice thickness is a guess.'),...COMMON],
  huronian:[
    P('sourced','luminosity about 83 % of present','Standard solar model (Gough 1981) at 2.3 Ga.'),
    P('illustrative','CO2 and CH4 mixing ratios, day length 20 h, organic haze','Strongly debated; chosen to offset the faint Sun.'),
    P('illustrative','geography','A few small cratons with no vegetation.'),...COMMON],
  lava:[
    P('authored','orbit at 0.04 AU around a Sun-like star','Circular and tidally locked: the substellar meridian is lon 0.'),
    P('illustrative','silicate vapor atmosphere, 5 kPa','Species follow Schaefer and Fegley (2009) in kind only; masses and opacities are guesses.'),
    P('illustrative','melting 1500 K, vaporization 1.2e7 J/kg, tidal 0.3 W/m2','Order of magnitude values for an effective silicate.'),
    P('authored','magma ocean follows the 1500 K isotherm','Depth and extent of the dayside ocean are not computed from interior physics.'),...COMMON]
}
export function climateScenarioProvenance(kind:ClimateScenarioKind):ClimateScenarioProvenance{
  if(!CLIMATE_SCENARIO_KINDS.includes(kind))throw RangeError('Unknown climate scenario '+kind)
  return {kind,label:spec(kind).label,entries:PROVENANCE[kind].map(e=>({...e}))}
}

// ---- terrain ----
interface Terrain{bed:Float64Array;surface:Float64Array;depth:Float64Array;lake:Uint8Array;wet:Float64Array;shade:Float64Array;mare:Float64Array}
function arcDistance(p:Vec,a:Vec,b:Vec,n:Vec){
  const s=dot(p,n),q:Vec=[p[0]-s*n[0],p[1]-s*n[1],p[2]-s*n[2]],len=Math.hypot(q[0],q[1],q[2])
  if(len<1e-12)return Math.PI/2
  q[0]/=len;q[1]/=len;q[2]/=len
  return dot(cross(a,q),n)>=0&&dot(cross(q,b),n)>=0?Math.abs(Math.asin(clip(s,-1,1))):Math.min(angle(p,a),angle(p,b))
}
function blobValue(p:Vec,b:Blob){
  const la=b.lat*rad,lo=b.lon*rad,c=dir(b.lat,b.lon)
  if(dot(p,c)<=0)return 0
  const east:Vec=[-Math.sin(lo),Math.cos(lo),0],north:Vec=[-Math.sin(la)*Math.cos(lo),-Math.sin(la)*Math.sin(lo),Math.cos(la)]
  const u=dot(p,east),v=dot(p,north),t=(b.bearing??0)*rad,x=u*Math.cos(t)+v*Math.sin(t),y=-u*Math.sin(t)+v*Math.cos(t)
  return b.amp*Math.exp(-((x/(b.a*rad))**2+(y/(b.b*rad))**2))
}
function surfaceTexture(s:Spec,w:number,h:number,seed:number,dirs:Vec[],lat:Float64Array){
  const N=w*h,wet=new Float64Array(N),shade=new Float64Array(N)
  for(let i=0;i<N;i++){
    const desert=Math.exp(-(((Math.abs(lat[i])-25)/10)**2))
    wet[i]=clip(.5+.45*fbm(dirs[i],2.6,3,seed+31)-.35*desert)
    shade[i]=fbm(dirs[i],4,3,seed+53)
  }
  return {wet,shade}
}
function generateTerrain(s:Spec,w:number,h:number,seed:number,seaFraction:number,cellDeg:number):Terrain{
  const N=w*h,lat=new Float64Array(N),dirs:Vec[]=[]
  for(let i=0;i<N;i++){const c=climateCoordinates(w,h,i);lat[i]=c.lat;dirs.push(dir(c.lat,c.lon))}
  const f=new Float64Array(N),chains=s.chains.map(c=>{
    const a=dir(...c.from),b=dir(...c.to),n=cross(a,b),len=Math.hypot(...n)
    return {a,b,n:[n[0]/len,n[1]/len,n[2]/len] as Vec,width:c.width*rad,height:c.height}
  })
  for(let i=0;i<N;i++){
    const p=dirs[i]
    let v=.45*fbm(p,2.1,5,seed)+.1*fbm(p,9,3,seed+7)
    for(const b of s.blobs)v+=blobValue(p,b)
    f[i]=v
  }
  const order=Array.from({length:N},(_,i)=>i).sort((a,b)=>f[a]-f[b]||a-b)
  const nSea=s.sea&&seaFraction>0?Math.round(seaFraction*N):0
  const bed=new Float64Array(N),depth=new Float64Array(N),lake=new Uint8Array(N),mare=new Float64Array(N)
  const isLand=new Uint8Array(N)
  const {wet,shade}=surfaceTexture(s,w,h,seed,dirs,lat)
  order.forEach((i,pos)=>{
    if(pos<nSea){
      const t=1-pos/nSea,D=s.sea!.depthM
      depth[i]=5+(D-5)*(.97*smooth(.03,.5,t)+.03*t)+D*.04*fbm(dirs[i],5,3,seed+71)*smooth(.2,.6,t)
      depth[i]=Math.max(2,depth[i]);bed[i]=-depth[i]
    }else{
      const q=(pos-nSea)/(N-nSea);isLand[i]=1
      if(nSea>0)bed[i]=2+s.landMaxM*q**s.landGamma+s.roughM*ridged(dirs[i],5,seed+13)*smooth(0,.15,q)
      else{const v=2*q-1;bed[i]=s.landMaxM*Math.sign(v)*Math.abs(v)**s.landGamma+s.roughM*(ridged(dirs[i],5,seed+13)-.35)}
    }
  })
  for(let i=0;i<N;i++){
    if(!isLand[i])continue
    for(const c of chains){
      const d=arcDistance(dirs[i],c.a,c.b,c.n)/c.width
      if(d<3)bed[i]+=c.height*Math.exp(-d*d)*(.65+.35*ridged(dirs[i],7,seed+29))*(nSea>0?smooth(.0,.05,(bed[i]/s.landMaxM)):1)
    }
  }
  if(s.craters>0){
    const rKm=s.radiusM/1e3,count=Math.max(40,Math.min(600,Math.round(N/55)))
    for(let c=0;c<count;c++){
      const lat0=Math.asin(2*hash(c,1,2,seed)-1)/rad,lon0=360*hash(c,3,4,seed)-180,u=hash(c,5,6,seed)
      const Dkm=Math.min(1600,120*(1-u*.995)**(-1/1.8)),R=Dkm/2/rKm
      const depthM=1e3*(Dkm<15?.196*Dkm**1.01:1.044*Dkm**.301),centre=dir(lat0,lon0)
      for(let i=0;i<N;i++){
        const d=angle(dirs[i],centre)/R
        if(d<3)bed[i]+=d<1?-Math.min(7000,depthM)*(1-d*d)**1.3:Math.min(7000,depthM)*(.18*Math.exp(-(((d-1)/.25)**2))+.06*Math.exp(-(d-1)/.8))
      }
    }
    for(const m of s.maria){
      const centre=dir(m.lat,m.lon)
      for(let i=0;i<N;i++){
        const d=angle(dirs[i],centre)/(m.r*rad),k=Math.exp(-(d**4))
        if(k>mare[i])mare[i]=k
        bed[i]=mixTo(bed[i],-1800+140*fbm(dirs[i],6,2,seed+3),k)
      }
    }
  }
  const surface=Float64Array.from(bed)
  for(let i=0;i<N;i++)if(depth[i]>0)surface[i]=0
  // lakes: flat water in land basins, away from coasts and from each other
  if(nSea>0&&s.lakes>0){
    const coastal=(i:number)=>{
      const x=i%w,y=Math.floor(i/w)
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        const yy=y+dy;if(yy<0||yy>=h)continue
        if(!isLand[yy*w+((x+dx+w)%w)])return true
      }
      return false
    }
    const cand:number[]=[]
    for(let i=0;i<N;i++)if(isLand[i]&&bed[i]>40&&bed[i]<1600&&!coastal(i))cand.push(i)
    cand.sort((a,b)=>hash(b,9,9,seed)-hash(a,9,9,seed)||a-b)
    const centres:Vec[]=[],sep=14*rad
    for(const i of cand){
      if(centres.length>=s.lakes)break
      if(centres.some(c=>angle(c,dirs[i])<sep))continue
      centres.push(dirs[i])
      const R=Math.max(2.2+3*hash(i,7,7,seed),.75*cellDeg)*rad
      const inside=[];for(let j=0;j<N;j++)if(isLand[j]&&!depth[j]&&angle(dirs[j],dirs[i])<=R)inside.push(j)
      const level=inside.map(j=>bed[j]).sort((a,b)=>a-b)[Math.floor(.3*(inside.length-1))]
      for(const j of inside){
        if(bed[j]>level&&j!==i)continue
        const d=angle(dirs[j],dirs[i])/R
        depth[j]=Math.max(3,(level-bed[j])+s.lakeDepthM*(1-d*d)+3);surface[j]=level;bed[j]=level-depth[j];lake[j]=1
      }
    }
  }
  return {bed,surface,depth,lake,wet,shade,mare}
}
function customTerrain(s:Spec,w:number,h:number,seed:number,source:NonNullable<ClimateScenarioOptions['topography']>):Terrain{
  const N=w*h,lat=new Float64Array(N),dirs:Vec[]=[],bed=new Float64Array(N)
  if(typeof source!=='function'&&source.length!==N)throw RangeError('Topography must have width*height values')
  for(let i=0;i<N;i++){
    const c=climateCoordinates(w,h,i);lat[i]=c.lat;dirs.push(dir(c.lat,c.lon))
    const z=typeof source==='function'?source(c.lat,c.lon,i):source[i]
    if(!Number.isFinite(z))throw RangeError('Topography value '+i+' is not finite')
    bed[i]=z
  }
  const depth=new Float64Array(N),surface=Float64Array.from(bed)
  if(s.sea)for(let i=0;i<N;i++)if(bed[i]<0){depth[i]=Math.max(1,-bed[i]);surface[i]=0}
  const {wet,shade}=surfaceTexture(s,w,h,seed,dirs,lat)
  return {bed,surface,depth,lake:new Uint8Array(N),wet,shade,mare:new Float64Array(N)}
}

// ---- layers and state ----
function liquidLayers(s:Spec,depth:number){
  const cuts=[s.sea?.mixedM??20,...(s.sea?.cuts??[])],out:number[]=[]
  let prev=0
  for(const c of cuts){
    if(c>=depth-1)break
    if(c-prev>=1){out.push(c-prev);prev=c}
  }
  out.push(depth-prev)
  return out
}
const layer=(depthM:number,substances:Substance[],tidalWm2=0):ClimateLayer=>({depthM,substances,tidalWm2})
const layerMass=(l:ClimateLayer)=>l.substances.reduce((a,m)=>a+m.fraction*m.density,0)*l.depthM

export function climateScenario(kind:ClimateScenarioKind,width:number,height:number,options:ClimateScenarioOptions={}):{world:ClimateWorld;state:ClimateState}{
  if(!CLIMATE_SCENARIO_KINDS.includes(kind))throw RangeError('Unknown climate scenario '+kind)
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<4||height<2)throw RangeError('Climate grid needs integer width>=4 and height>=2')
  const {seed:rawSeed=1,topography,seaFraction,dailyMean,meanSurfaceK}=options
  if(!Number.isInteger(rawSeed))throw RangeError('Seed must be an integer')
  if(seaFraction!==undefined&&!(seaFraction>=0&&seaFraction<=.95))throw RangeError('seaFraction must lie in [0,0.95]')
  if(meanSurfaceK!==undefined&&!(meanSurfaceK>0&&Number.isFinite(meanSurfaceK)))throw RangeError('meanSurfaceK must be positive')
  const s=spec(kind),seed=rawSeed*1000+CLIMATE_SCENARIO_KINDS.indexOf(kind)*7+3,N=width*height
  const terrain=topography?customTerrain(s,width,height,seed,topography)
    :generateTerrain(s,width,height,seed,seaFraction??s.sea?.fraction??0,360/width)
  const air=s.pressurePa>0,g=s.gravity
  // planet
  const gasK=meanSurfaceK??s.meanK??(s.pressurePa>0?1000:255)
  const gases=gasMix(s.gas,s.pressurePa,g,gasK,s.irDepth,s.swDepth)
  const planet:PlanetClimate={orbit:{...s.orbit},radiusM:s.radiusM,gravity:g,yearS:s.yearS,solarDayS:s.solarDayS,rotationS:s.rotationS,
    initialLongitudeDeg:s.initialLongitudeDeg,dailyMean:dailyMean??s.dailyMean,pressurePa:s.pressurePa,gases,hazeDepth:s.hazeDepth,
    cloudAlbedo:s.cloudAlbedo,cloudOpacity:s.cloudOpacity,sensibleWm2K:s.sensibleWm2K,evaporationS:s.evaporationS,
    precipitationS:s.precipitationS,airMixM2s:s.airMixM2s,oceanMixM2s:s.oceanMixM2s,windMs:s.windMs,currentMs:s.currentMs,
    iceFlowM2s:s.iceFlowM2s,maxStepS:s.maxStepS}
  const cpAir=gases.reduce((a,x)=>a+x.fraction*x.heatCapacity,0),mass=air?s.pressurePa/g:0
  // annual-mean insolation per cell
  const locked=s.solarDayS===null,probe:PlanetClimate={...planet,dailyMean:!locked}
  const Q=new Float64Array(N),lat=new Float64Array(N),lon=new Float64Array(N),K=12
  for(let i=0;i<N;i++){const c=climateCoordinates(width,height,i);lat[i]=c.lat;lon[i]=c.lon}
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=y*width+x
    if(!locked&&x>0){Q[i]=Q[y*width];continue}
    let sum=0
    for(let k=0;k<K;k++)sum+=climateSun(probe,lat[i],lon[i],(k+.5)/K*s.yearS)
    Q[i]=sum/K
  }
  // surface kind per cell
  const vol=s.volatile
  const baseAlbedo=(i:number)=>terrain.depth[i]>0?s.oceanAlbedo:
    clip(s.landAlbedo+s.albedoSpread*terrain.shade[i]-(kind==='airless'?.05*terrain.mare[i]:0)+
      (kind==='earth'||kind==='cryogenian'||kind==='huronian'?.12*Math.exp(-(((Math.abs(lat[i])-25)/10)**2))*(1-terrain.wet[i]):0),.02,.9)
  // first radiative guess, then ice albedo feedback once
  const tauIr=air?opticalDepth(gases,s.pressurePa,g,'infraredM2kg'):0
  const emis=(i:number)=>terrain.depth[i]>0?s.oceanEmissivity:s.landEmissivity
  const guess=(albedo:(i:number)=>number)=>{
    const T=new Float64Array(N)
    for(let i=0;i<N;i++){
      const A=s.cloudAlbedo+(1-s.cloudAlbedo)*albedo(i)
      T[i]=((1-A)*Q[i]*(1+.75*tauIr)/(sigma*emis(i)))**.25
    }
    return T
  }
  let T=guess(baseAlbedo)
  if(vol){
    const first=T
    T=guess(i=>{const v=vol(terrain.depth[i]>0&&!terrain.lake[i]);return first[i]<v.meltingK-2?Math.max(baseAlbedo(i),v.iceAlbedo*.8):baseAlbedo(i)})
  }
  const mean0=T.reduce((a,x)=>a+x,0)/N
  for(let i=0;i<N;i++)T[i]=mean0+(T[i]-mean0)*(1-s.redistribution)
  const mean1=T.reduce((a,x)=>a+x,0)/N
  const target=meanSurfaceK??s.meanK
  const scale=target?target/mean1:s.meanRatio
  for(let i=0;i<N;i++)T[i]=Math.max(s.minK,T[i]*scale)
  const lapse=air?s.lapseFactor*g/cpAir:0
  const Ts=new Float64Array(N)
  for(let i=0;i<N;i++){
    const z=terrain.depth[i]>0&&!terrain.lake[i]?0:Math.max(0,terrain.surface[i])
    Ts[i]=Math.max(.6*T[i],T[i]-lapse*z,s.minK*.5)
  }
  const meltK=vol?vol(false).meltingK:0
  const columns:ClimateColumn[]=[],states:ClimateState['columns']=[]
  let tauMin=Infinity
  for(let i=0;i<N;i++){
    const wet=terrain.wet[i]
    let ocean=terrain.depth[i]>0,depth=terrain.depth[i],surface=terrain.surface[i]
    if(!ocean&&s.liquidByTemperature&&Ts[i]>=meltK){
      ocean=true;depth=Math.max(5,s.sea!.depthM*smooth(0,.6,(Ts[i]-meltK)/300));surface=0
    }
    const lakeCol=terrain.lake[i]===1
    const v=vol?vol(ocean&&!lakeCol):null
    const alb=ocean?s.oceanAlbedo:baseAlbedo(i)
    const Tt=Ts[i]
    let layers:ClimateLayer[],temps:number[],liquid=0,ice=0
    if(ocean){
      const thick=liquidLayers(s,depth)
      layers=thick.map(d=>layer(d,mix([[s.liquid,1]])))
      const m0=layerMass(layers[0]),Tm=v?.meltingK??0
      let T0=Tt
      if(v&&Tt<Tm){
        const dT=Tm-Tt,h0=.3+.25*dT+.02*dT*dT
        ice=Math.min(m0,v.iceDensity*h0);liquid=Math.max(0,m0-ice)
        T0=liquid>0?Tm:Tt
      }else liquid=v?m0:0
      const Tdeep=s.deepK?Math.min(T0,s.deepK):T0
      temps=[];let z=0
      thick.forEach(d=>{temps.push(Tdeep+(T0-Tdeep)*Math.exp(-(z+d/2)/700));z+=d})
      temps[0]=T0
      layers.push(layer(20,s.sediment),layer(200,mix([[s.crust,1]]),s.tidalBottom))
      const tb=temps[temps.length-1]
      temps.push(tb+.2,tb+.5)
    }else{
      const frozen=!!v&&Tt<v.meltingK
      layers=s.landLayersM.map((d,k)=>layer(d,s.land(k,wet,frozen),k===s.landLayersM.length-1?s.tidalBottom:0))
      const W=v?s.landWaterKg*(.1+.9*wet):0
      let sheet=0
      if(v&&frozen&&s.iceSheets)sheet=v.iceDensity*Math.min(3200,38*Math.max(0,v.meltingK-3-Tt))*(.25+.75*wet)
      if(frozen){ice=W+sheet}else liquid=W
      const T0=Math.min(Tt,frozen?v!.meltingK:Infinity)
      const b=s.basalLand
      temps=[];let z=0
      s.landLayersM.forEach((d,k)=>{
        const b0=bulkProperties(layers[k].substances).conductivity
        temps.push(T0+b*(z+d/2)/Math.max(b0,.05));z+=d
      })
    }
    layers.forEach(l=>{
      const b=bulkProperties(l.substances)
      tauMin=Math.min(tauMin,b.capacity*l.depthM*l.depthM/(2*Math.max(b.conductivity,1e-6)))
    })
    const vaporSat=v&&air?Math.min(.5*mass,(ocean?s.humidityOcean:s.humidityLand)*saturation(v,Tt)/g*s.vaporScale):0
    columns.push({elevationM:surface,albedo:alb,emissivity:ocean?s.oceanEmissivity:s.landEmissivity,layers,ocean,volatile:v,
      basalWm2:ocean?s.basalOcean:s.basalLand,weatherability:ocean?s.weather*.05:s.weather*(.5+wet)*(1+clip(terrain.bed[i]/4000))})
    states.push({temperatureK:temps,airK:Math.max(1,air?Tt-1:Tt),liquid,ice,vapor:vaporSat})
  }
  const stable=Math.max(1,Math.min(s.maxStepS,.5*tauMin))
  planet.maxStepS=Math.max(1,stable)
  return {world:{width,height,planet,columns},state:{timeS:0,columns:states}}
}
