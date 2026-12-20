import {test,expect} from 'bun:test'
import {climateScenario,climateSunGrid,climateSun,climateCoordinates,rotatingStar,stepIrradiatedClimate,
  stepClimateSystem,illustrativeCarbonCycle,createClimateChemistry,stepClimate,advanceClimate,stellarScenario} from '../../src/simulation/climateSystem'

test('irradiance scales as inverse square and modulates receiver without overwriting orbit',()=>{
  const {world,state}=climateScenario('earth',12,6)
  const d=1.496e11,a=rotatingStar({},d),b=rotatingStar({},2*d)
  expect(a(0)/b(0)).toBeCloseTo(4,10)
  const old=world.planet.orbit.solarConstantWm2
  const near=stepIrradiatedClimate(world,state,1,a),far=stepIrradiatedClimate(world,state,1,b)
  expect(near.netMeanWm2).toBeGreaterThan(far.netMeanWm2)
  expect(world.planet.orbit.solarConstantWm2).toBe(old)
})
test('all scenario columns accept transport and finite heat budgets',()=>{
  for(const kind of ['earth','airless','titan','huronian','cryogenian','lava','star'] as const){
    const {world,state}=kind==='star'?stellarScenario(24,12):climateScenario(kind,24,12)
    const step=stepClimate(world,state,world.planet.maxStepS)
    const r=advanceClimate(world,state,3*step.dt)
    expect(Math.abs(r.volatileResidualKgM2)).toBeLessThan(1e-6)
    expect(Math.abs(r.energyResidualJm2)).toBeLessThan(1e-12*Math.abs(r.budget.energyJm2)+.01)
  }
})
test('daily and synchronous sunlight match the scalar reference exactly',()=>{
  for(const kind of ['earth','lava'] as const){
    const {world}=climateScenario(kind,24,12)
    const out=new Float64Array(288)
    expect(climateSunGrid(world,12,out)).toBe(out)
    out.forEach((v,i)=>{
      const {lat,lon}=climateCoordinates(24,12,i)
      expect(v).toBe(climateSun(world.planet,lat,lon,12))
    })
  }
})
test('carbon forcing uses the actual accepted time and is added once',()=>{
  const {world,state}=climateScenario('earth',12,6)
  const c=createClimateChemistry(illustrativeCarbonCycle())
  c.addExternal('co2',c.state().reservoirs.co2)
  const base=stepClimate(world,state,1e8)
  const r=stepClimateSystem(world,state,1e8,c)
  expect(r.forcingWm2).toBeGreaterThan(0)
  expect(r.climate.netMeanWm2-base.netMeanWm2).toBeCloseTo(r.forcingWm2,8)
  expect(c.state().timeYr*31557600).toBeCloseTo(r.climate.dt,6)
})
