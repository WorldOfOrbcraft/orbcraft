import {test,expect} from 'bun:test'
import {inspectHydro,stepHydro,integrateHydro,fluidizeImpact,type HydroState} from '../../src/physics/impact/hydro'
import {seedImpact} from '../../src/physics/impact/offline'
import {stepThermalHydro} from '../../src/physics/impact/transport'
import {WATER_PHASE} from '../../src/physics/impact/phase'
import {seedHydroStrata} from '../../src/physics/impact/hydro'
import {createStrata,strataPressureAt} from '../../src/physics/impact/strata'
test('rotating layered seed matches the analytic pressure with discrete density',()=>{
  const model=createStrata([{outerRadiusM:.6,densityKgM3:3},{outerRadiusM:1,densityKgM3:1}],
    {gravityConstant:1,surfacePressurePa:2})
  const s=seedHydroStrata(model,{count:64,omegaRadS:[.2,.1,.3]},.4,initial().materials)
  const report=inspectHydro(s)
  expect(report.massKg).toBeCloseTo(model.massKg,11)
  expect(new Set(s.particles.map(q=>q.material)).size).toBe(2)
  report.fields.forEach((f,i)=>expect(f.pressurePa).toBeCloseTo(strataPressureAt(model,Math.hypot(...s.particles[i].positionM)),10))
})

function initial():HydroState {
  return {timeS:0,steps:0,hM:1,gravity:0,viscosity:1,
    materials:[{kind:'ideal',gamma:1.4},{kind:'ideal',gamma:5/3}],
    particles:[
      {massKg:2,positionM:[-.6,.1,0],velocityMs:[2,.2,.1],material:0,energyJkg:1},
      {massKg:1,positionM:[.6,0,.1],velocityMs:[-2,0,-.1],material:1,energyJkg:2},
      {massKg:.5,positionM:[0,.7,.6],velocityMs:[0,-.3,-.2],material:1,energyJkg:1}
    ]}
}
test('streamed neighbour reuse preserves every accepted state through contact and rebuilds',()=>{
  const s=initial()
  s.particles[0].positionM[0]=-1.45
  let reference=structuredClone(s)
  for (const frame of integrateHydro(s,.25,.005)) {
    reference=stepHydro(reference,Math.min(.005,.25-reference.timeS))
    expect(frame).toEqual(reference)
  }
  expect(reference.timeS).toBe(.25)
})
test('self-gravity tree is opt-in, conservative and falls back when the force budget is exceeded',()=>{
  const s=initial()
  s.gravity=1
  s.hM=.55
  s.particles=Array.from({length:512},(_,i)=>({
    massKg:1+i%3,positionM:[i%8,(i>>3)%8,i>>6],velocityMs:[0,0,0],energyJkg:1,material:0,
  }))
  const dt=1e-4, policy={theta:.8,maxErrorMs2:1e6,leafSize:4}
  const exact=stepHydro(s,dt)
  for(const maxErrorMs2 of [0,1e-20]) expect(stepHydro(s,dt,{...policy,maxErrorMs2})).toEqual(exact)
  expect(stepHydro(s,dt,{...policy,theta:0})).toEqual(exact)
  const tree=stepHydro(s,dt,policy)
  expect(tree).not.toEqual(exact)
  expect([...integrateHydro(s,dt,dt,1,policy)][0]).toEqual(tree)
  for(const component of inspectHydro(tree).momentum) expect(Math.abs(component)).toBeLessThan(1e-12)
  expect(()=>stepHydro(s,dt,{...policy,maxErrorMs2:NaN})).toThrow()
  expect(()=>stepHydro(s,dt,{...policy,theta:-1})).toThrow()
})
test('oblique heterogeneous compression conserves energy and both 3-axis momenta',()=>{
  const s=initial(),a=inspectHydro(s)
  const frames=[...integrateHydro(s,.5,.005,10)]
  expect(frames[0].particles[0].energyJkg).toBeGreaterThan(1)
  for(const frame of frames) {
    const b=inspectHydro(frame)
    expect(b.totalJ).toBeCloseTo(a.totalJ,11)
    expect(b.massKg).toBe(a.massKg)
    for(let i=0;i<3;i++) {
      expect(b.momentum[i]).toBeCloseTo(a.momentum[i],11)
      expect(b.angularMomentum[i]).toBeCloseTo(a.angularMomentum[i],11)
    }
  }
  expect(s).toEqual(initial())
})
test('pressure feedback, artificial viscosity on approach only and CFL',()=>{
  const s=initial()
  s.particles.pop()
  const visc=inspectHydro(s)
  expect(stepHydro(s,100).timeS).toBeLessThanOrEqual(visc.stepS)
  s.viscosity=0
  const inviscid=inspectHydro(s)
  expect(visc.heatingWkg[0]).toBeGreaterThan(inviscid.heatingWkg[0])
  s.particles[1].energyJkg*=2
  expect(inspectHydro(s).acceleration[0][0]).toBeLessThan(inviscid.acceleration[0][0])
  s.particles.reverse().forEach(q=>q.velocityMs[0]*=-1)
  const sep=inspectHydro(s)
  s.viscosity=2
  expect(inspectHydro(s).acceleration).toEqual(sep.acceleration)
})
test('uniform boost leaves adaptive signal and heat invariant',()=>{
  const s=initial(), a=stepHydro(s,1)
  for(const q of s.particles) q.velocityMs[2]+=100
  const b=stepHydro(s,1)
  expect(b.timeS).toBeCloseTo(a.timeS,12)
  b.particles.forEach((q,i)=>{
    expect(q.energyJkg).toBeCloseTo(a.particles[i].energyJkg,11)
    expect(q.positionM[2]-100*b.timeS).toBeCloseTo(a.particles[i].positionM[2],11)
  })
})
test('supersonic particles initially outside support cannot skip their encounter',()=>{
  const s=initial()
  s.particles.pop()
  s.particles.forEach((q,i)=>{
    q.positionM=[i?2:-2,0,0]
    q.velocityMs=[i?-1000:1000,0,0]
  })
  expect(inspectHydro(s).fields[0].neighbours).toBe(0)
  const frames=[...integrateHydro(s,.004,.004)]
  expect(frames.some(f=>f.particles[0].energyJkg>100)).toBe(true)
})
test('gravity acts beyond compact support and converges under time refinement',()=>{
  const s=initial()
  s.hM=.1
  s.gravity=1
  s.particles.pop()
  for(const q of s.particles) q.velocityMs=[0,0,0]
  const a=inspectHydro(s)
  expect(a.fields[0].neighbours).toBe(0)
  expect(a.acceleration[0][0]).toBeGreaterThan(0)
  const drift=(dt:number)=>Math.abs(inspectHydro([...integrateHydro(s,.2,dt,999)].at(-1)!).totalJ-a.totalJ)
  expect(drift(.005)).toBeGreaterThan(3.8*drift(.0025))
})
test('restart after JSON round trip and detached output',()=>{
  const seq=integrateHydro(initial(),.3,.003,5)
  const f=seq.next().value!
  const saved=JSON.parse(JSON.stringify(f))
  f.particles[0].massKg=1000
  expect([...seq]).toEqual([...integrateHydro(saved,.3,.003,5)])
})
test('fluid handoff carries irreversible work and refuses residual bonds',()=>{
  const s=seedImpact([{massKg:8,radiusM:1,resolution:2,positionM:[0,0,0],velocityMs:[0,1,0],waveSpeedMs:1,failureStrain:.1}])
  const convert=()=>fluidizeImpact(s,1,initial().materials,[2])
  expect(convert).toThrow()
  s.links.forEach(l=>l.broken=true)
  s.grains[0].dissipatedJ=3
  const f=convert()
  expect(inspectHydro(f).thermalJ).toBe(19)
  f.particles[0].positionM[1]=7
  expect(s.grains[0].position[1]).toBe(-.5)
})
test('invalid particle, interval, coincident samples and step underflow fail explicitly',()=>{
  const s=initial()
  expect(()=>integrateHydro(s,1,.1,0).next()).toThrow()
  s.timeS=1e25
  expect(()=>stepHydro(s,.001)).toThrow()
  s.particles[0].positionM=s.particles[1].positionM
  expect(()=>inspectHydro(s)).toThrow()
  s.particles[0].energyJkg=-1
  expect(()=>inspectHydro(s)).toThrow()
})
test('thermal split moves heat, changes next pressure, and closes the radiative budget',()=>{
  const s=initial()
  s.particles.pop()
  for(const q of s.particles) {
    q.massKg=3
    q.velocityMs=[0,0,0]
    q.energyJkg=2e5
  }
  const law={material:WATER_PHASE,referenceJkg:3e5,conductivityWmK:1000}
  const cold=stepHydro(s,.0001)
  const result=stepThermalHydro(s,.0001,[law,law])
  expect(result.ledger.conductedJ).toBeGreaterThan(0)
  expect(inspectHydro(result.state).fields[0].pressurePa).toBeGreaterThan(inspectHydro(cold).fields[0].pressurePa)
  expect(inspectHydro(result.state).totalJ).toBeCloseTo(inspectHydro(s).totalJ,7)
  const lit=stepThermalHydro(s,.0001,[law,{...law,conductivityWmK:0}],
    [{areaM2:1,emissivity:.9,environmentK:500}])
  expect(lit.ledger.conductedJ).toBe(0)
  const gain=lit.ledger.absorbedJ-lit.ledger.emittedJ
  expect(gain).toBeGreaterThan(0)
  expect(inspectHydro(lit.state).totalJ-inspectHydro(s).totalJ).toBeCloseTo(gain,7)
})
