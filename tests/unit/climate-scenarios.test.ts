import {test,expect} from 'bun:test'
import {CLIMATE_SCENARIO_KINDS,climateScenario,climateScenarioProvenance,type ClimateScenarioKind} from '../../src/simulation/climateScenarios'
import {climateBudget,climateCoordinates,type ClimateWorld,type ClimateState} from '../../src/simulation/planetClimate'

const W=96,H=48
const cache=new Map<string,{world:ClimateWorld;state:ClimateState}>()
const make=(kind:ClimateScenarioKind)=>{
  if(!cache.has(kind))cache.set(kind,climateScenario(kind,W,H))
  return cache.get(kind)!
}
const gasDepth=(w:ClimateWorld,key:'infraredM2kg'|'shortwaveM2kg')=>
  w.planet.gases.reduce((a,x)=>a+x.fraction*x[key],0)*w.planet.pressurePa/w.planet.gravity
const mean=(a:number[])=>a.reduce((x,y)=>x+y,0)/a.length

test('every scenario validates against the climate model and conserves finite inventories',()=>{
  for(const kind of CLIMATE_SCENARIO_KINDS){
    const {world,state}=make(kind)
    expect(world.columns.length).toBe(W*H)
    expect(state.columns.length).toBe(W*H)
    const b=climateBudget(world,state)
    for(const v of Object.values(b))expect(Number.isFinite(v)).toBe(true)
    expect(world.planet.maxStepS).toBeGreaterThan(0)
    const atmosphere=world.planet.pressurePa
    const sum=world.planet.gases.reduce((a,x)=>a+x.fraction,0)
    if(atmosphere>0)expect(Math.abs(sum-1)).toBeLessThan(1e-12)
    else expect(world.planet.gases.length).toBe(0)
    state.columns.forEach((q,i)=>{
      expect(q.temperatureK.length).toBe(world.columns[i].layers.length)
      expect(q.temperatureK.every(t=>t>0&&Number.isFinite(t))).toBe(true)
    })
  }
})

test('earth gas optical depths and mass follow the stated targets',()=>{
  const {world}=make('earth'),p=world.planet
  expect(gasDepth(world,'infraredM2kg')).toBeCloseTo(1.6,9)
  expect(gasDepth(world,'shortwaveM2kg')).toBeCloseTo(.1,9)
  expect(p.pressurePa).toBe(101325)
  expect(p.pressurePa/p.gravity).toBeGreaterThan(10300)
  const frac=Object.fromEntries(p.gases.map(x=>[x.id,x.fraction]))
  expect(frac.N2).toBeGreaterThan(.74)
  expect(frac.O2).toBeGreaterThan(.22)
  expect(frac.CO2).toBeGreaterThan(5e-4)
  expect(p.orbit.solarConstantWm2).toBeCloseTo(1360.8,1)
})

test('earth geography has the requested land fraction, mountains and inland lakes',()=>{
  const {world,state}=make('earth')
  const sea=world.columns.filter(c=>c.ocean&&c.elevationM===0).length/(W*H)
  expect(sea).toBeGreaterThan(.69)
  expect(sea).toBeLessThan(.73)
  const lakes=world.columns.filter(c=>c.ocean&&c.elevationM>0)
  expect(lakes.length).toBeGreaterThan(2)
  expect(lakes.every(c=>c.volatile?.meltingK===273.15)).toBe(true)
  const heights=world.columns.filter(c=>!c.ocean).map(c=>c.elevationM)
  expect(Math.max(...heights)).toBeGreaterThan(3500)
  expect(Math.max(...heights)).toBeLessThan(9000)
  const seas=world.columns.filter(c=>c.ocean&&c.elevationM===0)
  expect(seas.every(c=>c.volatile?.meltingK===271.35)).toBe(true)
  // mean sea-level temperature is calibrated; hot tropics and cold poles; ice at the pole
  expect(Math.abs(climateBudget(world,state).meanK-288.15)).toBeLessThan(3)
  const polar=world.columns.map((c,i)=>({c,q:state.columns[i],lat:climateCoordinates(W,H,i).lat}))
  const north=polar.filter(x=>x.lat>70),eq=polar.filter(x=>Math.abs(x.lat)<10)
  expect(mean(eq.map(x=>x.q.temperatureK[0]))).toBeGreaterThan(mean(north.map(x=>x.q.temperatureK[0]))+25)
  expect(polar.some(x=>x.lat<-70&&x.q.ice>1e5)).toBe(true)
  // vapor is finite and larger in the warm tropics
  const vapor=state.columns.map(q=>q.vapor)
  expect(vapor.every(Number.isFinite)).toBe(true)
  expect(mean(vapor)).toBeGreaterThan(5)
  expect(mean(vapor)).toBeLessThan(60)
  expect(mean(eq.map(x=>x.q.vapor))).toBeGreaterThan(mean(north.map(x=>x.q.vapor)))
})

test('titan holds methane lakes in polar basins under a cold dense nitrogen atmosphere',()=>{
  const {world,state}=make('titan')
  expect(world.planet.pressurePa).toBe(146700)
  expect(gasDepth(world,'infraredM2kg')).toBeCloseTo(.9,9)
  expect(world.planet.hazeDepth).toBeGreaterThan(1)
  const lakes=world.columns.map((c,i)=>({c,lat:climateCoordinates(W,H,i).lat})).filter(x=>x.c.ocean)
  expect(lakes.length).toBeGreaterThan(40)
  expect(lakes.length/(W*H)).toBeLessThan(.06)
  expect(lakes.filter(x=>Math.abs(x.lat)>55).length/lakes.length).toBeGreaterThan(.7)
  expect(lakes.every(x=>x.c.volatile?.id==='CH4')).toBe(true)
  const t=state.columns.map(q=>q.temperatureK[0])
  expect(Math.min(...t)).toBeGreaterThan(80)
  expect(Math.max(...t)).toBeLessThan(105)
  expect(state.columns.some(q=>q.vapor>100)).toBe(true)
  expect(world.planet.gravity).toBeCloseTo(1.352,3)
})

test('airless world has no gas, no condensables and day-side heating of the regolith only through the surface',()=>{
  const {world,state}=make('airless')
  expect(world.planet.pressurePa).toBe(0)
  expect(world.planet.gases).toEqual([])
  expect(world.columns.every(c=>c.volatile===null&&!c.ocean)).toBe(true)
  expect(state.columns.every(q=>q.liquid+q.ice+q.vapor===0)).toBe(true)
  const lat=(i:number)=>climateCoordinates(W,H,i).lat
  const eq=state.columns.filter((_,i)=>Math.abs(lat(i))<10).map(q=>q.temperatureK[0])
  const pole=state.columns.filter((_,i)=>Math.abs(lat(i))>75).map(q=>q.temperatureK[0])
  expect(mean(eq)).toBeGreaterThan(mean(pole)+40)
  expect(world.planet.dailyMean).toBe(false)
  const z=world.columns.map(c=>c.elevationM)
  expect(Math.min(...z)).toBeLessThan(-1500)
  expect(Math.max(...world.columns.map(c=>c.albedo))).toBeLessThan(.2)
  // dark maria are darker than highlands
  expect(Math.min(...world.columns.map(c=>c.albedo))).toBeLessThan(.1)
  expect(world.planet.maxStepS).toBeLessThan(600.01)
})

test('cryogenian ocean is mostly ice-covered and the world is cold and faint-sun',()=>{
  const {world,state}=make('cryogenian')
  expect(world.planet.orbit.solarConstantWm2).toBeLessThan(1330)
  expect(gasDepth(world,'infraredM2kg')).toBeLessThan(1.6)
  const oceans=world.columns.map((c,i)=>({c,q:state.columns[i]})).filter(x=>x.c.ocean)
  expect(oceans.filter(x=>x.q.ice>0).length/oceans.length).toBeGreaterThan(.9)
  expect(climateBudget(world,state).meanK).toBeLessThan(255)
  expect(world.planet.solarDayS!).toBeCloseTo(21.9*3600,3)
  // continents are confined to the low and mid latitudes
  const land=world.columns.map((c,i)=>({c,lat:climateCoordinates(W,H,i).lat})).filter(x=>!x.c.ocean)
  expect(mean(land.map(x=>Math.abs(x.lat)))).toBeLessThan(40)
})

test('huronian world has a fainter sun, stronger greenhouse and haze',()=>{
  const {world}=make('huronian')
  expect(world.planet.orbit.solarConstantWm2).toBeLessThan(1200)
  expect(world.planet.orbit.solarConstantWm2).toBeGreaterThan(1050)
  expect(gasDepth(world,'infraredM2kg')).toBeCloseTo(2.4,9)
  expect(world.planet.hazeDepth).toBeGreaterThan(0)
  const land=world.columns.filter(c=>!c.ocean).length/(W*H)
  expect(land).toBeGreaterThan(.12)
  expect(land).toBeLessThan(.2)
})

test('lava world is tidally locked with a dayside magma ocean and a cold nightside',()=>{
  const {world,state}=make('lava')
  expect(world.planet.solarDayS).toBeNull()
  expect(world.planet.rotationS).toBe(world.planet.yearS)
  const cells=world.columns.map((c,i)=>({c,q:state.columns[i],c2:climateCoordinates(W,H,i)}))
  const magma=cells.filter(x=>x.c.ocean)
  expect(magma.length).toBeGreaterThan(W*H*.05)
  expect(magma.every(x=>Math.abs(x.c2.lon)<110&&x.q.temperatureK[0]>=1500)).toBe(true)
  const night=cells.filter(x=>Math.abs(x.c2.lon)>150)
  expect(mean(night.map(x=>x.q.temperatureK[0]))).toBeLessThan(500)
  expect(magma.some(x=>x.q.vapor>0&&Number.isFinite(x.q.vapor))).toBe(true)
  expect(magma.every(x=>x.q.vapor<.5*world.planet.pressurePa/world.planet.gravity)).toBe(true)
})

test('generation is deterministic, seeded and leaves options untouched',()=>{
  const a=climateScenario('earth',32,16,{seed:5}),b=climateScenario('earth',32,16,{seed:5}),c=climateScenario('earth',32,16,{seed:6})
  expect(JSON.stringify(a)).toBe(JSON.stringify(b))
  expect(a.world.columns.map(x=>x.elevationM)).not.toEqual(c.world.columns.map(x=>x.elevationM))
  const topo=new Float64Array(32*16).map((_,i)=>(i%32<16?-2000:1500))
  const copy=Float64Array.from(topo),options={topography:topo,seed:2}
  climateScenario('earth',32,16,options)
  expect(topo).toEqual(copy)
  expect(options).toEqual({topography:topo,seed:2})
})

test('custom topography replaces generated terrain through an equal-area grid',()=>{
  const seen:number[][]=[]
  const {world}=climateScenario('earth',16,8,{topography:(lat,lon,i)=>{seen.push([lat,lon,i]);return lon<0?-3000:800}})
  seen.forEach(([lat,lon,i])=>{
    const c=climateCoordinates(16,8,i)
    expect(lat).toBeCloseTo(c.lat,12)
    expect(lon).toBeCloseTo(c.lon,12)
  })
  world.columns.forEach((c,i)=>{
    const west=climateCoordinates(16,8,i).lon<0
    expect(c.ocean).toBe(west)
    expect(c.elevationM).toBe(west?0:800)
  })
  expect(world.columns.find(c=>c.ocean)!.layers.reduce((a,l)=>a+l.depthM,0)).toBeGreaterThan(3000)
  const array=climateScenario('airless',16,8,{topography:new Array(128).fill(123)})
  expect(array.world.columns.every(c=>c.elevationM===123&&!c.ocean)).toBe(true)
})

test('invalid inputs are rejected',()=>{
  expect(()=>climateScenario('earth',3,8)).toThrow(RangeError)
  expect(()=>climateScenario('earth',8,1)).toThrow(RangeError)
  expect(()=>climateScenario('earth',8.5,4)).toThrow(RangeError)
  expect(()=>climateScenario('mars' as ClimateScenarioKind,8,4)).toThrow(RangeError)
  expect(()=>climateScenario('earth',8,4,{topography:[1,2,3]})).toThrow(RangeError)
  expect(()=>climateScenario('earth',8,4,{topography:()=>NaN})).toThrow(RangeError)
  expect(()=>climateScenario('earth',8,4,{seaFraction:1})).toThrow(RangeError)
})

test('options override sea fraction, daily mean and mean temperature',()=>{
  const {world,state}=climateScenario('earth',48,24,{seaFraction:.4,dailyMean:false,meanSurfaceK:300})
  expect(world.planet.dailyMean).toBe(false)
  const sea=world.columns.filter(c=>c.ocean&&c.elevationM===0).length/(48*24)
  expect(sea).toBeGreaterThan(.38)
  expect(sea).toBeLessThan(.42)
  expect(Math.abs(climateBudget(world,state).meanK-300)).toBeLessThan(8)
})

test('provenance labels sourced, authored and illustrative values for every scenario',()=>{
  for(const kind of CLIMATE_SCENARIO_KINDS){
    const p=climateScenarioProvenance(kind)
    expect(p.kind).toBe(kind)
    expect(p.entries.some(e=>e.status==='authored')).toBe(true)
    expect(p.entries.some(e=>e.status==='illustrative')).toBe(true)
    expect(p.entries.every(e=>e.parameter&&e.note)).toBe(true)
  }
  expect(climateScenarioProvenance('earth').entries.some(e=>e.status==='sourced')).toBe(true)
  expect(climateScenarioProvenance('lava').entries.some(e=>e.status==='sourced')).toBe(false)
})
