// Illustrative nucleus. No source fit, corona or host galaxy.
import {blandfordZnajekDiagnostics,buildThinDisk,prepareDiskSpectrum,eddingtonPowerW,kerrShadow} from '../../src/physics/relativity'

const massKg=1.98847e38, spin=.8, inflowKgS=2e22, inclinationRad=Math.PI/3
const disk=buildThinDisk({massKg,spin,inflowKgS,outerRadius:1e4,rings:4096})
const silhouette=kerrShadow(spin,inclinationRad)
const alpha=[-12,-6,0,6,12], beta=alpha.map(()=>-4)
const screen=prepareDiskSpectrum(disk,{inclinationRad,startRadius:1e6},alpha,beta)
const nuObsHz=Float64Array.of(3e14,6e14,1.2e15,2.4e15)
const intensity=new Float64Array(alpha.length*nuObsHz.length)
screen.spectrumInto(nuObsHz,intensity)
const rays=screen.samples.map((sample,j)=>({alpha:alpha[j],beta:beta[j],...sample,
  intensityWm2HzSr:Array.from(intensity.subarray(j*nuObsHz.length,(j+1)*nuObsHz.length))}))
const eddingtonW=eddingtonPowerW(massKg)
// Independent horizon-field scenarios. Do not add mechanical power to observed light.
const jetPowerScenarios=[0,0.01,0.02].map(horizonFieldT=>{
  const bz=blandfordZnajekDiagnostics({massKg,spin,massAccretionRateKgS:inflowKgS,horizonFieldT})
  return {horizonFieldT,electromagneticPowerW:bz.powerW,efficiency:bz.accretion?.efficiency,
    dimensionlessFluxGaussian:bz.accretion?.dimensionlessFluxGaussian}
})
const radii=[disk.innerRadius,disk.peakRadius,20,100,1000,disk.outerRadius]
console.log(JSON.stringify({
  inputs:{massKg,spin,inflowKgS,inclinationRad,nuObsHz:Array.from(nuObsHz)},
  rays,diskPowerW:disk.powerW,eddingtonW,eddingtonRatio:disk.powerW/eddingtonW,
  efficiencyAtInfiniteOuterEdge:disk.efficiency,
  jetPowerScenarios,
  vacuumShadowHalfHeightAtAlphaZero:silhouette.halfHeight(0),
  rings:radii.map(radius=>({radius,temperatureK:disk.temperatureK(radius),
    localFluxWm2:disk.fluxWm2(radius),zeroAxialMomentumFrequencyRatio:disk.frequencyRatio(radius,0)}))
},null,2))
