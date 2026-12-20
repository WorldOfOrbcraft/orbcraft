import {test,expect} from 'bun:test'
import {giantColumnProfile,giantJets,stepGiant,giantScenario,giantDiagnostics,advanceGiant} from '../../src/simulation/giantClimate'
for(const [kind,body] of [['gas','jupiter'],['gas','saturn'],['ice','uranus'],['ice','neptune']] as const){
  test(body+' pressure layering, jets and interior energy source',()=>{
    const {world,state}=giantScenario(kind,8,4,{body,levels:16})
    const p=giantColumnProfile(world,state,5)
    expect(p.temperatureK).toHaveLength(16)
    expect(p.densityKgM3.every(v=>Number.isFinite(v)&&v>0)).toBe(true)
    for(let i=1;i<16;i++){
      expect(p.heightM[i]).toBeLessThan(p.heightM[i-1])
      expect(p.pressurePa[i]).toBeGreaterThan(p.pressurePa[i-1])
    }
    expect(giantJets(world,state).uMs.flat().every(Number.isFinite)).toBe(true)
    const before=stepGiant(world,state,1)
    world.giant.internalWm2+=1
    const after=stepGiant(world,state,1)
    expect(after.netMeanWm2-before.netMeanWm2).toBeCloseTo(1,10)
    expect(()=>giantColumnProfile(world,state,32)).toThrow()
  })
}
for(const kind of ['gas','ice'] as const){
  test(kind+' conserves energy and condensables over multiple rotations',()=>{
    const {world,state}=giantScenario(kind,8,6,{levels:16})
    const original=structuredClone(state)
    const r=advanceGiant(world,state,86400)
    expect(state).toEqual(original)
    expect(r.state.timeS).toBe(86400)
    expect(r.steps).toBeGreaterThan(1)
    expect(Math.abs(r.energyResidualJm2)/r.budget.energyJm2).toBeLessThan(1e-12)
    expect(Math.abs(r.volatileResidualKgM2)).toBeLessThan(1e-8)
    expect(giantDiagnostics(world,r.state).effectiveK).toBeGreaterThan(0)
    expect(()=>advanceGiant(world,state,86400,1)).toThrow()
  })
}
