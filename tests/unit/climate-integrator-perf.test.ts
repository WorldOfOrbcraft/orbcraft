import {expect,test} from 'bun:test'
import {strict as assert} from 'node:assert'
import {advanceClimate,climateBudget,stepClimate,type ClimateDriver,type ClimateState,type ClimateWorld} from '../../src/simulation/planetClimate'
import {climateScenario} from '../../src/simulation/climateScenarios'

function reference(world:ClimateWorld,input:ClimateState,durationS:number,driver?:ClimateDriver){
  const start=climateBudget(world,input),end=input.timeS+durationS
  let state=input,steps=0,forcingJm2=0
  while(state.timeS<end){
    const step=stepClimate(world,state,end-state.timeS,driver)
    state=step.state
    forcingJm2+=step.netMeanWm2*step.dt
    steps++
  }
  const budget=climateBudget(world,state)
  return {state,steps,budget,forcingJm2,energyResidualJm2:budget.energyJm2-start.energyJm2-forcingJm2,
    volatileResidualKgM2:budget.volatileKgM2-start.volatileKgM2}
}

for(const kind of ['earth','titan','airless'] as const)test(`${kind} prepared prefixes reproduce each explicit step and close budgets`,()=>{
  const {world,state}=climateScenario(kind,12,6,{dailyMean:kind==='earth'})
  const initial=structuredClone(state)
  const stepS=32
  world.planet.maxStepS=stepS
  const originalWorld=structuredClone(world)
  let prefix=state
  for(let i=1;i<=12;i++){
    prefix=stepClimate(world,prefix,stepS).state
    const duration=prefix.timeS-state.timeS
    const result=advanceClimate(world,state,duration)
    assert.deepStrictEqual(result,reference(world,state,duration))
    assert.deepStrictEqual(result.state,prefix)
    expect(result.steps).toBe(i)
    expect(Math.abs(result.energyResidualJm2/result.budget.energyJm2)).toBeLessThan(1e-12)
    expect(Math.abs(result.volatileResidualKgM2)).toBeLessThan(1e-9)
  }
  const duration=11.125*stepS
  const a=advanceClimate(world,state,duration),b=advanceClimate(world,state,duration)
  assert.deepStrictEqual(a,reference(world,state,duration))
  a.state.columns[0].temperatureK[0]=1
  assert.deepStrictEqual(b,reference(world,state,duration))
  assert.deepStrictEqual(state,initial)
  assert.deepStrictEqual(world,originalWorld)
  expect(()=>advanceClimate(world,state,duration,undefined,2)).toThrow('Climate substep budget exceeded')
})

test('driver path preserves edits at the same step boundaries and passes fresh column states',()=>{
  function run(integrate:typeof reference){
    const {world,state}=climateScenario('earth',8,4)
    const lastColumn:ClimateState['columns'][number][]=[]
    const driver:ClimateDriver=(i,_lat,_lon,time,column)=>{
      if(i===0){
        lastColumn.push(column)
        world.planet.hazeDepth+=.005
        world.planet.windMs+=.1
        world.columns[1].layers[0].depthM*=1.01
        world.columns[1].albedo=.25
        world.columns[2].elevationM+=1
      }
      return {sunlight:.9,airWm2:Math.cos(time),oceanStream:i/2}
    }
    const result=integrate(world,state,6.25*world.planet.maxStepS,driver)
    expect(new Set(lastColumn).size).toBe(result.steps)
    expect(lastColumn[0]).toBe(state.columns[0])
    expect(result.state.columns[0]).not.toBe(lastColumn.at(-1))
    return {result,world,lastColumn}
  }
  assert.deepStrictEqual(run(advanceClimate),run(reference))
})
