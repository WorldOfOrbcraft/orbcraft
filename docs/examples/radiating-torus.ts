// Dimensionless short-run experiment. The magnetic loop is the only seed;
// no imposed jet, horizon power or artificial momentum source.
import {
  createKerrTorus,initializeKerrTorus,measureKerrTorusHorizonFlux,measureKerrTorusFlux,
  KerrFluid3D,idealGasEos3D,MultigroupKerrRadiation3D,constantOpacityModel,
} from '../../src/physics/relativity'

const torus=createKerrTorus({mass:1,spin:0.8,innerRadius:8,pressureMaximumRadius:12,
  gamma:4/3,magneticAmplitude:0.08,atmosphere:{density:1e-4,pressure:1e-6}})
const fluid=new KerrFluid3D({
  metric:torus.metric,eos:idealGasEos3D(torus.gamma),
  domain:{x1:[1.5,26.5],x2:[0.35,Math.PI-0.35],x3:[0,2*Math.PI]},
  cells:[28,12,4],boundary:{x3:{low:{kind:'periodic'},high:{kind:'periodic'}}},
  integrator:'rk2',reconstruction:'constant',cfl:0.15,
})
initializeKerrTorus(fluid,torus)
const model=(kappaA:number)=>constantOpacityModel({
  kappaA,kappaS:0.1,temperatureScale:1e9,radiationConstant:1e-31,
})
const run=new MultigroupKerrRadiation3D(fluid,[
  {lowerHz:0,upperHz:1e16,thermal:model(0.5)},
  {lowerHz:1e16,upperHz:Infinity,thermal:model(0.05)},
],()=>({E:1e-9,fx:0,fy:0,fz:0}),[false,false,true])
const sample=()=>({
  time:fluid.time,horizon:measureKerrTorusHorizonFlux(fluid,torus),
  polar:measureKerrTorusFlux(fluid,12,Math.PI/4),
  bands:run.energyBudgets(),equatorialStress:run.matterProjection(11,5,0),
})
const before=sample()
for(let i=0;i<3;i++) run.step()
const after=sample()
const {maxDivergenceB,recoveryFailures,floorCells,radiationTotals}=fluid.diagnostics()
const mismatch=after.bands.reduce((sum,b)=>sum+b.toMatter,0)-radiationTotals.energy
if (!(Math.abs(mismatch)<1e-12 && maxDivergenceB<1e-12 && !recoveryFailures && !floorCells))
  throw new Error('Torus budget or primitive recovery check failed')
console.log(JSON.stringify({before,after,mismatch,maxDivergenceB,recoveryFailures,floorCells},null,2))
