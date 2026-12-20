import {climateSunGrid,climateCoordinates,climateSun,type PlanetClimate} from '../src/simulation/planetClimate'
import {requireMedian} from '../src/perf/stats'
const width=720,height=360
for(const dailyMean of [true,false]){
const planet={dailyMean,solarDayS:86400,initialLongitudeDeg:17,yearS:31557600,orbit:{solarConstantWm2:1361,obliquityDeg:23.44,eccentricity:.0167,perihelionLongitudeDeg:283}} as PlanetClimate
function direct(t:number,output=new Float64Array(width*height)){
  for(let i=0;i<output.length;i++){
    const {lat,lon}=climateCoordinates(width,height,i)
    output[i]=climateSun(planet,lat,lon,t)
  }
  return output
}
const slow:number[]=[],fast:number[]=[],reference=new Float64Array(width*height),target=reference.slice()
for(let k=0;k<=8;k++){
  const t=3512007*k
  const start=performance.now(),a=direct(t,reference),split=performance.now()
  const b=climateSunGrid({width,height,planet},t,target),end=performance.now()
  if(a.some((v,i)=>v!==b[i]))throw Error('Insolation mismatch')
  if(k){slow.push(split-start);fast.push(end-split)}
}
console.log({dailyMean,width,height,directMs:requireMedian(slow),gridMs:requireMedian(fast),ratio:requireMedian(slow)/requireMedian(fast)})
}
