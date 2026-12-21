// Illustrative radio-quiet nucleus. No source fit, jet, corona or host galaxy.
import {buildThinDisk,createDiskScreen,eddingtonPowerW,kerrShadow} from '../../src/physics/relativity'

const massKg=1.98847e38, spin=.8, inflowKgS=2e22, inclinationRad=Math.PI/3
const disk=buildThinDisk({massKg,spin,inflowKgS,outerRadius:1e4,rings:4096})
const silhouette=kerrShadow(spin,inclinationRad)
const screen=createDiskScreen({...disk,inclinationRad,startRadius:1e6})
const rays=[-12,-6,0,6,12].map(alpha=>{
  const beta=-4
  const {hit,status,angularMomentum,maxInvariantError}=screen.trace(alpha,beta)
  if (!hit) return {alpha,beta,status,maxInvariantError}
  const frequencyRatio=disk.frequencyRatio(hit.radius,angularMomentum)
  return {alpha,beta,status,maxInvariantError,radius:hit.radius,frequencyRatio,
    redshiftedTemperatureK:frequencyRatio*disk.temperatureK(hit.radius)}
})
const eddingtonW=eddingtonPowerW(massKg)
const radii=[disk.innerRadius,disk.peakRadius,20,100,1000,disk.outerRadius]
console.log(JSON.stringify({
  inputs:{massKg,spin,inflowKgS,inclinationRad},
  rays,diskPowerW:disk.powerW,eddingtonW,eddingtonRatio:disk.powerW/eddingtonW,
  efficiencyAtInfiniteOuterEdge:disk.efficiency,
  vacuumShadowHalfHeightAtAlphaZero:silhouette.halfHeight(0),
  rings:radii.map(radius=>({radius,temperatureK:disk.temperatureK(radius),
    localFluxWm2:disk.fluxWm2(radius),zeroAxialMomentumFrequencyRatio:disk.frequencyRatio(radius,0)}))
},null,2))
